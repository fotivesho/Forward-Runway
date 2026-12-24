import { aliasesFrom } from "./series";
import { calendarCoverage, type Coverage } from "../calendar/coverage";
import { findDuplicates } from "../calendar/duplicates";
import { estimateEventCost, normalizeTitle, similarity, type CostEstimate, type Correction } from "../calendar/estimate";
import { addDays, addMonths, diffDays, parts, startOfMonth, type ISODate } from "../dates";
import { allocate, type Cents } from "../money";
import {
  buildForecast,
  computeAllowance,
  everydayPaySplit,
  isCash,
  type PaySplit,
  planDailySpending,
  ruleOccurrences,
  spendingByCategory,
  topQuestion,
  type Account,
  type CardProjection,
  type CategoryTotal,
  type DailyPlan,
  type EventAdvice,
  type Forecast,
  type ForecastIssue,
  type ForecastItem,
  type PlannedEvent,
  type RecurringRule,
  type SavingsGoal,
  checkAffordability,
  type AffordCheck,
} from "../engine";
import { toEngineInput, type CalendarEvent, type Snapshot } from "../data/snapshot";
import { dayRoom, dayShape, leanDays, tripLater } from "./day-shape";
import { budgetDayReasons, budgetDays, categoryName, monthRhythms, type BudgetDays } from "./category-days";
import { notSpendingTxn } from "../categories";
import { predict, spendModel } from "./patterns";
import { biasByCategory, learnedCost, planResults } from "./actuals";
import { exploreData } from "./explore";
import { estimatePlan, readTitle, typicalAmount } from "./estimate";
import { budgetMonth, type BudgetMonth } from "./budget-month";
import { planCategory } from "./estimate";
import { spendToday, type SpendToday } from "./spend-today";
import { findRecurring } from "./recurring";

export interface EventView {
  event: CalendarEvent;
  estimate: CostEstimate;
  /** Final number used for planning. */
  plannedCents: Cents;
  duplicate: { ofId: string; ofTitle: string; reason: string } | null;
  advice: EventAdvice | null;
  /** The same answer "Can I afford it?" gives for this plan (null for duplicates and free events). */
  check: AffordCheck | null;
  /** The same answer paid by debit and by your main credit card, to compare (null when there's no card). */
  checkDebit?: AffordCheck | null;
  checkCredit?: AffordCheck | null;
  creditCardId?: string | null;
  sourceName: string;
}

export interface AccountView {
  account: Account;
  valueCents: Cents; // opening value today (assets +, liabilities shown as positive owed via owedCents)
  owedCents: Cents;
  ageDays: number | null;
  stale: boolean;
}

export interface GoalView {
  goal: SavingsGoal;
  balanceCents: Cents;
  projectedCents: Cents;
  pct: number;
  monthlyPlannedCents: Cents;
  monthlyNeededCents: Cents | null;
  onTrack: boolean | null;
}

export interface Question {
  key: string;
  text: string;
  why: string;
  kind: "balance" | "income" | "card" | "event_estimate" | "statement" | "goal" | "other";
  accountId?: string;
  eventId?: string;
  goalId?: string;
}

export interface DashboardModel {
  today: ISODate;
  /** Usual everyday spending by day (Plan's line), for "Can I afford it?" to share Plan's lowest point. */
  usualByDay?: Record<ISODate, Cents>;
  horizon: number;
  forecast: Forecast;
  forecast90: Forecast;
  plan: DailyPlan;
  /** Calendar events as the advisor saw them (for re-running the plan with a hypothetical purchase). */
  planned: PlannedEvent[];
  coverage: Coverage;
  /** Plans in the next 30 days (duplicates are counted once and left out). */
  events: EventView[];
  /** Plans in the whole 90-day forecast, for the calendar. */
  allEvents: EventView[];
  /** Events hidden as likely duplicates of another one. */
  duplicates: EventView[];
  question: Question | null;
  issues: ForecastIssue[];
  cash: { totalCents: Cents; accounts: AccountView[] };
  savings: AccountView[];
  cards: Array<{ view: AccountView; projection: CardProjection | undefined }>;
  loans: AccountView[];
  goals: GoalView[];
  spending: { month: CategoryTotal[]; monthTotal: Cents; period: CategoryTotal[]; periodTotal: Cents; periodStart: ISODate };
  upcoming: ForecastItem[];
  nextPayday: ISODate | null;
  /** Recent plans with a likely charge, for "How did it go?". */
  checkins: import("./actuals").PlanResult[];
  /** The money's run short: limits are needs only until `until`. */
  lean: {
    until: ISODate;
    shortCents: Cents;
    /** The biggest payment before your tightest day: what makes it lean. */
    cause: { label: string; cents: Cents; date: ISODate } | null;
    /** About how much more cash would bring back limits at your usual pace (0 when we can't tell). */
    moveCents: Cents;
    /** Where it could come from (never a protected goal's account), and by when. */
    from: { id: string; name: string } | null;
    moveBy: ISODate;
  } | null;
  leanDates: ISODate[];
  leanReasons: Record<ISODate, string[]>;
  /** Your budgets day by day, category by category (category-days.ts); null without everyday budgets. */
  budgetDays: BudgetDays | null;
  found: import("./recurring").RecurringSuggestion[];
  /**
   * Everyday safe-to-spend for each day of the forecast, before any plan that day: what's left in
   * its pay period after bills, savings and plans, spread over the days. This pay period uses the
   * daily caps (weekday pattern, today's spending); later periods spread their free money evenly.
   */
  baselineByDay: Record<ISODate, Cents>;
  /** Today's number with both rules in it: cash is the ceiling, this month's budget sets the pace. */
  spendToday: SpendToday;
  /** This month's budget (everyday categories with what's spent and planned), for the daily brief. */
  budgetMonth: BudgetMonth;
  /** Each pay period's free everyday money (after bills, savings and plans) and what that is per day. */
  payPeriods: Array<{ start: ISODate; end: ISODate; freeCents: Cents; perDayCents: Cents }>;
}

