"use client";

import { useContext, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { EventView } from "@/lib/view/dashboard";
import { PlanEditRow } from "./calendar-forms";
import { markBack } from "./slide";
import { DemoCtx } from "./form";
import { ChevronLeft, ChevronRight, PiggyBank, Plus } from "lucide-react";
import { addDays, dayOfWeek, formatShort } from "@/lib/dates";
import { saveTheRest, setCategoryBudget, setRuleAmount } from "@/app/app/actions";
import type { CategoryItem, SpendingReport } from "@/lib/view/budget";
import { GROUPS } from "@/lib/view/budget";
import { Glyph, styleFor } from "@/components/icon";
import { AmountBox } from "./amount-box";
import { useEdited, useEdits, useMonthLeft, useSectionShift, type BudgetSectionId } from "./budget-edits";
import { Modal } from "./modal";
import { Money, useHideAmounts } from "./privacy";
import { CategoryReport } from "./reports-view";
import { NewCategoryButton } from "./new-category";
import { RecurringSuggestions } from "./recurring-suggestions";
import type { RecurringSuggestion } from "@/lib/view/recurring";
import type { Account } from "@/lib/engine";
import type { ISODate } from "@/lib/dates";
import { squarify } from "@/lib/view/treemap";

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
      <button type="button" onClick={() => { setAmount(Math.round(cents / 100)); setMsg(null); setOpen(true); }} className="press mt-4 inline-flex items-center gap-1.5 rounded-full bg-brand px-4 py-2 text-sm font-semibold text-brand-ink shadow-[0_6px_16px_-8px_var(--color-brand)]">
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
  parts = [],
  incomeRow,
  blocks = [],
}: {
  /** The month map: where the money is committed, block by block. */
  blocks?: MapBlock[];
  /** Bills, savings and everyday: each a ring and a row. */
  parts?: HeroPart[];
  /** Income's row: where it opens and a few words. */
  incomeRow?: { href: string; sub: React.ReactNode };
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
  const shiftOf: Record<HeroPart["key"], number> = { bills: b, save: sv, everyday: ev };
  return (
    <section aria-label="This month" className="pt-1">
      <MonthBar label={month} nav={nav} />
      <div className="stage mt-4 overflow-hidden rounded-[28px] p-4 pt-6 shadow-[0_1px_2px_rgba(20,40,28,0.06),0_12px_32px_-18px_rgba(20,40,28,0.35)] sm:p-7">
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3 px-1">
          <div className="min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted">
              {balanced ? "Every dollar has a job" : left > 0 ? (mode === "past" ? "Left over" : "Free, no job yet") : "Over your income"}
            </p>
            <p className={`font-display mt-2 text-[46px] leading-[0.95] sm:text-[60px] ${over ? "text-danger" : "text-display"}`}>
              {balanced ? "Balanced" : <Money cents={Math.abs(left)} whole />}
            </p>
            <p className="mt-2.5 text-[13px] leading-snug text-muted">
              of <Money cents={income} whole className="font-semibold text-ink" /> {mode === "past" ? "that came in" : "coming in"}
              {mode === "now" && out > 0 && <> · <Money cents={out} whole className="font-semibold text-ink" /> gone out so far</>}
            </p>
          </div>
          {left > 0 && !balanced && mode !== "past" && monthStart && <SaveTheRest cents={left} month={monthStart} accounts={savings} />}
        </div>
        {blocks.length > 0 && <MonthMap blocks={blocks} free={left > 0 && !balanced ? left : 0} past={mode === "past"} />}
        <ul className="mt-4 divide-y divide-line/60 border-t border-line/60 px-1">
          {incomeRow && (
            <li>
              <Link href={incomeRow.href} className="press -mx-2 flex items-center gap-3 rounded-xl px-2 py-3">
                <span className="h-3 w-3 shrink-0 rounded-[4px] border-2 border-brand" aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] font-semibold text-ink">Income</span>
                  <span className="block truncate text-[12.5px] text-muted">{incomeRow.sub}</span>
                </span>
                <Money cents={income} whole className="font-num text-[17px] text-ink" />
                <ChevronRight size={17} className="-mr-1 text-faint/70" aria-hidden />
              </Link>
            </li>
          )}
          {parts.map((p) => <HeroRow key={p.key} part={p} total={shiftOf[p.key]} />)}
        </ul>
      </div>
      {today && (
        <Link href={today.href} className="press mt-3 flex items-center justify-between rounded-2xl bg-brand/10 px-4 py-3">
          <span className="text-[14px] text-ink">You can spend <b className="font-semibold">today</b></span>
          <span className="flex items-center gap-1 font-num text-[18px] text-brand"><Money cents={today.cents} whole /><ChevronRight size={17} aria-hidden /></span>
        </Link>
      )}
    </section>
  );
}

