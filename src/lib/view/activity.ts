import { addDays, addMonths, daysInMonth, type ISODate } from "../dates";
import type { OneTimeTransaction, RecurringRule } from "../engine";
import { notSpendingTxn } from "../categories";
import { looksLike } from "../data/match";
import { highFence, typicalAmount } from "./estimate";

/** Bill categories (as Budget has them): never everyday spending. */
const BILL_CATEGORIES = new Set(["Housing", "Utilities", "Insurance", "Subscriptions", "Debt"]);
const AUTOPILOT_KINDS: RecurringRule["kind"][] = ["bill", "subscription", "loan_payment", "savings_transfer"];

/** One category's typical month, against this month so far. */
export type UsualPart = { category: string; usualCents: number; nowCents: number };
/** A category running well above or below its usual pace this month. */
export type Moved = { category: string; nowCents: number; byNowCents: number };
/** One of the biggest purchases in the last 3 months. */
export type BigOne = { id: string; date: ISODate; description: string; category: string; amountCents: number };

/**
 * The Activity tab's top card: this month's everyday spending by day, against a usual month.
 * Everyday means what you choose day to day: bills, rent, loans, subscriptions and savings (the
 * Autopilot side) are left out, so a rent day never reads as "ahead of usual".
 */
export type ActivityMonth = {
  /** Spent from the 1st through today. */
  spentCents: number;
  /** Purchases counted. */
  count: number;
  /** Spending on each day of the month so far (index 0 = the 1st). */
  days: number[];
  /**
   * A usual month: each category's typical month (the middle of the last 3), added up. A trip or a big
   * buy in one month doesn't move it; confirmed one-offs never count. 0 without history.
   */
  usualMonthCents: number;
  /** The usual month as a day (usualMonthCents over this month's days). */
  usualDayCents: number;
  /** Usual-by-now minus spent (one-offs aside): positive means under usual. 0 without history. */
  vsUsualCents: number;
  /** This month's one-offs, counted in spentCents but aside from "usual" (the same amounts as Today and Budget). */
  oneOffCents: number;
  /** What a usual month is made of, by category (biggest first), with this month so far beside it. */
  usual: UsualPart[];
  /**
   * The categories furthest from their usual pace (up to 3, biggest gap first): this month so far against
   * a usual month by this day. Only gaps of $25 or more; none without history.
   */
  moved: Moved[];
  /** Trips and big buys: what an average month adds on top of the usual one (0 when it's small). */
  lumpyCents: number;
  /** The categories most of that comes from (up to 3). */
  lumpyFrom: string[];
  /** The 3 biggest buys behind trips & big buys (none when that isn't shown). */
  bigOnes: BigOne[];
};

const spending = (t: OneTimeTransaction) => t.direction === "out" && t.status === "posted" && !notSpendingTxn(t);
const nameOf = (t: OneTimeTransaction) => t.category || "Other";
const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
/** Travel is trips by nature: never part of a usual month, always with trips & big buys. */
const tripLike = (c: string) => /travel|vacation|trip/i.test(c);

/** The middle value (of 1–3 months): two values average. */
function middle(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const n = s.length;
  if (n === 0) return 0;
  return n % 2 === 1 ? s[(n - 1) / 2]! : Math.round((s[n / 2 - 1]! + s[n / 2]!) / 2);
}

/** Everyday spending, as the Activity card counts it: not bills, rent, loans, subscriptions or savings. Other screens use this to agree with it. */
export function everydayTxn(rules: RecurringRule[] = []): (t: OneTimeTransaction) => boolean {
  const autopilot = rules.filter((r) => r.active !== false && !r.toAccountId && AUTOPILOT_KINDS.includes(r.kind));
  return (t) => spending(t) && t.flexible !== false && !BILL_CATEGORIES.has(t.category ?? "") && !autopilot.some((r) => looksLike(r, t));
}