export function monthlyEquivalent(rule: RecurringRule): Cents {
  switch (rule.schedule.frequency) {
    case "weekly":
      return Math.round((rule.amountCents * 52) / 12);
    case "biweekly":
      return Math.round((rule.amountCents * 26) / 12);
    case "semimonthly":
      return rule.amountCents * 2;
    case "monthly":
      return rule.amountCents;
    case "once":
      return 0;
  }
}

export function categoryAverages(s: Snapshot, today: ISODate): Record<string, Cents> {
  const from = addDays(today, -90);
  const by: Record<string, Cents[]> = {};
  for (const t of s.transactions) {
    if (t.status !== "posted" || t.direction !== "out" || t.flexible === false || !t.category || t.date < from || t.date >= today) continue;
    (by[t.category] ??= []).push(t.amountCents);
  }
  // Typical, not the plain average: one big charge doesn't move a plan's starting estimate.
  return Object.fromEntries(Object.entries(by).filter(([, v]) => v.length >= 3).map(([k, v]) => [k, typicalAmount(v).cents]));
}

export function eventCorrections(s: Snapshot): Correction[] {
  return s.corrections
    .filter((c) => c.kind === "event_estimate")
    .map((c) => ({
      matchKey: c.matchKey,
      estimateCents: (c.value.estimateCents as number | null | undefined) ?? null,
      capCents: (c.value.capCents as number | null | undefined) ?? null,
      notSpending: !!c.value.notSpending,
      category: (c.value.category as string | null | undefined) ?? null,
      ai: !!c.value.ai,
      basis: typeof c.value.basis === "string" ? c.value.basis : null,
    }));
}

