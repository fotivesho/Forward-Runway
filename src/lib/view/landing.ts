import { planCategory } from "./estimate";
/**
 * Everything the public landing page shows, computed by the real engine from the
 * FICTIONAL demo data. No user data is ever involved.
 */
import { paceLimit } from "./spend-today";
import { addDays, diffDays, type ISODate } from "../dates";
import type { Cents } from "../money";
import { demoSnapshot } from "../data/demo";
import type { Snapshot } from "../data/snapshot";
import type { PlannedEvent } from "../engine/advisor";
import { checkAffordability } from "../engine/afford";
import { toEngineInput } from "../data/snapshot";
import { dayOfWeek, formatShort } from "../dates";
import { buildDashboard, type DashboardModel } from "./dashboard";
import { buildBudget, type BudgetPlan } from "./budget";
import { sameAsNoticed } from "./noticed";
import { everydayHabits, insights, type Habit, type Insight } from "./patterns";
import { accuracy, biasByCategory, planResults, type Accuracy, type PlanResult } from "./actuals";
import { exploreData, profileCategory, suggestAmounts, type ExploreData } from "./explore";

export interface LandingStep {
  date: ISODate;
  label: string;
  amountCents: Cents; // signed effect on cash
  balanceAfterCents: Cents;
  kind: string;
}

export interface LandingData {
  today: ISODate;
  snapshot: Snapshot;
  /** What the advisor needs to re-run Today's number with a hypothetical purchase. */
  afford: { events: PlannedEvent[]; calendarIncomplete: boolean; usualByDay?: Record<ISODate, Cents> };
  hero: {
    safeTodayCents: Cents;
    poolCents: Cents;
    daysToPayday: number | null;
    nextPayday: ISODate | null;
    points: Array<{ date: ISODate; cents: Cents }>;
    floorCents: Cents;
    lowest: { date: ISODate; cents: Cents };
    upcoming: Array<{ date: ISODate; label: string; amountCents: Cents }>;
  };
  /** Bank balance today, then every cash item in the next three weeks with the running balance. */
  spokenFor: { startCents: Cents; steps: LandingStep[]; safeTodayCents: Cents };
  events: Array<{ title: string; date: ISODate; estimateCents: Cents; capCents: Cents; recommendation: string; reason: string; duplicateOf: string | null }>;
  weekCaps: Array<{ date: ISODate; capCents: Cents; hasPlan: boolean }>;
  card: { name: string; purchaseDate: ISODate; closingDate: ISODate; dueDate: ISODate } | null;
  wedding: { balanceCents: Cents; targetCents: Cents; pct: number } | null;
  /** The Today tab's snapshot tiles, from the same sample data. */
  overview: Pick<DashboardModel, "cash" | "savings" | "goals" | "cards" | "loans">;
  /** This month's smart budget for the sample person. */
  budget: BudgetPlan;
  /** What the sample person's patterns show. */
  insights: Insight[];
  /** Everyday spending the sample person's habits predict for the next 7 days. */
  habits: Habit[];
  /** The sample person's spending, for the explorer and the estimates on the landing page. */
  explore: ExploreData;
  /** Finished sample plans matched to their real charges, and how close the estimates run. */
  results: PlanResult[];
  accuracy: Accuracy[];
  bias: Record<string, number>;
  /** The next few pay periods and what's free in each. */
  planPeriods: Array<{ start: ISODate; end: ISODate; freeCents: Cents }>;
  /** The story: the calendar as it is, the same plans priced, and one plan that needs a trade-off. */
  story: {
    calendar: Array<{ title: string; date: ISODate }>;
    priced: Array<{ title: string; date: ISODate; cents: Cents; verdict: "yes" | "yes_with_plan" | "not_yet" }>;
    tradeoff: { title: string; date: ISODate; cents: Cents; options: string[] } | null;
  };
  /** "Can I afford it?" for one specific sample plan, answered by the real engine. */
  scenario: {
    ask: string;
    date: ISODate;
    cents: Cents;
    verdict: "yes" | "yes_with_plan" | "not_yet";
    headline: string;
    room: { before: Cents; after: Cents; end: ISODate };
    lowest: { before: Cents; after: Cents; date: ISODate };
    options: string[];
  } | null;
  /** The guided planner, filled in for one sample dinner. */
  planner: {
    period: { start: ISODate; end: ISODate; freeCents: Cents; perDayCents: Cents };
    committed: { bills: Cents; savings: Cents; plans: Cents };
    profile: { avgCents: Cents; lowCents: Cents; highCents: Cents; perWeek: number; busiestDow: number | null } | null;
    suggestions: Array<{ label: string; cents: Cents }>;
  } | null;
}

