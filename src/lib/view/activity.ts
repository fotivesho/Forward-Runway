import { addDays, addMonths, type ISODate } from "../dates";
import type { OneTimeTransaction } from "../engine";
import { notSpendingTxn } from "../categories";

/** The Activity tab's top card: this month's spending by day, against a usual day. */
export type ActivityMonth = {
  /** Spent from the 1st through today. */
  spentCents: number;
  /** Purchases counted. */
  count: number;
  /** Spending on each day of the month so far (index 0 = the 1st). */
  days: number[];
  /** An average day over the 3 months before this one (0 when there's no history). */
  usualDayCents: number;
  /** Usual-by-now minus spent: positive means under usual. 0 without history. */
  vsUsualCents: number;
};

const counts = (t: OneTimeTransaction) => t.direction === "out" && t.status === "posted" && !notSpendingTxn(t);

/** Days between two dates, inclusive. */
const span = (from: ISODate, to: ISODate) => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000) + 1;

export function activityMonth(txns: OneTimeTransaction[], today: ISODate): ActivityMonth {
  const monthStart = `${today.slice(0, 7)}-01` as ISODate;
  const dayCount = Number(today.slice(8, 10));
  const days = Array.from({ length: dayCount }, () => 0);
  let spent = 0;
  let count = 0;
  const histFrom = addMonths(monthStart, -3);
  const histTo = addDays(monthStart, -1);
  let hist = 0;
  let seen = false;
  for (const t of txns) {
    if (!counts(t)) continue;
    if (t.date >= monthStart && t.date <= today) {
      const i = Number(t.date.slice(8, 10)) - 1;
      days[i] = (days[i] ?? 0) + t.amountCents;
      spent += t.amountCents;
      count += 1;
    } else if (t.date >= histFrom && t.date <= histTo) {
      hist += t.amountCents;
      seen = true;
    }
  }
  const usualDayCents = seen ? Math.round(hist / span(histFrom, histTo)) : 0;
  return { spentCents: spent, count, days, usualDayCents, vsUsualCents: seen ? usualDayCents * dayCount - spent : 0 };
}