/** One part of the month in the hero's list: its colour, a few words, the amount. */
export type HeroPart = { key: "bills" | "save" | "everyday"; name: string; href: string; done?: number; sub: React.ReactNode };

const PART_COLOR: Record<HeroPart["key"], string> = { bills: "var(--viz-1)", save: "var(--viz-4)", everyday: "var(--color-brand)" };

function HeroRow({ part, total }: { part: HeroPart; total: number }) {
  return (
    <li>
      <Link href={part.href} className="press -mx-2 flex items-center gap-3 rounded-xl px-2 py-3">
        <span className="h-3 w-3 shrink-0 rounded-[4px]" style={{ backgroundColor: PART_COLOR[part.key] }} aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-semibold text-ink">{part.name}</span>
          <span className="block truncate text-[12.5px] text-muted">{part.sub}</span>
        </span>
        <Money cents={total} whole className="font-num text-[17px] text-ink" />
        <ChevronRight size={17} className="-mr-1 text-faint/70" aria-hidden />
      </Link>
    </li>
  );
}

/** One block of the month map: a bill group, savings, an everyday category. */
export type MapBlock = { key: string; label: string; cents: number; used: number; color?: string; href: string; sub?: string };

/**
 * Colour families: similar spending shares a hue (food is orange, going out purple...), and each
 * category in a family gets its own shade. Bills are always blue and savings gold.
 */
const FAMILIES: Array<{ id: string; label: string; slot: number; match: RegExp }> = [
  { id: "food", label: "Food", slot: 2, match: /grocer|restaurant|dining|food|coffee|cafe|lunch|takeout|meal|snack/i },
  { id: "fun", label: "Going out & fun", slot: 7, match: /bar|nightlife|alcohol|drink|entertain|fun|movie|concert|game|hobby|music|stream|event/i },
  { id: "shop", label: "Shopping & you", slot: 5, match: /shop|cloth|apparel|amazon|personal|beauty|hair|care|electronic/i },
  { id: "gifts", label: "Gifts & occasions", slot: 8, match: /gift|celebrat|party|holiday|donat|charit|wedding/i },
  { id: "move", label: "Getting around", slot: 6, match: /transport|car|garage|gas|fuel|park|uber|lyft|ride|transit|auto|toll/i },
  { id: "life", label: "Health, home & travel", slot: 3, match: /./ },
];
const familyOf = (name: string) => FAMILIES.find((f) => f.match.test(name))!;

type Shade = { base: string; n: number };
function mapShades(blocks: MapBlock[]): Record<string, Shade> {
  const out: Record<string, Shade> = {};
  const seen: Record<string, number> = {};
  for (const b of [...blocks].sort((x, y) => y.cents - x.cents)) {
    if (b.key === "bills") out[b.key] = { base: "var(--viz-1)", n: 0 };
    else if (b.key === "save") out[b.key] = { base: "var(--viz-4)", n: 0 };
    else {
      const f = familyOf(b.label);
      const n = seen[f.id] ?? 0;
      seen[f.id] = n + 1;
      out[b.key] = { base: `var(--viz-${f.slot})`, n: n % 4 };
    }
  }
  return out;
}
/** A block's face: lighter shades for later members of a family. */
const faceOf = (s: Shade) => `color-mix(in srgb, ${s.base} calc(var(--viz-tint) - ${s.n * 6}%), var(--color-surface))`;
/** A swatch or bar: the family hue, stepped toward the surface for later members. */
const inkOf = (s: Shade) => (s.n ? `color-mix(in srgb, ${s.base} ${100 - s.n * 18}%, var(--color-surface))` : s.base);

