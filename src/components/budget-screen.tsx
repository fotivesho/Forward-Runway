"use client";

import { useContext, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { EventView } from "@/lib/view/dashboard";
import { PlanEditRow } from "./calendar-forms";
import { markBack } from "./slide";
import { DemoCtx } from "./form";
import { ChevronLeft, ChevronRight, PiggyBank, Plus } from "lucide-react";
import { addDays, formatShort } from "@/lib/dates";
import { saveTheRest, setCategoryBudget, setRuleAmount } from "@/app/app/actions";
import type { CategoryItem, SpendingReport } from "@/lib/view/budget";
import { GROUPS } from "@/lib/view/budget";
import { Glyph } from "@/components/icon";
import { AmountBox } from "./amount-box";
import { useEdited, useEdits, useMonthLeft, useSectionShift, type BudgetSectionId } from "./budget-edits";
import { Modal } from "./modal";
import { Money } from "./privacy";
import { CategoryReport } from "./reports-view";
import { NewCategoryButton } from "./new-category";
import { RecurringSuggestions } from "./recurring-suggestions";
import type { RecurringSuggestion } from "@/lib/view/recurring";
import type { Account } from "@/lib/engine";
import type { ISODate } from "@/lib/dates";

/*
 * Budget follows five rules: one hero number per screen; colour only for meaning (green good,
 * red over; category icons keep theirs); one row shape everywhere; a few words per row; one
 * number style. Budget is a short summary; each part opens its own screen.
 */

export type MonthNav = { prev: string | null; next: string | null; now: string | null };

export type EverydayRow = {
  category: string;
  budgetCents: number;
  spentCents: number;
  /** id: a plan on your calendar; ruleId: a repeating everyday buy. */
  planned: Array<{ id?: string; ruleId?: string; label: string; cents: number; date: ISODate }>;
  group?: string;
  ownGroup?: boolean;
  /** Smart help's few words on why this budget is what it is. */
  note?: string;
};

const ARROW = "flex h-9 w-9 items-center justify-center rounded-full bg-surface-2/80 text-muted transition active:scale-95";

/** ‹ November 2026 ›, the same on Budget and every screen inside it. */
export function MonthBar({ label, nav, align = "center" }: { label: string; nav: MonthNav; align?: "center" | "start" }) {
  return (
    <div className={`flex flex-col ${align === "center" ? "items-center" : "items-start"}`}>
      <div className="flex items-center gap-4">
        {nav.prev ? <Link href={nav.prev} aria-label="Previous month" className={ARROW}><ChevronLeft size={18} /></Link> : <span className="w-9" />}
        <span className={`text-[15px] font-semibold text-ink ${align === "center" ? "min-w-32 text-center" : ""}`}>{label}</span>
        {nav.next ? <Link href={nav.next} aria-label="Next month" className={ARROW}><ChevronRight size={18} /></Link> : <span className="w-9" />}
      </div>
      {nav.now && <Link href={nav.now} className="mt-1 text-xs font-semibold text-brand">Back to this month</Link>}
    </div>
  );
}

const Bar = ({ pct, tone = "brand" }: { pct: number; tone?: "brand" | "danger" }) => (
  <div className="h-1.5 overflow-hidden rounded-full bg-surface-2" aria-hidden>
    <div className={`h-full rounded-full ${tone === "danger" ? "bg-danger" : "bg-brand"}`} style={{ width: `${Math.min(100, Math.max(0, pct))}%` }} />
  </div>
);

/** One ring for the month: where the income goes (bills, savings, everyday) and what has no job yet. */
function MonthRing({ income, bills, save, everyday }: { income: number; bills: number; save: number; everyday: number }) {
  const R = 88;
  const C = 2 * Math.PI * R;
  const total = Math.max(income, bills + save + everyday, 1);
  const parts = [
    { v: bills, cls: "text-info" },
    { v: save, cls: "text-warn" },
    { v: everyday, cls: "text-brand" },
  ];
  const GAP = 6;
  const segs = parts.map((p, i) => ({ ...p, i, at: parts.slice(0, i).reduce((t, q) => t + (q.v / total) * C, 0), len: (p.v / total) * C }));
  return (
    <svg viewBox="0 0 200 200" className="absolute inset-0 h-full w-full -rotate-90" aria-hidden>
      <circle cx="100" cy="100" r={R} fill="none" strokeWidth="10" className="stroke-surface-2" />
      {segs.filter((p) => p.len > GAP).map((p) => (
        <circle key={p.i} cx="100" cy="100" r={R} fill="none" strokeWidth="10" strokeLinecap="round" stroke="currentColor"
          className={p.cls} strokeDasharray={`${p.len - GAP} ${C}`} strokeDashoffset={-p.at} />
      ))}
    </svg>
  );
}

const endOfMonthIso = (m: string) => {
  const d = new Date(`${m}T12:00:00Z`);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0, 12)).toISOString().slice(0, 10);
};

