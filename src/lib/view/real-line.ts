/**
 * Your cash with real life in it: the forecast (pay, bills, plans) minus the everyday spending you
 * usually do, taken out of cash when it actually leaves (debit the same day, card purchases when their
 * statement is paid). The line Plan draws, and its lowest point.
 */
import { diffDays, formatShort, type ISODate } from "../dates";
import type { Cents } from "../money";
import { everydayCash, type EngineInput, type Forecast } from "../engine";
import { toEngineInput, type Snapshot } from "../data/snapshot";
import { predict, spendModel } from "./patterns";

export interface RealLine {
  /** Each forecast day's closing cash, less everyday life. */
  real: Cents[];
  /** Everyday spending expected over the forecast. */
  everyday: Cents;
  low: { cents: Cents; date: ISODate };
  /** False with under three weeks of history: the line is the forecast alone. */
  hasModel: boolean;
  byDay: Record<ISODate, Cents>;
}

export function realLine(s: Snapshot, today: ISODate, f: Forecast, input: EngineInput = toEngineInput(s, today)): RealLine {
  const model = spendModel(s, today);
  const p = model ? predict(model, today, f.endDate) : null;
  const everyday = f.days.reduce((t, d) => t + (p?.byDay[d.date] ?? 0), 0);
  const cash = everydayCash(input, f, (d) => p?.byDay[d] ?? 0);
  const real = f.days.map((d, i) => d.closingCents - cash.cumulative[i]!);
  const low = real.reduce((b, c, i) => (c < real[b]! ? i : b), 0);
  return { real, everyday, low: { cents: real[low]!, date: f.days[low]!.date }, hasModel: !!p, byDay: p?.byDay ?? {} };
}

/** One step from today's cash to the lowest day: what comes in and goes out before it. */
export interface LowWhyRow {
  key: "start" | "pay" | "bills" | "cards" | "savings" | "other" | "plans" | "everyday";
  label: string;
  /** Whole dollars, in cents; signed (money in +, out −). The rows add up to the low, rounded as shown. */
  cents: Cents;
}

const whole = (c: number) => Math.round(c / 100) * 100;

/**
 * Why the lowest day is as low as it is: today's cash, then each kind of money in and out up to that day.
 * Every row is whole dollars and they add up to the low as shown (everyday spending, an estimate, takes the rounding).
 * Rows that are $0 are left out.
 */
export function lowWhy(input: EngineInput, f: Forecast, byDay: Record<ISODate, Cents>, lowDate: ISODate): LowWhyRow[] {
  const li = f.days.findIndex((d) => d.date === lowDate);
  if (li < 0) return [];
  const sums = { pay: 0, bills: 0, cards: 0, savings: 0, other: 0 };
  for (const d of f.days.slice(0, li + 1)) {
    for (const it of d.items) {
      if (it.cashEffectCents) sums[rowKey(it)] += it.cashEffectCents;
    }
  }
  const cash = everydayCash(input, f, (d) => byDay[d] ?? 0);
  const plans = cash.plansCumulative[li]!;
  const low = f.days[li]!.closingCents - cash.cumulative[li]!;
  const rows: LowWhyRow[] = [
    { key: "start", label: "In checking today", cents: whole(f.days[0]!.openingCents) },
    { key: "pay", label: "Paychecks", cents: whole(sums.pay) },
    { key: "bills", label: "Bills and subscriptions", cents: whole(sums.bills) },
    { key: "cards", label: "Card bills: what's on your cards now, plus bills charged to them", cents: whole(sums.cards) },
    { key: "savings", label: "To savings", cents: whole(sums.savings) },
    { key: "other", label: "Other money in and out", cents: whole(sums.other) },
    { key: "plans", label: "Plans paid from checking", cents: -whole(plans) },
  ];
  const known = rows.reduce((t, r) => t + r.cents, 0);
  rows.push({ key: "everyday", label: "Usual everyday spending, plus plans on cards", cents: whole(low) - known });
  return rows.filter((r) => r.key === "start" || r.cents !== 0);
}

type ItemRowKey = "pay" | "bills" | "cards" | "savings" | "other";
/** Which row of the breakdown a forecast item counts in. */
function rowKey(it: Forecast["days"][number]["items"][number]): ItemRowKey {
  if (it.kind === "income" && it.source === "rule") return "pay";
  if (it.kind === "card_payment" || it.source === "card_statement" || it.source === "card_projected") return "cards";
  if (it.kind === "savings_transfer" || it.kind === "goal_reserve") return "savings";
  if (it.source === "rule" && (it.kind === "bill" || it.kind === "subscription" || it.kind === "loan_payment" || it.kind === "expense")) return "bills";
  return "other";
}