type MapItem = MapBlock & { value: number; free?: boolean };

const dollars = (c: number) => `$${Math.round(c / 100).toLocaleString("en-US")}`;

/**
 * The month as a map: every dollar coming in is one box, cut into a block for bills, savings and
 * each everyday category, sized by its amount. The bar along a block's bottom is what's gone.
 */
function MonthMap({ blocks, free, past }: { blocks: MapBlock[]; free: number; past: boolean }) {
  const hide = useHideAmounts();
  const shade = mapShades(blocks);
  const items: MapItem[] = [
    ...blocks.map((b) => ({ ...b, value: b.cents })),
    ...(free > 0 ? [{ key: "free", label: past ? "Left over" : "Free", cents: free, used: 0, href: "", value: free, free: true }] : []),
  ];
  const total = items.reduce((t, i) => t + i.value, 0);
  const cats = blocks.filter((b) => b.key.startsWith("cat:")).sort((x, y) => y.cents - x.cents);
  const families = FAMILIES.filter((f) => cats.some((c) => familyOf(c.label).id === f.id));
  // The list under the map: each family, biggest first, with its categories under it.
  const groups = families
    .map((f) => ({ f, cats: cats.filter((c) => familyOf(c.label).id === f.id) }))
    .sort((x, y) => y.cats.reduce((t, b) => t + b.cents, 0) - x.cats.reduce((t, b) => t + b.cents, 0));
  const layouts: Array<[string, number, number, number]> = [["h-[480px] sm:hidden", 340, 480, 0], ["hidden h-[440px] sm:block", 1180, 440, 1]];
  return (
    <div className="mt-5">
      {layouts.map(([cls, W, H]) => (
        <div key={cls} className={`relative ${cls}`} role="list" aria-label="Where this month's money is committed">
          {squarify(items, W, H).map((t) => {
            const i = t.item;
            const pw = (t.w / 100) * W;
            const ph = (t.h / 100) * H;
            // A name shows only where its longest word fits; otherwise the block shows just its amount.
            const longest = Math.max(...i.label.split(/\s+/).map((w) => w.length));
            const fits = (px: number) => longest * px <= pw - 24;
            const tier = pw >= 120 && ph >= 96 && fits(8.6) ? 3 : pw >= 56 && ph >= 50 && fits(7.8) ? 2 : pw >= 34 && ph >= 24 ? 1 : 0;
            const level = i.free ? 0 : Math.min(1, i.used / Math.max(i.cents, 1));
            const overBy = i.free ? 0 : i.used - i.cents;
            const sh = shade[i.key];
            const amount = hide ? "$•••" : dollars(i.cents);
            const aria = `${i.label}: ${dollars(i.cents)}${i.free ? "" : `, ${dollars(i.used)} gone`}`;
            const body = (
              <>
                {!i.free && sh && (
                  <span aria-hidden className="absolute inset-x-0 bottom-0 h-[4px]" style={{ backgroundColor: `color-mix(in srgb, ${sh.base} 28%, transparent)` }}>
                    <span className="block h-full" style={{ width: `${level * 100}%`, backgroundColor: overBy > 50 ? "var(--color-danger)" : sh.base }} />
                  </span>
                )}
                {tier === 3 && (
                  <span className="relative flex h-full flex-col justify-between p-3">
                    <span className="min-w-0">
                      <span className="line-clamp-2 text-[13px] font-semibold leading-tight text-ink">{i.label}</span>
                      {i.sub && pw >= 150 && <span className="mt-0.5 block truncate text-[11px] text-ink/60">{i.sub}</span>}
                    </span>
                    <span className="min-w-0">
                      <span className={`block font-num leading-none ${pw >= 170 ? "text-[26px]" : "text-[20px]"} ${i.free ? "text-brand" : "text-ink"}`}>{amount}</span>
                      <span className={`mt-1 block text-[11px] leading-tight ${overBy > 50 ? "font-semibold text-danger" : "text-ink/60"}`}>
                        {i.free ? (past ? "never given a job" : "no job yet") : overBy > 50 ? `${dollars(overBy)} over` : pw >= 170 ? `${Math.round((i.value / Math.max(total, 1)) * 100)}% of the month${level > 0.02 ? ` · ${Math.round(level * 100)}% gone` : ""}` : level > 0.02 ? `${Math.round(level * 100)}% gone` : `${Math.round((i.value / Math.max(total, 1)) * 100)}% of the month`}
                      </span>
                    </span>
                  </span>
                )}
                {tier === 2 && (
                  <span className="relative flex h-full flex-col justify-between p-2">
                    <span className="line-clamp-2 text-[11.5px] font-semibold leading-tight text-ink">{i.label}</span>
                    <span className={`block font-num text-[14px] leading-none ${i.free ? "text-brand" : "text-ink"}`}>{amount}</span>
                  </span>
                )}
                {tier === 1 && (
                  <span className="relative flex h-full items-center justify-center px-0.5">
                    <span className="truncate font-num text-[11px] text-ink/85">{amount}</span>
                  </span>
                )}
              </>
            );
            const style = { left: `${t.x}%`, top: `${t.y}%`, width: `${t.w}%`, height: `${t.h}%` };
            return (
              <div key={i.key} role="listitem" className="absolute p-[2px]" style={style}>
                {i.free ? (
                  <div className="relative h-full overflow-hidden rounded-[12px] border-2 border-dashed border-brand/60 bg-brand/[0.06]" aria-label={aria} title={aria}>{body}</div>
                ) : (
                  <Link href={i.href} aria-label={aria} title={aria} className="press relative block h-full overflow-hidden rounded-[12px] transition hover:brightness-110" style={{ backgroundColor: sh ? faceOf(sh) : undefined }}>{body}</Link>
                )}
              </div>
            );
          })}
        </div>
      ))}
      <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 px-1 text-[11.5px] text-muted">
        <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-[3px]" style={{ backgroundColor: "var(--viz-1)" }} />Bills</span>
        {blocks.some((b) => b.key === "save") && <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-[3px]" style={{ backgroundColor: "var(--viz-4)" }} />Savings &amp; debt</span>}
        {families.map((f) => <span key={f.id} className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-[3px]" style={{ backgroundColor: `var(--viz-${f.slot})` }} />{f.label}</span>)}
      </p>
      <p className="mt-1.5 px-1 text-[11.5px] text-faint">Each block is sized by what it takes from the month; the bar along its bottom is what&apos;s gone. Tap one to open it.</p>
      {cats.length > 0 && (
        <>
          <p className="mt-6 px-1 text-[11px] font-semibold uppercase tracking-[0.16em] text-muted">Every category</p>
          <div className="mt-2 gap-x-8 sm:columns-2">
            {groups.map((g) => {
              const gTotal = g.cats.reduce((t, b) => t + b.cents, 0);
              const gUsed = g.cats.reduce((t, b) => t + b.used, 0);
              const gOver = gUsed > gTotal + 50;
              return (
                <section key={g.f.id} className="mb-5 break-inside-avoid">
                  <div className="flex items-center gap-2.5 px-1 pb-1.5">
                    <span className="h-3.5 w-3.5 shrink-0 rounded-[4px]" style={{ backgroundColor: `var(--viz-${g.f.slot})` }} aria-hidden />
                    <span className="flex-1 text-[15px] font-semibold text-ink">{g.f.label}</span>
                    <span className={`text-[12.5px] ${gOver ? "font-semibold text-danger" : "text-muted"}`}>
                      {gOver ? <><Money cents={gUsed - gTotal} whole /> over</> : <><Money cents={gTotal - gUsed} whole /> left of <Money cents={gTotal} whole className="font-semibold text-ink" /></>}
                    </span>
                  </div>
                  <span className="mx-1 mb-1 block h-[3px] overflow-hidden rounded-full" style={{ backgroundColor: `color-mix(in srgb, var(--viz-${g.f.slot}) 20%, transparent)` }} aria-hidden>
                    <span className="block h-full rounded-full" style={{ width: `${Math.min(100, (gUsed / Math.max(gTotal, 1)) * 100)}%`, backgroundColor: gOver ? "var(--color-danger)" : `var(--viz-${g.f.slot})` }} />
                  </span>
                  <ul className="ml-3 border-l border-line/60 pl-3">
                    {g.cats.map((b) => {
                      const color = inkOf(shade[b.key]!);
                      const over = b.used > b.cents + 50;
                      const left = b.cents - b.used;
                      return (
                        <li key={b.key} className="border-b border-line/40 last:border-b-0">
                          <Link href={b.href} className="press -mx-1 flex items-center gap-3 rounded-lg px-1 py-2.5">
                            <span className="h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ backgroundColor: color }} aria-hidden />
                            <span className="min-w-0 flex-1">
                              <span className="flex items-baseline justify-between gap-2">
                                <span className="truncate text-[14px] font-semibold text-ink">{b.label}</span>
                                <span className={`shrink-0 text-[12.5px] ${over ? "font-semibold text-danger" : "text-muted"}`}>
                                  {over ? <><Money cents={-left} whole /> over</> : <><Money cents={left} whole /> left of <Money cents={b.cents} whole /></>}
                                </span>
                              </span>
                              <span className="mt-1.5 block h-[5px] overflow-hidden rounded-full" style={{ backgroundColor: `color-mix(in srgb, ${color} 22%, transparent)` }} aria-hidden>
                                <span className="block h-full rounded-full" style={{ width: `${Math.min(100, (b.used / Math.max(b.cents, 1)) * 100)}%`, backgroundColor: over ? "var(--color-danger)" : color }} />
                              </span>
                            </span>
                            <ChevronRight size={16} className="-mr-1 text-faint/70" aria-hidden />
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              );
            })}
          </div>
        </>
      )}
    </div>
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
  start,
}: {
  /** A category to open right away (tapped on the month map). */
  start?: string;
  /** Plans by id, so each one can be opened and changed. */
  plans?: Record<string, EventView>;
  rows: EverydayRow[];
  monthKey: string;
  monthName: string;
  mode: "now" | "past" | "plan";
  history: SpendingReport;
  items: Record<string, CategoryItem[]>;
}) {
  const [openCat, setOpenCat] = useState<string | null>(start ?? null);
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

const KIND_COLOR: Record<StripItem["kind"], string> = { income: "var(--color-brand)", bill: "var(--color-info)", savings: "var(--color-warn)", plan: "#b49cf7", spending: "var(--color-faint)" };
const KIND_WORD: Record<StripItem["kind"], [string, string]> = { income: ["payday", "paydays"], bill: ["bill", "bills"], savings: ["savings move", "savings moves"], plan: ["plan", "plans"], spending: ["", ""] };

const short = (cents: number) => {
  const d = Math.abs(cents) / 100;
  return d >= 1000 ? `$${(d / 1000).toFixed(d >= 10000 ? 0 : 1).replace(/\.0$/, "")}k` : `$${Math.round(d)}`;
};

/**
 * The month as a calendar: paydays glow green, days with bills, savings moves and plans are tinted
 * by how much leaves. Past days fade; tap a day to see what lands on it.
 */
export function MonthCalendar({ start, end, today, items }: { start: ISODate; end: ISODate; today: ISODate; items: StripItem[] }) {
  const hide = useHideAmounts();
  const days: ISODate[] = [];
  for (let d = start; d <= end; d = addDays(d, 1)) days.push(d);
  const byDay = new Map<ISODate, StripItem[]>();
  for (const it of items) if (it.kind !== "spending" && it.cents > 0) byDay.set(it.date, [...(byDay.get(it.date) ?? []), it]);
  const inOf = (d: ISODate) => (byDay.get(d) ?? []).filter((i) => i.kind === "income").reduce((t, i) => t + i.cents, 0);
  const outOf = (d: ISODate) => (byDay.get(d) ?? []).filter((i) => i.kind !== "income").reduce((t, i) => t + i.cents, 0);
  const maxOut = Math.max(1, ...days.map(outOf));
  const firstBusy = days.find((d) => d >= today && (byDay.get(d)?.length ?? 0) > 0) ?? days.find((d) => (byDay.get(d)?.length ?? 0) > 0) ?? null;
  const [pick, setPick] = useState<ISODate | null>(firstBusy);
  const picked = pick ? byDay.get(pick) ?? [] : [];
  const lead = dayOfWeek(start);
  const monthName = new Date(`${start}T12:00:00Z`).toLocaleString("en-US", { month: "long", timeZone: "UTC" });
  const counts = (["income", "bill", "savings", "plan"] as const)
    .map((k) => ({ k, n: k === "income" ? days.filter((d) => inOf(d) > 0).length : items.filter((i) => i.kind === k && i.cents > 0).length }))
    .filter((c) => c.n > 0);
  const dayIn = pick ? inOf(pick) : 0;
  const dayOut = pick ? outOf(pick) : 0;
  return (
    <section aria-label={`${monthName}, day by day`} className="rounded-[28px] bg-surface p-4 shadow-[0_1px_2px_rgba(20,40,28,0.05)] sm:p-6">
      <p className="font-display text-[22px] leading-tight text-display">{monthName}, day by day</p>
      <p className="mt-2 flex flex-wrap gap-1.5">
        {counts.map((c) => (
          <span key={c.k} className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] font-semibold text-ink" style={{ backgroundColor: `color-mix(in srgb, ${KIND_COLOR[c.k]} 16%, transparent)` }}>
            <span className="h-2 w-2 rounded-full" style={{ backgroundColor: KIND_COLOR[c.k] }} />
            {c.n} {KIND_WORD[c.k][c.n === 1 ? 0 : 1]}
          </span>
        ))}
      </p>
      <div className="mt-4 grid grid-cols-7 gap-1 text-center text-[11px] font-semibold text-faint sm:gap-2" aria-hidden>
        {["S", "M", "T", "W", "T", "F", "S"].map((w, i) => <span key={i}>{w}</span>)}
      </div>
      <div className="mt-1.5 grid grid-cols-7 gap-1 sm:gap-2" role="list">
        {Array.from({ length: lead }, (_, i) => <span key={`b${i}`} aria-hidden />)}
        {days.map((d) => {
          const list = byDay.get(d) ?? [];
          const up = inOf(d);
          const down = outOf(d);
          const past = d < today;
          const isToday = d === today;
          const on = d === pick;
          const lead = up > 0 ? "income" : (list.slice().sort((x, y) => y.cents - x.cents)[0]?.kind ?? null);
          const strength = up > 0 ? 26 : down > 0 ? 9 + Math.round(Math.sqrt(down / maxOut) * 24) : 0;
          const kinds = [...new Set(list.map((i) => i.kind))];
          return (
            <button key={d} type="button" role="listitem" onClick={() => setPick(d)}
              aria-label={`${formatShort(d)}: ${list.map((i) => i.label).join(", ") || "nothing scheduled"}`}
              aria-pressed={on}
              className={`relative flex aspect-[4/5] min-w-0 flex-col justify-between rounded-xl p-1 text-left transition sm:aspect-auto sm:h-[84px] sm:rounded-2xl sm:p-2 ${past ? "opacity-45" : ""} ${on ? "ring-2 ring-ink/70" : ""}`}
              style={{ backgroundColor: lead ? `color-mix(in srgb, ${KIND_COLOR[lead]} ${strength}%, transparent)` : "color-mix(in srgb, var(--color-surface-2) 60%, transparent)" }}>
              <span className="flex items-start justify-between">
                <span className={`flex h-5 min-w-5 items-center justify-center rounded-full text-[11px] font-semibold sm:text-[12px] ${isToday ? "bg-ink px-1 text-surface" : "text-ink/80"}`}>{Number(d.slice(8))}</span>
                <span className="hidden gap-0.5 pt-1 sm:flex">
                  {kinds.map((k) => <span key={k} className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: KIND_COLOR[k] }} />)}
                </span>
              </span>
              {(up > 0 || down > 0) && (
                <span className={`block truncate text-[9.5px] font-semibold leading-tight tabular sm:text-[12px] ${up > 0 ? "text-brand" : "text-ink/75"}`}>
                  {hide ? "•••" : up > 0 ? `+${short(up)}` : `−${short(down)}`}
                </span>
              )}
              {list[0] && <span className="hidden truncate text-[10.5px] text-muted sm:block">{list[0].label}{list.length > 1 ? ` +${list.length - 1}` : ""}</span>}
            </button>
          );
        })}
      </div>
      <div className="mt-4 min-h-[3.5rem] rounded-2xl bg-surface-2/60 px-4 py-3">
        {pick ? (
          <>
            <p className="flex items-baseline justify-between gap-2">
              <span className="text-[13px] font-semibold text-ink">{formatShort(pick)}{pick === today ? " · today" : ""}</span>
              {(dayIn > 0 || dayOut > 0) && (
                <span className="text-[12px] text-muted">
                  {dayIn > 0 && <><Money cents={dayIn} whole className="font-semibold text-brand" /> in</>}
                  {dayIn > 0 && dayOut > 0 && " · "}
                  {dayOut > 0 && <><Money cents={dayOut} whole className="font-semibold text-ink" /> out</>}
                </span>
              )}
            </p>
            {picked.length ? (
              <ul className="mt-2 space-y-1.5">
                {picked.map((i, k) => (
                  <li key={k} className="flex items-center gap-2.5 text-[14px] text-ink">
                    <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: KIND_COLOR[i.kind] }} />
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

/** Everyday at a glance: each category in its own colour, what's left, and a bar of spent, planned and pace. */
export function EverydayTiles({ rows, href, pace }: { rows: EverydayRow[]; href: string; pace?: number }) {
  const top = rows.filter((r) => r.budgetCents > 0).slice(0, 6);
  if (top.length < 2) return null;
  return (
    <section aria-label="Everyday at a glance">
      <p className="list-label flex justify-between gap-2"><span>Everyday at a glance</span><Link href={href} className="font-semibold text-brand">All ›</Link></p>
      <ul className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-3">
        {top.map((r) => {
          const color = styleFor(r.category)?.[1] ?? "#9aa7b4";
          const planned = r.planned.reduce((t, x) => t + x.cents, 0);
          const used = r.spentCents + planned;
          const over = used > r.budgetCents + 50;
          const spentPct = Math.min(1, r.spentCents / Math.max(1, r.budgetCents));
          const planPct = Math.min(1 - spentPct, planned / Math.max(1, r.budgetCents));
          const left = r.budgetCents - used;
          return (
            <li key={r.category}>
              <Link href={href} className="press relative block overflow-hidden rounded-[22px] bg-surface p-3.5 shadow-[0_1px_2px_rgba(20,40,28,0.05)] sm:p-4">
                <span aria-hidden className="pointer-events-none absolute inset-0" style={{ background: `radial-gradient(130% 90% at 0% 0%, color-mix(in srgb, ${color} 22%, transparent), transparent 65%)` }} />
                <span className="relative flex items-center gap-2">
                  <Glyph name={r.category} size="sm" />
                  <span className="min-w-0 truncate text-[13px] font-semibold text-ink/85">{r.category}</span>
                </span>
                <span className={`font-display relative mt-3 block text-[28px] leading-none sm:text-[32px] ${over ? "text-danger" : "text-display"}`}>
                  <Money cents={Math.abs(left)} whole />
                </span>
                <span className="relative mt-1 block text-[12px] text-muted">
                  {over ? "over budget" : <>left of <Money cents={r.budgetCents} whole /></>}
                </span>
                <span className="relative mt-3 block h-2 overflow-hidden rounded-full" style={{ backgroundColor: `color-mix(in srgb, ${color} 16%, transparent)` }} aria-hidden>
                  <span className="absolute inset-y-0 left-0 rounded-full" style={{ width: `${spentPct * 100}%`, backgroundColor: over ? "var(--color-danger)" : color }} />
                  {planPct > 0 && <span className="absolute inset-y-0" style={{ left: `${spentPct * 100}%`, width: `${planPct * 100}%`, backgroundImage: `repeating-linear-gradient(135deg, ${over ? "var(--color-danger)" : color} 0 3px, transparent 3px 6px)`, opacity: 0.7 }} />}
                  {pace != null && <span className="absolute inset-y-0 w-[2px] bg-ink/55" style={{ left: `${pace * 100}%` }} />}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
      {pace != null && <p className="mt-2 px-1 text-[11.5px] text-faint">Solid is spent, striped is already planned, and the tick is where an even pace would be today.</p>}
    </section>
  );
}