/** "Save what's left": move the unplanned money to savings at month end, so it isn't spent by default. */
function SaveTheRest({ cents, month, accounts }: { cents: number; month: string; accounts: Array<{ id: string; name: string }> }) {
  const router = useRouter();
  const demo = useContext(DemoCtx);
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState(Math.round(cents / 100));
  const [to, setTo] = useState(accounts[0]?.id ?? "");
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const monthName = new Date(`${month}T12:00:00Z`).toLocaleString("en-US", { month: "long", timeZone: "UTC" });
  const go = () =>
    start(async () => {
      if (demo) {
        setMsg("In your own account, this plans the move and your limits adjust.");
        return;
      }
      const r = await saveTheRest(month, Math.round(amount * 100), to);
      if (!r.ok) {
        setMsg(r.error ?? "Couldn't plan that.");
        return;
      }
      setOpen(false);
      router.refresh();
    });
  return (
    <>
      <button type="button" onClick={() => { setAmount(Math.round(cents / 100)); setMsg(null); setOpen(true); }} className="press mt-4 inline-flex items-center gap-1.5 rounded-full bg-brand px-4 py-2 text-sm font-semibold text-brand-ink">
        <PiggyBank size={16} aria-hidden /> Save it
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title="Save what's left" subtitle={`Instead of leaving it for everyday spending, set it aside at the end of ${monthName}.`}>
        {accounts.length === 0 ? (
          <p className="text-sm text-muted">Add a savings account on Accounts first, then come back to send money there.</p>
        ) : (
          <div className="space-y-4">
            <label className="block">
              <span className="text-sm font-semibold text-ink">How much</span>
              <span className="mt-1 flex items-center rounded-2xl border border-line bg-field px-4 py-3 focus-within:border-brand">
                <span className="font-num text-2xl text-muted">$</span>
                <input inputMode="numeric" value={amount || ""} onChange={(e) => setAmount(Math.max(0, Number(e.target.value.replace(/[^\d]/g, "")) || 0))} className="w-full bg-transparent font-num text-2xl text-ink outline-none" aria-label="Amount to save" />
              </span>
            </label>
            <div>
              <span className="text-sm font-semibold text-ink">Into</span>
              <div className="mt-1.5 flex flex-wrap gap-2">
                {accounts.map((a) => (
                  <button key={a.id} type="button" onClick={() => setTo(a.id)} className={`rounded-full px-3.5 py-2 text-sm font-semibold transition ${to === a.id ? "bg-brand text-brand-ink" : "bg-surface-2 text-ink"}`}>{a.name}</button>
                ))}
              </div>
            </div>
            <p className="text-sm text-muted">We&apos;ll plan the move for {formatShort(endOfMonthIso(month))}. Your daily limits shrink a little so the money is there, and it shows under Savings &amp; debt.</p>
            {msg && <p role="status" className="text-sm text-warn">{msg}</p>}
            <button type="button" disabled={busy || amount <= 0 || !to} onClick={go} className="btn btn-primary w-full justify-center">{busy ? "Planning…" : `Save $${amount.toLocaleString("en-US")}`}</button>
          </div>
        )}
      </Modal>
    </>
  );
}