export function activityMonth(txns: OneTimeTransaction[], today: ISODate, rules: RecurringRule[] = [], oneOff: Record<string, number> = {}): ActivityMonth {
  const counts = everydayTxn(rules);
  const monthStart = `${today.slice(0, 7)}-01` as ISODate;
  const dayCount = Number(today.slice(8, 10));
  const monthDays = daysInMonth(Number(today.slice(0, 4)), Number(today.slice(5, 7)));
  const days = Array.from({ length: dayCount }, () => 0);
  let spent = 0;
  let count = 0;
  const histFrom = addMonths(monthStart, -3);
  const histTo = addDays(monthStart, -1);
  const months = [0, 1, 2].map((i) => addMonths(histFrom, i).slice(0, 7));
  // Per category: each of the 3 months without one-offs (typical), and the total with them (average).
  const byMonth = new Map<string, number[]>();
  const allBy = new Map<string, number>();
  const monthTotal = [0, 0, 0];
  const nowBy = new Map<string, number>();
  const histTxns: OneTimeTransaction[] = [];
  for (const t of txns) {
    if (!counts(t)) continue;
    if (t.date >= monthStart && t.date <= today) {
      const i = Number(t.date.slice(8, 10)) - 1;
      days[i] = (days[i] ?? 0) + t.amountCents;
      spent += t.amountCents;
      count += 1;
      nowBy.set(nameOf(t), (nowBy.get(nameOf(t)) ?? 0) + t.amountCents);
    } else if (t.date >= histFrom && t.date <= histTo) {
      const mi = months.indexOf(t.date.slice(0, 7));
      if (mi < 0) continue;
      monthTotal[mi] = (monthTotal[mi] ?? 0) + t.amountCents;
      allBy.set(nameOf(t), (allBy.get(nameOf(t)) ?? 0) + t.amountCents);
      histTxns.push(t);
      if (t.oneOff) continue;
      const row = byMonth.get(nameOf(t)) ?? [0, 0, 0];
      row[mi] = (row[mi] ?? 0) + t.amountCents;
      byMonth.set(nameOf(t), row);
    }
  }
  // Only months your history covers (a bank linked last month has 1 month, not 3 with two empty).
  const seen = [0, 1, 2].filter((i) => monthTotal[i]! > 0);
  const typical = new Map<string, number>();
  for (const [c, row] of byMonth) if (!tripLike(c)) typical.set(c, middle(seen.map((i) => row[i]!)));
  const usualMonthCents = [...typical.values()].reduce((a, b) => a + b, 0);
  const has = seen.length > 0;
  const usualDayCents = has ? Math.round(usualMonthCents / monthDays) : 0;
  const names = new Set([...typical.keys(), ...nowBy.keys()]);
  // This month's one-offs (budget.ts works them out) are aside, as on Today and Budget: a gift doesn't make
  // a category "over usual". Never more than was spent in the category.
  const asideOf = (c: string) => Math.min(nowBy.get(c) ?? 0, Math.max(0, oneOff[c] ?? (c === "Other" ? oneOff["Uncategorized"] ?? 0 : 0)));
  const aside = [...nowBy.keys()].reduce((t, c) => t + asideOf(c), 0);
  const usual = [...names]
    .map((category) => ({ category, usualCents: typical.get(category) ?? 0, nowCents: (nowBy.get(category) ?? 0) - asideOf(category) }))
    .sort((a, b) => b.usualCents - a.usualCents || b.nowCents - a.nowCents || cmp(a.category, b.category));
  const moved = !has
    ? []
    : usual
        .map((u) => ({ category: u.category, nowCents: u.nowCents, byNowCents: Math.round((u.usualCents * dayCount) / monthDays) }))
        .filter((m) => Math.abs(m.nowCents - m.byNowCents) >= 2_500)
        .sort((a, b) => Math.abs(b.nowCents - b.byNowCents) - Math.abs(a.nowCents - a.byNowCents) || cmp(a.category, b.category))
        .slice(0, 3);
  // Trips and big buys: an average month (one-offs and all) over the usual one.
  const extra = [...allBy.entries()]
    .map(([category, total]) => ({ category, cents: Math.round(total / Math.max(1, seen.length)) - (typical.get(category) ?? 0) }))
    // Lumpy: well above its typical month (a trip, a repair), not a steady category's wobble.
    .filter((e) => e.cents >= 2_500 && (tripLike(e.category) || e.cents * 2 >= (typical.get(e.category) ?? 0)))
    .sort((a, b) => b.cents - a.cents || cmp(a.category, b.category));
  const extraCents = extra.reduce((a, e) => a + e.cents, 0);
  const lumpy = has && extraCents >= Math.max(10_000, Math.round(usualMonthCents / 10));
  // The biggest buys behind trips & big buys: confirmed one-offs and the lumpy categories.
  const lumpyCats = new Set(extra.map((e) => e.category));
  const bigOnes = histTxns
    .filter((t) => lumpy && (!!t.oneOff || lumpyCats.has(nameOf(t))))
    .sort((a, b) => b.amountCents - a.amountCents || cmp(b.date, a.date) || cmp(a.id, b.id))
    .slice(0, 3)
    .map((t) => ({ id: t.id, date: t.date, description: t.description, category: nameOf(t), amountCents: t.amountCents }));
  return {
    spentCents: spent,
    count,
    days,
    usualMonthCents: has ? usualMonthCents : 0,
    usualDayCents,
    // From whole-dollar parts, as shown beside it (and on Insights), so the gap is their difference.
    vsUsualCents: has ? Math.round((usualMonthCents * dayCount) / monthDays / 100) * 100 - Math.round((spent - aside) / 100) * 100 : 0,
    oneOffCents: aside,
    usual,
    moved,
    lumpyCents: lumpy ? extraCents : 0,
    lumpyFrom: lumpy ? extra.slice(0, 3).map((e) => e.category) : [],
    bigOnes,
  };
}

