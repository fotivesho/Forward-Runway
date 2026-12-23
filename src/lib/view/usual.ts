/**
 * One definition of "usual", shared by every screen: how much history there really is (so a month of
 * data isn't averaged as if it were three), and one unusually big purchase evened out so it can't set
 * a budget, a forecast or a daily limit. Pure and deterministic.
 */
import { diffDays, type ISODate } from "../dates";
import type { Cents } from "../money";
import { highFence } from "./estimate";

/** The first day there's any posted activity, or null. */
export function historyStart(txns: Array<{ date: ISODate; status?: string }>, today: ISODate): ISODate | null {
  let first: ISODate | null = null;
  for (const t of txns) if (t.status === "posted" && t.date < today && (!first || t.date < first)) first = t.date;
  return first;
}

/** Weeks of history behind an average: the real span, at least 1, at most `max`. */
export function knownWeeks(txns: Array<{ date: ISODate; status?: string }>, today: ISODate, max: number): number {
  const first = historyStart(txns, today);
  if (!first) return max;
  return Math.min(max, Math.max(1, diffDays(first, today) / 7));
}

/**
 * The most one purchase counts for in a usual: the upper edge of the category's own range (5+
 * purchases), 3x its middle amount (3 or 4), or no limit (too few to tell).
 */
export function usualCap(amounts: Cents[]): number {
  const fence = highFence(amounts);
  if (fence != null) return Math.round(fence);
  if (amounts.length < 3) return Infinity;
  const s = [...amounts].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)]! * 3;
}