/** Build event views (estimates + duplicate detection) for events in [from, to]. */
export function buildEventViews(s: Snapshot, today: ISODate, from: ISODate, to: ISODate): EventView[] {
  const corrections = eventCorrections(s);
  const averages = categoryAverages(s, today);
  const explore = exploreData(s, today);
  const catPrefs = s.corrections.filter((c) => c.kind === "preference" && c.matchKey.startsWith("plan_category:")).map((c) => ({ key: c.matchKey.slice(14), category: String((c.value as { category?: string }).category ?? "") })).filter((c) => c.category);
  const rememberedCategory = (title: string) => {
    const k = normalizeTitle(title);
    let best: { category: string; s: number } | null = null;
    for (const c of catPrefs) {
      const sc = c.key === k ? 1 : similarity(c.key, k);
      if (sc >= 0.6 && (!best || sc > best.s)) best = { category: c.category, s: sc };
    }
    return best?.category ?? null;
  };
  const bias = biasByCategory(s, today);
  // What past plans with the same person or place really cost: learned from your finished plans.
  const finished = planResults(s, today, 180);
  const smartFor = (event: { id: string; title: string; location?: string | null }, category: string | null) => {
    const f = readTitle(event.title, category);
    return f.known ? { f, e: estimatePlan(f, explore, bias[f.category] ?? 1, learnedCost(finished, event.title, event.location, event.id)) } : null;
  };
  const sources = new Map(s.calendarSources.map((c) => [c.id, c.name]));
  const inRange = s.calendarEvents.filter((e) => !e.cancelled && !e.duplicateConfirmed && e.date >= from && e.date <= to);
  const blocked: Array<[string, string]> = [];
  for (const e of inRange) for (const other of e.notDuplicateOf) blocked.push([e.id, other]);
  const dups = new Map(
    findDuplicates(
      inRange.map((e) => ({ id: e.id, title: e.title, date: e.date, sourceId: e.sourceId, userCorrected: e.userCorrected })),
      blocked,
    ).map((m) => [m.id, m]),
  );
  const byId = new Map(inRange.map((e) => [e.id, e]));
  return inRange
    .map((raw) => {
      const event = raw.category ? raw : { ...raw, category: rememberedCategory(raw.title) };
      let estimate: CostEstimate;
      if (event.estimateConfirmed && event.estimateCents != null) {
        estimate = {
          cents: event.estimateCents,
          source: "your_correction",
          category: event.category,
          basis: "You set this amount",
          needsInput: false,
        };
      } else {
        estimate = estimateEventCost(event.title, corrections, averages);
        // From your history or typical amounts: use the smart estimate (the right meal, the people).
        if (estimate.source === "your_history" || estimate.source === "typical" || estimate.source === "unknown") {
          const sm = smartFor(event, estimate.category);
          // A typical amount for this very occasion (a wedding, a flight) beats the typical amount for its whole category.
          if (sm) estimate = { cents: sm.e.basedOn || estimate.source !== "typical" ? sm.e.cents : Math.max(sm.e.cents, estimate.cents), source: sm.e.basedOn ? "your_history" : "typical", category: sm.f.category, basis: sm.e.reasons[0] ?? estimate.basis, needsInput: false, fromPlace: !!sm.e.fromPlace };
        } else if (estimate.source === "smart_guess") {
          // Your own visits to this place, or your past plans with this person or place, beat a guess about it.
          const sm = smartFor(event, estimate.category);
          if (sm && (sm.e.fromPlace || sm.e.fromPlans)) estimate = { cents: sm.e.cents, source: "your_history", category: sm.f.category, basis: sm.e.reasons[0] ?? estimate.basis, needsInput: false, fromPlace: !!sm.e.fromPlace };
        }
      }
      const d = dups.get(event.id);
      return {
        event,
        estimate,
        plannedCents: event.capCents ?? estimate.cents,
        duplicate: d ? { ofId: d.duplicateOf, ofTitle: byId.get(d.duplicateOf)?.title ?? "another event", reason: d.reason } : null,
        advice: null,
        check: null,
        sourceName: event.sourceId ? (sources.get(event.sourceId) ?? "Calendar") : "Added by you",
      };
    })
    .sort((a, b) => (a.event.date < b.event.date ? -1 : a.event.date > b.event.date ? 1 : a.event.title.localeCompare(b.event.title)));
}

