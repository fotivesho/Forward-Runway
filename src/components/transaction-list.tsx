"use client";

import { createContext, useContext, useEffect, useRef, useState, useTransition } from "react";
import { CategoryMenu } from "./category-menu";
import { Check, Pencil, Repeat, Search, Lightbulb, SlidersHorizontal } from "lucide-react";
import { ActivityHero } from "./activity-hero";
import { activityMonth, everydayTxn } from "@/lib/view/activity";
import { NewCategoryButton } from "./new-category";
import { bulkTransactions, deleteRule, deleteTransaction, excludeTransaction, markOneOff, saveMonthEstimate, saveRule, saveTxnNote, setTransactionCategory, setTransactionDate, updateTransactionQuick } from "@/app/app/actions";
import { usePathname, useRouter } from "next/navigation";
import { addDays, addMonths, dayOfWeek, formatLong, formatShort, type ISODate } from "@/lib/dates";
import { describeSchedule, nextOccurrence, type Account, type OneTimeTransaction, type RecurringRule } from "@/lib/engine";
import { RuleForm, TransactionForm } from "./entity-forms";
import { ActionForm, DemoCtx, QuickAction, Submit } from "./form";
import { centsToInput } from "@/lib/money";
import { Modal } from "./modal";
import { Dropdown, accountGlyph } from "./dropdown";
import { CategoryReport } from "./reports-view";
import type { CategoryItem, SpendingReport } from "@/lib/view/budget";
import { Money } from "./privacy";
import { PlansCtx, TxnPlan, type TxnPlanItem } from "./txn-plan";
import { Badge, Disclosure, EmptyState } from "./ui";
import { HistoryChart } from "./history-chart";
import { Info } from "./info";
import { useAliases } from "./aliases";
import { cleanName } from "@/lib/view/recurring";
import { unmatchMerchant } from "@/app/app/ai-actions";
import { nextFor, repeatsOf, ruleFor, type RepeatFrequency, type Repeats } from "@/lib/view/repeats";
import { inPeriod, itemStats, PERIOD_LABEL, sameThing, txnHistory, type HistoryView, type StatPeriod } from "@/lib/view/history";
import { APP_NAME } from "@/lib/brand";
import { Glyph } from "@/components/icon";
import { isNotSpending, notSpendingTxn } from "@/lib/categories";
import { TxnDrillProvider, useTxnDrill } from "./txn-drill";
import { CategoryEditButton } from "./category-editor";
import { ChevronLeft } from "lucide-react";