export function buildLanding(today: ISODate, nowIso: string): LandingData {
  const snapshot = demoSnapshot(today, nowIso);
  const m = buildDashboard(snapshot, today, 30, new Date(nowIso));
  const days = m.forecast.days;

  const steps: LandingStep[] = [];
  let running = m.forecast.startingCashCents;
  const until = addDays(today, 20);
  for (const d of m.forecast90.days) {
    if (d.date > until) break;
    for (const it of d.items) {
      running += it.cashEffectCents;
      steps.push({ date: d.date, label: it.label, amountCents: it.cashEffectCents, balanceAfterCents: running, kind: it.kind });
    }
  }

  const card = m.cards[0];
  const nextStatement = card?.projection?.statements.find((s) => s.isProjected);
  const wedding = m.goals.find((g) => g.goal.kind === "wedding");

  // A specific plan, priced the way smart help would: a weekend away for two, two Saturdays out.
  const scenario = (() => {
    const ctx = { input: toEngineInput(snapshot, today), events: m.planned, calendarIncomplete: m.coverage.incomplete, nextPayday: m.nextPayday, usualByDay: m.usualByDay };
    const date = addDays(today, ((6 - dayOfWeek(today) + 7) % 7 || 7) + 7);
    const tries = [72_000, 95_000, 120_000, 60_000].map((cents) => ({ cents, c: checkAffordability(ctx, { amountCents: cents, date }) }));
    const pick = tries.find((t) => t.c.verdict === "yes_with_plan") ?? tries[0]!;
    const c = pick.c;
    return {
      ask: "A weekend in Asheville for two, " + formatShort(date) + "?",
      date,
      cents: pick.cents,
      verdict: c.verdict,
      headline: c.headline,
      room: { before: c.room.before, after: c.room.after, end: c.room.end },
      // Your usual pace, the same lowest point Plan, Accounts and the afford pop-up show.
      lowest: { before: (c.lowestUsual ?? c.lowest).before.cents, after: (c.lowestUsual ?? c.lowest).after.cents, date: (c.lowestUsual ?? c.lowest).after.date },
      options: [c.action, ...c.alternatives].filter((a) => a.kind !== "none").map((a) => a.title).slice(0, 3),
    };
  })();

  return {
    today,
    snapshot,
    scenario,
    afford: { events: m.planned, calendarIncomplete: m.coverage.incomplete, usualByDay: m.usualByDay },
    overview: { cash: m.cash, savings: m.savings, goals: m.goals, cards: m.cards, loans: m.loans },
    story: (() => {
      const upcoming = m.allEvents.filter((v) => !v.duplicate && v.event.date >= today).sort((a, b) => (a.event.date < b.event.date ? -1 : 1));
      const priced = upcoming.filter((v) => v.plannedCents > 0 && v.check);
      const t = priced.find((v) => v.check!.verdict === "yes_with_plan");
      return {
        calendar: upcoming.slice(0, 5).map((v) => ({ title: v.event.title, date: v.event.date })),
        priced: priced.slice(0, 5).map((v) => ({ title: v.event.title, date: v.event.date, cents: v.plannedCents, verdict: v.check!.verdict })),
        tradeoff: t
          ? { title: t.event.title, date: t.event.date, cents: t.plannedCents, options: [t.check!.action, ...t.check!.alternatives].filter((o) => o.kind !== "none").slice(0, 3).map((o) => o.title.replace(/\.$/, "")) }
          : null,
      };
    })(),
    insights: sameAsNoticed(insights(snapshot, today), snapshot, today).slice(0, 4),
    habits: everydayHabits(snapshot, today, 7).slice(0, 4),
    explore: exploreData(snapshot, today),
    results: planResults(snapshot, today),
    accuracy: accuracy(planResults(snapshot, today)),
    bias: biasByCategory(snapshot, today),
    planPeriods: m.payPeriods.slice(0, 3).map((p) => ({ start: p.start, end: p.end, freeCents: p.freeCents })),
    planner: (() => {
      const period = m.payPeriods[1] ?? m.payPeriods[0];
      if (!period) return null;
      let bills = 0, savings = 0;
      for (const d of m.forecast90.days) {
        if (d.date < period.start || d.date > period.end) continue;
        for (const it of d.items) {
          if (it.kind === "savings_transfer") savings -= it.cashEffectCents;
          else if (["bill", "subscription", "loan_payment", "expense", "card_payment"].includes(it.kind) && it.cashEffectCents < 0) bills -= it.cashEffectCents;
        }
      }
      const plans = m.allEvents.filter((v) => v.event.date >= period.start && v.event.date <= period.end && v.event.decision !== "skip").reduce((a, v) => a + (v.advice?.capCents ?? 0), 0);
      const p = profileCategory(exploreData(snapshot, today), "Dining");
      return {
        period: { start: period.start, end: period.end, freeCents: period.freeCents, perDayCents: period.perDayCents },
        committed: { bills, savings, plans },
        profile: p && { avgCents: p.avgCents, lowCents: p.lowCents, highCents: p.highCents, perWeek: p.perWeek, busiestDow: p.busiestDow },
        suggestions: suggestAmounts(p, "Dining"),
      };
    })(),
    budget: buildBudget(snapshot, today, m.allEvents.map((v) => ({ title: v.event.title, date: v.event.date, cents: v.advice?.capCents ?? 0, category: planCategory(v) }))),
    hero: {
      safeTodayCents: m.spendToday.cents,
      poolCents: m.plan.poolCents,
      daysToPayday: m.nextPayday ? diffDays(today, m.nextPayday) : null,
      nextPayday: m.nextPayday,
      points: days.map((d) => ({ date: d.date, cents: d.closingCents })),
      floorCents: m.forecast.floorCents,
      lowest: m.forecast.lowest,
      upcoming: m.upcoming
        .filter((i) => i.cashEffectCents !== 0)
        .slice(0, 4)
        .map((i) => ({ date: i.date, label: i.label, amountCents: i.cashEffectCents })),
    },
    spokenFor: { startCents: m.forecast.startingCashCents, steps: steps.slice(0, 8), safeTodayCents: m.spendToday.cents },
    events: m.events
      .filter((v) => v.advice)
      .slice(0, 7)
      .map((v) => ({
        title: v.event.title,
        date: v.event.date,
        estimateCents: v.estimate.cents,
        capCents: v.advice?.capCents ?? 0,
        recommendation: v.estimate.needsInput ? "needs_estimate" : (v.advice?.recommendation ?? "proceed"),
        reason: v.advice?.reason ?? "",
        duplicateOf: v.duplicate?.ofTitle ?? null,
      })),
    weekCaps: m.plan.days.slice(0, 7).map((d) => ({ date: d.date, capCents: paceLimit(m.spendToday, today, d.date, d.baseCents, d.eventCents), hasPlan: d.eventIds.length > 0 })),
    card:
      card && nextStatement
        ? { name: card.view.account.name, purchaseDate: today, closingDate: nextStatement.closingDate, dueDate: nextStatement.dueDate }
        : null,
    wedding: wedding ? { balanceCents: wedding.balanceCents, targetCents: wedding.goal.targetCents, pct: wedding.pct } : null,
  };
}
