import { DigestView, NoticedView } from "@/components/noticed-view";
import { checkInText, forecastGrade, weekCheck } from "@/lib/view/patterns";
import { planResults } from "@/lib/view/actuals";
import { FixedCostsCard } from "@/components/views/spend";
import { WeekdayView } from "@/components/weekday-view";
import { digest, noticed } from "@/lib/view/noticed";
import { TxnDrillProvider } from "@/components/txn-drill";
import { CashFlowCard } from "@/components/spend-insights";
import { flowCards } from "@/lib/view/flow-cards";
import { BudgetView } from "@/components/budget-view";
import { MoneyTabs } from "@/components/money-tabs";
import { ReportsView, UsualProvider } from "@/components/reports-view";
import { PageHeader } from "@/components/ui";
import type { ViewProps } from "./types";
import { buildDashboard } from "@/lib/view/dashboard";
import { categoryItems, groupOf, spendingReport } from "@/lib/view/budget";
import { PatternsView } from "@/components/patterns-view";
import { lifeSummary } from "@/lib/view/life";
import { exploreData } from "@/lib/view/explore";
import { aiState, savedAnswer, savedMonthStory } from "@/lib/ai/state";
import { CategoryFixReview, OneOffReview, SmartInsightsLoader, SmartInvite, SmartMonth, SmartNoteLoader, SmartTrends } from "@/components/smart-help";
import { applyBudgetNotes, budgetInputs, budgetNotesKey } from "@/lib/ai/notes";
import { applySmartInsights, insightsCacheKey } from "@/lib/ai/insights";
import type { SavedBudgetNotes, SavedInsights, SavedTrends } from "@/app/app/ai-actions";
import { applyTrends, trendFacts, trendsKey } from "@/lib/ai/trends";
import { profileFor } from "@/lib/view/profile";
import { BestMove, Every100, MonthPulse, ProfileHero, RunwayCard } from "@/components/money-profile";
import { activityMonth, plannedCharges, whyMoved } from "@/lib/view/activity";
import { confirmedOneOffs } from "@/lib/view/one-offs";
import { categorySuggestions, oneOffSuggestions } from "@/app/app/ai-actions";

export function PatternsPage({ snapshot, today, nowIso, demo = false }: ViewProps) {
  const m = buildDashboard(snapshot, today, 30, new Date(nowIso));
  const { model: _model, ...life } = lifeSummary(snapshot, today, m);
  return (
    <>
      <PageHeader title="Money" subtitle="Habits we noticed in your spending, and what your everyday life will likely cost in the weeks ahead. Nothing here is a judgment: it just helps the numbers match real life." />
      <MoneyTabs base={demo ? "/demo" : "/app"} />
      <PatternsView {...life} explore={exploreData(snapshot, today)} />
    </>
  );
}

export async function BudgetPage({ snapshot, today, nowIso, demo = false }: ViewProps) {
  const { plan, history } = budgetInputs(snapshot, today, new Date(nowIso));
  // Smart help's words on the budget, and categories your bank got wrong (only when it's on).
  const ai = aiState(snapshot, demo).on;
  const saved = ai ? await savedAnswer<SavedBudgetNotes>(budgetNotesKey(plan)) : null;
  const smart = saved ? applyBudgetNotes(saved.smart, saved.source, plan) : undefined;
  const fixes = ai ? (await categorySuggestions())?.fixes ?? null : null;
  return (
    <>
      <PageHeader title="Money" subtitle="This month's budget: where your income goes. Needs (rent, groceries), wants (eating out, shopping) and savings. Tap a category to see its spending or set your own amount." />
      <MoneyTabs base={demo ? "/demo" : "/app"} />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
        <TxnDrillProvider txns={snapshot.transactions} accounts={snapshot.accounts} today={today}><BudgetView plan={plan} demo={demo} history={history} items={categoryItems(snapshot, today, history[0]!.month)} smart={smart} /></TxnDrillProvider>
        {ai && <CategoryFixReview smart initial={fixes} />}
      </div>
      {ai && !saved && plan.categories.length > 0 && <SmartNoteLoader kind="budget" />}
    </>
  );
}

export function ReportsPage({ snapshot, today, nowIso, demo = false }: ViewProps) {
  const byMonth = spendingReport(snapshot, today, 12, "month");
  const byPeriod = spendingReport(snapshot, today, 12, "period");
  const names = new Set([...byMonth, ...byPeriod].flatMap((m) => Object.keys(m.categories)));
  const from = [byMonth[0]?.month, byPeriod[0]?.month].filter(Boolean).sort()[0] ?? today;
  return (
    <>
      <PageHeader title="Money" subtitle="Where your money went, month by month or paycheck by paycheck, and money in versus out. Tap a group or category to focus on it." />
      <MoneyTabs base={demo ? "/demo" : "/app"} />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
        <TxnDrillProvider txns={snapshot.transactions} accounts={snapshot.accounts} today={today}>
          <ReportsView
            byMonth={byMonth}
            byPeriod={byPeriod}
            groupOf={Object.fromEntries([...names].map((c) => [c, groupOf(c, snapshot)]))}
            items={categoryItems(snapshot, today, from)}
          />
        </TxnDrillProvider>
        <CashFlowCard data={flowCards(snapshot, today, buildDashboard(snapshot, today, 30, new Date(nowIso)))} />
      </div>
    </>
  );
}

