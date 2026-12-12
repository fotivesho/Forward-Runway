import { NoticedView } from "@/components/noticed-view";
import { FixedCostsCard } from "@/components/views/spend";
import { WeekdayView } from "@/components/weekday-view";
import { noticed } from "@/lib/view/noticed";
import { TxnDrillProvider } from "@/components/txn-drill";
import { CashFlowCard } from "@/components/spend-insights";
import { cashFlow, monthBuckets, payPeriodBuckets } from "@/lib/view/spend";
import { BudgetView } from "@/components/budget-view";
import { MoneyTabs } from "@/components/money-tabs";
import { ReportsView } from "@/components/reports-view";
import { PageHeader } from "@/components/ui";
import type { ViewProps } from "./types";
import { buildDashboard } from "@/lib/view/dashboard";
import { categoryItems, groupOf, spendingReport } from "@/lib/view/budget";
import { PatternsView } from "@/components/patterns-view";
import { lifeSummary } from "@/lib/view/life";
import { exploreData } from "@/lib/view/explore";
import { aiState, savedAnswer, savedMonthStory } from "@/lib/ai/state";
import { AskMoney, CategoryFixReview, OneOffReview, SmartInsightsLoader, SmartInvite, SmartMonth, SmartNoteLoader, SmartTrends } from "@/components/smart-help";
import { applyBudgetNotes, budgetInputs, budgetNotesKey } from "@/lib/ai/notes";
import { applySmartInsights, insightsCacheKey } from "@/lib/ai/insights";
import type { SavedBudgetNotes, SavedInsights, SavedTrends } from "@/app/app/ai-actions";
import { applyTrends, trendFacts, trendsKey } from "@/lib/ai/trends";
import { profileFor } from "@/lib/view/profile";
import { BestMove, Every100, ProfileHero, RunwayCard } from "@/components/money-profile";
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

export function ReportsPage({ snapshot, today, demo = false }: ViewProps) {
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
        {(() => {
          const periods = payPeriodBuckets(snapshot, today);
          return <CashFlowCard months={cashFlow(snapshot, today, monthBuckets(today))} periods={periods ? cashFlow(snapshot, today, periods) : null} />;
        })()}
      </div>
    </>
  );
}

/** Trends: how your spending is changing (by month or pay period), your habits, and money in versus out. */
export async function TrendsPage({ snapshot, today, demo = false }: ViewProps) {
  const ai = aiState(snapshot, demo);
  const story = ai.on ? await savedMonthStory(today) : null;
  const spotted = ai.on ? await oneOffSuggestions() : null;
  const kept = confirmedOneOffs(snapshot);
  const found = noticed(snapshot, today);
  const smartSaved = ai.on ? await savedAnswer<SavedInsights>(insightsCacheKey(today, found)) : null;
  const shown = applySmartInsights(found, smartSaved?.smart ?? null, smartSaved?.source ?? "");
  // Your trends, read: once a month, from six months of the engine's numbers.
  const trendSource = ai.on ? trendFacts(snapshot, today) : null;
  const trendSaved = trendSource ? await savedAnswer<SavedTrends>(trendsKey(trendSource, today)) : null;
  const trends = trendSaved ? applyTrends(trendSaved.smart, trendSaved.source) : null;
  const byMonth = spendingReport(snapshot, today, 12, "month");
  const byPeriod = spendingReport(snapshot, today, 12, "period");
  const names = new Set([...byMonth, ...byPeriod].flatMap((x) => Object.keys(x.categories)));
  const from = [byMonth[0]?.month, byPeriod[0]?.month].filter(Boolean).sort()[0] ?? today;
  const periods = payPeriodBuckets(snapshot, today);
  const profile = profileFor(snapshot, today);
  return (
    <>
      <PageHeader title="Money" subtitle="Who you are with money, the habits behind it, and how it's changing. Tap any bar or category to drill in." />
      <MoneyTabs base={demo ? "/demo" : "/app"} />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
        <TxnDrillProvider txns={snapshot.transactions} accounts={snapshot.accounts} today={today}>
          <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
            <ProfileHero p={profile} name={trends?.profile} summary={trends?.summary} smart={ai.on} />
            {trendSource && !trendSaved && <SmartNoteLoader kind="trends" />}
            {profile.move && <BestMove move={profile.move} note={trends?.move} month={today.slice(0, 7)} smart={ai.on} />}
            {(profile.every100 || profile.runway) && (
              <div className="grid grid-cols-[minmax(0,1fr)] gap-6 md:grid-cols-2">
                {profile.every100 && <Every100 parts={profile.every100} />}
                {profile.runway && <RunwayCard runway={profile.runway} />}
              </div>
            )}
            {trends && (trends.observations.length > 0 || trends.suggestions.length > 0) && <SmartTrends read={trends} patterns />}
            {ai.on && <AskMoney starters={["What kind of spender am I?", "Why do my weekends cost more?", "What's one easy thing I could change?"]} />}
            {ai.on ? <SmartMonth initial={story} /> : ai.configured ? <SmartInvite base="/app" /> : null}
            <NoticedView items={shown} base={demo ? "/demo" : "/app"} smart={ai.on} />
            {ai.on && !smartSaved && found.length > 0 && <SmartInsightsLoader />}
            <OneOffReview smart={ai.on} initial={spotted?.groups ?? null} confirmed={kept} demo={demo} />
            <ReportsView chart={false} today={today} byMonth={byMonth} byPeriod={byPeriod} groupOf={Object.fromEntries([...names].map((c) => [c, groupOf(c, snapshot)]))} items={categoryItems(snapshot, today, from)} />
          </div>
        </TxnDrillProvider>
        <WeekdayView txns={snapshot.transactions} today={today} base={demo ? "/demo" : "/app"} />
        <FixedCostsCard snapshot={snapshot} today={today} />
        <CashFlowCard months={cashFlow(snapshot, today, monthBuckets(today))} periods={periods ? cashFlow(snapshot, today, periods) : null} />
      </div>
    </>
  );
}