/** Budget's hero: whether every dollar has a job, one ring, and today's limit. */
export function BudgetHero({
  month,
  nav,
  income,
  bills,
  save,
  everyday,
  mode,
  today,
  out = 0,
  setupHref,
  monthStart,
  savings = [],
}: {
  /** No income yet: where adding a paycheck happens. */
  setupHref?: string;
  /** What has already gone out this month: bills paid, savings moved, everyday spent. */
  out?: number;
  month: string;
  nav: MonthNav;
  income: number;
  bills: number;
  save: number;
  everyday: number;
  mode: "now" | "past" | "plan";
  today?: { cents: number; href: string };
  /** The month shown (YYYY-MM-01), for "save what's left". */
  monthStart?: string;
  /** Savings accounts that can take what's left. */
  savings?: Array<{ id: string; name: string }>;
}) {
  const b = bills + useSectionShift("bills");
  const sv = save + useSectionShift("save");
  const ev = everyday + useSectionShift("everyday");
  const planned = b + sv + ev;
  const left = income - planned;
  const balanced = Math.abs(left) < 500;
  const over = left < 0 && !balanced;
  if (income === 0 && mode !== "past") {
    return (
      <section aria-label="This month" className="pt-1">
        <MonthBar label={month} nav={nav} />
        <div className="mt-6 text-center">
          <p className="font-display text-[40px] leading-tight text-display">Start with your pay</p>
          {setupHref && <Link href={setupHref} className="press mt-4 inline-block rounded-full bg-brand px-6 py-3 text-[15px] font-semibold text-brand-ink">Add your paycheck</Link>}
        </div>
      </section>
    );
  }
  const legend = [
    { k: "Bills", v: b, dot: "bg-info" },
    { k: "Savings", v: sv, dot: "bg-warn" },
    { k: "Everyday", v: ev, dot: "bg-brand" },
  ];
  return (
    <section aria-label="This month" className="pt-1">
      <MonthBar label={month} nav={nav} />
      <div className="relative mx-auto mt-5 aspect-square w-[min(78vw,290px)]">
        <MonthRing income={income} bills={b} save={sv} everyday={ev} />
        <div className="absolute inset-0 flex flex-col items-center justify-center px-10 text-center">
          <p className={`font-display text-[44px] leading-none ${over ? "text-danger" : "text-display"}`}>
            {balanced ? "Balanced" : <Money cents={Math.abs(left)} whole />}
          </p>
          <p className="mt-2 text-[14px] leading-snug text-muted">
            {balanced ? "Every dollar has a job" : left > 0 ? (mode === "past" ? "left over" : "free, with no job yet") : "over your income"}
          </p>
          <p className="mt-1 text-[12px] text-faint">of <Money cents={income} whole /> {mode === "past" ? "that came in" : "coming in"}</p>
        </div>
      </div>
      {left > 0 && !balanced && mode !== "past" && monthStart && (
        <div className="text-center"><SaveTheRest cents={left} month={monthStart} accounts={savings} /></div>
      )}
      <ul className="mx-auto mt-6 grid max-w-md grid-cols-3 gap-2 text-center">
        {legend.map((l) => (
          <li key={l.k}>
            <span className="flex items-center justify-center gap-1.5 text-[12px] text-muted"><span className={`h-2 w-2 rounded-full ${l.dot}`} />{l.k}</span>
            <Money cents={l.v} whole className="mt-0.5 block font-num text-[19px] text-ink" />
          </li>
        ))}
      </ul>
      <p className="mt-4 text-center text-[13px] text-faint">
        {mode === "now" && <><Money cents={out} whole className="font-semibold text-ink" /> gone out so far this month</>}
        {today && (
          <Link href={today.href} className="mt-1 block font-semibold text-brand">Today&apos;s limit <Money cents={today.cents} whole /> ›</Link>
        )}
      </p>
    </section>
  );
}

/** A titled list on one soft surface. */
export function ListGroup({ label, hint, children }: { label?: string; hint?: string; children: React.ReactNode }) {
  return (
    <div>
      {label && (
        <p className="list-label flex justify-between gap-2">
          <span>{label}</span>
          {hint && <span className="font-medium">{hint}</span>}
        </p>
      )}
      <div className="list-group">{children}</div>
    </div>
  );
}

/** One row of Budget's summary: icon, name, a few words, the amount, ›. */
export function SummaryRow({ href, icon, name, sub, cents, shift, done, pace }: { href: string; icon: string; name: string; sub: React.ReactNode; cents: number; shift?: BudgetSectionId; /** What's gone out (or come in) so far. */ done?: number; /** How far into the month today is (0–1), marked on the bar. */ pace?: number }) {
  const moved = useSectionShift(shift ?? "bills");
  const total = cents + (shift ? moved : 0);
  const over = done != null && done > total + 50;
  return (
    <Link href={href} className="press flex items-center gap-3 px-4 py-3">
      <Glyph name={icon} size="md" />
      <span className="min-w-0 flex-1">
        <span className="block text-[16px] font-semibold text-ink">{name}</span>
        {done != null && (
          <span className="relative mt-1.5 block h-1 rounded-full bg-surface-2" aria-hidden>
            <span className={`absolute inset-y-0 left-0 rounded-full ${over ? "bg-danger" : "bg-brand"}`} style={{ width: `${Math.min(100, (done / Math.max(total, 1)) * 100)}%` }} />
            {pace != null && <span className="absolute -inset-y-0.5 w-0.5 rounded-full bg-ink/60" style={{ left: `${pace * 100}%` }} />}
          </span>
        )}
        <span className="mt-1 block truncate text-[13px] text-faint">{sub}</span>
      </span>
      <Money cents={total} whole className="text-[16px] font-semibold tabular text-ink" />
      <ChevronRight size={18} className="-mr-1 text-faint/70" aria-hidden />
    </Link>
  );
}

const FREQ: Record<string, string> = { weekly: "weekly", biweekly: "every two weeks", semimonthly: "twice a month", monthly: "monthly" };