export function buildDashboard(s: Snapshot, today: ISODate, horizon: number, now: Date = new Date()): DashboardModel {
  const input = toEngineInput(s, today);
  const forecast90 = buildForecast(input, 90);
  const forecast = horizon === 90 ? forecast90 : buildForecast(input, horizon);
  const coverage = calendarCoverage(s.calendarSources, now);

  const events = buildEventViews(s, today, today, forecast90.endDate);
  const planned: PlannedEvent[] = events.map((v) => ({
    id: v.event.id,
    title: v.event.title,
    date: v.event.date,
    estimateCents: v.estimate.cents,
    estimateConfirmed: v.event.estimateConfirmed,
    userCapCents: v.event.capCents,
    decision: v.event.decision,
    essential: v.event.essential,
    paymentAccountId: v.event.paymentAccountId,
    duplicateOf: v.duplicate?.ofId ?? null,
    needsEstimate: v.estimate.needsInput,
  }));
  const shape = dayShape(s, today, forecast90.endDate);
  const leanMap = leanDays(s, today, forecast90.endDate);
  const leanDates = new Set<ISODate>();
  // Your budgets, day by day: each category's money on the days it really happens (category-days.ts).
  // Cash is still the ceiling: a pay period's free money follows this shape, and never gives a day more.
  const rhythms = monthRhythms(s, today);
  const spentTodayBy: Record<string, Cents> = {};
  for (const t of s.transactions) {
    if (t.date !== today || t.status !== "posted" || t.direction !== "out" || t.flexible === false || t.excluded || notSpendingTxn(t)) continue;
    spentTodayBy[categoryName(t)] = (spentTodayBy[categoryName(t)] ?? 0) + t.amountCents;
  }
  const monthStarts: ISODate[] = [];
  for (let d = startOfMonth(today); d <= forecast90.endDate; d = addMonths(d, 1)) monthStarts.push(d);
  const firstOut = s.transactions.reduce<ISODate | null>((m, t) => (t.direction === "out" && t.status === "posted" && (!m || t.date < m) ? t.date : m), null);
  const knownDays = firstOut ? diffDays(firstOut, today) : 0;
  const byCategory = (plans: Parameters<typeof budgetMonth>[3]): { now: BudgetMonth; days: BudgetDays | null } => {
    const months = monthStarts.map((d) => budgetMonth(s, today, d, plans));
    const now = months[0]!;
    // Under six weeks of spending there's no rhythm to read yet: limits stay on the cash path.
    const has = knownDays >= 42 && now.everyday.categories.some((c) => c.budgetCents > 0);
    // A one-off bought today doesn't come off today's number: cash covers it (budget.ts).
    const spentToday = { ...spentTodayBy };
    for (const c of now.everyday.categories) if (c.oneOffTodayCents) spentToday[c.category] = Math.max(0, (spentToday[c.category] ?? 0) - c.oneOffTodayCents);
    return { now, days: has ? budgetDays(months, rhythms, today, forecast90.endDate, { spentToday, room: dayRoom(s), later: tripLater(s, today) }) : null };
  };
  // A first pass with each plan at what you plan to spend, to shape the cash; the final one follows the advisor below.
  const firstPass = byCategory(events.filter((v) => !v.duplicate).map((v) => ({ id: v.event.id, title: v.event.title, date: v.event.date, cents: v.plannedCents, category: planCategory(v) }))).days;
  const budgetWeights = firstPass ? Object.fromEntries(Object.entries(firstPass.days).map(([d, v]) => [d, d === today ? Math.max(v.cents, firstPass.todayStartCents) : v.cents])) : null;
  const plan = planDailySpending(input, forecast90, planned, { calendarIncomplete: coverage.incomplete, dayWeights: budgetWeights ?? shape?.weights, dayReasons: shape?.reasons });
  const adviceById = new Map(plan.advice.map((a) => [a.eventId, a]));
  for (const v of events) v.advice = adviceById.get(v.event.id) ?? null;
  // A plan on your calendar counts at what you plan to spend, everywhere (the cash forecast already
  // does), not at the advisor's suggested cap: that suggestion still shows as the plan's status.
  // The affordability check below keeps the advisor's own set-aside, so it can still say "tight".
  const suggestedCap = new Map(plan.advice.map((a) => [a.eventId, a.capCents]));
  for (const v of events) {
    if (!v.advice || v.duplicate) continue;
    const d = v.event.decision;
    v.advice.capCents = d === "skip" || d === "postpone" ? 0 : Math.max(v.advice.capCents, v.plannedCents);
  }
  {
    const byDate = new Map<ISODate, { cents: Cents; ids: string[] }>();
    for (const v of events) {
      if (!v.advice || v.duplicate) continue;
      const e = byDate.get(v.event.date) ?? { cents: 0, ids: [] };
      e.cents += v.advice.capCents;
      if (v.advice.capCents > 0) e.ids.push(v.event.id);
      byDate.set(v.event.date, e);
    }
    const extra = plan.days.reduce((t, d) => t + Math.max(0, (byDate.get(d.date)?.cents ?? 0) - d.eventCents), 0);
    const baseTotal = plan.days.reduce((t, d) => t + d.baseCents, 0);
    // What the plans now take comes out of the everyday money, in the same shape.
    const bases = extra > 0 ? allocate(Math.max(0, baseTotal - extra), plan.days.map((d) => Math.max(1, d.baseCents))) : plan.days.map((d) => d.baseCents);
    plan.days.forEach((d, i) => {
      const e = byDate.get(d.date);
      d.baseCents = bases[i]!;
      d.eventCents = e?.cents ?? 0;
      d.eventIds = e?.ids ?? [];
      d.capCents = d.baseCents + d.eventCents;
      d.remainingCents = d.capCents;
    });
  }

  const nextPayday =
    forecast90.days.find((d) => d.date > today && d.items.some((i) => i.kind === "income" && i.cashEffectCents > 0))?.date ?? null;
  // Each plan gets the same answer as "Can I afford it?", with its own cap already set aside.
  // Plan's usual everyday spending by day, so every answer's lowest point is the one Plan shows.
  const usualModel = spendModel(s, today);
  const usualByDay = usualModel ? predict(usualModel, today, forecast90.endDate).byDay : undefined;
  const ctx = { input, events: planned, calendarIncomplete: coverage.incomplete, nextPayday, usualByDay };
  const mainCard = s.accounts.find((a) => a.kind === "credit_card" && !a.archived) ?? null;
  for (const v of events) {
    if (v.duplicate || v.plannedCents <= 0 || v.event.decision === "skip") continue;
    const req = { amountCents: v.plannedCents, date: v.event.date, reservedCents: suggestedCap.get(v.event.id) ?? 0, planId: v.event.id };
    const payCard = s.accounts.find((a) => a.id === v.event.paymentAccountId && a.kind === "credit_card") ?? null;
    v.checkDebit = checkAffordability(ctx, { ...req, paymentAccountId: payCard ? null : v.event.paymentAccountId });
    const card = payCard ?? mainCard;
    v.creditCardId = card?.id ?? null;
    v.checkCredit = card ? checkAffordability(ctx, { ...req, paymentAccountId: card.id }) : null;
    v.check = payCard ? v.checkCredit : v.checkDebit;
  }

  const accounts = s.accounts.filter((a) => !a.archived);
  const bankLinked = new Set(accounts.filter((a) => a.bankConnectionId).map((a) => a.id));
  const view = (a: Account): AccountView => {
    const ageDays = a.balanceAsOf ? diffDays(a.balanceAsOf, today) : null;
    const value = forecast90.openingByAccount[a.id] ?? 0;
    const limit = a.kind === "credit_card" ? Math.max(s.settings.staleAfterDays, 7) : a.kind === "savings" || a.kind === "loan" ? 30 : s.settings.staleAfterDays;
    return {
      account: a,
      valueCents: value,
      owedCents: a.kind === "credit_card" || a.kind === "loan" ? -value : 0,
      ageDays,
      stale: a.balanceCents == null || ageDays == null || ageDays > limit,
    };
  };
  const cashAccounts = accounts.filter(isCash).map(view);
  const goalAccounts = new Set(s.goals.map((g) => g.accountId).filter(Boolean));
  // Savings not already shown under a goal.
  const savings = accounts
    .filter((a) => !isCash(a) && (a.kind === "savings" || a.kind === "checking" || a.kind === "cash") && !goalAccounts.has(a.id))
    .map(view);
  const cards = accounts
    .filter((a) => a.kind === "credit_card")
    .map((a) => ({ view: view(a), projection: forecast90.cards.find((c) => c.accountId === a.id) }));
  const loans = accounts.filter((a) => a.kind === "loan").map(view);

  const goals: GoalView[] = s.goals.map((g) => {
    const balance = g.accountId ? (forecast90.openingByAccount[g.accountId] ?? 0) : 0;
    const projected = g.accountId ? (forecast90.closingByAccount[g.accountId] ?? 0) : 0;
    const ruleMonthly = s.rules
      .filter((r) => r.active !== false && g.accountId && r.toAccountId === g.accountId)
      .reduce((t, r) => t + monthlyEquivalent(r), 0);
    const monthlyPlanned = ruleMonthly || (g.monthlyContributionCents ?? 0);
    let needed: Cents | null = null;
    if (g.targetDate && g.targetDate > today) {
      const months = Math.max(1, (parts(g.targetDate).y - parts(today).y) * 12 + (parts(g.targetDate).m - parts(today).m));
      needed = Math.max(0, Math.ceil((g.targetCents - balance) / months));
    }
    return {
      goal: g,
      balanceCents: balance,
      projectedCents: projected,
      pct: g.targetCents > 0 ? Math.min(100, Math.round((balance / g.targetCents) * 100)) : 0,
      monthlyPlannedCents: monthlyPlanned,
      monthlyNeededCents: needed,
      onTrack: needed == null ? null : monthlyPlanned >= needed,
    };
  });

  // The current pay period started at the last payday, which may be before today.
  const lastPayday = lastIncomeDate(s, today);
  const spendFrom = lastPayday ?? addDays(today, -13);
  const month = spendingByCategory(input, startOfMonth(today), today);
  const period = spendingByCategory(input, spendFrom, today);

  const upcomingEnd = addDays(today, 13);
  const upcoming = forecast90.days
    .filter((d) => d.date <= upcomingEnd)
    .flatMap((d) => [...d.items, ...d.nonCashItems]);

  const baselineByDay: Record<ISODate, Cents> = {};
  const payPeriods: DashboardModel["payPeriods"] = [];
  const pct = coverage.incomplete ? Math.min(50, Math.max(0, s.settings.unseenPlansBufferPct)) : 0;
  const capOf = new Map(plan.advice.map((a) => [a.eventId, a.capCents]));
  // A plan in a later pay period is saved up for across the pay periods up to it (by their days), so one
  // big plan doesn't leave its own pay period at needs only while the ones before it run loose.
  const fut = plan.allowance.periods.slice(1);
  const spread = fut.map(() => 0);
  for (const e of planned) {
    if (e.duplicateOf) continue;
    const k = fut.findIndex((p) => e.date >= p.start && e.date <= p.end);
    const cap = capOf.get(e.id) ?? 0;
    if (k < 0 || cap <= 0) continue;
    const total = fut.slice(0, k + 1).reduce((t, p) => t + p.days, 0);
    let given = 0;
    for (let j = 0; j < k; j++) {
      const part = Math.floor((cap * fut[j]!.days) / Math.max(1, total));
      spread[j]! += part;
      given += part;
    }
    spread[k]! += cap - given;
  }
  // Then one steady level across the pay periods ahead (by days), so a payday never cuts the daily limit
  // while a later paycheck runs loose. The horizon's cut-short last stretch stays out of it (it's capped below).
  const shortLast = fut.length > 1 && fut[fut.length - 1]!.days < fut[fut.length - 2]!.days;
  const evenN = shortLast ? fut.length - 1 : fut.length;
  const poolOf = (j: number) => Math.max(0, fut[j]!.budgetCents - Math.round((fut[j]!.budgetCents * pct) / 100) - spread[j]!);
  let evenPool = 0;
  let evenDays = 0;
  for (let j = 0; j < evenN; j++) { evenPool += poolOf(j); evenDays += fut[j]!.days; }
  const evened = fut.map((p, j) => (j < evenN ? Math.floor((evenPool * p.days) / Math.max(1, evenDays)) : poolOf(j)));
  // Only when cash allows it: at the end of each pay period, checking (after bills, this pay period's limits
  // and everyday money so far) stays at or above your minimum. Otherwise each pay period keeps its own.
  const closeOn = (d: ISODate) => [...forecast90.days].reverse().find((x) => x.date <= d)?.closingCents ?? forecast90.startingCashCents;
  const nowLeft = plan.days.reduce((t, d) => t + d.baseCents + d.eventCents, 0);
  let spentSoFar = nowLeft;
  let fits = true;
  for (let j = 0; j < evenN; j++) {
    spentSoFar += evened[j]!;
    if (closeOn(fut[j]!.end) - spentSoFar < forecast90.floorCents) { fits = false; break; }
  }
  const evenFree = fits ? evened : fut.map((_, j) => poolOf(j));
  plan.allowance.periods.forEach((p, i) => {
    if (i === 0) return;
    const pool = evenFree[i - 1]!;
    const reserved = 0;
    // The forecast's last stretch (cut short by the horizon) gets no more a day than the pay period
    // before it, so the last days shown don't read $399.
    const prev = payPeriods[payPeriods.length - 1];
    const cutShort = i === plan.allowance.periods.length - 1 && prev && p.days < diffDays(prev.start, prev.end) + 1;
    const free = Math.min(Math.max(0, pool - reserved), cutShort ? prev.perDayCents * p.days : Infinity);
    const perDay = Math.floor(free / Math.max(1, p.days));
    payPeriods.push({ start: p.start, end: p.end, freeCents: free, perDayCents: perDay });
    // Shaped by your weekday rhythm too (weekends where you really spend), and lean when nothing's free.
    const ds: ISODate[] = [];
    for (let d = p.start; d <= p.end && d <= forecast90.endDate; d = addDays(d, 1)) ds.push(d);
    const lean = free < 100 * ds.length;
    // By your budgets' days when you have budgets (each category on the days it happens); otherwise even.
    const bw = ds.map((d) => budgetWeights?.[d] ?? 0);
    const w = bw.some((x) => x > 0) ? bw.map((x) => Math.max(0.1, x)) : ds.map(() => 1);
    const tw = w.reduce((a, b) => a + b, 0) || 1;
    // Lean: your usual needs for the stretch, spread evenly, so no day reads $0 beside a $69 one.
    const leanEach = Math.floor(ds.reduce((t, d) => t + (leanMap[d]?.cents ?? 0), 0) / Math.max(1, ds.length));
    ds.forEach((d, k) => {
      baselineByDay[d] = lean ? leanEach : Math.floor((free * w[k]!) / tw);
      if (lean) leanDates.add(d);
    });
  });
  // This pay period with nothing free (under $1 a day): lean days, needs only, instead of $0.
  const curFree = plan.days.reduce((t, d) => t + d.baseCents, 0);
  if (plan.days.length && curFree < 100 * plan.days.length) {
    const leanEach = Math.floor(plan.days.reduce((t, d) => t + (leanMap[d.date]?.cents ?? 0), 0) / plan.days.length);
    for (const d of plan.days) {
      const l = leanMap[d.date];
      const spent = d.date === today ? d.spentCents : 0;
      d.baseCents = Math.max(0, leanEach - spent);
      d.capCents = d.baseCents + d.eventCents;
      d.remainingCents = d.capCents;
      d.reasons = l?.reasons;
      d.lean = true;
      leanDates.add(d.date);
    }
  }
  for (const d of plan.days) baselineByDay[d.date] = d.baseCents;
  if (plan.days.length) {
    payPeriods.unshift({
      start: plan.days[0]!.date,
      end: plan.days[plan.days.length - 1]!.date,
      freeCents: plan.days.reduce((t, d) => t + d.baseCents, 0),
      perDayCents: plan.days[plan.days.length - 1]!.baseCents,
    });
  }

  const monthPlans = events.filter((v) => !v.duplicate).map((v) => ({ id: v.event.id, title: v.event.title, date: v.event.date, cents: v.advice?.capCents ?? 0, category: planCategory(v) }));
  const final = byCategory(monthPlans);
  const budgetNow = final.now;
  const st = spendToday(budgetNow, today, plan.todayCap.capCents, leanDates.has(today) || plan.allowance.status === "shortfall", plan.todayCap.spentCents, dayRoom(s), final.days);
  // Each day's limit in words: what each category gives it, and why (lean days keep their needs-only lines).
  const dayWhy: Record<ISODate, string[]> = {};
  if (final.days) {
    for (const [d, v] of Object.entries(final.days.days)) {
      if (leanDates.has(d as ISODate) || !v.parts.length) continue;
      const limit = d === today ? Math.max(0, st.cents - st.plannedTodayCents) : baselineByDay[d as ISODate];
      const why = budgetDayReasons(v, limit);
      if (why.length) dayWhy[d as ISODate] = why;
    }
    for (const d of plan.days) if (!d.lean && dayWhy[d.date]) d.reasons = dayWhy[d.date];
  }

  return {
    today,
    usualByDay,
    horizon,
    forecast,
    forecast90,
    plan,
    planned,
    spendToday: st,
    budgetMonth: budgetNow,
    coverage,
    events: events.filter((v) => !v.duplicate && v.event.date <= addDays(today, 30)),
    allEvents: events.filter((v) => !v.duplicate),
    duplicates: events.filter((v) => v.duplicate),
    // A connected bank answers balance and statement questions itself: never ask about those accounts.
    question: pickQuestion(
      forecast90.issues.filter(
        (i) => !(i.accountId && bankLinked.has(i.accountId) && ["missing_balance", "stale_balance", "card_stale_balance", "card_no_statement", "card_missing_dates"].includes(i.code)),
      ),
      events,
      today,
    ),
    issues: forecast90.issues,
    cash: { totalCents: forecast90.startingCashCents, accounts: cashAccounts },
    savings,
    cards,
    loans,
    goals,
    spending: {
      month,
      monthTotal: month.reduce((t, c) => t + c.cents, 0),
      period,
      periodTotal: period.reduce((t, c) => t + c.cents, 0),
      periodStart: spendFrom,
    },
    upcoming,
    nextPayday,
    // Plans from the last ten days with a charge we think was theirs, waiting for a yes or no.
    // Lean mode: from today until the first day that isn't short.
    lean: leanDates.has(today) ? leanWhy(s, today, forecast90, plan.allowance.shortfallCents, forecast90.days.find((d) => d.date > today && !leanDates.has(d.date))?.date ?? forecast90.endDate, plan.allowance.bindDate, everydayPaySplit(input)) : null,
    leanDates: [...leanDates],
    leanReasons: { ...dayWhy, ...Object.fromEntries([...leanDates].map((d) => [d, leanMap[d]?.reasons ?? []])) },
    budgetDays: final.days,
    checkins: planResults(s, today, 10).filter((r) => r.actual && !r.confirmed).slice(0, 3),
    // Just connected a bank: what repeats in its history, to review once.
    found:
      s.accounts.some((a) => a.balanceSource === "bank") && !s.corrections.some((c) => c.kind === "preference" && c.matchKey === "setup:repeats_reviewed")
        ? findRecurring(s.transactions, s.rules, today, new Set(s.corrections.filter((c) => c.kind === "preference" && c.matchKey.startsWith("recurring_dismissed:")).map((c) => c.matchKey.slice(20))), aliasesFrom(s.corrections)).slice(0, 12)
        : [],
    baselineByDay,
    payPeriods,
  };
}

