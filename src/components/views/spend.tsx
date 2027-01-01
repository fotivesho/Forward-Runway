import Link from "next/link";
import { ONE_OFFS } from "@/lib/view/budget-month";
import { PillRow } from "@/components/budget-pill";
import { nudges } from "@/lib/view/card-room";
import { planResults, plansForPairing } from "@/lib/view/actuals";
import { planCategory } from "@/lib/view/estimate";
import type { Transfer } from "@/lib/engine/types";
import { PlanProvider } from "@/components/calendar-forms";
import { Slide } from "@/components/slide";
import { TxnDrillProvider } from "@/components/txn-drill";
import { QuickAction } from "@/components/form";
import { Money } from "@/components/privacy";
import { AddButton, RecurringTiles, type RuleTile } from "@/components/spend-modals";
import { TransactionList } from "@/components/transaction-list";
import { UsualProvider } from "@/components/reports-view";
import { activityMonth } from "@/lib/view/activity";
import { MoneyTabs } from "@/components/money-tabs";
import { autopilot } from "@/lib/view/autopilot";
import { AutopilotView } from "./autopilot-view";
import { findRecurring } from "@/lib/view/recurring";
import { ruleHistory } from "@/lib/view/history";
import { DuplicateRulesCard, RecurringSuggestions } from "@/components/recurring-suggestions";
import { duplicateRules } from "@/lib/view/repeats";
import { aliasesFrom } from "@/lib/view/series";
import { Badge, Card, Disclosure, EmptyState, PageHeader } from "@/components/ui";
import { Glyph } from "@/components/icon";
import type { ViewProps } from "./types";
import { addDays, addMonths, diffDays, endOfMonth, formatShort, startOfMonth } from "@/lib/dates";
import { predict, spendModel } from "@/lib/view/patterns";
import { lowestRecentPay, ruleOccurrences, type RecurringRule } from "@/lib/engine";
import { payFloors } from "@/lib/data/snapshot";
import { flowItems, monthBuckets } from "@/lib/view/spend";
import { BudgetHero, BudgetList, DrillHeader, DrillStage, EverydayRows, FoundRow, ListGroup, SaveTrend, type EverydayRow } from "@/components/budget-screen";
import { BudgetEditsProvider, type BudgetLine } from "@/components/budget-edits";
import { BillsOverview } from "@/components/bills-overview";
import { fixedCosts } from "@/lib/view/insights";
import type { FlowItem } from "@/lib/view/spend";
import { BudgetView } from "@/components/budget-view";
import { flowCards } from "@/lib/view/flow-cards";
import { buildBudget, categoryItems, everydayOnly, oneOffsOf, spendingReport } from "@/lib/view/budget";
import { budgetMonth, fixedIn, type MonthLine } from "@/lib/view/budget-month";
import { buildDashboard, monthlyEquivalent } from "@/lib/view/dashboard";
import { deleteTransfer } from "@/app/app/actions";
import { looksLike } from "@/lib/data/match";
import { OtherRow } from "@/components/other-row";
import { CategoryFixReview, MerchantMatchLoader, SmartNoteLoader, TidyNames } from "@/components/smart-help";
import { Sparkles } from "lucide-react";
import { applyBudgetNotes, budgetNotesKey } from "@/lib/ai/notes";
import { categorySuggestions, type SavedBudgetNotes } from "@/app/app/ai-actions";
import { aiState, savedAnswer } from "@/lib/ai/state";
import { namesToTidy, namesTried } from "@/lib/ai/facts";


/** Spend: what repeats (tiles), cash flow, then every transaction with its category. Edits open in pop-ups. */
export type BudgetPart = "income" | "bills" | "save" | "everyday";
const PARTS: Record<BudgetPart, string> = { income: "Income", bills: "Fixed costs", save: "Savings & debt", everyday: "Everyday" };