/** One reason a category moved: your plans, a big one-off buy, or the everyday habit. */
export type WhyPart = {
  kind: "plans" | "big" | "often" | "fewer" | "bigger" | "smaller";
  /** What it added (+) or took off (−) against a usual month by now. */
  cents: number;
  /** The reason in words, without the amount ("Everyday coffee more often: 9 times so far, usually 3 by now"). */
  text: string;
};
/** Why one category is off its usual pace: the gap split into its causes, biggest first. */
export type WhyMoved = { category: string; gapCents: number; parts: WhyPart[] };

const dollars = (c: number) => `$${Math.round(Math.abs(c) / 100).toLocaleString("en-US")}`;
const titled = (xs: string[]) => (xs.length <= 2 ? xs.join(" and ") : `${xs.slice(0, 2).join(", ")} and ${xs.length - 2} more`);

/**
 * Why each moved category went the way it did, the gap split three ways, each against what that part
 * usually adds by this day of the month (the average of the months the usual month is made from):
 * - plans: charges matched to your plans (planned maps a charge's id to its plan's title);
 * - big: one-offs and charges far above that category's usual range (typicalAmount's upper edge);
 * - the everyday habit: the rest, as more or fewer purchases, or bigger or smaller ones each time.
 * The parts add up to the gap exactly (the habit takes what's left). Parts under $10 aren't listed.
 */
