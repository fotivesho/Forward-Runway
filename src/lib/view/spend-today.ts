/**
 * Today's number, with both rules in it: cash is the ceiling, your budget sets the pace.
 *
 * 1. Cash: what today can take and still cover every bill, card payment, savings transfer and plan
 *    until payday (the advisor's daily cap). Never more than this.
 * 2. Budget: what's left in this month's everyday budgets after what's spent and the plans still
 *    ahead, spread evenly over the days left (today's own plans on top).
 * Today's number is the lower of the two. It also says how the month is going, in one word.
 */
import { addDays, dayOfWeek, diffDays, type ISODate } from "../dates";
import type { BudgetMonth } from "./budget-month";

export type MonthStatus = "none" | "on_track" | "hot" | "over" | "tight";

export interface SpendToday {
  /** What to show: the lower of cash and budget. */
  cents: number;
  /** What cash allows today. */
  cashCents: number;
  /** What keeps you on budget today (null without everyday budgets, or outside this month). */
  budgetCents: number | null;
  /** Which one set today's number. */
  by: "cash" | "budget";
  /** How the month is going: on track, a little hot, over budget, or cash is tight. */
  status: MonthStatus;
  /** Everyday budgets this month, added up. */
  budgetTotalCents: number;
  /** Budget left after what's spent and what's planned (negative: over). */
  leftCents: number;
  /** Spent against where an even pace would be by today (positive: ahead). */
  aheadCents: number;
  /** About how much a day keeps you on budget from here. */
  perDayCents: number;
  /** Days left in the month, today included. */
  daysLeft: number;
  /** Plans set aside for today, inside today's number. */
  plannedTodayCents: number;
  /** A weekday you gave more room: each later day's share of the pace (they average 1). Absent: even. */
  room?: Record<ISODate, number>;
  /**
   * Each later day's budget, category by category (category-days.ts): what your budgets give that day by
   * each category's own rhythm. With it, a day's limit is this (cash allowing), in any month ahead.
   */
  days?: Record<ISODate, number>;
}

/**
 * `spentTodayCents`: everyday spending already done today. Today's allowance is set as the day began
 * (the month's budget left then, over the days left), so what you spend today comes off it; the days after
 * share what's left once today's allowance is used.
 */
export function spendToday(m: BudgetMonth, today: ISODate, cashCents: number, cashTight = false, spentTodayCents = 0, room: Record<string, number> = {}, byCategory: { days: Record<ISODate, { cents: number }> } | null = null): SpendToday {
  const cash = Math.max(0, cashCents);
  // Budgets against what's spent in them; the month's one-offs (their own row) are aside: cash covers those.
  const cats = m.everyday.categories.filter((c) => !c.oneOffRow);
  const budget = cats.reduce((t, c) => t + c.budgetCents, 0);
  const spent = cats.reduce((t, c) => t + c.spentCents, 0);
  const planned = cats.reduce((t, c) => t + c.planned.reduce((u, p) => u + p.cents, 0), 0);
  const plannedToday = cats.reduce((t, c) => t + c.planned.filter((p) => p.date === today).reduce((u, p) => u + p.cents, 0), 0);
  const daysLeft = Math.max(1, diffDays(today, m.end) + 1);
  if (m.mode !== "now" || budget <= 0) {
    return { cents: cash, cashCents: cash, budgetCents: null, by: "cash", status: cashTight ? "tight" : "none", budgetTotalCents: budget, leftCents: 0, aheadCents: 0, perDayCents: 0, daysLeft, plannedTodayCents: 0 };
  }
  const left = budget - spent - planned;
  const spentToday = Math.max(0, Math.min(spentTodayCents, spent));
  const perStart = Math.floor(Math.max(0, left + spentToday) / daysLeft);
  const budgetToday = Math.max(0, perStart + plannedToday - spentToday);
  // The days after today: what's left once today's allowance is used (less, when today ran over).
  const perDay = daysLeft > 1 ? Math.floor(Math.max(0, left - Math.max(0, perStart - spentToday)) / (daysLeft - 1)) : perStart;
  const evenNow = Math.round(budget * m.pace);
  const ahead = spent - evenNow;
  const status: MonthStatus = cashTight ? "tight" : left < 0 ? "over" : ahead > Math.max(2_500, Math.round(budget * 0.05)) ? "hot" : "on_track";
  if (byCategory) {
    // Category by category: today is what each category gives today (after today's spending) plus today's plans.
    const todayCents = (byCategory.days[today]?.cents ?? 0) + plannedToday;
    const laterDays = Object.fromEntries(Object.entries(byCategory.days).filter(([d]) => d > today).map(([d, v]) => [d, v.cents]));
    // A usual day from here: the middle one, so one big run day doesn't speak for the rest.
    const inMonth = Object.entries(laterDays).filter(([d]) => d <= m.end).map(([, c]) => c).sort((a, b) => a - b);
    return {
      cents: Math.min(todayCents, cash),
      cashCents: cash,
      budgetCents: todayCents,
      by: todayCents < cash ? "budget" : "cash",
      status,
      budgetTotalCents: budget,
      leftCents: left,
      aheadCents: ahead,
      perDayCents: inMonth.length ? inMonth[Math.floor(inMonth.length / 2)]! : 0,
      daysLeft,
      plannedTodayCents: plannedToday,
      days: laterDays,
    };
  }
  const byBudget = budgetToday < cash;
  // "More room on Saturdays": the days after today share the pace by your choice, same total.
  const later = Array.from({ length: daysLeft - 1 }, (_, k) => addDays(today, k + 1));
  const rs = later.map((d) => room[String(dayOfWeek(d))] ?? 1);
  const sum = rs.reduce((a, b) => a + b, 0);
  const shares = rs.some((r) => r > 1) ? Object.fromEntries(later.map((d, i) => [d, (rs[i]! * later.length) / sum])) : null;
  return {
    cents: byBudget ? budgetToday : cash,
    cashCents: cash,
    budgetCents: budgetToday,
    by: byBudget ? "budget" : "cash",
    status,
    budgetTotalCents: budget,
    leftCents: left,
    aheadCents: ahead,
    perDayCents: perDay,
    daysLeft,
    plannedTodayCents: plannedToday,
    ...(shares ? { room: shares } : {}),
  };
}

/**
 * Any day's limit with both rules in it, so every screen shows the same number for the same day.
 * Today: today's number. A later day this month: the lower of cash's everyday amount and the budget's
 * pace, plus that day's plans. Past days, later months, or no budgets: cash's amount as it is.
 */
export function paceLimit(st: SpendToday | null | undefined, today: ISODate, date: ISODate, baseCents: number, eventCents: number): number {
  if (st && date === today) return st.cents;
  // Category by category: the day's budget by each category's rhythm, never more than cash allows.
  if (st?.days && date > today && st.days[date] != null) return Math.min(baseCents, st.days[date]!) + eventCents;
  if (!st || st.budgetCents == null || date < today || diffDays(today, date) >= st.daysLeft) return baseCents + eventCents;
  return Math.min(baseCents, Math.floor(st.perDayCents * (st.room?.[date] ?? 1))) + eventCents;
}