/** Trends: how your spending is changing (by month or pay period), your habits, and money in versus out. */
export async function TrendsPage({ snapshot, today, nowIso, demo = false }: ViewProps) {
  const ai = aiState(snapshot, demo);
  const story = ai.on ? await savedMonthStory(today) : null;
  const spotted = ai.on ? await oneOffSuggestions() : null;
  const kept = confirmedOneOffs(snapshot);
  const found = noticed(snapshot, today);
  const smartSaved = ai.on ? await savedAnswer<SavedInsights>(insightsCacheKey(today, found)) : null;
  const grade = forecastGrade(snapshot, today);
  const week = grade ? weekCheck(snapshot, grade, planResults(snapshot, today, 14)) : null;
  const checkIn = grade && week ? { from: grade.from, to: grade.to, expectedCents: grade.expectedCents, actualCents: grade.actualCents, days: week.days, missDate: week.miss?.date ?? null, text: checkInText(grade, week) } : null;
  const shown = applySmartInsights(found, smartSaved?.smart ?? null, smartSaved?.source ?? "");
  // Your trends, read: once a month, from six months of the engine's numbers.
  const trendSource = ai.on ? trendFacts(snapshot, today) : null;
  const trendSaved = trendSource ? await savedAnswer<SavedTrends>(trendsKey(trendSource, today)) : null;
  const trends = trendSaved ? applyTrends(trendSaved.smart, trendSaved.source) : null;
  const byMonth = spendingReport(snapshot, today, 12, "month");
  const byPeriod = spendingReport(snapshot, today, 12, "period");
  const names = new Set([...byMonth, ...byPeriod].flatMap((x) => Object.keys(x.categories)));
  const from = [byMonth[0]?.month, byPeriod[0]?.month].filter(Boolean).sort()[0] ?? today;
  const dash = buildDashboard(snapshot, today, 30, new Date(nowIso));
  const profile = profileFor(snapshot, today, dash.budgetMonth);
  // One-offs aside, by the same amounts as Today and Budget.
  const pulse = activityMonth(snapshot.transactions, today, snapshot.rules, Object.fromEntries((dash.budgetMonth?.everyday.categories ?? []).filter((c) => (c.oneOffCents ?? 0) > 0).map((c) => [c.category, c.oneOffCents!])));
  // Why each category moved: plans, big buys, or the everyday habit (plans back far enough to cover the usual months).
  const why = whyMoved(snapshot.transactions, today, snapshot.rules, pulse.moved, plannedCharges(planResults(snapshot, today, 125)));
  return (
    <>
      <PageHeader title="Money" subtitle="How this month compares, your habits, and how they're changing." />
      <MoneyTabs base={demo ? "/demo" : "/app"} />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
        <TxnDrillProvider txns={snapshot.transactions} accounts={snapshot.accounts} today={today}>
          <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
            <MonthPulse m={pulse} why={why} />
            {/* This week first: a few cards worth knowing, ending on "You're caught up". Everything below stays as it was. */}
            <DigestView items={digest(shown, 3)} base={demo ? "/demo" : "/app"} smart={ai.on} checkIn={checkIn}
              story={story && Number(today.slice(8, 10)) <= 7 ? <><p className="font-semibold">{story.headline}</p><p className="mt-1 text-muted">{story.story}</p></> : undefined} />
            <UsualProvider usual={Object.fromEntries(pulse.usual.filter((u) => u.usualCents > 0).map((u) => [u.category, u.usualCents]))}><NoticedView list items={shown} base={demo ? "/demo" : "/app"} smart={ai.on} /></UsualProvider>
            {ai.on && !smartSaved && found.length > 0 && <SmartInsightsLoader />}
          </div>
          {/* Five things up front; the rest of your patterns stay, one tap away. */}
          {profile.move && <div className="mt-6"><BestMove move={profile.move} note={trends?.move} month={today.slice(0, 7)} smart={ai.on} /></div>}
          <details className="group mt-6">
            <summary className="press panel flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 [&::-webkit-details-marker]:hidden">
              <span>
                <span id="patterns-title" className="block text-[17px] font-semibold leading-tight text-ink">More insights</span>
                <span className="block text-[13px] text-muted">Categories, profile, runway and more</span>
              </span>
              <svg aria-hidden viewBox="0 0 12 12" className="h-4 w-4 shrink-0 text-muted transition-transform group-open:rotate-180" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M2.5 4.5 6 8l3.5-3.5" /></svg>
            </summary>
          <section aria-labelledby="patterns-title" className="mt-4">
            <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
              <ReportsView chart={false} today={today} byMonth={byMonth} byPeriod={byPeriod} groupOf={Object.fromEntries([...names].map((c) => [c, groupOf(c, snapshot)]))} items={categoryItems(snapshot, today, from)} usual={pulse.usual} />
              <ProfileHero p={profile} name={trends?.profile} summary={trends?.summary} smart={ai.on} />
              {trendSource && !trendSaved && <SmartNoteLoader kind="trends" />}
              {(profile.every100 || profile.runway) && (
                <div className="grid grid-cols-[minmax(0,1fr)] gap-6 md:grid-cols-2">
                  {profile.every100 && <Every100 parts={profile.every100} />}
                  {profile.runway && <RunwayCard runway={profile.runway} />}
                </div>
              )}
              {trends && (trends.observations.length > 0 || trends.suggestions.length > 0) && <SmartTrends read={trends} patterns />}
              {ai.on ? <SmartMonth initial={story} /> : ai.configured ? <SmartInvite base="/app" /> : null}
              <OneOffReview smart={ai.on} initial={spotted?.groups ?? null} confirmed={kept} demo={demo} />
              <WeekdayView txns={snapshot.transactions} today={today} base={demo ? "/demo" : "/app"} />
              <FixedCostsCard snapshot={snapshot} today={today} />
            </div>
          </section>
          </details>
        </TxnDrillProvider>
      </div>
    </>
  );
}
