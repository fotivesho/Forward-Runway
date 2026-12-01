"use client";

import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { formatShort } from "@/lib/dates";
import { setCategoryBudget } from "@/app/app/actions";
import type { CategoryItem, SpendingReport } from "@/lib/view/budget";
import { GROUPS } from "@/lib/view/budget";
import { Glyph } from "@/components/icon";
import { AmountBox } from "./amount-box";
import { useEdits, useSectionShift, type BudgetSectionId } from "./budget-edits";
import { Modal } from "./modal";
import { Money } from "./privacy";
import { CategoryReport } from "./reports-view";
import { NewCategoryButton } from "./new-category";
import { RecurringSuggestions } from "./recurring-suggestions";
import type { RecurringSuggestion } from "@/lib/view/recurring";
import type { Account } from "@/lib/engine";
import type { ISODate } from "@/lib/dates";

export type EverydayRow = {
  category: string;
  budgetCents: number;
  spentCents: number;
  planned: Array<{ label: string; cents: number; date: ISODate }>;
  group?: string;
  ownGroup?: boolean;
};

const STRIPE = "repeating-linear-gradient(135deg, #b59be8 0 4px, color-mix(in srgb, #b59be8 30%, transparent) 4px 8px)";

/** The top of Budget: the month, whether every dollar has a job, one bar, and today's limit. */
export function BudgetHeader({
  month,
  nav,
  income,
  bills,
  save,
  everyday,
  mode,
  today,
}: {
  month: string;
  nav: { prev: string | null; next: string | null; now: string | null };
  income: number;
  bills: number;
  save: number;
  everyday: number;
  mode: "now" | "past" | "plan";
  today?: { cents: number; href: string };
}) {
  bills += useSectionShift("bills");
  save += useSectionShift("save");
  everyday += useSectionShift("everyday");
  const left = income - bills - save - everyday;
  const total = Math.max(income, bills + save + everyday, 1);
  const seg = (c: number, bg: string) => <span className="h-full" style={{ width: `${(Math.max(0, c) / total) * 100}%`, background: bg }} />;
  return (
    <section className="card bg-gradient-to-br from-surface-3/60 to-surface p-4 sm:p-5" aria-label="This month">
      <div className="flex items-center justify-between">
        {nav.prev ? <a href={nav.prev} aria-label="Previous month" className="flex h-9 w-9 items-center justify-center rounded-full text-xl text-muted hover:bg-surface-2">‹</a> : <span className="w-9" />}
        <span className="text-center">
          <span className="block text-[16px] font-semibold text-ink">{month}</span>
          {nav.now && <a href={nav.now} className="text-[11px] font-semibold text-brand">Back to this month</a>}
        </span>
        {nav.next ? <a href={nav.next} aria-label="Next month" className="flex h-9 w-9 items-center justify-center rounded-full text-xl text-muted hover:bg-surface-2">›</a> : <span className="w-9" />}
      </div>
      <p className="mt-3 font-num text-[30px] leading-tight">
        {Math.abs(left) < 500 ? (
          <span className="text-brand">✓ Balanced</span>
        ) : left > 0 ? (
          <span className="text-brand"><Money cents={left} whole /> <span className="font-sans text-[15px] font-medium text-muted">{mode === "past" ? "left over" : "not planned yet"}</span></span>
        ) : (
          <span className="text-danger"><Money cents={-left} whole /> <span className="font-sans text-[15px] font-medium text-muted">over your income</span></span>
        )}
      </p>
      <p className="text-[13px] text-muted">{Math.abs(left) < 500 ? <>Every dollar of your <Money cents={income} whole className="font-semibold text-ink" /> has a job.</> : <>From <Money cents={income} whole className="font-semibold text-ink" /> coming in.</>}</p>
      <div className="mt-3 flex h-2.5 overflow-hidden rounded-full bg-surface-3" aria-hidden>
        {seg(bills, "#d38b6a")}
        {seg(save, "#7fa8e5")}
        {seg(everyday, "#d6a136")}
      </div>
      <p className="mt-2 flex flex-wrap gap-x-3 text-[11px] text-faint">
        <span><i className="mr-1 inline-block h-2 w-2 rounded-[3px] bg-[#d38b6a] align-middle" />Bills</span>
        <span><i className="mr-1 inline-block h-2 w-2 rounded-[3px] bg-[#7fa8e5] align-middle" />Savings &amp; debt</span>
        <span><i className="mr-1 inline-block h-2 w-2 rounded-[3px] bg-[#d6a136] align-middle" />Everyday</span>
      </p>
      {today && (
        <a href={today.href} className="mt-3 flex items-center justify-between border-t border-line pt-3 text-[13px] text-muted">
          <span>Today&apos;s limit</span>
          <span className="font-semibold text-brand"><Money cents={today.cents} whole /> ›</span>
        </a>
      )}
    </section>
  );
}

