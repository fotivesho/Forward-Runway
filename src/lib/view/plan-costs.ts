import { addDays, type ISODate } from "../dates";
import type { Cents } from "../money";
import type { Snapshot } from "../data/snapshot";
import { buildEventViews } from "./dashboard";

export interface PlanCost {
  id: string;
  date: ISODate;
  cents: Cents;
  paymentAccountId: string | null;
}

const cache = new WeakMap<Snapshot, Map<ISODate, PlanCost[]>>();

/**
 * What each plan ahead costs, and the card it goes on: the one list every screen's numbers use.
 * A plan counts at the amount the app shows for it (your limit, the amount you set, or its estimate),
 * so "Can I afford it?", the Plan chart and a card's biggest bill see the same plans as Today.
 */
export function planCosts(s: Snapshot, today: ISODate): PlanCost[] {
  const hit = cache.get(s)?.get(today);
  if (hit) return hit;
  const out = buildEventViews(s, today, today, addDays(today, 400))
    .filter((v) => !v.duplicate && !v.event.duplicateOf && v.event.decision !== "skip" && v.event.decision !== "postpone" && v.event.estimateSource !== "not_spending" && v.estimate.source !== "not_spending")
    .map((v) => ({ id: v.event.id, date: v.event.date, cents: Math.max(0, v.plannedCents ?? 0), paymentAccountId: v.event.paymentAccountId }))
    .filter((p) => p.cents > 0);
  if (!cache.has(s)) cache.set(s, new Map());
  cache.get(s)!.set(today, out);
  return out;
}