/**
 * Why it's lean, in plain words: the biggest payment up to your tightest day, and about how much
 * more cash would let every day until then run at your usual pace with your minimum intact.
 */
function leanWhy(s: Snapshot, today: ISODate, f: ReturnType<typeof buildForecast>, shortCents: Cents, until: ISODate, bindDate: ISODate, split: PaySplit): NonNullable<DashboardModel["lean"]> {
  const days = f.days;
  // The bill today's limit has to leave room for (with card spending paid on its bill's due date).
  const low = Math.max(0, days.findIndex((d) => d.date === bindDate));
  const big = days
    .slice(0, low + 1)
    .flatMap((d) => d.items.filter((it) => it.cashEffectCents < 0))
    .sort((a, b) => a.cashEffectCents - b.cashEffectCents)[0];
  const named = big && -big.cashEffectCents >= 5_000 ? big : null;
  const moveBy = named && named.date > today ? addDays(named.date, -1) : today;
  // The smallest move (in $50s) by that day that brings this pay period back to your usual pace.
  const pace = spendModel(s, today)?.perDayCents ?? 0;
  const rateWith = (x: number) =>
    computeAllowance({ ...f, days: days.map((d) => (d.date >= moveBy ? { ...d, closingCents: d.closingCents + x } : d)) }, split).current.dailyRateCents;
  let moveCents = 0;
  if (pace > 0 && rateWith(0) < pace) {
    let lo = 0;
    let hi = 1;
    while (hi < 4_000 && rateWith(hi * 5_000) < pace) hi *= 2;
    while (hi - lo > 1) {
      const mid = Math.floor((lo + hi) / 2);
      if (rateWith(mid * 5_000) >= pace) hi = mid;
      else lo = mid;
    }
    moveCents = rateWith(hi * 5_000) >= pace ? hi * 5_000 : 0;
  }
  const protectedIds = new Set(s.goals.filter((g) => g.protected).map((g) => g.accountId));
  const from = s.accounts
    .filter((a) => a.kind === "savings" && !a.archived && !protectedIds.has(a.id) && (a.balanceCents ?? 0) > 0)
    .sort((a, b) => (b.balanceCents ?? 0) - (a.balanceCents ?? 0))[0];
  return {
    until,
    shortCents,
    // Only a payment worth naming (a $12 lunch on a tight day isn't the reason).
    cause: named ? { label: named.label, cents: -named.cashEffectCents, date: named.date } : null,
    moveCents,
    from: from ? { id: from.id, name: from.name } : null,
    moveBy,
  };
}