/** "Found for you": something in your history that looks like it repeats. */
export function FoundRow({ suggestions, accounts, today }: { suggestions: RecurringSuggestion[]; accounts: Account[]; today: ISODate }) {
  const [open, setOpen] = useState(false);
  if (!suggestions.length) return null;
  const s = suggestions[0]!;
  return (
    <ListGroup label="Found for you">
      <button type="button" onClick={() => setOpen(true)} className="press flex w-full items-center gap-3 px-4 py-3 text-left">
        <Glyph name={s.category ?? "bill"} size="md" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[16px] font-semibold text-ink">{s.name}</span>
          <span className="block truncate text-[13px] text-faint">
            Looks {FREQ[s.frequency] ?? "repeating"} · ~<Money cents={s.amountCents} whole />
            {suggestions.length > 1 ? ` · ${suggestions.length - 1} more` : ""}
          </span>
        </span>
        <span className="text-[15px] font-semibold text-brand">Review</span>
        <ChevronRight size={18} className="-mr-1 text-faint/70" aria-hidden />
      </button>
      <Modal open={open} onClose={() => setOpen(false)} icon="bill" title="Found in your history" subtitle="Things that look like they repeat.">
        <RecurringSuggestions suggestions={suggestions} accounts={accounts} today={today} />
      </Modal>
    </ListGroup>
  );
}

/** The top of a screen inside Budget: back, its name, and the same month bar. */
export function DrillHeader({ back, title, month, nav }: { back: string; title: string; month: string; nav: MonthNav }) {
  return (
    <header className="pt-1">
      <Link href={back} onClick={markBack} className="-ml-1 inline-flex items-center text-[16px] font-medium text-brand">
        <ChevronLeft size={20} aria-hidden /> Budget
      </Link>
      <h1 data-title={title} className="mt-1 font-display text-[36px] leading-tight text-display">{title}</h1>
      <div className="mt-2">
        <MonthBar label={month} nav={nav} align="start" />
      </div>
    </header>
  );
}

/** One big number for a screen inside Budget, with a few words and an optional bar. */
export function DrillHero({ cents, caption, of, section }: { cents: number; caption: string; of?: number; section?: BudgetSectionId }) {
  const moved = useSectionShift(section ?? "bills");
  const shift = section ? moved : 0;
  const total = of != null ? of + shift : cents + shift;
  const over = of != null && cents > total;
  return (
    <div>
      <p className="font-display text-[46px] leading-none text-display"><Money cents={of != null ? cents : total} whole /></p>
      <p className="mt-2 text-[15px] text-muted">
        {of != null ? <>{caption} <Money cents={total} whole /></> : caption}
      </p>
      {of != null && (
        <div className="mt-4">
          <Bar pct={(cents / Math.max(total, 1)) * 100} tone={over ? "danger" : "brand"} />
        </div>
      )}
    </div>
  );
}

/** A row that opens a form: a + tile and a few words. */
export function AddRow({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="press flex w-full items-center gap-3 px-4 py-3 text-left">
      <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand/15 text-brand"><Plus size={18} strokeWidth={2.4} aria-hidden /></span>
      <span className="text-[15px] font-semibold text-brand">{label}</span>
    </button>
  );
}

/**
 * Everyday: one row per category. Its budget is an amount you tap and type (this month or from
 * it on); the bar shows spent, then what's planned inside it (lighter). Plans with no category sit in Other.
 */
