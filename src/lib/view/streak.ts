import { addDays, dayOfWeek, type ISODate } from "../dates";
import type { Cents } from "../money";
import { spentOn } from "../engine/spending";
import type { EngineInput } from "../engine/types";
import { toEngineInput, type Snapshot } from "../data/snapshot";

/**
 * Staying under your limit, day by day. Each morning the day's limit is written down (by the morning
 * note, or when you open Today); the next day we compare it with what you actually spent on
 * everyday things. Bills, plans already set aside and excluded charges don't count against it.
 */
export interface DayResult {
  date: ISODate;
  limitCents: Cents;
  spentCents: Cents;
  under: boolean;
  /** A lean day kept: harder, so it gets a gold check. */
  lean: boolean;
}

/** Limits written down per day: corrections "limit_log:YYYY-MM-DD" → { cents, lean }. */
export function limitLogs(s: Snapshot): Map<ISODate, { cents: Cents; lean: boolean }> {
  const out = new Map<ISODate, { cents: Cents; lean: boolean }>();
  for (const c of s.corrections) {
    if (c.kind !== "preference" || !c.matchKey.startsWith("limit_log:")) continue;
    const v = c.value as { cents?: number; lean?: boolean };
    if (typeof v.cents === "number") out.set(c.matchKey.slice(10) as ISODate, { cents: v.cents, lean: !!v.lean });
  }
  return out;
}

export type LimitLogs = Map<ISODate, { cents: Cents; lean: boolean }>;

/** The last `days` finished days that have a limit written down, newest last. */
export function dayResults(s: Snapshot, today: ISODate, days = 28): DayResult[] {
  return dayResultsOf(toEngineInput(s, today), limitLogs(s), days);
}

/** The same, from the engine's input (its `today`) and the logs: what the iPhone app runs. */
export function dayResultsOf(input: EngineInput, logs: LimitLogs, days = 28): DayResult[] {
  const out: DayResult[] = [];
  for (let k = days; k >= 1; k--) {
    const date = addDays(input.today, -k);
    const log = logs.get(date);
    if (!log) continue;
    const spent = spentOn(input, date);
    // A dollar of grace: rounding shouldn't break a run.
    out.push({ date, limitCents: log.cents, spentCents: spent, under: spent <= log.cents + 100, lean: log.lean });
  }
  return out;
}

export interface Streak {
  /** Days under in a row, up to yesterday. */
  run: number;
  /** Of the last (up to) 10 recorded days, how many were under. */
  recentUnder: number;
  recentOf: number;
  best: number;
  results: DayResult[];
}

export function streak(s: Snapshot, today: ISODate): Streak {
  return streakOf(toEngineInput(s, today), limitLogs(s));
}

export function streakOf(input: EngineInput, logs: LimitLogs): Streak {
  const today = input.today;
  const results = dayResultsOf(input, logs, 60);
  // Counting back from yesterday; a day with nothing written down (the app wasn't opened) ends the run quietly.
  const byDate = new Map(results.map((r) => [r.date, r]));
  let run = 0;
  for (let k = 1; k <= 60; k++) {
    const r = byDate.get(addDays(today, -k));
    if (!r || !r.under) break;
    run++;
  }
  let best = 0;
  let cur = 0;
  for (const r of results) {
    cur = r.under ? cur + 1 : 0;
    best = Math.max(best, cur);
  }
  const recent = results.slice(-10);
  return { run, recentUnder: recent.filter((r) => r.under).length, recentOf: recent.length, best, results };
}

export interface WeekRecap {
  from: ISODate;
  days: DayResult[];
  under: number;
  spentCents: Cents;
  limitCents: Cents;
}

/** This week, Monday to today: days under, spent vs limits, for the Sunday recap. */
export function weekRecap(s: Snapshot, today: ISODate): WeekRecap {
  return weekRecapOf(toEngineInput(s, today), limitLogs(s));
}

export function weekRecapOf(input: EngineInput, logs: LimitLogs): WeekRecap {
  const today = input.today;
  const monday = addDays(today, -((dayOfWeek(today) + 6) % 7));
  const results = dayResultsOf(input, logs, 7).filter((r) => r.date >= monday);
  const todaySpent = spentOn(input, today);
  return {
    from: monday,
    days: results,
    under: results.filter((r) => r.under).length,
    spentCents: results.reduce((t, r) => t + r.spentCents, 0) + todaySpent,
    limitCents: results.reduce((t, r) => t + r.limitCents, 0),
  };
}
