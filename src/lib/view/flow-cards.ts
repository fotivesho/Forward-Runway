/**
 * Net cash flow for the Insights card: money in vs out per month and per pay period, and each period
 * grouped, so far and expected (this month adds your plans ahead and the everyday budget still to spend).
 */
import type { ISODate } from "../dates";
import type { Snapshot } from "../data/snapshot";
import type { DashboardModel } from "./dashboard";
import { planCategory } from "./estimate";
import { cashFlow, flowDetail, flowItems, monthBuckets, payPeriodBuckets, type FlowBucket, type FlowSide } from "./spend";

export interface FlowCardData {
  months: FlowBucket[];
  periods: FlowBucket[] | null;
  monthDetail: Array<{ soFar: FlowSide; expected: FlowSide | null }>;
  periodDetail: Array<{ soFar: FlowSide; expected: FlowSide | null }> | null;
}

export function flowCards(s: Snapshot, today: ISODate, m: Pick<DashboardModel, "allEvents" | "spendToday">): FlowCardData {
  const plans = m.allEvents.map((v) => ({ id: v.event.id, title: v.event.title, date: v.event.date, cents: v.advice?.capCents ?? 0, category: planCategory(v) }));
  const left = m.spendToday.budgetCents != null ? Math.max(0, m.spendToday.leftCents) : 0;
  const mb = monthBuckets(today);
  const pb = payPeriodBuckets(s, today);
  return {
    months: cashFlow(s, today, mb),
    periods: pb ? cashFlow(s, today, pb) : null,
    monthDetail: mb.map((b) => flowDetail(flowItems(s, today, b, plans), b.current ? left : 0)),
    periodDetail: pb ? pb.map((b) => flowDetail(flowItems(s, today, b, plans))) : null,
  };
}