export function EverydayRows({
  rows,
  monthKey,
  monthName,
  mode,
  history,
  items,
  plans = {},
}: {
  /** Plans by id, so each one can be opened and changed. */
  plans?: Record<string, EventView>;
  rows: EverydayRow[];
  monthKey: string;
  monthName: string;
  mode: "now" | "past" | "plan";
  history: SpendingReport;
  items: Record<string, CategoryItem[]>;
}) {
  const [openCat, setOpenCat] = useState<string | null>(null);
  const edits = useEdits();
  rows = rows.map((r) => ({
    ...r,
    budgetCents: edits[`cat:${r.category}`] ?? r.budgetCents,
    planned: r.planned.map((p) => (p.ruleId && edits[`rule:${p.ruleId}`] != null ? { ...p, cents: edits[`rule:${p.ruleId}`]! } : p)),
  }));
  const grouped = rows.some((r) => r.ownGroup);
  const sections = grouped
    ? GROUPS.filter((g) => g.id !== "savings").map((g) => ({ id: g.id, label: g.label, rows: rows.filter((r) => r.group === g.id) })).filter((g) => g.rows.length)
    : [{ id: "all", label: "By category", rows }];
  const open = rows.find((r) => r.category === openCat);
  return (
    <div className="space-y-6">
      {sections.map((sec, k) => (
        <ListGroup key={sec.id} label={sec.label} hint={k === 0 ? (mode === "plan" ? "Planned of budget" : "Spent of budget") : undefined}>
          {sec.rows.map((r) => {
            const planned = r.planned.reduce((t, p) => t + p.cents, 0);
            const used = r.spentCents + planned;
            const over = used - r.budgetCents;
            const scale = Math.max(r.budgetCents, used, 1);
            return (
              <div key={r.category} className="flex items-center gap-3 px-4 py-3">
                <button type="button" onClick={() => setOpenCat(r.category)} className="flex min-w-0 flex-1 items-center gap-3 text-left">
                  <Glyph name={r.category} size="md" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[16px] font-semibold text-ink">{r.category}</span>
                    <span className="mt-1.5 flex h-1 overflow-hidden rounded-full bg-surface-2" aria-hidden>
                      <span className={over > 0 ? "bg-danger" : "bg-brand"} style={{ width: `${(r.spentCents / scale) * 100}%` }} />
                      <span className={over > 0 ? "bg-danger/40" : "bg-brand/40"} style={{ width: `${(planned / scale) * 100}%` }} />
                    </span>
                    {r.note && <span className="mt-1 block text-[13px] leading-snug text-muted">{r.note}</span>}
                    <span className="mt-1 block truncate text-[13px] text-faint">
                      {planned > 0 && <><Money cents={planned} whole /> planned · </>}
                      {over > 0 ? <span className="text-danger"><Money cents={over} whole /> over</span> : <><Money cents={r.budgetCents - used} whole /> {mode === "past" ? "unspent" : "left"}</>}
                    </span>
                  </span>
                </button>
                <span className="flex shrink-0 flex-col items-end">
                  <Money cents={mode === "plan" ? used : r.spentCents} whole className={`text-[16px] font-semibold tabular ${r.spentCents > r.budgetCents + 50 ? "text-danger" : "text-ink"}`} />
                  <AmountBox
                    of
                    editKey={`cat:${r.category}`}
                    label={r.category}
                    month={monthName}
                    cents={r.budgetCents}
                    onSave={(c, scope) => setCategoryBudget(r.category, monthKey, c, scope)}
                  />
                </span>
              </div>
            );
          })}
          {k === sections.length - 1 && <NewCategoryButton variant="row" label="Add a category" />}
        </ListGroup>
      ))}
      {open && (
        <Modal open onClose={() => setOpenCat(null)} icon={open.category} title={open.category} subtitle={monthName}>
          <div className="space-y-5">
            <SheetBudget r={open} monthKey={monthKey} monthName={monthName} mode={mode} />
            {open.planned.length > 0 && (
              <ListGroup label="Planned inside it" hint={`Total ${"$" + Math.round(open.planned.reduce((t, p) => t + p.cents, 0) / 100).toLocaleString("en-US")}`}>
                {repeatGroups(open.planned).map((g) => (
                  <div key={g.ruleId} className="flex items-center gap-3 px-4 py-3">
                    <Glyph name={open.category} size="md" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[16px] font-semibold text-ink">{g.label}</span>
                      <span className="block truncate text-[13px] text-faint">{g.dates.length}× in {monthName} · <Money cents={g.cents * g.dates.length} whole /></span>
                    </span>
                    <AmountBox editKey={`rule:${g.ruleId}`} label={`${g.label}, each time`} month={monthName} cents={g.cents} onSave={(c, scope) => setRuleAmount(g.ruleId, monthKey, c, scope)} />
                  </div>
                ))}
                {open.planned.filter((p) => !p.ruleId).map((p) => (
                  <PlanEditRow key={(p.id ?? p.label) + p.date} view={p.id ? plans[p.id] : undefined} className="flex items-center gap-3 px-4 py-3">
                    <Glyph name={open.category} size="md" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[16px] font-semibold text-ink">{p.label}</span>
                      <span className="block text-[13px] text-faint">{formatShort(p.date)}</span>
                    </span>
                    <Money cents={p.cents} whole className="text-[16px] font-semibold tabular text-ink" />
                    {p.id && plans[p.id] && <ChevronRight size={18} className="-mr-1 text-faint/70" aria-hidden />}
                  </PlanEditRow>
                ))}
              </ListGroup>
            )}
            <CategoryReport cat={open.category} data={history} items={items[open.category] ?? []} />
          </div>
        </Modal>
      )}
    </div>
  );
}