/** The scheduled money in and out over the next two weeks, by day and row (whole dollars), so the next visit can
 * tell a bill or paycheck that cleared from what you spent. */
export function lowSoon(f: Forecast, days = 14): Array<{ date: ISODate; key: ItemRowKey; cents: Cents }> {
  const out: Array<{ date: ISODate; key: ItemRowKey; cents: Cents }> = [];
  for (const d of f.days.slice(0, days)) {
    const m = new Map<ItemRowKey, number>();
    for (const it of d.items) if (it.cashEffectCents) m.set(rowKey(it), (m.get(rowKey(it)) ?? 0) + it.cashEffectCents);
    for (const k of (["pay", "bills", "cards", "savings", "other"] as const)) {
      const c = whole(m.get(k) ?? 0);
      if (c) out.push({ date: d.date, key: k, cents: c });
    }
  }
  return out;
}

/** A lowest day and its breakdown, as seen on one day (kept so the next visit can say what moved). */
export interface LowSeen {
  /** The day it was seen. */
  day: ISODate;
  date: ISODate;
  rows: LowWhyRow[];
  /** The next two weeks' scheduled money in and out (lowSoon). */
  soon?: Array<{ date: ISODate; key: string; cents: Cents }>;
}

const MOVED_LABEL: Record<string, string> = {
  pay: "paychecks",
  bills: "bills",
  cards: "card bills",
  savings: "savings",
  other: "other money",
  plans: "plans",
};

const usd = (c: number) => "$" + Math.abs(Math.round(c / 100)).toLocaleString("en-US");

/**
 * What moved your lowest point since you last looked: how much, and the two biggest reasons, from the two
 * breakdowns. Today's cash and usual spending move together every day you spend, so they count as one
 * ("your spending": what you spent compared with usual). When the lowest day itself moved, the reasons
 * come from today's breakdown up to the old day (`nowAtPrev`), so like is compared with like.
 * Null when it moved less than $10.
 */
export function lowMoved(prev: LowSeen, now: LowSeen, nowAtPrev?: LowWhyRow[]): { cents: Cents; text: string } | null {
  const sum = (rows: LowWhyRow[]) => rows.reduce((t, r) => t + r.cents, 0);
  const diff = sum(now.rows) - sum(prev.rows);
  if (Math.abs(diff) < 1_000 || prev.day >= now.day) return null;
  const group = (rows: LowWhyRow[]) => {
    const m = new Map<string, number>();
    for (const r of rows) {
      const k = r.key === "start" || r.key === "everyday" ? "spending" : r.key;
      m.set(k, (m.get(k) ?? 0) + r.cents);
    }
    return m;
  };
  const a = group(prev.rows);
  // A bill or paycheck that cleared since then is in today's cash now, not still ahead: count it that way on both
  // sides, so "your spending" is only what you spent against usual.
  for (const x of prev.soon ?? []) {
    if (x.date < prev.day || x.date >= now.day) continue;
    a.set(x.key, (a.get(x.key) ?? 0) - x.cents);
    a.set("spending", (a.get("spending") ?? 0) + x.cents);
  }
  const b = group(prev.date === now.date ? now.rows : (nowAtPrev ?? now.rows));
  const keys = [...new Set([...a.keys(), ...b.keys()])].sort();
  const parts = keys
    .map((k) => ({ k, d: (b.get(k) ?? 0) - (a.get(k) ?? 0) }))
    .filter((x) => Math.abs(x.d) >= 500 && Math.sign(x.d) === Math.sign(diff))
    .sort((x, y) => Math.abs(y.d) - Math.abs(x.d) || (x.k < y.k ? -1 : 1))
    .slice(0, 2)
    .map((x) => (x.k === "spending" ? `you spent ${usd(x.d)} ${x.d > 0 ? "less" : "more"} than usual` : `${MOVED_LABEL[x.k] ?? x.k} ${x.d > 0 ? "+" : "−"}${usd(x.d)}`));
  const when = prev.date === now.date ? "" : ` (now ${formatShort(now.date)})`;
  const since = diffDays(prev.day, now.day) === 1 ? "yesterday" : "your last visit";
  return { cents: diff, text: `Your lowest point is ${usd(diff)} ${diff > 0 ? "higher" : "lower"} than ${since}${when}${parts.length ? `: ${parts.join(", ")}` : ""}.` };
}