/** A section of the list: its name and total, then rows. */
export function BudgetSection({ title, total, icon, action, shift, children }: { title: string; total: number; icon: string; action?: React.ReactNode; /** Moves with amounts changed on screen. */ shift?: BudgetSectionId; children: React.ReactNode }) {
  const [open, setOpen] = useState(true);
  const moved = useSectionShift(shift ?? "bills");
  if (shift) total += moved;
  return (
    <section aria-label={title}>
      <div className="mb-1.5 flex items-center justify-between px-1">
        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-muted">
          <Glyph name={icon} size="xs" bare />
          {title}
          <ChevronDown size={13} className={`transition ${open ? "" : "-rotate-90"}`} aria-hidden />
        </button>
        <span className="flex items-center gap-2">
          {action}
          <Money cents={total} whole className="text-sm font-semibold text-ink" />
        </span>
      </div>
      {open && <div className="card px-3.5 py-1">{children}</div>}
    </section>
  );
}

/** "Found: Dinner out ~$44 every week · Review": one slim line that opens the suggestions. */
export function FoundLine({ suggestions, accounts, today }: { suggestions: RecurringSuggestion[]; accounts: Account[]; today: ISODate }) {
  const [open, setOpen] = useState(false);
  if (!suggestions.length) return null;
  const s = suggestions[0]!;
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="-mx-3.5 mb-1 flex w-[calc(100%+1.75rem)] items-center justify-between gap-2 border-b border-line bg-warn/10 px-3.5 py-2.5 text-left text-[13px] text-warn first:rounded-t-2xl">
        <span className="min-w-0 truncate">Found: <b className="font-semibold">{s.name}</b> ~<Money cents={s.amountCents} whole /> {({ weekly: "every week", biweekly: "every two weeks", semimonthly: "twice a month", monthly: "a month" } as Record<string, string>)[s.frequency] ?? ""}{suggestions.length > 1 ? ` · +${suggestions.length - 1} more` : ""}</span>
        <span className="shrink-0 font-semibold">Review ›</span>
      </button>
      <Modal open={open} onClose={() => setOpen(false)} icon="bill" title="Found in your history" subtitle="Things that look like they repeat.">
        <RecurringSuggestions suggestions={suggestions} accounts={accounts} today={today} />
      </Modal>
    </>
  );
}

/**
 * Everyday: one row per category. Its budget is an amount you type (this month or from it on);
 * the bar shows spent, what's planned inside it, and what's free. Plans with no category sit in Other.
 */