/** Top of a category's sheet: its budget (change it here), spent and planned, and one tap to fit the plans. */
function SheetBudget({ r, monthKey, monthName, mode }: { r: EverydayRow; monthKey: string; monthName: string; mode: "now" | "past" | "plan" }) {
  const router = useRouter();
  const demo = useContext(DemoCtx);
  const [, start] = useTransition();
  const edited = useEdited(`cat:${r.category}`, r.budgetCents);
  const budget = edited.cents;
  const planned = r.planned.reduce((t, p) => t + p.cents, 0);
  const used = r.spentCents + planned;
  const over = used - budget;
  const scale = Math.max(budget, used, 1);
  const fit = () => {
    edited.set?.(used);
    if (demo) return;
    start(async () => {
      const res = await setCategoryBudget(r.category, monthKey, used, "month");
      if (res.ok) router.refresh();
    });
  };
  return (
    <div className="rounded-[20px] bg-surface p-4 shadow-[var(--card-shadow)]">
      <MonthLeft name={monthName} past={mode === "past"} className="-mx-4 -mt-4 mb-3 rounded-t-[20px] px-4 py-2.5" />
      <div className="flex items-center justify-between gap-3">
        <span className="text-[15px] font-semibold text-ink">Budget for {monthName}</span>
        <AmountBox editKey={`cat:${r.category}`} label={r.category} month={monthName} cents={budget} tone={over > 0 ? "danger" : "ink"} onSave={(c, scope) => setCategoryBudget(r.category, monthKey, c, scope)} />
      </div>
      <span className="mt-3 flex h-1.5 overflow-hidden rounded-full bg-surface-2" aria-hidden>
        <span className={over > 0 ? "bg-danger" : "bg-brand"} style={{ width: `${(r.spentCents / scale) * 100}%` }} />
        <span className={over > 0 ? "bg-danger/40" : "bg-brand/40"} style={{ width: `${(planned / scale) * 100}%` }} />
      </span>
      <p className="mt-2 text-[13px] text-faint">
        {mode === "plan" && r.spentCents === 0 ? "Nothing spent yet" : <>Spent <Money cents={r.spentCents} whole className="font-semibold text-ink" /></>}
        {planned > 0 && <> · Planned <Money cents={planned} whole className="font-semibold text-ink" /></>}
        {" · "}
        {over > 0 ? <span className="font-semibold text-danger"><Money cents={over} whole /> over</span> : <><Money cents={-over} whole className="font-semibold text-ink" /> left</>}
      </p>
      {over > 0 && planned > 0 && mode !== "past" && (
        <button type="button" onClick={fit} className="press mt-3 w-full rounded-full bg-brand/15 py-2.5 text-sm font-semibold text-brand">
          Set {monthName} to <Money cents={used} whole /> to fit what&apos;s planned
        </button>
      )}
    </div>
  );
}

/** Repeating everyday buys inside a category, one row each: how often this month, at what amount. */
function repeatGroups(planned: EverydayRow["planned"]) {
  const by = new Map<string, { ruleId: string; label: string; cents: number; dates: ISODate[] }>();
  for (const p of planned) {
    if (!p.ruleId) continue;
    const g = by.get(p.ruleId) ?? { ruleId: p.ruleId, label: p.label, cents: p.cents, dates: [] };
    g.dates.push(p.date);
    by.set(p.ruleId, g);
  }
  return [...by.values()];
}

/** Saved and paid down, month by month: solid for what's done, lighter for what's still to come. */
export function SaveTrend({ months }: { months: Array<{ label: string; cents: number; done: number; now: boolean }> }) {
  const max = Math.max(...months.map((m) => m.cents), 1);
  const past = months.filter((m) => !m.now && m.cents > 0);
  const avg = past.length ? past.reduce((t, m) => t + m.cents, 0) / past.length : 0;
  return (
    <ListGroup label="By month" hint={avg ? `Average ${"$" + Math.round(avg / 100).toLocaleString("en-US")}` : undefined}>
      <div className="flex items-end justify-between gap-2 px-4 pb-3 pt-4">
        {months.map((m) => (
          <div key={m.label} className="flex flex-1 flex-col items-center gap-1.5">
            <span className="text-[11px] tabular text-faint"><Money cents={m.cents} whole /></span>
            <div className="flex h-24 w-full max-w-9 flex-col justify-end overflow-hidden rounded-lg bg-surface-2">
              {m.now && m.cents > m.done && <div className="w-full bg-brand/35" style={{ height: `${((m.cents - m.done) / max) * 100}%` }} />}
              <div className="w-full bg-brand" style={{ height: `${((m.now ? m.done : m.cents) / max) * 100}%` }} />
            </div>
            <span className={`text-[12px] ${m.now ? "font-semibold text-ink" : "text-faint"}`}>{m.label}</span>
          </div>
        ))}
      </div>
    </ListGroup>
  );
}

