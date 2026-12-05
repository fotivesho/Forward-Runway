import { planCategory } from "@/lib/view/estimate";
import type { Transfer } from "@/lib/engine/types";
import { PlanProvider } from "@/components/calendar-forms";
import { Slide } from "@/components/slide";
import { TxnDrillProvider } from "@/components/txn-drill";
import { QuickAction } from "@/components/form";
import { Money } from "@/components/privacy";
import { AddButton, RecurringTiles, type RuleTile } from "@/components/spend-modals";
import { TransactionList } from "@/components/transaction-list";
import { MoneyTabs } from "@/components/money-tabs";
import { findRecurring } from "@/lib/view/recurring";
import { ruleHistory } from "@/lib/view/history";
import { RecurringSuggestions } from "@/components/recurring-suggestions";
import { Badge, Card, Disclosure, EmptyState, PageHeader } from "@/components/ui";
import { Glyph } from "@/components/icon";
import type { ViewProps } from "./types";
import { addDays, addMonths, diffDays, endOfMonth, formatShort, startOfMonth } from "@/lib/dates";
import { predict, spendModel } from "@/lib/view/patterns";
import { ruleOccurrences, type RecurringRule } from "@/lib/engine";
import { flowItems, monthBuckets } from "@/lib/view/spend";
import { BudgetHero, type MapBlock, type MapChild, DrillHeader, DrillHero, EverydayRows, FoundRow, ListGroup, MonthLeft, SaveTrend, type EverydayRow } from "@/components/budget-screen";
import { PartFunnel } from "@/components/budget-funnel";
import { BudgetEditsProvider, type BudgetLine } from "@/components/budget-edits";
import { BillsOverview, type BillShare } from "@/components/bills-overview";
import { monthlyEquivalent } from "@/lib/view/dashboard";
import type { HistBar } from "@/lib/view/history";
import type { FlowItem } from "@/lib/view/spend";
import { BudgetView } from "@/components/budget-view";
import { buildBudget, categoryItems, spendingReport } from "@/lib/view/budget";
import { buildDashboard } from "@/lib/view/dashboard";
import { deleteTransfer } from "@/app/app/actions";
import { looksLike } from "@/lib/data/match";
import { OtherRow } from "@/components/other-row";
import { CategoryFixReview, SmartNoteLoader, TidyNames } from "@/components/smart-help";
import { Sparkles } from "lucide-react";
import { applyBudgetNotes, budgetNotesKey } from "@/lib/ai/notes";
import { categorySuggestions, type SavedBudgetNotes } from "@/app/app/ai-actions";
import { aiState, savedAnswer } from "@/lib/ai/state";
import { namesToTidy, namesTried } from "@/lib/ai/facts";


/** Spend: what repeats (tiles), cash flow, then every transaction with its category. Edits open in pop-ups. */
export type BudgetPart = "income" | "bills" | "save" | "everyday";
const PARTS: Record<BudgetPart, string> = { income: "Income", bills: "Bills", save: "Savings & debt", everyday: "Everyday" };

