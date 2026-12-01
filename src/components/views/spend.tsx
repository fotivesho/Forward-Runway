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
import { MonthTiles } from "@/components/month-tiles";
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


/** Spend: what repeats (tiles), cash flow, then every transaction with its category. Edits open in pop-ups. */
export function SpendView({ snapshot, today, nowIso, demo = false, section = "overview", month: monthParam }: ViewProps & { section?: "overview" | "transactions" | "bills"; month?: string }) {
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
  const plans = dash ? dash.allEvents.map((v) => ({ id: v.event.id, title: v.event.title, date: v.event.date, cents: v.advice?.capCents ?? 0, category: v.event.category })) : [];
  // Per-category history for the one category pop-up used everywhere.
  const report = spendingReport(snapshot, today, 6);
  const catItems = categoryItems(snapshot, today, report[0]!.month);

  return (
    <>
      <PageHeader
        title="Money"
        subtitle={section === "overview"
          ? "Your month: money in, bills (each one with this month's amount), and your everyday budget. Tap anything to see what's in it or change it."
          : section === "bills"
            ? "Everything that repeats (paychecks, rent, subscriptions, savings moves) and transfers between your accounts."
            : "Every purchase and deposit. Search, filter by category, tap one to see its history or change it."}
      />
      <MoneyTabs base={demo ? "/demo" : "/app"} />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
        {section === "overview" && (() => {
          // Fixed costs: each repeating item as a monthly amount, against a month of income ("usually").
          const live = snapshot.rules.filter((r) => r.active !== false && r.kind !== "card_payment" && r.kind !== "transfer");
          const incomeCents = live.filter((r) => r.kind === "income").reduce((t, r) => t + monthlyEquivalent(r), 0);
          // A card statement isn't a cost: it pays for things already counted (on-card bills here, everyday purchases elsewhere).
          const bills: BillShare[] = live.filter((r) => r.kind !== "income" && r.kind !== "expense").map((r) => ({ name: r.name, category: r.category ?? null, monthlyCents: monthlyEquivalent(r), kind: r.kind === "savings_transfer" ? "savings" : r.kind === "loan_payment" ? "debt" : "bill", note: accounts.find((a) => a.id === r.accountId)?.kind === "credit_card" && !r.toAccountId ? "on card" : undefined }));
          const billsCents = bills.reduce((t, b) => t + b.monthlyCents, 0);
          const billsOnlyCents = bills.filter((b) => b.kind === "bill").reduce((t, b) => t + b.monthlyCents, 0);
          const saveCents = bills.filter((b) => b.kind !== "bill").reduce((t, b) => t + b.monthlyCents, 0);
          // Over time: six months back, the next two ahead.
          const next = [1, 2].map((k) => { const m = addMonths(startOfMonth(today), k); return { label: MONTH_NAMES[Number(m.slice(5, 7)) - 1]!.slice(0, 3), start: m, end: endOfMonth(m), current: false }; });
          const fixedOf = (items: FlowItem[]) => items.filter((i) => i.kind === "bill" || i.kind === "savings");
          const byMonth: Record<string, FlowItem[]> = {};
          const bars: HistBar[] = [...months, ...next].map((b) => {
            const list = fixedOf(flowItems(snapshot, today, b).out);
            byMonth[b.start] = list;
            const total = list.reduce((t, i) => t + i.cents, 0);
            const done = list.filter((i) => i.when === "done").reduce((t, i) => t + i.cents, 0);
            const kind = b.current ? "now" : b.start > today ? "ahead" : "past";
            return { key: b.start, label: b.label, title: `${MONTH_NAMES[Number(b.start.slice(5, 7)) - 1]} ${b.start.slice(0, 4)}`, cents: total, kind, doneCents: kind === "now" ? done : undefined };
          });
          // This month, one source for the card and the rows: the same items the month card adds up.
          const flow = flowItems(snapshot, today, selBucket, plans);
          // Another month's budget is built as of that month (a month ahead: from your habits and what's scheduled).
          const budgetPlan = buildBudget(snapshot, isNow ? today : isFuture ? selStart : selEnd, plans);
          const everydayBudget = budgetPlan.categories.filter((c) => !c.bill && c.group !== "savings").reduce((t, c) => t + c.budgetCents, 0);
          const billFlow = flow.out.filter((i) => i.kind === "bill");
          const saveFlow = flow.out.filter((i) => i.kind === "savings");
          const byRule = (r: RecurringRule, list: FlowItem[]) =>
            list.filter((i) => i.key.startsWith(`r-${r.id}-`) || (i.txnId && looksLike(r, snapshot.transactions.find((t) => t.id === i.txnId)!)));
          const withMonth = (t: RuleTile, list: FlowItem[]): RuleTile => {
            const mine = byRule(t.rule, list);
            if (!mine.length) return { ...t, month: { cents: 0, paid: false, due: null, changed: false } };
            const coming = mine.filter((i) => i.when === "coming").sort((a, b) => (a.date < b.date ? -1 : 1));
            return { ...t, month: { cents: mine.reduce((u, i) => u + i.cents, 0), paid: coming.length === 0, due: coming[0]?.date ?? null, changed: t.month?.changed ?? false } };
          };
          const ruleTiles = (kinds: RecurringRule["kind"][]) => snapshot.rules.filter((r) => kinds.includes(r.kind)).map(tile);
          const incomeTiles = ruleTiles(["income"]).map((t) => withMonth(t, flow.in));
          const billTiles = ruleTiles(["bill", "subscription"]).map((t) => withMonth(t, billFlow));
          const plannedTiles = ruleTiles(["expense"]).map((t) => withMonth(t, flow.out.filter((i) => i.kind === "plan" || i.kind === "spending")));
          const saveTiles = ruleTiles(["loan_payment", "savings_transfer"]).map((t) => withMonth(t, saveFlow));
          // Bills this month that aren't a repeating item (a one-off utility charge): one row, so the total matches the month card.
          const ruled = new Set(snapshot.rules.flatMap((r) => byRule(r, billFlow).map((i) => i.key)));
          const otherBills = billFlow.filter((i) => !ruled.has(i.key));
          const ruledIn = new Set(snapshot.rules.flatMap((r) => byRule(r, flow.in).map((i) => i.key)));
          const otherIn = flow.in.filter((i) => !ruledIn.has(i.key));
          return (<>
            <MonthTiles month={monthTitle(selStart)} nav={nav} future={isFuture ? { everydayCents: everydayBudget } : undefined} past={!isNow && !isFuture} budgets={budgetPlan.categories.filter((c) => !c.bill && c.group !== "savings").map((c) => ({ category: c.category, budgetCents: c.budgetCents, spentCents: c.spentCents }))} items={flow} today={today} usual={{ income: incomeCents, bills: billsOnlyCents, save: saveCents }} limit={dash && isNow ? { cents: dash.plan.todayCap.capCents, until: formatShort(dash.plan.allowance.current.end), href: base } : undefined} />

            <Card id="money-in" title={<span className="flex items-center gap-2"><Glyph name="income" size="sm" />Money in</span>} action={<span className="font-num text-lg text-display"><Money cents={flow.in.reduce((t, i) => t + i.cents, 0)} whole /></span>}>
              {incomeTiles.length ? <RecurringTiles layout="rows" tiles={incomeTiles} accounts={accounts} today={today} /> : <p className="text-sm text-muted">No paychecks set up yet. Add one under Bills with + Add, or let us find it once your bank is connected.</p>}
              {otherIn.length > 0 && <OtherRow label="Other money in" items={otherIn} sign={1} />}
            </Card>

            <Card id="bills" title={<span className="flex items-center gap-2"><Glyph name="bill" size="sm" />Bills</span>} action={<span className="flex items-center gap-2"><span className="font-num text-lg text-display"><Money cents={billFlow.reduce((t, i) => t + i.cents, 0)} whole /></span>{hasAccounts && <AddButton what="rule" accounts={accounts} today={today} />}</span>}>
              {!hasAccounts && <EmptyState title="Add an account first">Repeating items need an account to come from or go to.</EmptyState>}
              <RecurringSuggestions suggestions={suggestions} accounts={accounts} today={today} />
              {billTiles.length > 0 && <RecurringTiles layout="rows" tiles={billTiles} accounts={accounts} today={today} />}
              {otherBills.length > 0 && <OtherRow label="Other bills this month" items={otherBills} sign={-1} />}
              <div className="mt-4 border-t border-line pt-3">
                <Disclosure summary={<>How your fixed costs compare · <Money cents={billsCents} whole /> in a typical month</>}>
                  <BillsOverview incomeCents={incomeCents} bills={bills} months={bars} byMonth={byMonth} />
                </Disclosure>
              </div>
            </Card>

            {(saveTiles.length > 0 || saveFlow.length > 0) && (
              <Card id="savings" title={<span className="flex items-center gap-2"><Glyph name="save" size="sm" />Savings &amp; debt</span>} action={<span className="font-num text-lg text-display"><Money cents={saveFlow.reduce((t, i) => t + i.cents, 0)} whole /></span>}>
                <RecurringTiles layout="rows" tiles={saveTiles} accounts={accounts} today={today} />
              </Card>
            )}


            <TxnDrillProvider txns={txns} accounts={accounts} today={today}><BudgetView compact planning={isFuture ? MONTH_NAMES[Number(selStart.slice(5, 7)) - 1] : undefined} extra={plannedTiles.length > 0 ? (
              <div className="card p-4 sm:p-5">
                <p className="mb-1 flex items-center justify-between text-sm font-semibold text-ink"><span className="flex items-center gap-2"><Glyph name="plan" size="sm" />Planned</span><span className="text-xs font-normal text-faint">repeating everyday buys</span></p>
                <RecurringTiles layout="rows" tiles={plannedTiles} accounts={accounts} today={today} />
              </div>
            ) : undefined} plan={budgetPlan} demo={demo} history={report} items={catItems} /></TxnDrillProvider>

            <Card title="Transfers & card payments" action={hasAccounts ? <AddButton what="transfer" accounts={accounts} today={today} /> : undefined}>
              {transfers.length === 0 ? (
                <p className="text-sm text-muted">None yet.</p>
              ) : (
                <Disclosure summary={`${transfers.length} recent`}>
                  <ul className="divide-y divide-line">
                    {transfers.map((t) => (
                      <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                        <span><span className="mr-2 text-faint tabular">{formatShort(t.date)}</span>{accountName(t.fromAccountId)} → {accountName(t.toAccountId)}{t.note ? ` · ${t.note}` : ""} {t.cleared && <Badge>In balance</Badge>}</span>
                        <span className="flex items-center gap-2"><Money cents={t.amountCents} className="font-semibold" /><QuickAction action={deleteTransfer} fields={{ id: t.id }} confirm="Delete this transfer?" label="Delete transfer">✕</QuickAction></span>
                      </li>
                    ))}
                  </ul>
                </Disclosure>
              )}
            </Card>
          </>);
        })()}

        {section === "transactions" && (<>
        <Card title="Transactions" action={hasAccounts ? <AddButton what="transaction" accounts={accounts} today={today} /> : undefined}>
          <TransactionList txns={txns} accounts={accounts} today={today} monthStart={monthStart} report={report} catItems={catItems} categories={yourCategories} rules={snapshot.rules} />
        </Card>
        </>)}

      </div>
    </>
  );
}

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const monthTitle = (d: string) => `${MONTH_NAMES[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;