/** "December: $120 not planned yet" / "$756 over your income" / "Balanced": the whole month, live. */
export function MonthLeft({ name, past = false, className = "" }: { name: string; /** A month that's over: "left over" rather than "not planned yet". */ past?: boolean; className?: string }) {
  const left = useMonthLeft();
  if (left == null) return null;
  const balanced = Math.abs(left) < 500;
  const over = left < 0 && !balanced;
  return (
    <p className={`text-[13px] ${over ? "bg-danger/10 text-danger" : "bg-brand/10 text-brand"} ${className}`} aria-live="polite">
      <span className="text-muted">{name}: </span>
      {balanced ? <b className="font-semibold">✓ Balanced</b> : <><b className="font-semibold"><Money cents={Math.abs(left)} whole /></b> {over ? "over your income" : past ? "left over" : "with no job yet"}</>}
    </p>
  );
}

/** One thing landing on a day of the month: money in, a bill, a savings move, a plan. */
export type StripItem = { date: ISODate; cents: number; label: string; kind: "income" | "bill" | "savings" | "plan" | "spending" };

const STRIP_TONE: Record<StripItem["kind"], string> = { income: "bg-brand", bill: "bg-info", savings: "bg-warn", plan: "bg-[#b49cf7]", spending: "bg-faint/50" };

/**
 * The month, day by day: money coming in rises above the line, bills, savings and plans hang below it.
 * Past days fade; tap a day to see what lands on it.
 */
export function MonthStrip({ start, end, today, items }: { start: ISODate; end: ISODate; today: ISODate; items: StripItem[] }) {
  const days: ISODate[] = [];
  for (let d = start; d <= end; d = addDays(d, 1)) days.push(d);
  const byDay = new Map<ISODate, StripItem[]>();
  for (const it of items) if (it.kind !== "spending" && it.cents > 0) byDay.set(it.date, [...(byDay.get(it.date) ?? []), it]);
  const inOf = (d: ISODate) => (byDay.get(d) ?? []).filter((i) => i.kind === "income").reduce((t, i) => t + i.cents, 0);
  const outOf = (d: ISODate) => (byDay.get(d) ?? []).filter((i) => i.kind !== "income").reduce((t, i) => t + i.cents, 0);
  // Square-root scale: rent still stands out, and a $40 bill is still visible.
  const maxIn = Math.sqrt(Math.max(1, ...days.map(inOf)));
  const maxOut = Math.sqrt(Math.max(1, ...days.map(outOf)));
  const firstBusy = days.find((d) => d >= today && (byDay.get(d)?.length ?? 0) > 0) ?? null;
  const [pick, setPick] = useState<ISODate | null>(firstBusy);
  const picked = pick ? byDay.get(pick) ?? [] : [];
  return (
    <section aria-label="Your month, day by day" className="rounded-3xl bg-surface p-4 shadow-[0_1px_2px_rgba(20,40,28,0.05)] sm:p-5">
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-[15px] font-semibold text-ink">Your month, day by day</p>
        <p className="flex gap-3 text-[11px] text-muted">
          <span><span className="mr-1 inline-block h-1.5 w-1.5 rounded-full bg-brand" />In</span>
          <span><span className="mr-1 inline-block h-1.5 w-1.5 rounded-full bg-info" />Bills</span>
          <span><span className="mr-1 inline-block h-1.5 w-1.5 rounded-full bg-warn" />Savings</span>
          <span><span className="mr-1 inline-block h-1.5 w-1.5 rounded-full bg-[#b49cf7]" />Plans</span>
        </p>
      </div>
      <div className="relative isolate mt-4 flex h-36 items-stretch gap-[3px]" role="list">
        {days.map((d) => {
          const list = byDay.get(d) ?? [];
          const up = inOf(d);
          const past = d < today;
          const on = d === pick;
          return (
            <button key={d} type="button" role="listitem" onClick={() => setPick(d)} aria-label={`${formatShort(d)}: ${list.map((i) => i.label).join(", ") || "nothing scheduled"}`}
              className={`group relative flex min-w-0 flex-1 flex-col items-center ${past ? "opacity-45" : ""}`}>
              <span className="flex h-1/2 w-full flex-col justify-end">
                {up > 0 && <span className="mx-auto w-full max-w-[14px] rounded-t-md bg-brand" style={{ height: `${Math.max(12, (Math.sqrt(up) / maxIn) * 100)}%` }} />}
              </span>
              <span className={`h-px w-full ${d === today ? "bg-ink" : "bg-line"}`} />
              <span className="flex h-1/2 w-full flex-col">
                {(() => {
                  const outs = list.filter((i) => i.kind !== "income");
                  const total = outs.reduce((t, i) => t + i.cents, 0);
                  const h = total > 0 ? Math.max(12, (Math.sqrt(total) / maxOut) * 100) : 0;
                  return outs.map((i, k) => (
                    <span key={k} className={`mx-auto w-full max-w-[14px] ${STRIP_TONE[i.kind]} ${k === 0 ? "" : "mt-px"} last:rounded-b-md`} style={{ height: `${(h * i.cents) / total}%` }} />
                  ));
                })()}
              </span>
              {on && <span className="absolute -inset-x-[1px] -inset-y-1 -z-10 rounded-md bg-brand/12" />}
              <span className={`absolute -bottom-5 text-[10px] tabular ${d === today ? "font-bold text-ink" : "text-faint"}`}>
                {d === today ? "Today" : [1, 8, 15, 22].includes(Number(d.slice(8))) || d === end ? Number(d.slice(8)) : ""}
              </span>
            </button>
          );
        })}
      </div>
      <div className="mt-8 min-h-[3.5rem] border-t border-line pt-3">
        {pick ? (
          <>
            <p className="text-xs font-semibold text-muted">{formatShort(pick)}{pick === today ? " · today" : pick < today ? "" : ""}</p>
            {picked.length ? (
              <ul className="mt-1 space-y-1">
                {picked.map((i, k) => (
                  <li key={k} className="flex items-center gap-2 text-sm text-ink">
                    <span className={`h-2 w-2 shrink-0 rounded-full ${STRIP_TONE[i.kind]}`} />
                    <span className="min-w-0 flex-1 truncate">{i.label}</span>
                    <Money cents={i.kind === "income" ? i.cents : -i.cents} whole className={`font-semibold tabular ${i.kind === "income" ? "text-brand" : ""}`} />
                  </li>
                ))}
              </ul>
            ) : <p className="mt-1 text-sm text-faint">Nothing scheduled. Just everyday spending.</p>}
          </>
        ) : <p className="text-sm text-faint">Tap a day to see what lands on it.</p>}
      </div>
    </section>
  );
}