export async function SpendView({ snapshot, today, nowIso, demo = false, section = "overview", month: monthParam, part: partParam, cat }: ViewProps & { section?: "overview" | "transactions" | "bills"; month?: string; part?: string; cat?: string }) {
  const part = section === "overview" && partParam && partParam in PARTS ? (partParam as BudgetPart) : null;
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
  const suggestions = findRecurring(snapshot.transactions, snapshot.rules, today, dismissed);
  // Calendar plans (with their estimated cost), shared by the month picture and the budget.
  const dash = section === "overview" ? buildDashboard(snapshot, today, 30, new Date(nowIso)) : null;
  const plans = dash ? dash.allEvents.map((v) => ({ id: v.event.id, title: v.event.title, date: v.event.date, cents: v.advice?.capCents ?? 0, category: planCategory(v) })) : [];
  // Per-category history for the one category pop-up used everywhere.
  const report = spendingReport(snapshot, today, 6);
  const catItems = categoryItems(snapshot, today, report[0]!.month);
  // Smart help (when it's on): the budget in words for this month, and categories your bank got wrong.
  const ai = aiState(snapshot, demo).on;
  const budgetSmart = ai && section === "overview" && isNow ? await (async () => {
    const plan = buildBudget(snapshot, today, plans);
    const saved = await savedAnswer<SavedBudgetNotes>(budgetNotesKey(plan));
    return { saved, smart: saved ? applyBudgetNotes(saved.smart, saved.source, plan) : null };
  })() : null;
  const fixes = ai && (section === "transactions" || part === "everyday") ? (await categorySuggestions())?.fixes ?? null : null;

  return (
    <>
      {!part && <PageHeader
        title="Money"
        subtitle={section === "overview"
          ? "Your month: whether every dollar has a job, then what comes in, your bills, savings and debt, and everyday spending. Tap one to see inside it and change amounts."
          : section === "bills"
            ? "Everything that repeats (paychecks, rent, subscriptions, savings moves) and transfers between your accounts."
            : "Every purchase and deposit. Search, filter by category, tap one to see its history or change it."}
      />}
      {!part && <MoneyTabs base={demo ? "/demo" : "/app"} />}
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
        {section === "overview" && (() => {
          // One source for the whole month: what happened and what's still coming (one-off changes included).
          const flow = flowItems(snapshot, today, selBucket, plans);
          // Another month's budget is built as of that month (a month ahead: from your habits and what's scheduled).
          const budgetPlan = buildBudget(snapshot, isNow ? today : isFuture ? selStart : selEnd, plans);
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
          const rows: EverydayRow[] = cats.map((c) => ({ category: c.category, budgetCents: c.budgetCents, spentCents: c.spentCents, planned: plannedIn(c.category), group: c.group, ownGroup: c.ownGroup, note: budgetSmart?.smart?.notes[c.category] }));
          if (!known.has("Other") && plannedIn("Other").length) {
            const pl = plannedIn("Other");
            rows.push({ category: "Other", budgetCents: pl.reduce((t, x) => t + x.cents, 0), spentCents: 0, planned: pl });
          }
          rows.sort((x, y) => y.budgetCents - x.budgetCents);
          const shown = rows.filter((r) => r.budgetCents > 0 || r.spentCents > 0 || r.planned.length > 0);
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
          const overCats = shown.filter((r) => r.spentCents + r.planned.reduce((u, x) => u + x.cents, 0) > r.budgetCents + 50);
          const spentTotal = shown.reduce((t, r) => t + r.spentCents, 0);
          const everydaySub = overCats.length
            ? <span className="text-danger">{overCats.length} over</span>
            : mode === "plan" ? `${shown.length} categories` : <><Money cents={Math.max(0, everydayTotal - spentTotal)} whole /> left</>;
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
          const expected = everydayTotal * dayFrac;
          const paceWord = spentTotal > expected + Math.max(2500, expected * 0.1)
            ? <span className="text-danger">running hot</span>
            : spentTotal < expected - Math.max(2500, expected * 0.1) ? <span className="text-brand">running light</span> : "on pace";
          const everydayNow = mode === "plan"
            ? `${shown.length} categories`
            : mode === "now"
              ? <><Money cents={spentTotal} whole /> spent · {paceWord}</>
              : <><Money cents={spentTotal} whole /> spent{overCats.length ? <> · <span className="text-danger">{overCats.length} over</span></> : " · within budget"}</>;
          // The month map: a few names per block, and links that open one category.
          const topNames = (tiles: RuleTile[]) => {
            const names = tiles.filter((t) => (t.month?.count ?? 0) > 0).sort((x, y) => (y.month!.cents - x.month!.cents)).map((t) => t.rule.name);
            return names.length ? names.slice(0, 2).join(", ") + (names.length > 2 ? ` +${names.length - 2}` : "") : undefined;
          };
          // What's inside Bills and Savings, bill by bill, for zooming into the map and the top of their screens.
          const kidsOf = (tiles: RuleTile[], list: FlowItem[], others: FlowItem[]): MapChild[] => [
            ...tiles.filter((t) => (t.month?.count ?? 0) > 0).map((t) => {
              const mine = byRule(t.rule, list);
              return { key: t.rule.id, label: t.rule.name, cents: t.month!.cents, used: mine.filter((i) => i.when === "done").reduce((u, i) => u + i.cents, 0), sub: t.month!.paid ? "Paid" : t.month!.due ? `Due ${formatShort(t.month!.due)}` : undefined };
            }),
            ...others.map((i) => ({ key: i.key, label: i.label.replace(/ \(planned\)$/, ""), cents: i.cents, used: i.when === "done" ? i.cents : 0, sub: i.when === "done" ? "Paid" : `Due ${formatShort(i.date)}` })),
          ];
          const billKids = kidsOf(billTiles, billFlow, otherBills);
          const saveKids = kidsOf(saveTiles, saveFlow, savePlans.filter((i) => !snapshot.rules.some((r) => byRule(r, [i]).length)));
          const withCat = (u: string, c: string) => `${u}${u.includes("?") ? "&" : "?"}cat=${encodeURIComponent(c)}`;
          const mapBlocks: MapBlock[] = [
                  ...(billsTotal > 0 ? [{ key: "bills", label: "Bills", cents: billsTotal, used: billsDone, href: href("bills", key), sub: topNames(billTiles), children: billKids }] : []),
                  ...(saveTotal > 0 ? [{ key: "save", label: "Savings & debt", cents: saveTotal, used: saveDone, href: href("save", key), sub: topNames(saveTiles), children: saveKids }] : []),
                  ...shown.map((r) => {
                    const planned = r.planned.reduce((u, x) => u + x.cents, 0);
                    return {
                      key: `cat:${r.category}`,
                      label: r.category,
                      cents: r.budgetCents > 0 ? r.budgetCents : r.spentCents + planned,
                      used: r.spentCents,
                      href: withCat(href("everyday", key), r.category),
                      sub: planned > 0 ? `$${Math.round(planned / 100).toLocaleString("en-US")} already planned` : undefined,
                      children: [
                        { key: "spent", label: "Spent so far", cents: r.spentCents, used: r.spentCents, kind: "spent" as const },
                        ...r.planned.map((x, n) => ({ key: `p${n}`, label: x.label, cents: x.cents, used: 0, sub: formatShort(x.date) })),
                        { key: "left", label: "Left", cents: Math.max(0, r.budgetCents - r.spentCents - planned), used: 0, kind: "left" as const },
                      ],
                    };
                  }),
                ];
          const drill = part ? { back: href(null, key), title: PARTS[part], month: monthTitle(selStart), nav: navFor(part) } : null;
          const past = mode === "past";
          return (<BudgetEditsProvider lines={lines} month={{ income: incomeTotal, planned: billsTotal + saveTotal + everydayTotal }}>
            {!part && (<Slide from="auto"><div key={key} className="month-fade grid grid-cols-[minmax(0,1fr)] gap-6">
              <BudgetHero setupHref={href("income", key)} out={billsDone + saveDone + spentTotal} month={monthTitle(selStart)} nav={navFor(null)} mode={mode} income={incomeTotal} bills={billsTotal} save={saveTotal} everyday={everydayTotal} today={dash && isNow ? { cents: dash.plan.todayCap.capCents, href: base } : undefined} monthStart={selStart} savings={accounts.filter((a) => a.kind === "savings" && !a.archived).map((a) => ({ id: a.id, name: a.name }))}
                blocks={mapBlocks}
                incomeRow={{ href: href("income", key), sub: incomeTiles.length || otherIn.length ? (mode === "plan" ? progress(incomeTiles, 0, "in") : so(inDone, incomeTotal, "in", flow.in)) : "Add a paycheck" }}
                parts={[
                  { key: "bills", name: "Bills", href: href("bills", key), done: mode === "plan" ? undefined : billsDone, sub: mode === "plan" ? progress(billTiles, otherBills.length, "paid") : so(billsDone, billsTotal, "paid", billFlow) },
                  ...((saveTiles.length > 0 || saveFlow.length > 0) ? [{ key: "save" as const, name: "Savings & debt", href: href("save", key), done: mode === "plan" ? undefined : saveDone, sub: mode === "plan" ? progress(saveTiles, 0, "done") : so(saveDone, saveTotal, "done", saveFlow) }] : []),
                  { key: "everyday", name: "Everyday", href: href("everyday", key), done: mode === "plan" ? undefined : spentTotal, sub: everydayNow },
                ]} />
              {budgetSmart?.smart?.headline && (
                <div className="rounded-2xl bg-brand/[0.07] px-4 py-3.5">
                  <span className="mb-1 flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-brand"><Sparkles size={12} aria-hidden /> Smart help</span>
                  <p className="text-[15px] leading-snug text-ink">{budgetSmart.smart.headline}</p>
                </div>
              )}
              {budgetSmart && !budgetSmart.saved && <SmartNoteLoader kind="budget" />}
              <FoundRow suggestions={suggestions} accounts={accounts} today={today} />
            </div></Slide>)}

            {part && drill && (<Slide key={part} from="right"><div key={key} className="month-fade grid grid-cols-[minmax(0,1fr)] gap-6">
            <DrillHeader {...drill} />
            <MonthLeft name={monthName} past={mode === "past"} className="-mb-2 rounded-full px-4 py-2" />

            {part === "income" && (<>
              <DrillHero {...(mode === "plan" ? { cents: incomeTotal, caption: "coming in this month" } : { cents: inDone, of: incomeTotal, caption: "in of" })} />
              <ListGroup>
                {incomeTiles.length ? <RecurringTiles layout="rows" tiles={incomeTiles} accounts={accounts} today={today} edit={edit} /> : <p className="px-4 py-3 text-sm text-muted">No paychecks yet. Add one, or connect your bank.</p>}
                {otherIn.length > 0 && <OtherRow label="Other money in" items={otherIn} sign={1} />}
                {hasAccounts && <AddButton row what="rule" accounts={accounts} today={today} label="Add a paycheck" />}
              </ListGroup>
            </>)}

            {part === "bills" && (<>
              <DrillHero section="bills" {...(mode === "plan" ? { cents: billsTotal, caption: "in bills this month" } : { cents: billsDone, of: billsTotal, caption: "paid of" })} />
              <PartFunnel blocks={mapBlocks} part="bills" income={incomeTotal} />
              <ListGroup label="This month" hint="Tap an amount to change it">
                {billTiles.length > 0 ? <RecurringTiles layout="rows" tiles={billTiles} accounts={accounts} today={today} edit={edit} /> : <p className="px-4 py-3 text-sm text-muted">No bills yet.</p>}
                {otherBills.length > 0 && <OtherRow label="Other bills" items={otherBills} sign={-1} />}
                {hasAccounts && <AddButton row what="rule" accounts={accounts} today={today} label="Add a bill" />}
              </ListGroup>
              <FoundRow suggestions={suggestions} accounts={accounts} today={today} />
            </>)}

            {part === "save" && (<>
              <DrillHero section="save" {...(mode === "plan" ? { cents: saveTotal, caption: "to savings and debt this month" } : { cents: saveDone, of: saveTotal, caption: "done of" })} />
              <PartFunnel blocks={mapBlocks} part="save" income={incomeTotal} />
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
              <DrillHero cents={spentTotal} of={everydayTotal} section="everyday" caption="spent of" />
              <PartFunnel blocks={mapBlocks} part="everyday" income={incomeTotal} />
              <TxnDrillProvider txns={txns} accounts={accounts} today={today}>
                {dash ? (
                  <PlanProvider value={{ snapshot, today, nextPayday: dash.nextPayday, events: dash.planned, calendarIncomplete: dash.coverage.incomplete }}>
                    <EverydayRows start={cat} rows={shown} monthKey={edit.month} monthName={monthName} mode={mode} history={report} items={catItems} plans={Object.fromEntries(dash.allEvents.filter((v) => ahead.some((i) => i.key === `p-${v.event.id}`)).map((v) => [v.event.id, v]))} />
                  </PlanProvider>
                ) : (
                  <EverydayRows start={cat} rows={shown} monthKey={edit.month} monthName={monthName} mode={mode} history={report} items={catItems} />
                )}
              </TxnDrillProvider>
              {plannedTiles.length > 0 && (
                <ListGroup label="Repeating everyday buys">
                  <RecurringTiles layout="rows" tiles={plannedTiles} accounts={accounts} today={today} edit={edit} />
                </ListGroup>
              )}
            </>)}
            </div></Slide>)}
          </BudgetEditsProvider>);
        })()}

        {section === "transactions" && (<>
          {ai && <TidyNames count={namesToTidy(snapshot, namesTried(snapshot), 60).length} />}
          {ai && <CategoryFixReview smart initial={fixes} />}
          <TransactionList action={hasAccounts ? <AddButton soft what="transaction" accounts={accounts} today={today} /> : undefined} txns={txns} accounts={accounts} today={today} monthStart={monthStart} report={report} catItems={catItems} categories={yourCategories} rules={snapshot.rules} />
          <ListGroup label="Transfers & card payments">
            {transfers.length === 0 && <p className="px-4 py-3 text-sm text-muted">None yet.</p>}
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
    </>
  );
}

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const monthTitle = (d: string) => `${MONTH_NAMES[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;

/** How fixed costs compare: each repeating item as a share of a month's income, and over time (for Insights). */
export function FixedCostsCard({ snapshot, today }: { snapshot: ViewProps["snapshot"]; today: ViewProps["today"] }) {
  const accounts = snapshot.accounts;
  const live = snapshot.rules.filter((r) => r.active !== false && r.kind !== "card_payment" && r.kind !== "transfer");
  const incomeCents = live.filter((r) => r.kind === "income").reduce((t, r) => t + monthlyEquivalent(r), 0);
  const bills: BillShare[] = live.filter((r) => r.kind !== "income" && r.kind !== "expense").map((r) => ({ name: r.name, category: r.category ?? null, monthlyCents: monthlyEquivalent(r), kind: r.kind === "savings_transfer" ? "savings" : r.kind === "loan_payment" ? "debt" : "bill", note: accounts.find((a) => a.id === r.accountId)?.kind === "credit_card" && !r.toAccountId ? "on card" : undefined }));
  if (!bills.length) return null;
  const months = monthBuckets(today);
  const next = [1, 2].map((k) => { const m = addMonths(startOfMonth(today), k); return { label: MONTH_NAMES[Number(m.slice(5, 7)) - 1]!.slice(0, 3), start: m, end: endOfMonth(m), current: false }; });
  const byMonth: Record<string, FlowItem[]> = {};
  const bars: HistBar[] = [...months, ...next].map((b) => {
    const list = flowItems(snapshot, today, b).out.filter((i) => i.kind === "bill" || i.kind === "savings");
    byMonth[b.start] = list;
    const total = list.reduce((t, i) => t + i.cents, 0);
    const done = list.filter((i) => i.when === "done").reduce((t, i) => t + i.cents, 0);
    const kind = b.current ? "now" : b.start > today ? "ahead" : "past";
    return { key: b.start, label: b.label, title: `${MONTH_NAMES[Number(b.start.slice(5, 7)) - 1]} ${b.start.slice(0, 4)}`, cents: total, kind, doneCents: kind === "now" ? done : undefined };
  });
  return <BillsOverview incomeCents={incomeCents} bills={bills} months={bars} byMonth={byMonth} />;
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
