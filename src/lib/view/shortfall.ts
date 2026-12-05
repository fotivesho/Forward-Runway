/**
 * "Ways to cover it" when bills need more than you'll have: how much to move (rounded up to $10),
 * from which savings (never a protected goal's account), into which account, and by when.
 * Plans before the date are passed in (they come from the calendar), and summed here.
 */
import { addDays, type ISODate } from "../dates";
import type { Cents } from "../money";
import type { EngineInput } from "../engine/types";

export interface ShortfallSource {
  id: string;
  name: string;
  balanceCents: Cents;
  /** What one tap moves: the need, or all of it if that's less. */
  amountCents: Cents;
  partial: boolean;
}

export interface ShortfallPlan {
  id: string;
  title: string;
  date: ISODate;
  capCents: Cents;
}

export interface ShortfallWays {
  needCents: Cents;
  /** The day before it's short (never before today). */
  moveDate: ISODate;
  /** Where the money lands: the first spendable checking account, else any spendable one that isn't savings. */
  toAccountId: string | null;
  savings: ShortfallSource[];
  plans: ShortfallPlan[];
  plansCents: Cents;
}

export function shortfallWays(input: EngineInput, cents: Cents, date: ISODate, plans: ShortfallPlan[] = []): ShortfallWays {
  const need = Math.ceil(cents / 1_000) * 1_000;
  const protectedIds = new Set(input.goals.filter((g) => g.protected).map((g) => g.accountId));
  const savings = input.accounts
    .filter((a) => a.kind === "savings" && !a.archived && !protectedIds.has(a.id) && (a.balanceCents ?? 0) > 0)
    .map((a) => {
      const amountCents = Math.min(need, a.balanceCents ?? 0);
      return { id: a.id, name: a.name, balanceCents: a.balanceCents ?? 0, amountCents, partial: amountCents < need };
    });
  const to =
    input.accounts.find((a) => a.isSpendable && a.kind === "checking" && !a.archived) ??
    input.accounts.find((a) => a.isSpendable && !a.archived && a.kind !== "savings");
  const before = addDays(date, -1);
  return {
    needCents: need,
    moveDate: before > input.today ? before : input.today,
    toAccountId: to?.id ?? null,
    savings,
    plans,
    plansCents: plans.reduce((t, p) => t + p.capCents, 0),
  };
}