function lastIncomeDate(s: Snapshot, today: ISODate): ISODate | null {
  // Latest scheduled or logged income in the last 35 days (the start of this pay period).
  const from = addDays(today, -35);
  const cashIds = new Set(s.accounts.filter(isCash).map((a) => a.id));
  let latest: ISODate | null = null;
  for (const r of s.rules) {
    if (r.kind !== "income" || !cashIds.has(r.accountId)) continue;
    for (const o of ruleOccurrences(r, s.overrides, from, today)) if (!latest || o.date > latest) latest = o.date;
  }
  for (const t of s.transactions) {
    if (t.direction === "in" && cashIds.has(t.accountId) && t.date >= from && t.date <= today && (!latest || t.date > latest)) latest = t.date;
  }
  return latest;
}

/** One focused question: the most important missing input. */
export function pickQuestion(issues: ForecastIssue[], events: EventView[], today: ISODate): Question | null {
  const top = topQuestion(issues);
  if (top && (top.severity === "critical" || top.makesIncomplete)) {
    return {
      key: `${top.code}:${top.accountId ?? top.goalId ?? ""}`,
      text: top.question!,
      why: top.message,
      kind:
        top.code === "missing_balance" || top.code === "stale_balance" || top.code === "card_stale_balance" || top.code === "no_cash_account"
          ? "balance"
          : top.code === "no_income"
            ? "income"
            : top.code === "card_missing_dates"
              ? "card"
              : top.code === "card_no_statement"
                ? "statement"
                : "other",
      accountId: top.accountId,
      goalId: top.goalId,
    };
  }
  const unknown = events.find((v) => v.estimate.needsInput && !v.duplicate && v.event.date <= addDays(today, 14) && v.event.capCents == null);
  if (unknown) {
    return {
      key: `event:${unknown.event.id}`,
      text: `About how much do you expect to spend at "${unknown.event.title}"?`,
      why: "There's no basis for an estimate yet, so it isn't in your daily limits. Your answer is remembered for similar events.",
      kind: "event_estimate",
      eventId: unknown.event.id,
    };
  }
  if (top) {
    return {
      key: `${top.code}:${top.accountId ?? top.goalId ?? ""}`,
      text: top.question!,
      why: top.message,
      kind: top.code === "card_no_statement" ? "statement" : top.code === "goal_no_account" ? "goal" : "other",
      accountId: top.accountId,
      goalId: top.goalId,
    };
  }
  return null;
}

