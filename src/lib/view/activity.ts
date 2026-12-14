import { addDays, addMonths, daysInMonth, type ISODate } from "../dates";
import type { OneTimeTransaction } from "../engine";
import { notSpendingTxn } from "../categories";

/** One category's share of a usual month, against this month so far. */
export type UsualPart = { category: string; usualCents: number; nowCents: number };
/** One of the biggest purchases in the usual-month history. */
export type BigOne = { id: string; date: ISODate; description: string; category: string; amountCents: number };

/** The Activity tab's top card: this month's spending by day, against a usual day. */
export type ActivityMonth = {
  /** Spent from the 1st through today. */
  spentCents: number;
  /** Purchases counted. */
  count: number;
  /** Spending on each day of the month so far (index 0 = the 1st). */
  days: number[];
  /** An average day over the 3 months before this one, leaving out confirmed one-offs (0 when there's no history). */
  usualDayCents: number;
  /** Usual-by-now minus spent: positive means under usual. 0 without history. */
  vsUsualCents: number;
  /** What a usual month is made of, by category (biggest first), with this month so far beside it. */
  usual: UsualPart[];
  /** The 3 biggest purchases behind the usual month, so a big one-off is easy to spot. */
  bigOnes: BigOne[];
};

const counts = (t: OneTimeTransaction) => t.direction === "out" && t.status === "posted" && !notSpendingTxn(t);
const nameOf = (t: OneTimeTransaction) => t.category || "Other";
const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Days between two dates, inclusive. */
const span = (from: ISODate, to: ISODate) => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000) + 1;

export function activityMonth(txns: OneTimeTransaction[], today: ISODate): ActivityMonth {
  const monthStart = `${today.slice(0, 7)}-01` as ISODate;
  const dayCount = Number(today.slice(8, 10));
  const monthDays = daysInMonth(Number(today.slice(0, 4)), Number(today.slice(5, 7)));
  const days = Array.from({ length: dayCount }, () => 0);
  let spent = 0;
  let count = 0;
  const histFrom = addMonths(monthStart, -3);
  const histTo = addDays(monthStart, -1);
  let hist = 0;
  let seen = false;
  const histBy = new Map<string, number>();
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
    } else if (t.date >= histFrom && t.date <= histTo && !t.oneOff) {
      hist += t.amountCents;
      seen = true;
      histBy.set(nameOf(t), (histBy.get(nameOf(t)) ?? 0) + t.amountCents);
      histTxns.push(t);
    }
  }
  const days3 = span(histFrom, histTo);
  const usualDayCents = seen ? Math.round(hist / days3) : 0;
  const names = new Set([...histBy.keys(), ...nowBy.keys()]);
  const usual = [...names]
    .map((category) => ({ category, usualCents: Math.round(((histBy.get(category) ?? 0) * monthDays) / days3), nowCents: nowBy.get(category) ?? 0 }))
    .sort((a, b) => b.usualCents - a.usualCents || b.nowCents - a.nowCents || cmp(a.category, b.category));
  const bigOnes = [...histTxns]
    .sort((a, b) => b.amountCents - a.amountCents || cmp(b.date, a.date) || cmp(a.id, b.id))
    .slice(0, 3)
    .map((t) => ({ id: t.id, date: t.date, description: t.description, category: nameOf(t), amountCents: t.amountCents }));
  return { spentCents: spent, count, days, usualDayCents, vsUsualCents: seen ? usualDayCents * dayCount - spent : 0, usual, bigOnes };
}
