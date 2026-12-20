import { addDays, diffDays, type ISODate } from "../dates";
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

/**
 * A goal with a date: what it takes a month to get there, today's pace a month, and the extra past that pace
 * (0 when on track or nothing's left). The pace is where its regular moves get it (`reach`, from goalLines).
 * The same in the app (GoalFit.pace).
 */
export function goalPace(
  goal: { targetCents: Cents; targetDate?: ISODate | null },
  balanceCents: Cents,
  reachCents: Cents | null,
  today: ISODate,
): { needCents: Cents; paceCents: number; extraCents: Cents } | null {
  if (!goal.targetDate) return null;
  const left = Math.max(0, goal.targetCents - balanceCents);
  const days = diffDays(today, goal.targetDate);
  const needCents = Math.ceil(left / Math.max(1, days / 30.4) / 100) * 100;
  const paceCents = reachCents != null && days > 0 ? (reachCents - balanceCents) / (days / 30.4) : 0;
  const onTrack = reachCents != null && reachCents >= goal.targetCents;
  const extraCents = left > 0 && !onTrack ? Math.max(0, needCents - Math.round(Math.max(0, paceCents) / 100) * 100) : 0;
  return { needCents, paceCents, extraCents };
}

/**
 * What a purchase does to a goal that's behind: the most a month you could add to it (up to the extra it needs)
 * before and after buying. Only when the purchase lowers it. The same in the app (GoalFit.purchaseCost).
 */
export function purchaseGoalCost(
  input: EngineInput,
  goal: { accountId: string | null; targetDate?: ISODate | null },
  extraCents: Cents,
  purchase: { amountCents: Cents; date: ISODate; accountId: string },
  byDay?: Record<ISODate, Cents>,
): { beforeCents: Cents; afterCents: Cents } | null {
  const room = (inp: EngineInput) => {
    const f = goalFit(inp, goal, extraCents, byDay);
    return f ? (f.fits ? f.extraCents : (f.mostCents ?? 0)) : null;
  };
  const before = room(input);
  if (before == null || before <= 0) return null;
  const withIt: EngineInput = {
    ...input,
    transactions: [
      ...input.transactions,
      { id: "goal-cost", date: purchase.date, amountCents: purchase.amountCents, direction: "out", accountId: purchase.accountId, description: "Purchase", status: "planned", isEstimate: true },
    ],
  };
  const after = room(withIt) ?? 0;
  return after < before ? { beforeCents: before, afterCents: after } : null;
}

/**
 * Can I afford it?, with your goals in it: of the goals that are behind (with a date and an account), the one a
 * purchase from checking slows most, as the most a month you could add to it before and after buying.
 * `lines` are each goal's balance and reach (goalLines). The same in the app (GoalFit.slowdown).
 */
export function goalSlowdown(
  input: EngineInput,
  lines: Array<{ id: string; balance: Cents; reach: Cents | null }>,
  purchase: { amountCents: Cents; date: ISODate },
  byDay?: Record<ISODate, Cents>,
): { goalId: string; name: string; beforeCents: Cents; afterCents: Cents } | null {
  const from = primaryCashAccount(input.accounts);
  if (!from || purchase.amountCents <= 0) return null;
  let best: { goalId: string; name: string; beforeCents: Cents; afterCents: Cents } | null = null;
  for (const g of input.goals) {
    const line = lines.find((l) => l.id === g.id);
    if (!line || !g.accountId || !g.targetDate) continue;
    const extra = goalPace(g, line.balance, line.reach, input.today)?.extraCents ?? 0;
    if (extra <= 0) continue;
    const cost = purchaseGoalCost(input, g, extra, { amountCents: purchase.amountCents, date: purchase.date, accountId: from.id }, byDay);
    if (cost && (!best || cost.beforeCents - cost.afterCents > best.beforeCents - best.afterCents)) best = { goalId: g.id, name: g.name, ...cost };
  }
  return best;
}