/**
 * Today's daily limits, as far ahead as the forecast goes: this pay period's are firm; after payday
 * they're a first look (estimate) from the same engine: what that period frees up, shaped by your
 * habits (or lean, with needs only), plus any plan's set-aside that day.
 */
export function capDays(m: Pick<DashboardModel, "plan" | "forecast90" | "baselineByDay" | "allEvents" | "leanReasons" | "leanDates">, today: ISODate) {
  const firm = m.plan.days;
  const lastFirm = firm[firm.length - 1]?.date ?? today;
  const later = m.forecast90.days
    .filter((d) => d.date > lastFirm && m.baselineByDay[d.date] != null)
    .map((d) => {
      const plans = m.allEvents.filter((v) => v.event.date === d.date && (v.advice?.capCents ?? 0) > 0);
      const eventCents = plans.reduce((t, v) => t + (v.advice?.capCents ?? 0), 0);
      const base = m.baselineByDay[d.date]!;
      return { date: d.date, baseCents: base, eventCents, capCents: base + eventCents, spentCents: 0, remainingCents: base + eventCents, eventIds: plans.map((v) => v.event.id), reasons: m.leanReasons[d.date], lean: m.leanDates.includes(d.date), estimate: true };
    });
  const days: Array<(typeof firm)[number] & { estimate?: boolean }> = [...firm, ...later];
  return days;
}