export function whyMoved(txns: OneTimeTransaction[], today: ISODate, rules: RecurringRule[], moved: Moved[], planned: Map<string, string>): WhyMoved[] {
  if (moved.length === 0) return [];
  const counts = everydayTxn(rules);
  const monthStart = `${today.slice(0, 7)}-01` as ISODate;
  const dayCount = Number(today.slice(8, 10));
  const monthDays = daysInMonth(Number(today.slice(0, 4)), Number(today.slice(5, 7)));
  const histFrom = addMonths(monthStart, -3);
  const histTo = addDays(monthStart, -1);
  const months = [0, 1, 2].map((i) => addMonths(histFrom, i).slice(0, 7));
  const monthTotal = [0, 0, 0];
  for (const t of txns) if (counts(t) && t.date >= histFrom && t.date <= histTo) {
    const mi = months.indexOf(t.date.slice(0, 7));
    if (mi >= 0) monthTotal[mi] = (monthTotal[mi] ?? 0) + t.amountCents;
  }
  const seen = Math.max(1, [0, 1, 2].filter((i) => monthTotal[i]! > 0).length);
  const byNow = (c: number) => Math.round((c / seen) * dayCount / monthDays);
  return moved.map((m) => {
    const inCat = (t: OneTimeTransaction) => counts(t) && nameOf(t) === m.category;
    // History as the usual month counts it: no confirmed one-offs.
    const hist = txns.filter((t) => inCat(t) && !t.oneOff && t.date >= histFrom && t.date <= histTo && months.includes(t.date.slice(0, 7)));
    const now = txns.filter((t) => inCat(t) && t.date >= monthStart && t.date <= today);
    const fence = highFence(hist.filter((t) => !planned.has(t.id)).map((t) => t.amountCents));
    const kind = (t: OneTimeTransaction) => (planned.has(t.id) ? "plan" : t.oneOff || (fence != null && t.amountCents > fence) ? "big" : "habit");
    const sum = (xs: OneTimeTransaction[]) => xs.reduce((a, t) => a + t.amountCents, 0);
    const nowPlans = now.filter((t) => kind(t) === "plan");
    const nowBig = now.filter((t) => kind(t) === "big").sort((a, b) => b.amountCents - a.amountCents || cmp(a.id, b.id));
    const nowHabit = now.filter((t) => kind(t) === "habit");
    const histHabit = hist.filter((t) => kind(t) === "habit");
    const gap = m.nowCents - m.byNowCents;
    const planPart = sum(nowPlans) - byNow(sum(hist.filter((t) => kind(t) === "plan")));
    const bigPart = sum(nowBig) - byNow(sum(hist.filter((t) => kind(t) === "big")));
    const habitPart = gap - planPart - bigPart;
    const parts: WhyPart[] = [];
    if (Math.abs(planPart) >= 1_000) {
      const titles = [...new Set(nowPlans.map((t) => planned.get(t.id)!))];
      parts.push({ kind: "plans", cents: planPart, text: planPart > 0
        ? `from ${titles.length === 1 ? "your plan" : `${titles.length} plans`} (${titled(titles)})`
        : titles.length ? `from fewer plans (just ${titled(titles)})` : "from no plans yet this month" });
    }
    if (Math.abs(bigPart) >= 1_000) {
      const top = nowBig[0];
      parts.push({ kind: "big", cents: bigPart, text: bigPart > 0 && top
        ? `from ${nowBig.length === 1 ? "1 big purchase" : `${nowBig.length} big purchases`} (${top.description} ${dollars(top.amountCents)}${nowBig.length === 2 ? " and another" : nowBig.length > 2 ? " and others" : ""})`
        : "from fewer big purchases" });
    }
    if (Math.abs(habitPart) >= 1_000) {
      const timesNow = nowHabit.length;
      const timesUsual = Math.round((histHabit.length / seen) * dayCount / monthDays);
      const eachNow = typicalAmount(nowHabit.map((t) => t.amountCents)).cents;
      const eachUsual = typicalAmount(histHabit.map((t) => t.amountCents)).cents;
      const what = m.category.toLowerCase();
      // Which explains more: how often, or how much each time.
      const oftenPart = (timesNow - timesUsual) * eachUsual;
      const often = Math.sign(oftenPart) === Math.sign(habitPart) && Math.abs(oftenPart) * 2 >= Math.abs(habitPart);
      const more = habitPart > 0;
      parts.push(often
        ? { kind: more ? "often" : "fewer", cents: habitPart, text: `from ${more ? "more frequent" : "fewer everyday"} ${what} (${timesNow} ${timesNow === 1 ? "time" : "times"} vs usual ${timesUsual})` }
        : { kind: more ? "bigger" : "smaller", cents: habitPart, text: `from ${more ? "bigger" : "smaller"} everyday ${what} (about ${dollars(eachNow)} each vs usual ${dollars(eachUsual)})` });
    }
    // Biggest first, the ones pushing the same way as the gap before the ones pushing back.
    parts.sort((a, b) => Number(Math.sign(b.cents) === Math.sign(gap)) - Number(Math.sign(a.cents) === Math.sign(gap)) || Math.abs(b.cents) - Math.abs(a.cents) || cmp(a.kind, b.kind));
    return { category: m.category, gapCents: gap, parts };
  });
}

/** A charge's id → its plan's title, from finished plans matched to real charges. */
export function plannedCharges(results: { title: string; actual: { txnId: string } | null }[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const r of results) if (r.actual) out.set(r.actual.txnId, r.title);
  return out;
}
