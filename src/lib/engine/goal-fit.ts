import { addDays, type ISODate } from "../dates";
import type { Cents } from "../money";
import { usualLow } from "./afford";
import { buildForecast, primaryCashAccount } from "./forecast";
import type { EngineInput, RecurringRule } from "./types";

/**
 * "Can we afford to save $X more a month?" for a goal: the extra goes from checking into the goal's account once
 * a month (from tomorrow until the goal's date), and the answer is your usual line with it in: its lowest point,
 * and whether that stays at or above your minimum. Also the everyday money it takes, about per day.
 * The same in the app (GoalFit.swift).
 */
export interface GoalFit {
  extraCents: Cents;
  low: { cents: Cents; date: ISODate };
  fits: boolean;
  /** Your minimum, which it's measured against. */
  floorCents: Cents;
  /** About how much less a day to spend, to save the extra. */
  perDayCents: Cents;
  /** When it doesn't fit: the most a month that does (to $10), 0 when nothing does. */
  mostCents?: Cents;
}

export function goalFit(
  input: EngineInput,
  goal: { accountId: string | null; targetDate?: ISODate | null },
  extraCents: Cents,
  byDay?: Record<ISODate, Cents>,
): GoalFit | null {
  const from = primaryCashAccount(input.accounts);
  if (!from || !goal.accountId || extraCents <= 0) return null;
  const start = addDays(input.today, 1);
  const lowWith = (cents: Cents) => {
    const rule: RecurringRule = {
      id: "goal-fit",
      name: "Extra to goal",
      kind: "savings_transfer",
      amountCents: cents,
      accountId: from.id,
      toAccountId: goal.accountId,
      category: "Savings",
      schedule: { frequency: "monthly", startDate: start, endDate: goal.targetDate ?? null, dayOfMonth: Number(start.slice(8)) },
    };
    const withIt = { ...input, rules: [...input.rules, rule] };
    return usualLow(withIt, buildForecast(withIt, 90), byDay);
  };
  const floor = input.settings.cashFloorCents;
  const low = lowWith(extraCents);
  const fits = low.cents >= floor;
  const out: GoalFit = { extraCents, low, fits, floorCents: floor, perDayCents: Math.ceil(extraCents / 30.4) };
  if (!fits) {
    // The most that fits, to $10: a few tries between nothing and the full amount.
    let lo = 0;
    let hi = Math.floor(extraCents / 1_000);
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (lowWith(mid * 1_000).cents >= floor) lo = mid;
      else hi = mid - 1;
    }
    out.mostCents = lo * 1_000;
  }
  return out;
}
