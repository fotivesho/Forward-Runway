import { addDays, type ISODate } from "../dates";
import type { Cents } from "../money";
import type { EngineInput, OneTimeTransaction, RecurringRule } from "./types";

/**
 * Pay that changes from check to check ("My pay varies"): the forecast plans on the amount you choose for that
 * paycheck (usually your lowest likely one), so a short month never surprises you. Mirrored in RunwayKit (PayVaries.swift).
 */
export function withPayFloors(rules: RecurringRule[], floors: Record<string, Cents>): RecurringRule[] {
  return rules.map((r) => (r.kind === "income" && floors[r.id] != null && floors[r.id]! > 0 ? { ...r, amountCents: floors[r.id]!, isEstimate: true } : r));
}

/** Money that came into this paycheck's account in the last ~6 months and looks like it (40%–160% of its usual amount). */
function paysFor(transactions: OneTimeTransaction[], rule: RecurringRule, today: ISODate): OneTimeTransaction[] {
  const from = addDays(today, -182);
  return transactions.filter(
    (t) =>
      t.direction === "in" &&
      t.accountId === rule.accountId &&
      t.date >= from &&
      t.date <= today &&
      t.amountCents >= rule.amountCents * 0.4 &&
      t.amountCents <= rule.amountCents * 1.6,
  );
}

/** What to suggest planning on: the lowest of your recent paychecks for it (two or more seen), else null. */
export function lowestRecentPay(input: Pick<EngineInput, "transactions" | "today">, rule: RecurringRule): { cents: Cents; count: number } | null {
  const seen = paysFor(input.transactions, rule, input.today);
  if (seen.length < 2) return null;
  return { cents: Math.min(...seen.map((t) => t.amountCents)), count: seen.length };
}