export function EverydayRows({
  rows,
  monthKey,
  monthName,
  mode,
  history,
  items,
}: {
  rows: EverydayRow[];
  monthKey: string;
  monthName: string;
  mode: "now" | "past" | "plan";
  history: SpendingReport;
  items: Record<string, CategoryItem[]>;
}) {
  const [openCat, setOpenCat] = useState<string | null>(null);
  const edits = useEdits();
  rows = rows.map((r) => (edits[`cat:${r.category}`] != null ? { ...r, budgetCents: edits[`cat:${r.category}`]! } : r));
  const grouped = rows.some((r) => r.ownGroup);
  const sections = grouped
    ? GROUPS.filter((g) => g.id !== "savings").map((g) => ({ id: g.id, label: g.label, rows: rows.filter((r) => r.group === g.id) })).filter((g) => g.rows.length)
    : [{ id: "all", label: "", rows }];
  const open = rows.find((r) => r.category === openCat);
  return (
    <>
      {sections.map((sec) => (
        <div key={sec.id}>
          {sec.label && <p className="pb-1 pt-2.5 text-[11px] font-semibold uppercase tracking-wide text-faint">{sec.label}</p>}
          <ul className="divide-y divide-line">
            {sec.rows.map((r) => {
              const planned = r.planned.reduce((t, p) => t + p.cents, 0);
              const used = r.spentCents + planned;
              const over = used - r.budgetCents;
              const scale = Math.max(r.budgetCents, used, 1);
              const free = Math.max(0, r.budgetCents - used);
              return (
                <li key={r.category} className="flex items-center gap-3 py-2.5">
                  <button type="button" onClick={() => setOpenCat(r.category)} className="flex min-w-0 flex-1 items-center gap-3 text-left">
                    <Glyph name={r.category} size="md" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-ink">{r.category}</span>
                      <span className="relative mt-1.5 block h-1.5 overflow-hidden rounded-full bg-surface-3" aria-hidden>
                        <span className={`absolute inset-y-0 left-0 ${over > 0 ? "bg-danger/80" : "bg-brand"}`} style={{ width: `${(r.spentCents / scale) * 100}%` }} />
                        <span className="absolute inset-y-0" style={{ left: `${(r.spentCents / scale) * 100}%`, width: `${(planned / scale) * 100}%`, background: over > 0 ? "repeating-linear-gradient(135deg, var(--color-danger) 0 4px, color-mix(in srgb, var(--color-danger) 30%, transparent) 4px 8px)" : STRIPE }} />
                      </span>
                      <span className="mt-1 block truncate text-[11.5px] text-faint">
                        {planned > 0 && <span className="text-[#9b85d6]">{r.planned.length === 1 ? r.planned[0]!.label : `${r.planned.length} planned`} <Money cents={planned} whole /> · </span>}
                        {over > 0 ? <span className="text-danger"><Money cents={over} whole /> over</span> : mode === "plan" && r.spentCents === 0 ? <><Money cents={free} whole /> free</> : <span className="text-brand"><Money cents={free} whole /> free</span>}
                      </span>
                    </span>
                  </button>
                  <AmountBox
                    editKey={`cat:${r.category}`}
                    label={r.category}
                    month={monthName}
                    cents={r.budgetCents}
                    tone={over > 0 ? "danger" : "ink"}
                    onSave={(c, scope) => setCategoryBudget(r.category, monthKey, c, scope)}
                  />
                </li>
              );
            })}
          </ul>
        </div>
      ))}
      <div className="border-t border-line py-2.5">
        <NewCategoryButton className="text-sm font-semibold text-brand" label="+ Add a category" />
      </div>
      {open && (
        <Modal open onClose={() => setOpenCat(null)} icon={open.category} title={open.category} subtitle={<><Money cents={open.spentCents} whole /> spent of <Money cents={open.budgetCents} whole /></>}>
          {open.planned.length > 0 && (
            <div className="mb-3 rounded-2xl border border-line p-3">
              <p className="mb-1 text-xs font-semibold text-ink">Planned inside it</p>
              <ul className="space-y-1 text-sm">
                {open.planned.map((p) => (
                  <li key={p.label + p.date} className="flex justify-between gap-2"><span className="text-muted">{p.label} <span className="text-xs text-faint">· {formatShort(p.date)}</span></span><Money cents={p.cents} whole className="font-semibold text-ink" /></li>
                ))}
              </ul>
            </div>
          )}
          <CategoryReport cat={open.category} data={history} items={items[open.category] ?? []} />
        </Modal>
      )}
    </>
  );
}