/** Every transaction, newest first, grouped by day. Category chips (with totals) filter the list. */
export function TransactionList({
  txns,
  accounts,
  today,
  monthStart,
  report = [],
  catItems = {},
  categories = [],
  rules = [],
  plans = [],
  oneOff = {},
  action,
}: {
  /** This month's one-offs by category (budget.ts), measured aside as on Today and Budget. */
  oneOff?: Record<string, number>;
  /** Beside the search: "+ Add". */
  action?: React.ReactNode;
  txns: OneTimeTransaction[];
  accounts: Account[];
  today: ISODate;
  monthStart: ISODate;
  /** Per category: spending by month and by week, shown when you tap the category. */
  report?: SpendingReport;
  /** Per category, what's counted in it (for the category pop-up). */
  catItems?: Record<string, CategoryItem[]>;
  /** Your categories, most used first. */
  categories?: string[];
  /** Repeating items, to tell when a transaction already is one. */
  rules?: RecurringRule[];
  /** Finished plans and their charges, so a charge can be paired with its plan (or unpaired). */
  plans?: TxnPlanItem[];
}) {
  const [repeat, setRepeat] = useState(false);
  const home = usePathname()?.startsWith("/demo") ? "/demo" : "/app";
  const [cat, setCatRaw] = useState<string | null>(null);
  const [period, setPeriod] = useState<{ start: ISODate; end: ISODate; label: string } | null>(null);
  const [q, setQ] = useState("");
  const [acct, setAcct] = useState<string>("");
  const [range, setRange] = useState<string>("");
  // Day of the week ("6" = Saturdays); Insights' "Your week" links here with ?day=.
  const [wd, setWd] = useState<string>("");
  useEffect(() => {
    const d = new URLSearchParams(window.location.search).get("day");
    if (d && /^[0-6]$/.test(d)) setWd(d);
  }, []);
  const setCat = (c: string | null) => { setCatRaw(c); setPeriod(null); };
  const [open, setOpen] = useState<string | null>(null);
  const demo = useContext(DemoCtx);
  const [startCat, setStartCat] = useState(false);
  const [catOpen, setCatOpen] = useState(false);
  // Show the latest days first; older ones a tap away.
  const [days, setDays] = useState(10);
  const name = (id: string) => accounts.find((a) => a.id === id)?.name ?? "Deleted account";
  const aliases = useAliases();
  const repeats = (t: OneTimeTransaction) => !!ruleFor(t, rules, aliases);
  const onCard = (id: string) => accounts.find((a) => a.id === id)?.kind === "credit_card";

  const query = q.trim().toLowerCase();
  const matches = (t: OneTimeTransaction) =>
    !query ||
    t.description.toLowerCase().includes(query) ||
    (t.category ?? "").toLowerCase().includes(query) ||
    name(t.accountId).toLowerCase().includes(query) ||
    (/^[\d.,$]+$/.test(query) && (t.amountCents / 100).toFixed(2).includes(query.replace(/[$,]/g, "")));
  // Time range: a quick pick, unless a bar in a chart already chose a period.
  const ranges: Record<string, { label: string; from: ISODate; to: ISODate }> = {
    month: { label: "This month", from: monthStart, to: "9999-12-31" },
    last: { label: "Last month", from: addMonths(monthStart, -1), to: addDays(monthStart, -1) },
    "90": { label: "Last 90 days", from: addDays(today, -89), to: "9999-12-31" },
    year: { label: "This year", from: `${today.slice(0, 4)}-01-01`, to: "9999-12-31" },
    // Any of the last 12 months.
    ...Object.fromEntries(
      Array.from({ length: 12 }, (_, k) => {
        const m = addMonths(monthStart, -k);
        const end = addDays(addMonths(m, 1), -1);
        return [`m:${m.slice(0, 7)}`, { label: new Date(`${m}T12:00:00Z`).toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" }), from: m, to: end }];
      }),
    ),
  };
  const r = range ? ranges[range] : null;
  const acctName = acct ? name(acct) : null;
  // Chips: spending per category for the chosen account and time (this month by default), biggest first.
  const chipFrom = r?.from ?? monthStart;
  const everyday = everydayTxn(rules);
  const totals = new Map<string, number>();
  const fixedTotals = new Map<string, number>();
  for (const t of txns) {
    if (t.direction !== "out" || t.status !== "posted" || t.date < chipFrom || t.date > today || (r && t.date > r.to) || (acct && t.accountId !== acct) || (wd && dayOfWeek(t.date) !== Number(wd)) || notSpendingTxn(t)) continue;
    const c = t.category ?? "Other";
    // Everyday spending (what the card above counts) in its own chips; bills and repeating charges after, apart.
    const fixed = !everyday(t);
    (fixed ? fixedTotals : totals).set(c, ((fixed ? fixedTotals : totals).get(c) ?? 0) + t.amountCents);
  }
  const chips = [...totals.entries()].sort((a, b) => b[1] - a[1]);
  const fixedChips = [...fixedTotals.entries()].filter(([c]) => !totals.has(c)).sort((a, b) => b[1] - a[1]);
  // Every category you have transactions in, most used first, for the Category menu.
  const used = new Map<string, number>();
  for (const t of txns) {
    if (acct && t.accountId !== acct) continue;
    const c = t.category ?? "Other";
    used.set(c, (used.get(c) ?? 0) + 1);
  }
  const allCats = [...used.entries()].sort((a, b) => b[1] - a[1]).map(([c]) => c);
  const shown = txns.filter(
    (t) =>
      (!cat || (t.category ?? "Other") === cat) &&
      (!period || (t.date >= period.start && t.date <= period.end)) &&
      (!r || (t.date >= r.from && t.date <= r.to)) &&
      (!acct || t.accountId === acct) &&
      (!wd || dayOfWeek(t.date) === Number(wd)) &&
      matches(t),
  );
  const filtered = !!(period || query || r || acct || wd);
  const outTotal = shown.filter((t) => t.direction === "out").reduce((a, t) => a + t.amountCents, 0);
  const inTotal = shown.filter((t) => t.direction === "in").reduce((a, t) => a + t.amountCents, 0);
  const [quick, setQuick] = useState<string | null>(null);
  const [showFilters, setShowFilters] = useState(false);
  const [catNow, setCatNow] = useState<Record<string, string | null>>({});
  // Select several at once: category, leave out of spending, delete.
  const [picking, setPicking] = useState(false);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [bulkCat, setBulkCat] = useState(false);
  const [bulkNote, setBulkNote] = useState<string | null>(null);
  const [bulkBusy, startBulk] = useTransition();
  const demoMode = useContext(DemoCtx);
  const bulkRouter = useRouter();
  const toggleChosen = (id: string) => setChosen((c) => { const n = new Set(c); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const endPick = () => { setPicking(false); setChosen(new Set()); setBulkCat(false); };
  const allLeftOut = chosen.size > 0 && txns.filter((t) => chosen.has(t.id)).every((t) => t.excluded);
  const runBulk = (what: "category" | "exclude" | "include" | "delete", category?: string) => {
    if (demoMode) { setBulkNote("Demo: changes aren't saved."); return endPick(); }
    if (what === "delete" && !window.confirm(`Delete ${chosen.size === 1 ? "this transaction" : `${chosen.size} transactions`}?`)) return;
    const ids = [...chosen];
    startBulk(async () => {
      const res = await bulkTransactions(ids, what, category);
      if (res.ok && what === "category") setCatNow((m) => { const n = { ...m }; for (const id of ids) n[id] = category ?? null; return n; });
      setBulkNote(res.ok ? (what === "delete" ? `Deleted ${res.count}.` : "Done.") : "Couldn't do that. Try again.");
      endPick();
      bulkRouter.refresh();
    });
  };
  const catOf = (t: OneTimeTransaction) => (t.id in catNow ? catNow[t.id]! : t.category ?? null);
  const current = open ? (txns.find((t) => t.id === open) ?? null) : null;
  const groups = new Map<ISODate, OneTimeTransaction[]>();
  for (const t of shown) groups.set(t.date, [...(groups.get(t.date) ?? []), t]);

  if (txns.length === 0) {
    return <EmptyState icon="spend" title="No transactions yet" action={<a className="btn btn-primary btn-sm" href={home + "/accounts"}>Connect a bank</a>}>Connect a bank and they show up on their own, or add one with + Add.</EmptyState>;
  }
  return (
    <div className={picking ? "pb-20" : undefined}>
      <ActivityHero m={activityMonth(txns, today, rules, oneOff)} today={today} />
      <div className="mb-3 flex items-center gap-2">
        <label className="flex min-w-0 flex-1 items-center gap-2 rounded-full bg-surface-2/80 px-4 ring-brand/50 focus-within:ring-1">
          <Search size={16} className="text-faint" aria-hidden />
          <span className="sr-only">Search transactions</span>
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" className="pill-input min-w-0 flex-1 border-0 bg-transparent py-2.5 text-[15px] text-ink outline-none ring-0 placeholder:text-faint focus:ring-0" />
        </label>
        <button type="button" onClick={() => setShowFilters((v) => !v)} aria-expanded={showFilters || !!(acct || range || wd)} aria-label="Filters" title="Filters" className={`press flex size-11 shrink-0 items-center justify-center rounded-full ${acct || range || wd ? "bg-brand text-brand-ink" : "bg-surface-2/80 text-ink"}`}><SlidersHorizontal size={17} aria-hidden /></button>
        {picking ? <button type="button" onClick={endPick} className="tap shrink-0 px-1 text-[15px] font-semibold text-brand-strong">Done</button> : action}
      </div>
      {bulkNote && <p className="mb-2 px-1.5 text-[13px] text-muted" aria-live="polite">{bulkNote}</p>}
      {(showFilters || !!(acct || range || wd)) && <div className="-mx-1 -mt-1 mb-3 flex gap-2 overflow-x-auto px-1 pb-0.5">
        {/* Select lives with the filters: picking several transactions to change at once. */}
        {!picking && <button type="button" onClick={() => { setPicking(true); setBulkNote(null); setShowFilters(false); }} className="press min-h-11 shrink-0 rounded-full bg-surface-2/80 px-4 text-[15px] font-semibold text-brand-strong">Select several</button>}
        <FilterSelect label="Account" value={acct} onChange={setAcct} options={[{ value: "", label: "All accounts", icon: "bank" }, ...accounts.filter((a) => !a.archived && txns.some((t) => t.accountId === a.id)).map((a) => ({ value: a.id, label: a.name, icon: accountGlyph(a.kind) }))]} />
        <FilterSelect label="Time" value={range} onChange={(v) => { setRange(v); setPeriod(null); }} options={[{ value: "", label: "Any time", icon: "plan" }, ...Object.entries(ranges).map(([k, v]) => ({ value: k, label: v.label, icon: "plan" }))]} />
        <FilterSelect label="Category" value={cat ?? ""} onChange={(v) => setCat(v || null)} options={[{ value: "", label: "All categories", icon: "spend" }, ...allCats.map((c) => ({ value: c, label: c, icon: c }))]} />
        <FilterSelect label="Day of the week" value={wd} onChange={setWd} options={[{ value: "", label: "Any day", icon: "plan" }, ...[1, 2, 3, 4, 5, 6, 0].map((d) => ({ value: String(d), label: ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"][d]!, icon: "plan" }))]} />
      </div>}
      {(
        <div className="-mx-1 mb-3 flex gap-1.5 overflow-x-auto px-1 pb-1 pr-8" style={{ maskImage: "linear-gradient(to right, #000 calc(100% - 28px), transparent)", WebkitMaskImage: "linear-gradient(to right, #000 calc(100% - 28px), transparent)" }} role="group" aria-label="Categories, with totals for the chosen account and time">
          <button type="button" onClick={() => setCat(null)} aria-pressed={cat === null} className={chip(cat === null)}>All</button>
          {chips.map(([c, cents]) => (
            <button key={c} type="button" onClick={() => setCat(cat === c ? null : c)} aria-pressed={cat === c} className={chip(cat === c)}>
              <Glyph name={c} size="xs" bare /> {c} <Money cents={cents} whole className="font-semibold" />
            </button>
          ))}
          {fixedChips.length > 0 && <span aria-hidden className="my-1.5 w-px shrink-0 bg-line" />}
          {fixedChips.map(([c, cents]) => (
            <button key={c} type="button" onClick={() => setCat(cat === c ? null : c)} aria-pressed={cat === c} aria-label={`${c}, bills ${Math.round(cents / 100)} dollars`} className={chip(cat === c)}>
              <Glyph name={c} size="xs" bare /> {c} <span className="text-faint">bill <Money cents={cents} whole /></span>
            </button>
          ))}
          {cat && !totals.has(cat) && !fixedTotals.has(cat) && (
            <button type="button" onClick={() => setCat(null)} aria-pressed className={chip(true)}>
              <Glyph name={cat} size="xs" bare /> {cat} ✕
            </button>
          )}
          <NewCategoryButton label="New" />
        </div>
      )}
      {cat && report.length > 0 && (
        <button type="button" onClick={() => setCatOpen(true)} className="press mb-4 flex w-full items-center gap-3 rounded-3xl bg-surface px-4 py-3 text-left shadow-[var(--card-shadow)]">
          <Glyph name={cat} size="md" />
          <span className="min-w-0 flex-1">
            <span className="block text-[16px] font-semibold text-ink">{cat}</span>
            <span className="block text-[13px] text-faint">Over time, average and trend</span>
          </span>
          <span aria-hidden className="text-xl text-faint/70">›</span>
        </button>
      )}
      {cat && catOpen && (
        <Modal open onClose={() => setCatOpen(false)} icon={cat} title={cat} action={<CategoryEditButton name={cat} onChanged={(r) => { setCatOpen(false); setCat(r.renamed ?? null); }} />} subtitle="Last 6 months">
          <TxnDrillProvider txns={txns} accounts={accounts} today={today}>
            <CategoryReport cat={cat} data={report} items={catItems[cat] ?? []} />
          </TxnDrillProvider>
        </Modal>
      )}
      {filtered && (
        <div className="mb-3 flex items-center justify-between gap-2 rounded-2xl bg-surface-2/70 px-3 py-2" aria-live="polite">
          <span className="min-w-0 text-sm text-muted">
            <span className="font-semibold text-ink">{[cat, acctName, period?.label ?? r?.label, wd && ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"][Number(wd)], query && `“${q.trim()}”`].filter(Boolean).join(" · ")}</span>
            {" "}· {shown.length} {shown.length === 1 ? "transaction" : "transactions"}
          </span>
          <span className="flex shrink-0 items-center gap-2">
            <span className="font-num text-lg leading-none text-display">
              {outTotal > 0 && <Money cents={-outTotal} sign />}
              {inTotal > 0 && <> {outTotal > 0 && " "}<Money cents={inTotal} sign tone="in" /></>}
              {outTotal === 0 && inTotal === 0 && <Money cents={0} />}
            </span>
            <button type="button" onClick={() => { setPeriod(null); setQ(""); setAcct(""); setRange(""); setWd(""); }} className="text-xs font-semibold text-brand">Clear</button>
          </span>
        </div>
      )}
      {filtered && shown.length === 0 && <p className="py-6 text-center text-sm text-muted">Nothing matches.</p>}
      <div className="space-y-4">
        {[...groups.entries()].slice(0, days).map(([date, list]) => {
          const dayOut = list.filter((t) => t.direction === "out").reduce((s, t) => s + t.amountCents, 0);
          return (
            <section key={date} aria-label={formatLong(date)}>
              <h3 className="flex justify-between px-1.5 pb-1.5 text-[13px] font-bold text-muted">
                <span>{date === today ? "Today" : date.slice(0, 4) === today.slice(0, 4) ? formatLong(date).replace(/, \d{4}$/, "") : formatLong(date)}</span>
                {/* A day's total only says something when there's more than one charge to add up. */}
                {dayOut > 0 && list.filter((t) => t.direction === "out").length > 1 && <Money cents={-dayOut} sign className="tabular" />}
              </h3>
              <ul className="list-group divide-y divide-line/70 px-[18px]" style={{ borderRadius: 20 }}>
                {list.map((t) => picking ? (
                  <li key={t.id}>
                    <button type="button" onClick={() => toggleChosen(t.id)} aria-pressed={chosen.has(t.id)} className="press flex w-full items-center gap-3 px-4 py-3 text-left">
                      <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 ${chosen.has(t.id) ? "border-brand bg-brand text-brand-ink" : "border-faint/50"}`}>{chosen.has(t.id) && <Check size={14} strokeWidth={3} aria-hidden />}</span>
                      <Glyph name={catOf(t) ?? (t.direction === "in" ? "income" : "spend")} size="md" />
                      <span className="min-w-0 flex-1 truncate text-[16px] font-semibold text-ink">{t.description}</span>
                      <Money cents={t.direction === "in" ? t.amountCents : -t.amountCents} sign tone={t.direction === "in" ? "in" : undefined} className={`shrink-0 text-[16px] font-semibold tabular ${t.direction === "in" ? "" : "text-ink"}`} />
                    </button>
                  </li>
                ) : (
                  <li key={t.id} className={`press relative flex items-center ${quick === t.id ? "z-40" : ""}`}>
                    <span className="relative py-1.5 pl-0.5">
                      <button type="button" data-cat-toggle onClick={() => setQuick(quick === t.id ? null : t.id)} aria-label={`Category: ${catOf(t) ?? "none"}. Change category of ${t.description}`} aria-haspopup="listbox" aria-expanded={quick === t.id} className={`block rounded-lg transition active:scale-90 ${quick === t.id ? "ring-2 ring-ink ring-offset-2 ring-offset-surface" : ""}`}>
                        <Glyph name={catOf(t) ?? (t.direction === "in" ? "income" : "spend")} size="sm" />
                      </button>
                      {quick === t.id && (
                        <RowCategory
                          txn={{ ...t, category: catOf(t) ?? undefined }}
                          txns={txns}
                          categories={categories}
                          onClose={() => setQuick(null)}
                          onChanged={(c, scope) => setCatNow((m) => {
                            const next = { ...m };
                            for (const x of scope === "all" ? txns.filter((x) => x.direction === t.direction && sameThing(x.description, t.description, aliases)) : [t]) next[x.id] = c;
                            return next;
                          })}
                        />
                      )}
                    </span>
                    <button type="button" onClick={() => { setStartCat(false); setOpen(t.id); }} aria-haspopup="dialog" aria-label={`${t.description}, ${[catOf(t) ?? "Uncategorized", name(t.accountId)].join(", ")}`} className="flex min-w-0 flex-1 items-center gap-2 py-2 pl-3 pr-0.5 text-left">
                      <span className="min-w-0 flex-1">
                        <span className="flex min-w-0 items-center gap-1.5 text-[15px] font-semibold text-ink">
                          <span className="truncate">{t.description}</span>
                          {repeats(t) && <Repeat size={12} strokeWidth={2.6} className="shrink-0 text-brand" aria-label="Repeating" />}
                          {t.note && <Pencil size={11} strokeWidth={2.4} className="shrink-0 text-faint" aria-label="Has a note"><title>{t.note}</title></Pencil>}
                          {t.status === "planned" && <span className="shrink-0 text-[13px] font-medium text-faint">planned</span>}
                        </span>
                        {/* The category in words, so the icon never has to be guessed. */}
                        <span className="block truncate text-[13px] leading-tight text-muted">{catOf(t) ?? (t.direction === "in" ? "Income" : "Uncategorized")}</span>
                      </span>
                      <Money cents={t.direction === "in" ? t.amountCents : -t.amountCents} sign tone={t.direction === "in" ? "in" : undefined} className={`shrink-0 text-[15px] font-bold tabular ${t.direction === "in" ? "" : "text-ink"}`} />
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
      {groups.size > days && (
        <button type="button" onClick={() => setDays((d) => d + 14)} className="press mt-5 w-full rounded-full bg-surface-2/80 py-3 text-sm font-semibold text-ink">
          Show {groups.size - days} earlier day{groups.size - days === 1 ? "" : "s"}
        </button>
      )}
      {picking && (
        <div className="fixed inset-x-3 bottom-[calc(env(safe-area-inset-bottom)+5.5rem)] z-40 mx-auto flex max-w-md items-center gap-2 rounded-full bg-surface-3 p-1.5 pl-4 shadow-2xl lg:bottom-6">
          <span className="min-w-0 flex-1 whitespace-nowrap text-[15px] font-semibold text-ink">{chosen.size ? `${chosen.size} selected` : "Tap to select"}</span>
          <button type="button" disabled={!chosen.size || bulkBusy} onClick={() => setBulkCat(true)} className="press whitespace-nowrap rounded-full bg-surface-2 px-3 py-2 text-[13px] font-semibold text-ink disabled:opacity-40">Category</button>
          <button type="button" disabled={!chosen.size || bulkBusy} onClick={() => runBulk(allLeftOut ? "include" : "exclude")} className="press whitespace-nowrap rounded-full bg-surface-2 px-3 py-2 text-[13px] font-semibold text-ink disabled:opacity-40">{allLeftOut ? "Count" : "Exclude"}</button>
          <button type="button" disabled={!chosen.size || bulkBusy} onClick={() => runBulk("delete")} className="press rounded-full bg-danger/15 px-3 py-2 text-[13px] font-semibold text-danger disabled:opacity-40">Delete</button>
        </div>
      )}
      {bulkCat && (
        <Modal open onClose={() => setBulkCat(false)} icon="spend" title={`${chosen.size} transaction${chosen.size === 1 ? "" : "s"}`} subtitle="Choose a category">
          <CategoryMenu hidePill open onOpenChange={() => {}} value={null} direction={txns.some((t) => chosen.has(t.id) && t.direction === "out") ? "out" : "in"} onPick={(c) => runBulk("category", c)} />
        </Modal>
      )}
      {current && (
        <CatProvider key={current.id} txn={current} txns={txns} startOpen={startCat}>
        <Modal
          open
          onClose={() => { setOpen(null); setRepeat(false); }}
          iconNode={<CatIconButton txn={current} />}
          tone={current.direction === "in" ? "in" : "out"}
          title={<EditableName txn={current} />}
          subtitle={
            <>
              <Money cents={current.direction === "in" ? current.amountCents : -current.amountCents} sign tone="auto" className="font-semibold" /> · {current.status === "posted" && (current.externalId || demo) ? <TxnDate key={`d-${current.id}`} txn={current} today={today} /> : formatShort(current.date)} · {name(current.accountId)}
              {(current.status === "planned" || current.isEstimate) && (
                <span className="ml-1.5 inline-flex gap-1 align-middle">
                  {current.status === "planned" && <Badge tone="info">Planned</Badge>}
                  {current.isEstimate && <Badge tone="warn">Estimate</Badge>}
                </span>
              )}
            </>
          }
        >
          {repeat ? (
            <>
              <RuleForm
                prefill={{
                  id: "",
                  name: current.description,
                  kind: current.direction === "in" ? "income" : "bill",
                  amountCents: current.amountCents,
                  accountId: current.accountId,
                  category: current.category ?? null,
                  schedule: { frequency: "monthly", startDate: addMonths(current.date, 1), dayOfMonth: Number(current.date.slice(8)), weekendAdjust: current.direction === "in" ? "before" : "none" },
                }}
                accounts={accounts}
                today={today}
                onDone={() => {
                  setOpen(null);
                  setRepeat(false);
                }}
              />
            </>
          ) : (
            <PlansCtx.Provider value={plans}>
            <TxnBody txn={current} txns={txns} today={today} categories={categories} rules={rules} accountName={name} onRepeat={() => setRepeat(true)}>
              {!current.externalId && <TransactionForm key={current.id} accounts={accounts} today={today} txn={current} categories={categories} onDone={() => setOpen(null)} />}
            </TxnBody>
            </PlansCtx.Provider>
          )}
        </Modal>
        </CatProvider>
      )}
    </div>
  );
}

/** Inside a transaction: two quick pills (category, repeats), what it's been over time, then the edit form folded away. */
function TxnBody({ txn, txns, today, categories, rules, accountName, onRepeat, children }: { txn: OneTimeTransaction; txns: OneTimeTransaction[]; today: ISODate; categories: string[]; rules: RecurringRule[]; accountName: (id: string) => string; onRepeat: () => void; children?: React.ReactNode }) {
  const aliases = useAliases();
  const h = txnHistory(txn, txns, today, aliases, rules);
  const { cat, set, pickOpen, setPickOpen } = useContext(CatCtx);
  return (
    <div className="space-y-4">
      <CatAsk txn={txn} />
      {pickOpen && <CategoryMenu hidePill open onOpenChange={setPickOpen} value={cat ?? txn.category ?? null} direction={txn.direction} yours={categories} onPick={set} />}
      <RepeatsCard txn={txn} txns={txns} rules={rules} h={h} today={today} accountName={accountName} onMore={onRepeat} />
      <TxnPlan txn={txn} />
      <MatchedNames txn={txn} h={h} />
      {h ? <Insights txn={txn} h={h} today={today} accountName={accountName} /> : <FirstTime txn={txn} txns={txns} today={today} rules={rules} />}
      <TxnNote key={txn.id} txn={txn} />
      {children && <Disclosure summary="Amount or date">{children}</Disclosure>}
      <TxnFooter txn={txn} />
    </div>
  );
}

/** Holds the transaction's category while the pop-up is open: tapping one saves it right away. */
function CatProvider({ txn, txns = [], startOpen = false, children }: { txn: OneTimeTransaction; txns?: OneTimeTransaction[]; startOpen?: boolean; children: React.ReactNode }) {
  const [pickOpen, setPickOpen] = useState(startOpen);
  const demo = useContext(DemoCtx);
  const [cat, setCat] = useState(txn.category ?? null);
  const [note, setNote] = useState<string | null>(null);
  const [ask, setAsk] = useState<string | null>(null);
  const [pending, start] = useTransition();
  // Others with the same name: changing one asks whether to change just it, or all of them.
  const aliases = useAliases();
  const same = txns.filter((t) => t.direction === txn.direction && sameThing(t.description, txn.description, aliases)).length || 1;
  const apply = (c: string, scope: "one" | "all") => {
    setAsk(null);
    const before = cat;
    setCat(c);
    if (demo) return setNote("Demo: changes aren't saved.");
    start(async () => {
      const r = await setTransactionCategory(txn.id, c, scope);
      if (!r.ok) {
        setCat(before);
        setNote(r.error ?? "Couldn't save that. Try again.");
      } else setNote(scope === "all" ? `${r.count && r.count > 1 ? `All ${r.count}` : "Every"} “${txn.description}” now ${c}, and new ones will be too.` : null);
    });
  };
  const set = (c: string | null) => {
    setPickOpen(false);
    if (!c || c === cat) return;
    setAsk(c);
  };
  return (
    <CatCtx.Provider value={{ cat: ask ?? cat, set, pending, note, pickOpen, setPickOpen, ask, apply, cancel: () => setAsk(null), same }}>
      {children}
    </CatCtx.Provider>
  );
}

/** "Just this one, or all of them?" and what happened, inside the pop-up. */
function CatAsk({ txn }: { txn: OneTimeTransaction }) {
  const { ask, apply, cancel, same, note } = useContext(CatCtx);
  return (
    <>
      {ask && (
        <div className="fade-up mb-3 rounded-2xl border border-brand/40 bg-brand/[0.06] p-3" role="group" aria-label="Recategorize">
          <p className="text-sm text-ink">Make it <b>{ask}</b>:</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" onClick={() => apply(ask, "one")} className="btn btn-primary btn-sm">Just this one</button>
            <button type="button" onClick={() => apply(ask, "all")} className="btn btn-secondary btn-sm">All “{txn.description.length > 18 ? `${txn.description.slice(0, 17)}…` : txn.description}”{same > 1 ? ` (${same})` : ""}</button>
            <button type="button" onClick={cancel} className="btn btn-ghost btn-sm">Cancel</button>
          </div>
          <p className="mt-1.5 text-[12px] text-faint">“All” also sets new ones from your bank.</p>
        </div>
      )}
      {note && <p className="text-xs text-muted" aria-live="polite">{note}</p>}
    </>
  );
}

/** The pop-up's icon is the category: tap it to change. */
function CatIconButton({ txn }: { txn: OneTimeTransaction }) {
  const { cat, pickOpen, setPickOpen, pending } = useContext(CatCtx);
  const shown = cat ?? txn.category ?? (txn.direction === "in" ? "income" : "spend");
  return (
    <button type="button" data-cat-toggle onClick={() => setPickOpen(!pickOpen)} aria-haspopup="listbox" aria-expanded={pickOpen} aria-label={`Category: ${shown}. Tap to change`} className={`relative shrink-0 rounded-2xl transition active:scale-95 ${pickOpen ? "ring-2 ring-brand" : ""} ${pending ? "opacity-60" : ""}`}>
      <Glyph name={shown} size="lg" />
      <span aria-hidden className="absolute -bottom-1 -right-1 flex h-4 w-4 items-center justify-center rounded-full border border-line bg-surface text-[12px] text-muted">▾</span>
    </button>
  );
}

/** The name: tap it to change it, Enter or tap away to save. */
function EditableName({ txn }: { txn: OneTimeTransaction }) {
  const demo = useContext(DemoCtx);
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(txn.description);
  const [shown, setShown] = useState(txn.description);
  const save = async () => {
    setEditing(false);
    const v = value.trim();
    if (!v || v === shown) return setValue(shown);
    setShown(v);
    if (!demo) {
      const r = await updateTransactionQuick(txn.id, { description: v });
      if (!r.ok) return setShown(txn.description);
      router.refresh();
    }
  };
  return editing ? (
    <input autoFocus value={value} maxLength={120} aria-label="Name" onChange={(e) => setValue(e.target.value)} onBlur={save} onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); if (e.key === "Escape") { setValue(shown); setEditing(false); } }} className="w-full rounded-lg border-b-2 border-brand bg-transparent text-lg font-bold text-ink outline-none" />
  ) : (
    <button type="button" onClick={() => setEditing(true)} aria-label={`Name: ${shown}. Tap to change`} className="text-left [overflow-wrap:anywhere]">{shown}</button>
  );
}

/** Quiet last line: day-to-day or not, and delete. */
function TxnFooter({ txn }: { txn: OneTimeTransaction }) {
  const demo = useContext(DemoCtx);
  const router = useRouter();
  const [flex, setFlex] = useState(txn.flexible !== false);
  const [excluded, setExcluded] = useState(!!txn.excluded);
  const [, start] = useTransition();
  const toggleExcluded = () =>
    start(async () => {
      const next = !excluded;
      setExcluded(next);
      if (!demo) {
        const r = await excludeTransaction(txn.id, next);
        if (!r.ok) setExcluded(!next);
        else router.refresh();
      }
    });
  const toggle = () =>
    start(async () => {
      const next = !flex;
      setFlex(next);
      if (!demo) {
        // Off = a one-off: still spent, but it stops shaping limits, averages and insights.
        const [r, o] = await Promise.all([updateTransactionQuick(txn.id, { flexible: next }), markOneOff([txn.id], next ? null : (txn.oneOff ?? (txn.description.trim().slice(0, 60) || "One-off")))]);
        if (!r.ok || !o.ok) setFlex(!next);
        else router.refresh();
      }
    });
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3 text-xs text-muted">
      {txn.direction === "out" ? (
        <label className="flex items-center gap-2">
          <button type="button" role="switch" aria-checked={flex} onClick={toggle} className={`relative h-5 w-9 rounded-full transition ${flex ? "bg-brand" : "bg-surface-3"}`}>
            <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-surface transition-all ${flex ? "left-[18px]" : "left-0.5"}`} />
          </button>
          Day-to-day
          <Info label="Day-to-day">On: it counts as everyday spending, so it shapes your daily limits, averages and insights. Off for one-offs and trips (a laptop, a hotel): still spent, just not your usual.</Info>
        </label>
      ) : <span />}
      <label className="flex items-center gap-2">
        <button type="button" role="switch" aria-checked={excluded} aria-label="Exclude" onClick={toggleExcluded} className={`relative h-5 w-9 rounded-full transition ${excluded ? "bg-warn" : "bg-surface-3"}`}>
          <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-surface transition-all ${excluded ? "left-[18px]" : "left-0.5"}`} />
        </button>
        Exclude
        <Info label="Exclude">Leave this one out of spending and income everywhere: work you&apos;ll be reimbursed for, a reimbursement, or something paid from savings. Your balances still include it.</Info>
      </label>
      <QuickAction action={deleteTransaction} fields={{ id: txn.id }} variant="ghost" confirm="Delete this transaction?">Delete</QuickAction>
    </div>
  );
}

/** In a drill-down: the "this one or all?" prompt and the list the icon opens. */
function DrillCats({ txn, yours }: { txn: OneTimeTransaction; yours: string[] }) {
  const { cat, set, pickOpen, setPickOpen } = useContext(CatCtx);
  return (
    <div className="space-y-3">
      <CatAsk txn={txn} />
      {pickOpen && <CategoryMenu hidePill open onOpenChange={setPickOpen} value={cat ?? txn.category ?? null} direction={txn.direction} yours={yours} onPick={set} />}
    </div>
  );
}


/** The category, live: the pill shows what it is now (changed here or in the picker). */
const CatCtx = createContext<{
  cat: string | null; set: (c: string | null) => void; pending: boolean; note: string | null;
  pickOpen: boolean; setPickOpen: (o: boolean) => void; ask: string | null; apply: (c: string, scope: "one" | "all") => void; cancel: () => void; same: number;
}>({ cat: null, set: () => {}, pending: false, note: null, pickOpen: false, setPickOpen: () => {}, ask: null, apply: () => {}, cancel: () => {}, same: 1 });



/** Already repeating: what that means, and a one-tap way to stop it. */
function RepeatingInfo({ rule, today }: { rule: RecurringRule; today: ISODate }) {
  const next = nextOccurrence(rule, [], today);
  return (
    <div className="fade-up flex items-center gap-3 rounded-2xl border border-line bg-surface-2/50 px-3 py-2.5">
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand/15 text-brand"><Repeat size={15} strokeWidth={2.4} aria-hidden /></span>
      <span className="min-w-0 flex-1 text-sm text-muted">
        <span className="block font-semibold text-ink">Repeating · {rule.name}</span>
        {describeSchedule(rule.schedule)}{next ? ` · next ${formatShort(next.date)}` : ""}
      </span>
      <QuickAction action={deleteRule} fields={{ id: rule.id }} variant="secondary" confirm={`Stop “${rule.name}” repeating? It won't be counted ahead anymore. Past transactions stay.`}>
        Stop repeating
      </QuickAction>
    </div>
  );
}

/**
 * Every pop-up's one answer to "does it repeat?": the repeating item it belongs to, a prefilled
 * suggestion when its history comes regularly, or a way to make it repeating. Card payments and
 * moves between your accounts don't show it.
 */
function RepeatsCard({ txn, txns, rules, h, today, accountName, onMore }: { txn: OneTimeTransaction; txns: OneTimeTransaction[]; rules: RecurringRule[]; h: HistoryView | null; today: ISODate; accountName: (id: string) => string; onMore: () => void }) {
  const aliases = useAliases();
  const r = repeatsOf(txn, txns, rules, today, aliases);
  const [open, setOpen] = useState(false);
  if (r.kind === "none") return null;
  if (r.kind === "linked") {
    const rule = rules.find((x) => x.id === r.ruleId);
    return rule ? <RepeatingInfo rule={rule} today={today} /> : null;
  }
  if (r.kind === "manual" && !open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="flex w-full items-center gap-3 rounded-2xl border border-dashed border-line px-3 py-2.5 text-left transition hover:bg-surface-2/50">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-surface-2 text-muted"><Repeat size={15} strokeWidth={2.4} aria-hidden /></span>
        <span className="min-w-0 text-sm">
          <span className="block font-semibold text-ink">Make it repeating</span>
          <span className="text-muted">Count it ahead, like a bill or subscription.</span>
        </span>
      </button>
    );
  }
  return <QuickRepeat txn={txn} r={r} last={h?.items?.at(-1)?.date ?? txn.date} today={today} accountName={accountName} onMore={onMore} />;
}

/** "Also includes NFLX DIGITAL, matched by smart help": the other names counted as this one, with a way to undo. */
function MatchedNames({ txn, h }: { txn: OneTimeTransaction; h: HistoryView | null }) {
  const aliases = useAliases();
  const router = useRouter();
  const [busy, start] = useTransition();
  const mine = cleanName(txn.description);
  const others = [...new Map((h?.items ?? []).map((i) => [cleanName(i.description), i.description] as const)).entries()].filter(([k]) => k && k !== mine && (aliases.has(k) || aliases.has(mine)));
  if (!others.length) return null;
  return (
    <p className="text-xs text-muted">
      Also includes {others.slice(0, 3).map(([, d], i) => <span key={d}>{i ? ", " : ""}<b className="font-semibold text-ink">{d}</b></span>)}, matched as the same company by smart help.{" "}
      <button type="button" disabled={busy} className="font-semibold text-brand" onClick={() => start(async () => {
        for (const [k] of others) await unmatchMerchant(aliases.has(k) ? k : mine);
        router.refresh();
      })}>Not the same</button>
    </p>
  );
}

/** Make it repeating in one tap: how often (guessed from its history), then add. More options opens the full form. */
function QuickRepeat({ txn, r, last, today, accountName, onMore }: { txn: OneTimeTransaction; r: Extract<Repeats, { kind: "suggest" | "manual" }>; last: ISODate; today: ISODate; accountName: (id: string) => string; onMore: () => void }) {
  const [freq, setFreq] = useState<RepeatFrequency>(r.frequency);
  const amount = r.cents;
  const next = freq === r.frequency ? r.next : nextFor(freq, last, today);
  const income = txn.direction === "in";
  const kind = income ? "income" : txn.category === "Subscriptions" || (amount < 5_000 && freq === "monthly") ? "subscription" : "bill";
  const suggest = r.kind === "suggest";
  return (
    <div className={`fade-up rounded-2xl border p-3 ${suggest ? "border-brand/40 bg-brand/[0.06]" : "border-line bg-surface-2/50"}`}>
      <div className="flex items-start gap-3">
        <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${suggest ? "bg-brand/15 text-brand" : "bg-surface-2 text-muted"}`}><Repeat size={15} strokeWidth={2.4} aria-hidden /></span>
        <p className="min-w-0 text-sm text-muted">
          <span className="block font-semibold text-ink">{suggest ? "Looks like it repeats" : "Make it repeating"}</span>
          {suggest ? `${r.often ?? "Regular"}, ${r.count} times so far. ` : ""}<span className="font-semibold text-ink">{r.varies ? "~" : ""}<Money cents={amount} /></span> · next {formatShort(next)} · {accountName(r.accountId)}
        </p>
      </div>
      <div className="mt-2.5 flex gap-1.5" role="radiogroup" aria-label="How often">
        {(["weekly", "biweekly", "monthly"] as const).map((f) => (
          <button key={f} type="button" role="radio" aria-checked={freq === f} onClick={() => setFreq(f)} className={chip(freq === f)}>
            {f === "weekly" ? "Weekly" : f === "biweekly" ? "Every 2 weeks" : "Monthly"}
          </button>
        ))}
      </div>
      <ActionForm action={saveRule} demoPreview className="mt-2.5 flex flex-wrap items-center gap-3" aria-label="Add as repeating">
        <input type="hidden" name="kind" value={kind} />
        <input type="hidden" name="name" value={txn.description} />
        <input type="hidden" name="amount" value={centsToInput(amount)} />
        <input type="hidden" name="accountId" value={r.accountId} />
        <input type="hidden" name="category" value={txn.category ?? ""} />
        <input type="hidden" name="frequency" value={freq} />
        <input type="hidden" name="startDate" value={next} />
        {freq === "monthly" && <input type="hidden" name="dayOfMonth" value={String(Number(next.slice(8)))} />}
        <input type="hidden" name="weekendAdjust" value={income ? "before" : "none"} />
        {r.varies && <input type="hidden" name="isEstimate" value="on" />}
        <Submit variant="primary" className="btn-sm" pendingLabel="Adding…">Add as repeating</Submit>
        <button type="button" onClick={onMore} className="text-xs font-semibold text-brand">More options</button>
      </ActionForm>
    </div>
  );
}

/** Its history: a period to look at, the cards, a finding or two, the chart, and every time it happened. */
/**
 * One name's history, a level down from a category's list: the same chart, stats and charges a
 * transaction shows in Activity, with a way back.
 */
export function MerchantDrill({ txnId, onBack }: { txnId: string; onBack: () => void }) {
  const d = useTxnDrill();
  const aliases = useAliases();
  const txn = d?.txns.find((t) => t.id === txnId);
  if (!d || !txn) return null;
  const h = txnHistory(txn, d.txns, d.today, aliases);
  const yours = [...new Set(d.txns.map((t) => t.category).filter((c): c is string => !!c))];
  return (
    <div className="fade-up space-y-3">
      <button type="button" onClick={onBack} className="-ml-1 inline-flex items-center gap-1 text-xs font-semibold text-brand">
        <ChevronLeft size={14} strokeWidth={2.6} aria-hidden /> {txn.category ?? "Back"}
      </button>
      <CatProvider key={txn.id} txn={txn} txns={d.txns}>
        <div className="flex items-center gap-3">
          <CatIconButton txn={txn} />
          <p className="min-w-0 flex-1 text-base font-bold text-ink"><EditableName txn={txn} /></p>
        </div>
        <DrillCats txn={txn} yours={yours} />
      </CatProvider>
      {h && <Insights txn={txn} h={h} today={d.today} accountName={d.accountName} />}
    </div>
  );
}

function Insights({ txn, h, today, accountName }: { txn: OneTimeTransaction; h: HistoryView; today: ISODate; accountName: (id: string) => string }) {
  const [period, setPeriod] = useState<StatPeriod>("all");
  const [sel, setSel] = useState<string | null>(h.bars.find((b) => b.kind === "now")?.key ?? h.bars.find((b) => b.key === txn.id)?.key ?? h.bars.filter((b) => b.kind === "past").at(-1)?.key ?? null);
  const [showAll, setShowAll] = useState(false);
  const items = h.items ?? [];
  const st = itemStats(items, period, today);
  const now = h.bars.find((b) => b.kind === "now");
  const ratio = now && h.perMonthCents ? now.cents / h.perMonthCents : 1;
  const pace = ratio > 1.15 ? "over" : ratio < 0.85 ? "under" : undefined;
  // The list follows the chart: a month bar shows that month; a charge bar marks that charge.
  const picked = h.bars.find((b) => b.key === sel);
  const monthPick = h.unit === "month" && picked && picked.kind !== "ahead" ? picked.key.slice(0, 7) : null;
  const rows = items.filter((i) => (monthPick ? i.date.startsWith(monthPick) : inPeriod(i.date, period, today))).reverse();
  const shown = showAll ? rows : rows.slice(0, 6);
  const trendTone = st.trendPct == null ? undefined : st.trendPct >= 10 ? "over" : st.trendPct <= -10 ? "under" : undefined;
  return (
    <section aria-label="This over time" className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-bold text-ink">Over time</h3>
        <Dropdown label="Period" align="end" value={period} onChange={(v) => setPeriod(v as StatPeriod)} options={(Object.keys(PERIOD_LABEL) as StatPeriod[]).map((p) => ({ value: p, label: PERIOD_LABEL[p] }))} />
      </div>
      {st.count === 0 ? (
        <p className="text-xs text-muted">Nothing in this period.</p>
      ) : (
        <ul className="grid grid-cols-3 gap-2 text-center">
          <Stat label="Average" value={<Money cents={st.avgCents} whole={st.avgCents >= 10_000} />} sub="each time" />
          <Stat label="Total" value={<Money cents={st.totalCents} whole />} sub={`${st.count} ${st.count === 1 ? "time" : "times"}`} />
          {h.unit === "month" && period === "all" ? (
            <Stat label="This month" value={<>~<Money cents={now?.cents ?? 0} whole /></>} sub={<>usually <Money cents={h.perMonthCents ?? 0} whole /></>} tone={pace} />
          ) : h.nextDate ? (
            <Stat label="Next" value={formatShort(h.nextDate)} sub={h.often?.toLowerCase() ?? "likely"} small />
          ) : st.trendPct != null ? (
            <Stat label="Lately" value={Math.abs(st.trendPct) < 10 ? "Steady" : <>{st.trendPct > 0 ? "↑" : "↓"}<Money cents={Math.abs(st.trendCents ?? 0)} whole /></>} sub={Math.abs(st.trendPct) < 10 ? "last 3 times" : "a time, last 3"} tone={trendTone} />
          ) : (
            <Stat label="How often" value={h.often ?? "Now & then"} small />
          )}
        </ul>
      )}
      {st.findings.length > 0 && (
        <ul className="space-y-1">
          {st.findings.map((f) => (
            <li key={f} className="flex items-center gap-2 text-xs text-muted"><Lightbulb size={13} className="shrink-0 text-brand" aria-hidden /> {f}</li>
          ))}
        </ul>
      )}
      <HistoryChart bars={h.bars} tone={txn.direction === "in" ? "in" : "out"} selected={sel} onSelect={setSel} usual={h.unit === "month" ? h.perMonthCents : undefined} />
      {picked?.kind === "ahead" && h.suggestedCents != null && <NextEstimate txn={txn} h={h} label={picked.title.replace(/, expected$/, "")} />}
      <p className="text-xs text-faint">
        {h.unit === "month" ? "By month. Tap a month to list it." : "Each time it showed up."}
        <Info label="Reading the chart">Every transaction with this name. Solid bars already happened; dashed, shaded bars are what we expect next. Tapping a bar only shows its amount and lists its transactions below: it doesn&apos;t change anything.</Info>
      </p>
      <div>
        <p className="mb-1 text-xs font-semibold text-faint">{monthPick ? `In ${picked!.title}` : "Every time"} · {rows.length}</p>
        <ul className="divide-y divide-line rounded-xl border border-line">
          {shown.map((i) => (
            <li key={i.id} className={`flex items-center justify-between gap-2 px-3 py-2 text-sm ${i.id === sel || i.id === txn.id ? "bg-brand/[0.07]" : ""}`}>
              <span className="min-w-0">
                <span className="font-semibold text-ink">{formatShort(i.date)}</span>
                <span className="ml-2 truncate text-xs text-muted">{accountName(i.accountId)}{i.id === txn.id ? " · this one" : ""}</span>
              </span>
              <Money cents={txn.direction === "in" ? i.cents : -i.cents} sign tone="auto" className="shrink-0 font-semibold" />
            </li>
          ))}
        </ul>
        {rows.length > 6 && (
          <button type="button" onClick={() => setShowAll((x) => !x)} className="mt-1.5 text-xs font-semibold text-brand">{showAll ? "Show fewer" : `Show all ${rows.length}`}</button>
        )}
      </div>
    </section>
  );
}

function Stat({ label, value, sub, small, tone }: { label: string; value: React.ReactNode; sub?: React.ReactNode; small?: boolean; tone?: "over" | "under" }) {
  const color = tone === "over" ? "text-warn" : tone === "under" ? "text-brand" : "text-display";
  return (
    <li className="flex flex-col justify-center rounded-xl bg-surface-2/60 px-1 py-2">
      <span className="block text-[12px] text-faint">{label}</span>
      <span className={`block leading-tight ${small ? "text-sm font-bold text-ink" : `font-num text-lg ${color}`}`}>{value}</span>
      {sub && <span className="block text-[12px] text-faint">{sub}</span>}
    </li>
  );
}


const chip = (active: boolean) =>
  `inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-3.5 h-9 text-[13px] transition active:scale-95 ${active ? "bg-brand font-semibold text-brand-ink" : "bg-surface-2/80 text-muted"}`;

/** A slim pill-shaped dropdown for filtering. Highlighted when something other than "all" is chosen. */
function FilterSelect({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: Array<{ value: string; label: string; icon?: string }> }) {
  return (
    <Dropdown
      className="shrink-0"
      label={label}
      value={value}
      onChange={onChange}
      options={options}
      buttonClassName={`flex w-full min-w-0 items-center justify-between gap-1.5 rounded-full py-1.5 pl-3 pr-2.5 text-left text-xs font-semibold transition active:scale-[0.98] ${value ? "bg-brand/15 text-ink" : "bg-surface-2/80 text-muted"}`}
    />
  );
}

/** First time somewhere: no history of its own yet, so its category's month gives the context. */
function FirstTime({ txn, txns, today, rules }: { txn: OneTimeTransaction; txns: OneTimeTransaction[]; today: ISODate; rules: RecurringRule[] }) {
  const cat = txn.category;
  // The same usual as Insights and the Activity card: this month so far against your usual month by this day.
  const part = cat ? activityMonth(txns, today, rules).usual.find((x) => x.category === cat) : undefined;
  const now = part?.nowCents ?? 0;
  const day = Number(today.slice(8, 10));
  const monthLen = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 0)).getUTCDate();
  const byNow = part && part.usualCents > 0 ? Math.round((part.usualCents * day) / monthLen) : 0;
  // Whole-dollar parts, as shown above it, so the gap is their difference.
  const gap = Math.round(now / 100) * 100 - Math.round(byNow / 100) * 100;
  const max = Math.max(now, byNow, 1);
  return (
    <section aria-label="First time here" className="space-y-3">
      <p className="text-sm text-muted">First time at <b className="font-semibold text-ink">{txn.description}</b>.</p>
      {cat && now > 0 && (
        <div className="rounded-2xl bg-surface-2/60 p-3.5">
          <p className="flex items-baseline justify-between gap-2 text-sm">
            <span className="font-semibold text-ink">{cat} this month</span>
            <span><Money cents={now} whole className="font-semibold text-ink" />{byNow > 0 && <span className="text-faint"> · usually <Money cents={byNow} whole /> by now</span>}</span>
          </p>
          <div className="relative mt-2.5 h-2 rounded-full bg-surface-3" aria-hidden>
            <span className={`absolute inset-y-0 left-0 rounded-full ${byNow && gap >= 2_500 ? "bg-out" : "bg-brand"}`} style={{ width: `${(now / max) * 100}%` }} />
            {byNow > 0 && <span className="absolute -top-1 bottom-[-4px] border-l-2 border-ink/50" style={{ left: `${(byNow / max) * 100}%` }} />}
          </div>
          {byNow > 0 && (
            <p className="mt-2 text-xs text-muted">
              {Math.abs(gap) < 2_500 ? "On your usual pace" : <><Money cents={Math.abs(gap)} whole /> {gap > 0 ? "more" : "less"} than usual by this day</>}
            </p>
          )}
        </div>
      )}
    </section>
  );
}

/** Your own words on a transaction: who it was with, what it was for. Saves as you go. */
/**
 * The date in a transaction's header, tappable: banks often post a charge a day or two late (Friday's
 * dinner shows up Monday), so tap it and pick the day it really happened. A bank sync never moves it back.
 */
function TxnDate({ txn, today }: { txn: OneTimeTransaction; today: ISODate }) {
  const demo = useContext(DemoCtx);
  const router = useRouter();
  const posted = txn.postedOn ?? txn.date;
  const [date, setDate] = useState<ISODate>(txn.date);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const max = addDays(posted, 14) < today ? addDays(posted, 14) : today;
  const save = async (d: string) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || d === date) return;
    const before = date;
    setDate(d as ISODate);
    if (demo) return;
    setBusy(true);
    const r = await setTransactionDate(txn.id, d);
    setBusy(false);
    if (!r.ok) return setDate(before);
    router.refresh();
  };
  // The real date field sits invisibly over the date, so a tap on it opens the phone's own date picker
  // (iPhone Safari ignores a picker opened from a hidden, zero-size field). Desktop needs showPicker.
  const open = () => { try { input.current?.showPicker(); } catch { /* the tap itself opens it */ } };
  return (
    <span className="relative inline-block">
      <span className="relative inline-block">
        <span aria-hidden className={`underline decoration-dotted decoration-1 underline-offset-[3px] ${busy ? "opacity-60" : ""}`}>{formatShort(date)}</span>
        <input ref={input} type="date" aria-label={`Date: ${formatShort(date)}. Tap to change`} value={date} min={addDays(posted, -14)} max={max} onClick={open} onChange={(e) => save(e.target.value)}
          className="absolute -inset-x-1 -inset-y-2 h-[calc(100%+1rem)] w-[calc(100%+0.5rem)] cursor-pointer appearance-none text-[16px] opacity-0" />
      </span>
      {date !== posted && <span className="text-faint"> (posted {formatShort(posted)})</span>}
    </span>
  );
}

function TxnNote({ txn }: { txn: OneTimeTransaction }) {
  const [text, setText] = useState(txn.note ?? "");
  const [state, setState] = useState<"idle" | "saving" | "saved">("idle");
  const saved = useRef(txn.note ?? "");
  const demo = typeof window !== "undefined" && window.location.pathname.startsWith("/demo");
  const save = async () => {
    if (text.trim() === saved.current.trim()) return;
    setState("saving");
    const ok = demo ? true : (await saveTxnNote(txn.id, text)).ok;
    if (ok) saved.current = text;
    setState(ok ? "saved" : "idle");
  };
  return (
    <label className="block rounded-2xl border border-line bg-surface-2/40 px-3.5 py-2.5 transition focus-within:border-brand/60">
      <span className="flex items-center justify-between text-[12px] font-semibold text-faint">
        Note
        <span className="font-normal normal-case tracking-normal">{state === "saving" ? "Saving…" : state === "saved" ? (demo ? "Demo: not saved" : "Saved") : ""}</span>
      </span>
      <textarea
        value={text}
        onChange={(e) => { setText(e.target.value); setState("idle"); }}
        onBlur={save}
        rows={Math.min(5, Math.max(1, text.split("\n").length))}
        maxLength={500}
        placeholder="Add context: who it was with, what it was for…"
        className="mt-1 block w-full resize-none bg-transparent text-sm leading-relaxed text-ink outline-none placeholder:text-faint"
      />
    </label>
  );
}

/**
 * The expected bar, tapped: our suggestion (from its trend) and, if you know better (that big month
 * was a one-off), your own number, which is then the one used. One tap goes back to the suggestion.
 */
function NextEstimate({ txn, h, label }: { txn: OneTimeTransaction; h: HistoryView; label: string }) {
  const router = useRouter();
  const demo = useContext(DemoCtx);
  const [editing, setEditing] = useState(false);
  const [own, setOwn] = useState<number | null>(h.ownCents ?? null);
  const [text, setText] = useState(own != null ? String(Math.round(own / 100)) : String(Math.round((h.suggestedCents ?? 0) / 100)));
  const [busy, start] = useTransition();
  const [note, setNote] = useState<string | null>(null);
  const save = (cents: number | null) =>
    start(async () => {
      setOwn(cents);
      setEditing(false);
      if (demo) return setNote("Demo: not saved");
      const r = await saveMonthEstimate(txn.description, cents);
      if (!r.ok) {
        setOwn(h.ownCents ?? null);
        return setNote("Couldn't save that. Try again.");
      }
      setNote(null);
      router.refresh();
    });
  const per = h.unit === "month" ? "month" : "next time";
  return (
    <div className="fade-up rounded-2xl border border-line bg-surface-2/50 p-3.5">
      <p className="flex items-center justify-between gap-2 text-sm">
        <span className="font-semibold text-ink">{h.unit === "month" ? label : `Next time · ${label}`}</span>
        <span className="font-num text-lg text-display"><Money cents={own ?? h.suggestedCents ?? 0} whole /></span>
      </p>
      <p className="mt-1 flex items-center gap-1.5 text-xs text-muted">
        <Lightbulb size={12} className="shrink-0 text-brand" aria-hidden />
        {own != null ? <>Your estimate. We suggested <Money cents={h.suggestedCents ?? 0} whole /> from its trend.</> : <>Suggested from its trend.</>}
      </p>
      {editing ? (
        <form
          className="mt-2.5 flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const v = Math.round(Number(text.replace(/[^0-9.]/g, "")) * 100);
            if (Number.isFinite(v) && v >= 0) save(v);
          }}
        >
          <label className="flex min-w-0 flex-1 items-center gap-1 rounded-xl border border-line bg-surface px-3 py-2 focus-within:border-brand">
            <span className="text-muted">$</span>
            <input autoFocus inputMode="decimal" aria-label={`Your estimate for ${h.unit === "month" ? `the ${per}` : per}`} value={text} onChange={(e) => setText(e.target.value)} className="pill-input min-w-0 flex-1 border-0 bg-transparent p-0 text-sm text-ink shadow-none outline-none ring-0 focus:outline-none focus:ring-0" />
          </label>
          <button type="submit" disabled={busy} className="btn btn-primary btn-sm">Save</button>
          <button type="button" onClick={() => setEditing(false)} className="btn btn-ghost btn-sm">Cancel</button>
        </form>
      ) : (
        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => setEditing(true)} className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1.5 text-xs font-semibold text-ink transition hover:border-brand/60">
            <Pencil size={12} strokeWidth={2.4} aria-hidden /> {own != null ? "Change my estimate" : "Use my own estimate"}
          </button>
          {own != null && (
            <button type="button" disabled={busy} onClick={() => save(null)} className="text-xs font-semibold text-brand">Use the suggestion</button>
          )}
          {note && <span className="text-xs text-faint">{note}</span>}
        </div>
      )}
    </div>
  );
}

/**
 * Tap a transaction's icon: just its category, in a small sheet. Picking one saves it; when others
 * share the name, it asks whether to change just this one or all of them.
 */
/** The category dropdown under a row's icon: pick one; "Always for" also moves the others with that name, and new ones. */
function RowCategory({ txn, txns, categories, onClose, onChanged }: { txn: OneTimeTransaction; txns: OneTimeTransaction[]; categories: string[]; onClose: () => void; onChanged: (c: string | null, scope: "one" | "all") => void }) {
  const demo = useContext(DemoCtx);
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  const [, start] = useTransition();
  const aliases = useAliases();
  const same = txns.filter((t) => t.direction === txn.direction && sameThing(t.description, txn.description, aliases)).length || 1;
  // Off until you choose it: a category change is for this one charge unless you say all of them.
  const [always, setAlways] = useState(false);
  const apply = (c: string) => {
    if (c === txn.category) return onClose();
    const scope = same > 1 && always ? "all" : "one";
    onChanged(c, scope);
    onClose();
    if (demo) return;
    start(async () => {
      const r = await setTransactionCategory(txn.id, c, scope);
      if (!r.ok) { onChanged(txn.category ?? null, scope); setErr(r.error ?? "Couldn't save that. Try again."); }
      else router.refresh();
    });
  };
  const name = txn.description.length > 20 ? `${txn.description.slice(0, 19)}…` : txn.description;
  // Near the bottom of the screen, open upward so the tab bar doesn't cover it.
  const at = useRef<HTMLDivElement>(null);
  const [up, setUp] = useState(false);
  useEffect(() => {
    const r = at.current?.getBoundingClientRect();
    if (r && r.top + 360 > window.innerHeight - 80 && r.top > 380) setUp(true);
  }, []);
  return (
    <div ref={at} className={`absolute left-0 z-40 ${up ? "bottom-full" : "top-full -mt-1"}`}>
      <CategoryMenu
        hidePill
        open
        onOpenChange={(o) => { if (!o) onClose(); }}
        value={txn.category ?? null}
        direction={txn.direction}
        yours={categories}
        onPick={apply}
        up={up}
        footer={same > 1 ? (
          <div className="flex items-center justify-between gap-3 border-t border-line px-3 py-2.5 text-[13px] text-muted">
            <span id={`always-${txn.id}`}>Always for {name} <span className="text-faint">({same})</span></span>
            <button type="button" role="switch" aria-checked={always} aria-labelledby={`always-${txn.id}`} onClick={() => setAlways((a) => !a)} className={`relative h-5 w-9 shrink-0 rounded-full transition ${always ? "bg-brand" : "bg-surface-3"}`}>
              <span className={`absolute top-0.5 size-4 rounded-full bg-white shadow transition-all ${always ? "left-[18px]" : "left-0.5"}`} />
            </button>
          </div>
        ) : demo ? <p className="border-t border-line px-3 py-2 text-[12px] text-faint">Demo: changes show here but aren&apos;t saved.</p> : null}
      />
      {err && <p className="mt-1 rounded-lg bg-surface px-2 py-1 text-xs text-danger" aria-live="polite">{err}</p>}
    </div>
  );
}
