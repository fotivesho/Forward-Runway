/**
 * Your cash with real life in it: the forecast (pay, bills, plans) minus the everyday spending you
 * usually do, taken out of cash when it actually leaves (debit the same day, card purchases when their
 * statement is paid). The line Plan draws, and its lowest point.
 */
import type { ISODate } from "../dates";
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
      const c = it.cashEffectCents;
      if (!c) continue;
      if (it.kind === "income" && it.source === "rule") sums.pay += c;
      else if (it.kind === "card_payment" || it.source === "card_statement" || it.source === "card_projected") sums.cards += c;
      else if (it.kind === "savings_transfer" || it.kind === "goal_reserve") sums.savings += c;
      else if (it.source === "rule" && (it.kind === "bill" || it.kind === "subscription" || it.kind === "loan_payment" || it.kind === "expense")) sums.bills += c;
      else sums.other += c;
    }
  }
  const cash = everydayCash(input, f, (d) => byDay[d] ?? 0);
  const plans = cash.plansCumulative[li]!;
  const low = f.days[li]!.closingCents - cash.cumulative[li]!;
  const rows: LowWhyRow[] = [
    { key: "start", label: "In checking today", cents: whole(f.days[0]!.openingCents) },
    { key: "pay", label: "Paychecks", cents: whole(sums.pay) },
    { key: "bills", label: "Bills and subscriptions", cents: whole(sums.bills) },
    { key: "cards", label: "Card bills", cents: whole(sums.cards) },
    { key: "savings", label: "To savings", cents: whole(sums.savings) },
    { key: "other", label: "Other money in and out", cents: whole(sums.other) },
    { key: "plans", label: "Plans", cents: -whole(plans) },
  ];
  const known = rows.reduce((t, r) => t + r.cents, 0);
  rows.push({ key: "everyday", label: "Usual everyday spending", cents: whole(low) - known });
  return rows.filter((r) => r.key === "start" || r.cents !== 0);
}