export async function SpendView({ snapshot, today, nowIso, demo = false, section = "overview", month: monthParam, part: partParam, cat, sort, q }: ViewProps & { section?: "overview" | "transactions" | "bills"; month?: string; part?: string; cat?: string; sort?: string; q?: string }) {
  const part = section === "overview" && partParam && partParam in PARTS ? (partParam as BudgetPart) : null;
  // Inside Autopilot (a group, needs a look, search) and the flow: their own header, no tabs.
  const inside = section === "bills" && !!partParam;
  const base = demo ? "/demo" : "/app";
  const accountName = (id?: string | null) => snapshot.accounts.find((a) => a.id === id)?.name ?? "—";
  const accounts = snapshot.accounts;
  const hasAccounts = accounts.some((a) => !a.archived);
  const monthStart = startOfMonth(today);
  // What everyday life usually costs a day from here to month end (your habits, not a flat average).
  const model = spendModel(snapshot, today);
  const left = diffDays(today, endOfMonth(today)) + 1;
  const expectedPerDay = model ? Math.round(predict(model, today, endOfMonth(today)).totalCents / left) : undefined;
  const txns = [...snapshot.transactions].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)).slice(0, 2000);
  const transfers = [...snapshot.transfers].sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, 100);

  // The month Budget shows: this one, or one you stepped to (up to 12 back, 3 ahead).
  const pick = /^\d{4}-\d{2}$/.test(monthParam ?? "") ? `${monthParam}-01` : monthStart;
  const selStart = pick < addMonths(monthStart, -12) ? addMonths(monthStart, -12) : pick > addMonths(monthStart, 3) ? addMonths(monthStart, 3) : pick;
  const selEnd = endOfMonth(selStart);
  const isNow = selStart === monthStart;
  const isFuture = selStart > monthStart;
  const selBucket = { label: monthTitle(selStart), start: selStart, end: selEnd, current: isNow };
  const monthKey = (d: string) => d.slice(0, 7);
  const nav = {
    prev: selStart > addMonths(monthStart, -12) ? `?month=${monthKey(addMonths(selStart, -1))}` : null,
    next: selStart < addMonths(monthStart, 3) ? `?month=${monthKey(addMonths(selStart, 1))}` : null,
    now: isNow ? null : "?",
  };
  const monthEnd = selEnd;
  const floors = payFloors(snapshot);
  const tile = (r: RecurringRule): RuleTile => {
    const occurrences = ruleOccurrences(r, snapshot.overrides, addDays(today, -7), addDays(today, 60));
    const inMonth = ruleOccurrences(r, snapshot.overrides, selStart, monthEnd).filter((o) => o.date >= selStart && o.date <= monthEnd);
    const due = inMonth.find((o) => o.date >= today && !o.posted)?.date ?? null;
    return {
      month: inMonth.length ? { cents: inMonth.reduce((t, o) => t + o.amountCents, 0), paid: !due, due, changed: inMonth.some((o) => o.overridden) } : undefined,
      rule: r,
      occurrences,
      history: ruleHistory(r, snapshot.transactions, snapshot.overrides, today, occurrences),
      next: occurrences.find((o) => o.date >= today)?.date ?? null,
      onCard: accounts.find((a) => a.id === r.accountId)?.kind === "credit_card" && !r.toAccountId,
      from: accountName(r.accountId),
      to: r.toAccountId ? accountName(r.toAccountId) : null,
      orphaned: [r.accountId, r.toAccountId].some((id) => id && accounts.find((a) => a.id === id)?.archived),
      payVaries: r.kind === "income" ? { floor: floors[r.id] ?? null, suggest: lowestRecentPay({ transactions: snapshot.transactions, today }, r) } : undefined,
    };
  };

  // Insights, computed on the server from your own data.
  const months = monthBuckets(today);
  // Your categories, most used first (for the category picker).
  const useCount = new Map<string, number>();
  for (const t of snapshot.transactions) if (t.category) useCount.set(t.category, (useCount.get(t.category) ?? 0) + 1);
  for (const r of snapshot.rules) if (r.category) useCount.set(r.category, (useCount.get(r.category) ?? 0) + 1);
  const yourCategories = [...new Set([...(snapshot.categorySettings ?? []).filter((c) => c.icon).map((c) => c.name), ...[...useCount.entries()].sort((a, b) => b[1] - a[1]).map(([c]) => c).slice(0, 12)])];
  const dismissed = new Set(
    snapshot.corrections.filter((c) => c.kind === "preference" && c.matchKey.startsWith("recurring_dismissed:")).map((c) => c.matchKey.slice("recurring_dismissed:".length)),
  );
  const aliases = aliasesFrom(snapshot.corrections);
  const suggestions = findRecurring(snapshot.transactions, snapshot.rules, today, dismissed, aliases);
  // The same bill set up twice (a loan paid from two accounts): offer to merge.
  const apart = new Set(snapshot.corrections.filter((c) => c.kind === "preference" && c.matchKey.startsWith("rules_apart:")).map((c) => c.matchKey.slice("rules_apart:".length)));
  const dupes = duplicateRules(snapshot.rules, snapshot.transactions, today, apart, aliases);
  // Calendar plans (with their estimated cost), shared by the month picture and the budget.
  const dash = section === "overview" || section === "bills" ? buildDashboard(snapshot, today, 30, new Date(nowIso)) : null;
  const plans = dash ? dash.allEvents.map((v) => ({ id: v.event.id, title: v.event.title, date: v.event.date, cents: v.advice?.capCents ?? 0, category: planCategory(v) })) : [];
  // Per-category history for the one category pop-up used everywhere.
  const report = spendingReport(snapshot, today, 6);
  const catItems = categoryItems(snapshot, today, report[0]!.month);
  // The Budget tab's pop-up: everyday spending only (repeating bills are in Fixed costs).
  const everyday = everydayOnly(snapshot);
  const everydayReport = everyday === snapshot ? report : spendingReport(everyday, today, 6);
  const everydayItems = everyday === snapshot ? catItems : categoryItems(everyday, today, everydayReport[0]!.month);
  // Smart help (when it's on): the budget in words for this month, and categories your bank got wrong.
  const ai = aiState(snapshot, demo).on;
  const budgetSmart = ai && section === "overview" && isNow ? await (async () => {
    const plan = buildBudget(snapshot, today, plans);
    const saved = await savedAnswer<SavedBudgetNotes>(budgetNotesKey(plan));
    return { saved, smart: saved ? applyBudgetNotes(saved.smart, saved.source, plan) : null };
  })() : null;
  const fixes = ai && (section === "transactions" || part === "everyday") ? (await categorySuggestions())?.fixes ?? null : null;
  const usual = Object.fromEntries(activityMonth(snapshot.transactions, today, snapshot.rules).usual.filter((u) => u.usualCents > 0).map((u) => [u.category, u.usualCents]));

  return (
    <UsualProvider usual={usual}>
      {!part && !inside && <PageHeader
        title="Money"
        subtitle={section === "overview"
          ? "Your month: whether all your pay is planned, then what comes in, your bills, savings and debt, and everyday spending. Tap one to see inside it and change amounts."
          : section === "bills"
            ? "What leaves on its own each month, what's already gone, and what's yours. Tap a group to see inside it."
            : "Every purchase and deposit. Search, filter by category, tap one to see its history or change it."}
      />}
      {!part && !inside && <MoneyTabs base={demo ? "/demo" : "/app"} />}
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
        {section === "overview" && (() => {
          // One source for the whole month: what happened and what's still coming (one-off changes included).
          const flow = flowItems(snapshot, today, selBucket, plans);
          // Another month's budget is built as of that month (a month ahead: from your habits and what's scheduled).
          const budgetPlan = buildBudget(snapshot, isNow ? today : isFuture ? selStart : selEnd, plans, today);
          const PLAN_BILL = new Set(["Housing", "Utilities", "Insurance", "Subscriptions", "Fees"]);
          const PLAN_SAVE = new Set(["Savings", "Debt"]);
          const planIn = (set: Set<string>) => (i: FlowItem) => i.kind === "plan" && !!i.category && set.has(i.category) && (i.key.startsWith("p-") || i.key.startsWith("plan"));
          const billPlans = flow.out.filter(planIn(PLAN_BILL));
          const savePlans = flow.out.filter(planIn(PLAN_SAVE));
          const billFlow = [...flow.out.filter((i) => i.kind === "bill"), ...billPlans];
          const saveFlow = [...flow.out.filter((i) => i.kind === "savings"), ...savePlans];
          const byRule = (r: RecurringRule, list: FlowItem[]) =>
            list.filter((i) => i.key.startsWith(`r-${r.id}-`) || (i.txnId && looksLike(r, snapshot.transactions.find((t) => t.id === i.txnId)!)));
          const withMonth = (t: RuleTile, list: FlowItem[]): RuleTile => {
            const mine = byRule(t.rule, list);
            if (!mine.length) return { ...t, month: { cents: 0, paid: false, due: null, changed: false, count: 0 } };
            const coming = mine.filter((i) => i.when === "coming").sort((x, y) => (x.date < y.date ? -1 : 1));
            return { ...t, month: { cents: mine.reduce((u, i) => u + i.cents, 0), paid: coming.length === 0, due: coming[0]?.date ?? null, changed: t.month?.changed ?? false, count: mine.length } };
          };
          const ruleTiles = (kinds: RecurringRule["kind"][]) => snapshot.rules.filter((r) => kinds.includes(r.kind)).map(tile);
          const incomeTiles = ruleTiles(["income"]).map((t) => withMonth(t, flow.in));
          const billTiles = ruleTiles(["bill", "subscription"]).map((t) => withMonth(t, billFlow));
          const plannedTiles = ruleTiles(["expense"]).map((t) => withMonth(t, flow.out.filter((i) => i.kind === "plan" || i.kind === "spending")));
          const saveTiles = ruleTiles(["loan_payment", "savings_transfer"]).map((t) => withMonth(t, saveFlow));
          const ruled = new Set(snapshot.rules.flatMap((r) => byRule(r, billFlow).map((i) => i.key)));
          const otherBills = billFlow.filter((i) => !ruled.has(i.key));
          const ruledIn = new Set(snapshot.rules.flatMap((r) => byRule(r, flow.in).map((i) => i.key)));
          const otherIn = flow.in.filter((i) => !ruledIn.has(i.key));
          // Everyday: each category with its budget, what's spent, and the plans still ahead inside it.
          // Plans with no category (or one with no budget row) sit in Other.
          const mode = isFuture ? "plan" as const : isNow ? "now" as const : "past" as const;
          const ahead = mode === "past" ? [] : flow.out.filter((i) => i.kind === "plan" && i.when === "coming" && !billPlans.includes(i) && !savePlans.includes(i));
          const cats = budgetPlan.categories.filter((c) => !c.bill && c.group !== "savings");
          const known = new Set(cats.map((c) => c.category));
          const plannedIn = (cat: string) => ahead.filter((i) => (i.category && known.has(i.category) ? i.category : "Other") === cat).map((i) => ({ id: i.key.startsWith("p-") ? i.key.slice(2) : undefined, ruleId: i.key.startsWith("r-") ? i.key.slice(2, -11) : undefined, label: i.label.replace(/ \(planned\)$/, ""), cents: i.cents, date: i.date }));
          const rows: EverydayRow[] = cats.map((c) => ({ category: c.category, budgetCents: c.budgetCents, spentCents: c.spentCents - c.oneOffCents, oneOffCents: c.oneOffCents, planned: plannedIn(c.category), group: c.group, ownGroup: c.ownGroup, note: budgetSmart?.smart?.notes[c.category] }));
          // A purchase that isn't the bill, in a category a repeating bill pays, is everyday (budget-month.ts).
          for (const c of budgetPlan.categories) {
            if (!c.bill || c.group === "savings") continue;
            const rest = flow.out.filter((i) => i.kind === "spending" && i.when === "done" && (i.category?.trim() || "Uncategorized") === c.category).reduce((t, i) => t + i.cents, 0);
            if (rest > 0) rows.push({ category: c.category, budgetCents: 0, spentCents: rest, planned: [] });
          }
          if (!known.has("Other") && plannedIn("Other").length) {
            const pl = plannedIn("Other");
            rows.push({ category: "Other", budgetCents: pl.reduce((t, x) => t + x.cents, 0), spentCents: 0, planned: pl });
          }
          rows.sort((x, y) => y.budgetCents - x.budgetCents);
          // One-offs get a row of their own, last (budget-month.ts): real money out of your pay, but no budget is "over" for it.
          const oneOffs = cats.reduce((t, c) => t + c.oneOffCents, 0);
          if (oneOffs > 0) rows.push({ category: ONE_OFFS, budgetCents: oneOffs, spentCents: oneOffs, planned: [] });
          const shown = rows.filter((r) => r.budgetCents > 0 || r.spentCents > 0 || r.planned.length > 0);
          const plannedAhead = shown.reduce((t, r) => t + r.planned.reduce((u, x) => u + x.cents, 0), 0);
          const overInRows = mode === "plan" ? 0 : shown.reduce((t, r) => t + Math.max(0, r.spentCents + r.planned.reduce((u, x) => u + x.cents, 0) - r.budgetCents), 0);
          // The category furthest past its budget, so the hero names it ("Entertainment $24 over").
          const worstOver = mode === "plan" ? null : shown.map((r) => ({ name: r.category, cents: r.spentCents + r.planned.reduce((u, x) => u + x.cents, 0) - r.budgetCents })).filter((r) => r.cents >= 100).sort((a, b) => b.cents - a.cents)[0] ?? null;
          const everydayTotal = shown.reduce((t, r) => t + Math.max(r.budgetCents, r.spentCents + r.planned.reduce((u, x) => u + x.cents, 0)), 0);
          const incomeTotal = flow.in.reduce((t, i) => t + i.cents, 0);
          const billsTotal = billFlow.reduce((t, i) => t + i.cents, 0);
          const saveTotal = saveFlow.reduce((t, i) => t + i.cents, 0);
          const monthName = MONTH_NAMES[Number(selStart.slice(5, 7)) - 1]!;
          const edit = { month: selStart.slice(0, 7), name: monthName };
          const ruleLine = (section: "bills" | "save") => (t: RuleTile): BudgetLine => {
            const count = t.month?.count ?? 0;
            return { key: `rule:${t.rule.id}`, section, cents: count ? Math.round(t.month!.cents / count) : t.rule.amountCents, count };
          };
          const lines: BudgetLine[] = [
            ...billTiles.map(ruleLine("bills")),
            ...saveTiles.map(ruleLine("save")),
            ...shown.map((r) => ({ key: `cat:${r.category}`, section: "everyday" as const, cents: r.budgetCents, used: r.spentCents + r.planned.reduce((u, x) => u + x.cents, 0) })),
          ];
          // Links keep the month; a part (Bills, Everyday...) opens its own screen.
          const key = monthKey(selStart);
          const href = (pt: BudgetPart | null, m: string | null) => {
            const q = [m && m !== monthKey(monthStart) ? `month=${m}` : "", pt ? `part=${pt}` : ""].filter(Boolean).join("&");
            return `${base}/spend${q ? `?${q}` : ""}`;
          };
          const navFor = (pt: BudgetPart | null) => ({
            prev: nav.prev ? href(pt, monthKey(addMonths(selStart, -1))) : null,
            next: nav.next ? href(pt, monthKey(addMonths(selStart, 1))) : null,
            now: isNow ? null : href(pt, null),
          });
          // A few words for each row of the summary.
          const counted = (tiles: RuleTile[]) => tiles.filter((t) => (t.month?.count ?? 0) > 0);
          const progress = (tiles: RuleTile[], extra: number, word: string) => {
            const due = counted(tiles);
            const done = due.filter((t) => t.month!.paid).length;
            const all = due.length + extra;
            if (!all) return "None this month";
            if (done === all) return <span className="text-brand">✓ All {word}</span>;
            const next = due.filter((t) => !t.month!.paid && t.month!.due).sort((x, y) => (x.month!.due! < y.month!.due! ? -1 : 1))[0];
            return done ? `${done} of ${all} ${word}` : next ? `Next ${formatShort(next.month!.due!)}` : `${all} this month`;
          };
          const spentTotal = shown.reduce((t, r) => t + r.spentCents, 0);
          // Where the month stands today: what's gone out against what's planned, and the pace.
          const doneOf = (list: FlowItem[]) => list.filter((i) => i.when === "done").reduce((t, i) => t + i.cents, 0);
          const nextOf = (list: FlowItem[]) => list.filter((i) => i.when === "coming").map((i) => i.date).sort()[0];
          const inDone = doneOf(flow.in), billsDone = doneOf(billFlow), saveDone = doneOf(saveFlow);
          const dayFrac = isNow ? Number(today.slice(8)) / Number(selEnd.slice(8)) : mode === "past" ? 1 : 0;
          const so = (done: number, total: number, word: string, list: FlowItem[]) => {
            if (!total) return "None this month";
            if (done >= total - 50) return <span className="text-brand">✓ All {word}</span>;
            const next = nextOf(list);
            return <><Money cents={done} whole /> {word}{next ? ` · next ${formatShort(next)}` : ""}</>;
          };
          const planViews = dash ? Object.fromEntries(dash.allEvents.filter((ev) => ahead.some((i) => i.key === `p-${ev.event.id}`)).map((ev) => [ev.event.id, ev])) : undefined;
          const sheetCtx = (node: React.ReactNode) => (
            <TxnDrillProvider txns={txns} accounts={accounts} today={today}>
              {dash ? <PlanProvider value={{ snapshot, today, nextPayday: dash.nextPayday, events: dash.planned, calendarIncomplete: dash.coverage.incomplete, usualByDay: dash.usualByDay }}>{node}</PlanProvider> : node}
            </TxnDrillProvider>
          );
          // Bills and savings line by line (the same math the iPhone app ports).
          const bm = budgetMonth(snapshot, today, selStart, plans);
          for (const r of shown) r.fixed = fixedIn(bm.bills.lines, r.category);
          const linesFor = (lines: MonthLine[]) => lines.map((l) => ({ key: l.key, label: l.label, cents: l.cents, date: l.date, done: l.done, icon: l.category ?? "bill" }));
          const dotsOf = (list: FlowItem[]) => list.map((i) => ({ date: i.date, cents: i.cents, label: i.label.replace(/ \(planned\)$/, ""), done: i.when === "done" }));
          const stage = { start: selStart, end: selEnd, today, monthName, past: mode === "past" };
          const plannedEveryday = shown.reduce((t, r) => t + r.planned.reduce((u, x) => u + x.cents, 0), 0);
          // Under the hero's bar: how spending is pacing, and the category furthest over.
          const worst = shown.map((r) => ({ c: r.category, over: r.spentCents - r.budgetCents })).filter((x) => x.over > 50).sort((x, y) => y.over - x.over)[0];
          const ahead2 = mode === "now" && spentTotal > everydayTotal * dayFrac + Math.max(2500, everydayTotal * 0.05);
          const budgetNote = mode === "plan" ? null : (<>
            {mode === "now" && <>Spending is <b style={{ color: ahead2 ? "#f5c94f" : "#7fd39a" }}>{ahead2 ? "ahead of pace" : "on pace"}</b> for this point in the month.</>}
            {worst && <> {worst.c} is <Money cents={worst.over} whole /> over.</>}
          </>);
          // This month: today's number (cash is the ceiling, the budget sets the pace) and how it's going.
          const verdict = dash && isNow ? dash.spendToday : null;
          const drill = part ? { back: href(null, key), title: PARTS[part], month: monthTitle(selStart), nav: navFor(part) } : null;
          return (<BudgetEditsProvider lines={lines} month={{ income: Math.round(incomeTotal / 100) * 100, planned: Math.round((billsTotal + saveTotal) / 100) * 100 + Math.round(everydayTotal / 100) * 100 }}>
            {!part && (<Slide from="auto"><div key={key} className="month-fade grid grid-cols-[minmax(0,1fr)] gap-6 xl:grid-cols-[minmax(0,0.95fr)_minmax(0,1.05fr)] xl:items-start">
              {/* Wide screens: the month's answer stays in view on the left; what it's made of on the right. */}
              <div className="grid grid-cols-[minmax(0,1fr)] gap-6 xl:sticky xl:top-6 xl:self-start">
              <BudgetHero chips={dash && isNow && mode === "now" ? <PillRow pills={nudges(snapshot, today, dash.budgetDays, dash.usualByDay)} /> : null} bridge={dash && isNow && mode === "now" && dash.payPeriods[0] && dash.nextPayday ? <>Plus <Money cents={dash.payPeriods[0].freeCents} whole /> spare cash until payday ({formatShort(dash.nextPayday)}). Today&apos;s limit uses the lower of the two.</> : undefined} spent={spentTotal} plannedAhead={mode === "plan" ? 0 : plannedAhead} overInRows={overInRows} worstOver={worstOver} pace={mode === "now" ? dayFrac : undefined} groups={autopilot(bm, snapshot.rules).groups} note={budgetNote} verdict={verdict} setupHref={href("income", key)} out={billsDone + saveDone + spentTotal} month={monthTitle(selStart)} nav={navFor(null)} mode={mode} income={incomeTotal} bills={billsTotal} save={saveTotal} everyday={everydayTotal} today={dash && isNow && verdict ? { cents: verdict.cents, href: base, cashCents: verdict.cashCents, byBudget: verdict.by === "budget", perDayCents: verdict.perDayCents } : undefined} monthStart={selStart} savings={accounts.filter((a) => a.kind === "savings" && !a.archived).map((a) => ({ id: a.id, name: snapshot.goals.find((g) => g.accountId === a.id)?.name ?? a.name }))}
                incomeRow={{ href: href("income", key) }} />
              {/* The same nudges as Plan: the card bill against what cash can pay, and the month's budgets. */}
              {budgetSmart?.smart?.headline && (
                <div className="rounded-2xl bg-brand/[0.07] px-4 py-3.5">
                  <span className="mb-1 flex items-center gap-1 text-[12px] font-semibold text-brand"><Sparkles size={12} aria-hidden /> Smart help</span>
                  <p className="text-[15px] leading-snug text-ink">{budgetSmart.smart.headline}</p>
                </div>
              )}
              {budgetSmart && !budgetSmart.saved && <SmartNoteLoader kind="budget" />}
              </div>
              <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
              {sheetCtx(<BudgetList
                fixed={[
                  ...(billsTotal > 0 || billTiles.length ? [{ key: "bills" as const, name: "Fixed costs", href: href("bills", key), cents: billsTotal, done: billsDone, items: linesFor(bm.bills.lines) }] : []),
                  ...((saveTiles.length > 0 || saveFlow.length > 0) ? [{ key: "save" as const, name: "Savings & debt", href: href("save", key), cents: saveTotal, done: saveDone, items: linesFor(bm.save.lines) }] : []),
                ]}
                rows={shown} pace={mode === "now" ? dayFrac : undefined} mode={mode} monthKey={edit.month} monthName={monthName} history={everydayReport} items={everydayItems} plans={planViews} income={incomeTotal} />)}
              <DuplicateRulesCard dupes={dupes} accounts={accounts} />
              <FoundRow suggestions={suggestions} accounts={accounts} today={today} />
              </div>
            </div></Slide>)}

            {part && drill && (<Slide key={part} from="right"><div key={key} className="month-fade grid grid-cols-[minmax(0,1fr)] gap-6">
            <DrillHeader {...drill} />

            {part === "income" && (<>
              <DrillStage {...stage} eyebrow={mode === "plan" ? "Coming in" : mode === "past" ? "Came in" : "Still coming in"} big={mode === "now" ? "still" : "total"} caption={mode === "now" ? <><Money cents={inDone} whole className="font-semibold text-ink" /> in so far of <Money cents={incomeTotal} whole className="font-semibold text-ink" /></> : `in ${monthName}`} done={mode === "plan" ? 0 : inDone} total={incomeTotal} doneWord="in" stillWord="coming" dots={dotsOf(flow.in)} />
              <ListGroup>
                {incomeTiles.length ? <RecurringTiles layout="rows" tiles={incomeTiles} accounts={accounts} today={today} edit={edit} /> : <p className="px-4 py-3 text-sm text-muted">No paychecks yet. Add one, or connect your bank.</p>}
                {otherIn.length > 0 && <OtherRow label="Other money in" items={otherIn} sign={1} />}
                {hasAccounts && <AddButton row what="rule" accounts={accounts} today={today} label="Add a paycheck" />}
              </ListGroup>
            </>)}

            {part === "bills" && (<>
              <DrillStage {...stage} section="bills" eyebrow={mode === "now" ? "Still to pay" : "Bills"} big={mode === "now" ? "still" : "total"} caption={mode === "now" ? <><Money cents={billsDone} whole className="font-semibold text-ink" /> paid of <Money cents={billsTotal} whole className="font-semibold text-ink" /></> : `in bills in ${monthName}`} done={mode === "plan" ? 0 : billsDone} total={billsTotal} doneWord="paid" stillWord="still due" dots={dotsOf(billFlow)} />
              <DuplicateRulesCard dupes={dupes.filter((d) => d.keep.kind !== "income")} accounts={accounts} />
              <ListGroup label="This month" hint="Tap an amount to change it">
                {billTiles.length > 0 ? <RecurringTiles layout="rows" tiles={billTiles} accounts={accounts} today={today} edit={edit} /> : <p className="px-4 py-3 text-sm text-muted">No bills yet.</p>}
                {otherBills.length > 0 && <OtherRow label="Other bills" items={otherBills} sign={-1} />}
                {hasAccounts && <AddButton row what="rule" accounts={accounts} today={today} label="Add a bill" />}
              </ListGroup>
              <FoundRow suggestions={suggestions} accounts={accounts} today={today} />
            </>)}

            {part === "save" && (<>
              <DrillStage {...stage} section="save" eyebrow={mode === "now" ? "Still to move" : "Savings & debt"} big={mode === "now" ? "still" : "total"} caption={mode === "now" ? <><Money cents={saveDone} whole className="font-semibold text-ink" /> done of <Money cents={saveTotal} whole className="font-semibold text-ink" /></> : `to savings and debt in ${monthName}`} done={mode === "plan" ? 0 : saveDone} total={saveTotal} doneWord="done" stillWord="still to move" dots={dotsOf(saveFlow)} />
              <SaveTrend months={[-5, -4, -3, -2, -1, 0].map((k) => {
                const m = addMonths(selStart, k);
                const list = flowItems(snapshot, today, { label: "", start: m, end: endOfMonth(m), current: m === monthStart }).out.filter((i) => i.kind === "savings");
                return { label: MONTH_NAMES[Number(m.slice(5, 7)) - 1]!.slice(0, 3), cents: list.reduce((t, i) => t + i.cents, 0), done: list.filter((i) => i.when === "done").reduce((t, i) => t + i.cents, 0), now: k === 0 };
              })} />
              <ListGroup label="This month" hint="Tap an amount to change it">
                {saveTiles.length > 0 ? <RecurringTiles layout="rows" tiles={saveTiles} accounts={accounts} today={today} edit={edit} /> : savePlans.length === 0 && <p className="px-4 py-3 text-sm text-muted">Nothing set up yet.</p>}
                {savePlans.length > 0 && <OtherRow label="Planned" items={savePlans} sign={-1} />}
                {hasAccounts && <AddButton row what="rule" accounts={accounts} today={today} label="Add savings or a loan payment" />}
              </ListGroup>
            </>)}

            {part === "everyday" && (<>
              <DrillStage {...stage} section="everyday" eyebrow={mode === "past" ? "Unspent" : "Free to spend"} big="free" caption={<>{mode !== "plan" && <><Money cents={spentTotal} whole className="font-semibold text-ink" /> spent · </>}<Money cents={plannedEveryday} whole className="font-semibold text-ink" /> planned · of <Money cents={everydayTotal - overInRows} whole className="font-semibold text-ink" /> budgeted</>} done={mode === "plan" ? 0 : spentTotal} total={everydayTotal} free={Math.max(0, everydayTotal - spentTotal - plannedEveryday - overInRows)} over={overInRows} doneWord="spent" stillWord="planned" dots={dotsOf(ahead)} />
              {sheetCtx(<EverydayRows start={cat} pace={mode === "now" ? dayFrac : undefined} rows={shown} monthKey={edit.month} monthName={monthName} mode={mode} history={everydayReport} items={everydayItems} plans={planViews} />)}
              {plannedTiles.length > 0 && (
                <ListGroup label="Repeating everyday buys">
                  <RecurringTiles layout="rows" tiles={plannedTiles} accounts={accounts} today={today} edit={edit} />
                </ListGroup>
              )}
            </>)}
            </div></Slide>)}
          </BudgetEditsProvider>);
        })()}

        {section === "bills" && (
          <AutopilotView flow={dash ? flowCards(snapshot, today, dash) : undefined} everydayCents={budgetMonth(snapshot, today, monthStart, plans).everyday.cents} snapshot={snapshot} today={today} base={base} part={partParam} sort={sort} q={q} accounts={accounts} hasAccounts={hasAccounts} ai={ai} dupes={dupes} suggestions={suggestions} tile={tile} />
        )}


        {section === "transactions" && (<>
          {ai && <TidyNames count={namesToTidy(snapshot, namesTried(snapshot), 60).length} />}
          {ai && <CategoryFixReview smart initial={fixes} />}
          {ai && <MerchantMatchLoader />}
          <TransactionList plans={plansForPairing(planResults(snapshot, today))} action={hasAccounts ? <AddButton icon what="transaction" accounts={accounts} today={today} /> : undefined} txns={txns} accounts={accounts} today={today} monthStart={monthStart} report={report} catItems={catItems} categories={yourCategories} rules={snapshot.rules} oneOff={oneOffsOf(buildBudget(snapshot, today, plans))} />
          <ListGroup label="Transfers & card payments">
            {transfers.length === 0 && <p className="px-4 py-3 text-sm text-muted">None added by hand. Repeating moves, like savings transfers and card payments, are under <Link href={`${base}/spend/bills`} className="font-semibold text-brand">Bills</Link>.</p>}
            {transfers.slice(0, 5).map((t) => <TransferRow key={t.id} t={t} name={accountName} />)}
            {transfers.length > 5 && (
              <details className="group">
                <summary className="press flex cursor-pointer list-none items-center justify-between px-4 py-3 text-[15px] font-semibold text-brand">
                  <span>Show {transfers.length - 5} more</span>
                  <span aria-hidden className="text-faint transition group-open:rotate-180">▾</span>
                </summary>
                {transfers.slice(5).map((t) => <TransferRow key={t.id} t={t} name={accountName} />)}
              </details>
            )}
            {hasAccounts && <AddButton row what="transfer" accounts={accounts} today={today} label="Add a transfer" />}
          </ListGroup>
        </>)}

      </div>
    </UsualProvider>
  );
}

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const monthTitle = (d: string) => `${MONTH_NAMES[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;

/** How fixed costs compare: each repeating item as a share of a month's income, and over time (for Insights). */
export function FixedCostsCard({ snapshot, today }: { snapshot: ViewProps["snapshot"]; today: ViewProps["today"] }) {
  const f = fixedCosts(snapshot, today);
  if (!f) return null;
  return <BillsOverview incomeCents={f.incomeCents} bills={f.bills} months={f.bars} byMonth={f.byMonth} />;
}

/** One transfer: from → to, its date, the amount, and delete. */
function TransferRow({ t, name }: { t: Transfer; name: (id: string) => string }) {
  return (
    <div className="flex items-center gap-3 px-4 py-3">
      <Glyph name="Transfer" size="md" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[16px] font-semibold text-ink">{name(t.fromAccountId)} → {name(t.toAccountId)}</span>
        <span className="block truncate text-[13px] text-faint">{formatShort(t.date)}{t.note ? ` · ${t.note}` : ""}</span>
      </span>
      <Money cents={t.amountCents} className="text-[16px] font-semibold tabular text-ink" />
      <QuickAction action={deleteTransfer} fields={{ id: t.id }} confirm="Delete this transfer?" label="Delete transfer">✕</QuickAction>
    </div>
  );
}