/** Everyday at a glance: each category as a small ring of spent (and planned) against its budget. */
export function EverydayTiles({ rows, href, pace }: { rows: EverydayRow[]; href: string; pace?: number }) {
  const top = rows.filter((r) => r.budgetCents > 0).slice(0, 6);
  if (top.length < 2) return null;
  const R = 19;
  const C = 2 * Math.PI * R;
  return (
    <section aria-label="Everyday at a glance">
      <p className="list-label flex justify-between gap-2"><span>Everyday at a glance</span><Link href={href} className="font-semibold text-brand">All ›</Link></p>
      <ul className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
        {top.map((r) => {
          const planned = r.planned.reduce((t, x) => t + x.cents, 0);
          const used = r.spentCents + planned;
          const over = used > r.budgetCents + 50;
          const spentPct = Math.min(1, r.spentCents / Math.max(1, r.budgetCents));
          const planPct = Math.min(1 - spentPct, planned / Math.max(1, r.budgetCents));
          const left = r.budgetCents - used;
          return (
            <li key={r.category}>
              <Link href={href} className="press flex items-center gap-3 rounded-2xl bg-surface p-3 shadow-[0_1px_2px_rgba(20,40,28,0.05)]">
                <span className="relative h-12 w-12 shrink-0">
                  <svg viewBox="0 0 48 48" className="h-12 w-12 -rotate-90" aria-hidden>
                    <circle cx="24" cy="24" r={R} fill="none" strokeWidth="5" className="stroke-surface-2" />
                    {planPct > 0 && <circle cx="24" cy="24" r={R} fill="none" strokeWidth="5" stroke="currentColor" className={over ? "text-danger/40" : "text-brand/35"} strokeDasharray={`${planPct * C} ${C}`} strokeDashoffset={-spentPct * C} />}
                    <circle cx="24" cy="24" r={R} fill="none" strokeWidth="5" strokeLinecap="round" stroke="currentColor" className={over ? "text-danger" : "text-brand"} strokeDasharray={`${Math.max(0.001, spentPct * C)} ${C}`} />
                    {pace != null && <circle cx="24" cy="24" r={R} fill="none" strokeWidth="7" stroke="currentColor" className="text-ink/60" strokeDasharray={`1.2 ${C}`} strokeDashoffset={-pace * C} />}
                  </svg>
                  <span className="absolute inset-0 flex items-center justify-center"><Glyph name={r.category} size="xs" bare /></span>
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-[14px] font-semibold text-ink">{r.category}</span>
                  <span className={`block text-[12px] ${over ? "text-danger" : "text-muted"}`}>
                    {over ? <><Money cents={-left} whole /> over</> : <><Money cents={left} whole /> left</>}
                  </span>
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
