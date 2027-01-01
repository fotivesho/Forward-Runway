"use client";

import { ONE_OFFS } from "@/lib/view/budget-month";
import { useContext, useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { EventView } from "@/lib/view/dashboard";
import { PlanEditRow } from "./calendar-forms";
import { markBack } from "./slide";
import { DemoCtx } from "./form";
import { ChevronLeft, ChevronRight, PiggyBank, Plus } from "lucide-react";
import { formatShort } from "@/lib/dates";
import { saveTheRest, setCategoryBudget, setRuleAmount } from "@/app/app/actions";
import type { CategoryItem, SpendingReport } from "@/lib/view/budget";
import { Info } from "./info";
import { Glyph, styleFor } from "@/components/icon";
import type { AutoGroupKey } from "@/lib/view/autopilot";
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
import type { SpendToday } from "@/lib/view/spend-today";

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
  /** One-offs spent in this category, on top of spentCents: they sit in the "One-offs" row. */
  oneOffCents?: number;
  /** id: a plan on your calendar; ruleId: a repeating everyday buy. */
  planned: Array<{ id?: string; ruleId?: string; label: string; cents: number; date: ISODate }>;
  group?: string;
  ownGroup?: boolean;
  /** Smart help's few words on why this budget is what it is. */
  note?: string;
  /** Repeating bills in this category: in Fixed costs, not in this budget. */
  fixed?: { label: string; cents: number };
};

const ARROW = "flex h-9 w-9 items-center justify-center rounded-full bg-surface-2/80 text-muted transition active:scale-95";

/** ‹ November 2026 ›, the same on Budget and every screen inside it. */
export function MonthBar({ label, nav, align = "center", compact = false }: { label: string; nav: MonthNav; align?: "center" | "start"; /** Small, for a card's top row. */ compact?: boolean }) {
  if (compact) {
    const arrow = "flex h-9 w-8 items-center justify-center rounded-full text-muted transition active:scale-95";
    return (
      <div className="flex items-center">
        {nav.now && <Link href={nav.now} className="mr-1 text-[12px] font-semibold text-brand">This month</Link>}
        {nav.prev ? <Link href={nav.prev} aria-label="Previous month" className={arrow}><ChevronLeft size={16} /></Link> : <span className="w-8" />}
        <span className="text-[13px] font-semibold text-ink">{label.replace(/ \d{4}$/, "")}</span>
        {nav.next ? <Link href={nav.next} aria-label="Next month" className={arrow}><ChevronRight size={16} /></Link> : <span className="w-8" />}
      </div>
    );
  }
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
  <div className="h-2 overflow-hidden rounded-full bg-surface-2" aria-hidden>
    <div className={`h-full rounded-full ${tone === "danger" ? "bg-warn" : "bg-brand"}`} style={{ width: `${Math.min(100, Math.max(0, pct))}%` }} />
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
        setMsg(r.error ?? "Couldn't plan that. Try again.");
        return;
      }
      setOpen(false);
      router.refresh();
    });
  return (
    <>
      <button type="button" onClick={() => { setAmount(Math.round(cents / 100)); setMsg(null); setOpen(true); }} className="press inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-brand px-5 py-2 text-sm font-bold text-brand-ink">
        <PiggyBank size={16} aria-hidden /> Save it
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title="Save what's left" subtitle={`Instead of leaving it for everyday spending, set it aside at the end of ${monthName}.`}>
        {accounts.length === 0 ? (
          <p className="text-sm text-muted">Add a savings account in Accounts first, then come back.</p>
        ) : (
          <div className="space-y-4">
            <label className="block">
              <span className="text-sm font-semibold text-ink">How much</span>
              <span className="mt-1 flex items-center rounded-2xl border border-line bg-field px-5 py-3 focus-within:border-brand">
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
  chips, month,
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
  incomeRow,
  spent = 0,
  pace,
  groups = [],
  note,
  verdict,
  plannedAhead = 0,
  overInRows = 0,
  worstOver = null,
  bridge,
}: {
  /** The category furthest past its budget, named in the headline. */
  worstOver?: { name: string; cents: number } | null;
  /** One quiet line tying "left to spend" (the month's budgets) to Today's spare cash (until payday). */
  chips?: React.ReactNode; bridge?: React.ReactNode;
  /** What categories went past their own budget (spent plus plans): it comes out of what's left, so the rows below add up to the hero. */
  overInRows?: number;
  /** How the month is going, and today's number (cash ceiling, budget pace): the month you're in. */
  verdict?: SpendToday | null;
  /** Everyday spending so far. */
  spent?: number;
  /** Plans still ahead inside everyday (already spoken for, so not "left"). */
  plannedAhead?: number;
  /** How far into the month today is (0–1), for the month you're in. */
  pace?: number;
  /** Autopilot's groups (home, bills, subscriptions, savings), to colour its part of the bar. */
  groups?: Array<{ key: AutoGroupKey; cents: number }>;
  /** One line under the bar: pace, and a category that's over. */
  note?: React.ReactNode;
  /** Where income opens. */
  incomeRow?: { href: string };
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
  today?: { cents: number; href: string; cashCents?: number; byBudget?: boolean; perDayCents?: number };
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
          <p className="font-display text-[40px] leading-tight text-display">Start with your income</p>
          {setupHref && <Link href={setupHref} className="press mt-4 inline-block rounded-full bg-brand px-6 py-3 text-[15px] font-semibold text-brand-ink">Add your paycheck</Link>}
        </div>
      </section>
    );
  }
  return (
    <section aria-label="This month">
      <PayBar chips={chips} top={<MonthBar compact label={month} nav={nav} />} bridge={bridge} income={income} auto={b + sv} budgets={ev} spent={spent} ahead={plannedAhead} overInRows={overInRows} worstOver={worstOver} pace={pace} groups={groups} mode={mode} note={verdict && verdict.status !== "none" ? null : note} verdict={verdict}
        save={left > 0 && !balanced && mode !== "past" && monthStart ? <SaveTheRest cents={(Math.round(income / 100) - Math.round((b + sv) / 100) - Math.round(ev / 100)) * 100} month={monthStart} accounts={savings} /> : null}
        incomeHref={incomeRow?.href} />
    </section>
  );
}

/** The Budget hero sits on a light card (only Today keeps the dark hero); these follow light and dark mode. */
const HERO = { bg: "var(--color-surface)", line: "var(--color-line)", cream: "var(--color-ink)", soft: "var(--color-muted)", mid: "var(--color-ink)", mint: "var(--color-brand-fill)", mintInk: "var(--color-brand)", overInk: "var(--color-warn)", sage: "var(--color-bar-neutral)", over: "var(--color-warn-fill)" };
const heroStripes = (c: string) => `repeating-linear-gradient(135deg, ${c} 0 3px, var(--color-surface-2) 3px 6px)`;

/**
 * Budget's hero: your pay as one bar. Autopilot (in its group colours), then your budgets (cream fills
 * as you spend, a mint tick where you should be today), then what's not planned yet (mint stripes).
 * When plans add up to more than pay, the part past the pay line turns red.
 */
function PayBar({ chips, top, income, auto, budgets, spent, ahead = 0, overInRows = 0, worstOver = null, pace, groups, mode, note, save, incomeHref, verdict, bridge }: {
  top?: React.ReactNode; chips?: React.ReactNode; bridge?: React.ReactNode; worstOver?: { name: string; cents: number } | null;
  income: number; auto: number; budgets: number; spent: number; ahead?: number; overInRows?: number; pace?: number; groups: Array<{ key: AutoGroupKey; cents: number }>;
  mode: "now" | "past" | "plan"; note?: React.ReactNode; save?: React.ReactNode; incomeHref?: string; verdict?: SpendToday | null;
}) {
  const planned = auto + budgets;
  const free = income - planned;
  const balanced = Math.abs(free) < 500;
  const total = Math.max(income, planned, 1);
  const w = (c: number) => `${(Math.max(0, c) / total) * 100}%`;
  const shown = mode === "plan" ? 0 : spent;
  const spentIn = Math.min(shown, budgets);
  // Plans still ahead are spoken for: left is what's in no budget row's plans yet, the same as the rows below add up to.
  const aheadIn = Math.min(ahead, Math.max(0, budgets - spentIn));
  // Left is the rows' own sum: each budget minus its spent and plans, a category over its budget counting against it.
  const net = budgets - shown - aheadIn - (mode === "plan" ? 0 : overInRows);
  const leftIn = Math.max(0, net);
  // Spent past a category's budget: part of "planned", so it gets its own piece and the key adds up to it.
  const overIn = mode === "plan" ? 0 : Math.max(0, Math.min(overInRows, budgets - spentIn - aheadIn - leftIn));
  const incomeAt = (income / total) * 100;
  // The key in whole dollars that add up exactly: any rounding lands on "left to spend", the one piece
  // no other screen totals, so fixed & savings still matches Bills to the dollar.
  const whole = (c: number) => Math.round(c / 100) * 100;
  const everydayW = whole(spentIn + aheadIn + leftIn + overIn);
  const keySum = whole(auto) + everydayW;
  const leftShown = Math.max(0, everydayW - whole(spentIn) - whole(aheadIn) - whole(overIn));
  // Over (or not planned) from the rounded numbers on screen, so it matches Bills' "Everyday with plans" gap to the dollar.
  const freeW = whole(income) - whole(auto) - whole(budgets);
  // One colour per meaning, and the key below lists them in the same order as the bar.
  const C = { bills: HERO.sage, spent: HERO.mint, ahead: "rgba(110,160,210,.8)", left: "color-mix(in srgb, var(--color-brand-fill) 24%, transparent)", free: "color-mix(in srgb, var(--color-ink) 22%, transparent)" };
  void groups;
  // One word for how spending is going; planned past your pay gets its own plain line under the number.
  // "On track" can't sit over a line saying you'll run past your pay: then the one word says so.
  const pastPay = free < 0 && !balanced;
  // Calm, as on Today: bills and plans are covered; the number is how far budgets run past your pay.
  const overPay = verdict?.status === "on_track" && pastPay && net >= 0;
  // On track overall with a category already past its budget: the word says both.
  const someOver = mode !== "plan" && (overInRows ?? 0) >= 100;
  const head = verdict && verdict.status !== "none" ? (verdict.status === "on_track" && pastPay ? { title: "Bills and plans covered", color: HERO.mintInk } : verdict.status === "on_track" && someOver ? { title: "On track", color: HERO.mintInk } : VERDICT[verdict.status]) : null;
  return (
    <div className={`hero-soft relative p-5 ${top && !(verdict && verdict.status !== "none") ? "pt-12" : ""}`}>
      {top && <div className="absolute right-2 top-2">{top}</div>}
      {/* The one answer. This month: how it's going. Another month: does your pay cover it? */}
      {verdict && verdict.status !== "none" ? (
        <>
          {/* The month at a glance: spent against budget, and one word for how it's going. */}
          <p className="flex items-center gap-1.5 text-[12px] font-bold" style={{ color: head!.color }}>
            <span aria-hidden className="size-2 rounded-full" style={{ background: head!.color }} />
            {head!.title}
            <span className="normal-case tracking-normal"><Info label="Left to spend">
              What your budgets still have left this month, after spending and plans.
              {bridge && <span className="mt-1.5 block">{bridge}</span>}
              <span className="mt-1.5 block">The tick on each bar shows an even pace. If you&apos;re past it, you&apos;re spending faster than that pace.</span>
            </Info></span>
          </p>
          <p className="mt-3 font-display leading-none tabular">
            {/* Left to spend counts down to zero; past it, how far over (in red). Planned past your pay leads, so the headline and the number agree. */}
            {overPay ? (
              <>
                {/* Calm first: what's left to spend. How far budgets run past pay is the small line under it. */}
                <span className="text-[44px]" style={{ color: HERO.cream }}><Money cents={net} whole /></span>
                <span className="font-sans text-[15px]" style={{ color: HERO.soft }}> left to spend</span>
                <span className="mt-1.5 block font-sans text-[13px]" style={{ color: HERO.soft }}><Money cents={-freeW} whole /> of budgets past your pay</span>
              </>
            ) : (
              <>
                <span className="text-[44px]" style={{ color: net < 0 ? HERO.overInk : HERO.cream }}><Money cents={Math.abs(net)} whole /></span>
                <span className="font-sans text-[15px]" style={{ color: HERO.soft }}> {net < 0 ? "over budget" : "left to spend"}</span>
              </>
            )}
          </p>
        </>
      ) : balanced ? (
        <p className="font-display text-[28px] leading-tight" style={{ color: HERO.mintInk }}>All your pay is planned</p>
      ) : (
        <p className="font-display text-[34px] leading-none" style={{ color: free > 0 ? HERO.mintInk : HERO.overInk }}>
          <Money cents={Math.abs(freeW)} whole /> <span className="text-[22px]">{free > 0 ? (mode === "past" ? "left over" : "not planned yet") : "over your income"}</span>
        </p>
      )}
      <div className={`${verdict && verdict.status !== "none" ? "mt-3" : "mt-1.5"} flex items-center justify-between gap-3`}>
      <p className="min-w-0 text-[13px]" style={{ color: HERO.soft }}>
        {verdict && verdict.status !== "none" && free < 0 && !balanced ? (
          <span>
            {/* Two ideas, linked: how spending is going, and what's planned against pay. */}
            {overPay ? "Every bill and plan is covered. Budgets add up to more than your" : <>Bills, budgets and plans are running <Money cents={-freeW} whole /> ahead of your</>}{incomeHref ? <> <Link href={incomeHref} className="press underline decoration-line underline-offset-2"><Money cents={income} whole /></Link></> : <> <Money cents={income} whole /></>} pay{overPay ? "" : "."}
            {/* It's a budgeting problem, not a cash one: say so, so it agrees with Today and Plan. */}
            {overPay && <>, so lower one by <Money cents={-freeW} whole /> to fit.</>}
          </span>
        ) : (
          <>
            {verdict && verdict.status !== "none" && !balanced && free > 0
              ? <span className="whitespace-nowrap font-semibold" style={{ color: HERO.mintInk }}><Money cents={freeW} whole /> not planned yet</span>
              : <>{incomeHref ? <Link href={incomeHref} className="press underline decoration-line underline-offset-2"><Money cents={income} whole /> in</Link> : <><Money cents={income} whole /> in</>} · <span className="whitespace-nowrap"><Money cents={whole(auto) + whole(budgets)} whole /> planned</span></>}
          </>
        )}
      </p>
      {save}
      </div>
      {/* The pay bar and its key, one tap away: the card leads with one number and one line. */}
      <details className="group mt-3">
        <summary className="press flex min-h-9 tap cursor-pointer list-none items-center gap-1.5 text-[13px] font-semibold [&::-webkit-details-marker]:hidden" style={{ color: HERO.mid }}>
          See where your pay goes <svg aria-hidden viewBox="0 0 12 12" className="h-3 w-3 transition-transform group-open:rotate-180" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M2.5 4.5 6 8l3.5-3.5" /></svg>
        </summary>
      <div className="relative mt-2">
        <div role="img" aria-label={`Income ${fmt(income)}: bills and savings ${fmt(auto)}, spent ${fmt(spentIn)}, plans ahead ${fmt(aheadIn)}, left to spend ${fmt(leftIn)}, ${free >= 0 ? `${fmt(free)} not planned` : `${fmt(-free)} over your income`}`} className="flex h-[26px] gap-[2px] overflow-hidden rounded-lg">
          {auto > 0 && <span style={{ width: w(auto), background: C.bills }} />}
          {spentIn > 0 && <span style={{ width: w(spentIn), background: C.spent }} />}
          {aheadIn > 0 && <span style={{ width: w(aheadIn), background: C.ahead }} />}
          {leftIn > 0 && <span style={{ width: w(leftIn), background: C.left }} />}
          {overIn > 0 && <span style={{ width: w(overIn), background: HERO.over }} />}
          {free > 0 && !balanced && <span className="flex-1" style={{ background: heroStripes(C.free) }} />}
        </div>
        {free < 0 && !balanced && <span aria-hidden className="pointer-events-none absolute inset-y-0 right-0 rounded-r-[8px]" style={{ left: `${incomeAt}%`, background: `repeating-linear-gradient(135deg, ${HERO.over} 0 3px, transparent 3px 6px)` }} />}
        {free < 0 && <span aria-hidden className="absolute -inset-y-1.5 w-[2px]" style={{ left: `calc(${incomeAt}% - 1px)`, background: HERO.cream }} />}
      </div>
      <p className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1.5 text-[13px]" style={{ color: HERO.mid }}>
        <PayKey c={C.bills} label="Fixed & savings" cents={auto} />
        <PayKey c={C.spent} label="Spent" cents={spentIn} />
        {aheadIn > 0 && <PayKey c={C.ahead} label="Plans ahead" cents={aheadIn} />}
        <PayKey c={C.left} label="Left to spend" cents={leftShown} />
        {overIn > 0 && <PayKey c={HERO.over} label="Over after plans" cents={overIn} />}
        {/* Past your pay is said on the total line below, not as another piece of the bar. */}
        {!balanced && free > 0 && <PayKey c={C.free} label={mode === "past" ? "Left over" : "Not planned"} cents={freeW} stripes />}
      </p>
      {/* The sum, said once, so the key visibly adds up to the number on top. */}
      <p className="mt-2 border-t pt-2 text-[13px] tabular" style={{ borderColor: HERO.line, color: HERO.soft }} data-keysum={keySum}>
        Together <Money cents={keySum} whole /> against <Money cents={income} whole /> pay
        {!balanced && free < 0 ? <> · <Money cents={-freeW} whole /> over</> : !balanced && free > 0 ? <> · <span className="whitespace-nowrap"><Money cents={freeW} whole /> not planned</span></> : null}
      </p>
      </details>
      {note && <p className="mt-1 text-[13px] leading-snug" style={{ color: HERO.soft }}>{note}</p>}
      {chips && <div className="mt-2 empty:hidden">{chips}</div>}
    </div>
  );
}
/** How the month is going, in a word (the colours of the hero). */
const VERDICT: Record<Exclude<SpendToday["status"], "none">, { title: React.ReactNode; color: string }> = {
  on_track: { title: "Spending on track", color: HERO.mintInk },
  hot: { title: "Spending is tight", color: "var(--color-warn)" },
  over: { title: "Over budget", color: HERO.overInk },
  tight: { title: "Cash is tight", color: HERO.overInk },
};

const PayKey = ({ c, label, cents, stripes = false }: { c: string; label: string; cents: number; stripes?: boolean }) => (
  <span className="flex items-center gap-1.5">
    <span aria-hidden className="inline-block size-2.5 shrink-0 rounded-sm" style={{ background: stripes ? heroStripes(c) : c }} />
    <span className="min-w-0 flex-1 leading-tight">{label}</span>
    <Money cents={cents} whole className="tabular font-semibold" />
  </span>
);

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
    <Link href={href} className="press flex items-center gap-3 px-5 py-3">
      <Glyph name={icon} size="md" />
      <span className="min-w-0 flex-1">
        <span className="block text-[16px] font-semibold text-ink">{name}</span>
        {done != null && (
          <span className="relative mt-1.5 block h-2 rounded-full bg-surface-2" aria-hidden>
            <span className={`absolute inset-y-0 left-0 rounded-full ${over ? "bg-warn" : "bg-brand"}`} style={{ width: `${Math.min(100, (done / Math.max(total, 1)) * 100)}%` }} />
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

/** "Looks like it repeats": something in your history that looks like it repeats. */
export function FoundRow({ suggestions, accounts, today }: { suggestions: RecurringSuggestion[]; accounts: Account[]; today: ISODate }) {
  const [open, setOpen] = useState(false);
  // "See what repeats" (after an import, or a new monthly charge) links straight here.
  useEffect(() => {
    if (window.location.hash === "#found" && suggestions.length) setOpen(true);
  }, [suggestions.length]);
  if (!suggestions.length) return null;
  const s = suggestions[0]!;
  return (
    <div id="found" className="scroll-mt-20">
    <ListGroup label="Looks like it repeats">
      <button type="button" onClick={() => setOpen(true)} className="press flex w-full items-center gap-3 px-5 py-3 text-left">
        <Glyph name={s.category ?? "bill"} size="md" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[16px] font-semibold text-ink">{s.name}</span>
          <span className="block truncate text-[13px] text-faint">
            Looks {FREQ[s.frequency] ?? "repeating"} · <Money cents={s.amountCents} whole />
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
    </div>
  );
}

/** The top of a screen inside Budget: back, its name, and the same month bar. */
export function DrillHeader({ back, title, month, nav }: { back: string; title: string; month: string; nav: MonthNav }) {
  return (
    <header className="pt-1">
      <Link href={back} onClick={markBack} className="-ml-1 inline-flex items-center text-[16px] font-medium text-brand">
        <ChevronLeft size={20} aria-hidden /> Budget
      </Link>
      <h1 data-title={title} className="mt-1 font-display text-[40px] leading-tight text-display">{title}</h1>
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
      <p className="font-display text-[56px] leading-none text-display"><Money cents={of != null ? cents : total} whole /></p>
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
    <button type="button" onClick={onClick} className="press flex w-full items-center gap-3 px-5 py-3 text-left">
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
  pace,
}: {
  /** A category to open right away. */
  start?: string;
  /** How far into the month today is (0–1). */
  pace?: number;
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
  const open = rows.find((r) => r.category === openCat);
  return (
    <div className="space-y-6">
      <ListGroup label="Every category" hint="Tap an amount to change it">
        {rows.map((r) => {
          const planned = r.planned.reduce((t, p) => t + p.cents, 0);
          if (r.category === ONE_OFFS) return <OneOffRow key={r.category} cents={r.spentCents} />;
          const { free, isOver, hot, tone } = statusOf(r, mode, pace);
          return (
            <div key={r.category} className="flex items-center gap-3 px-5 py-3.5">
              <button type="button" onClick={() => setOpenCat(r.category)} className="press flex min-w-0 flex-1 items-center gap-3 text-left">
                <Glyph name={r.category} size="md" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[16px] font-semibold text-ink">{r.category}</span>
                  <TriBar spent={r.spentCents} planned={planned} budget={r.budgetCents} color={tone} pace={mode === "now" ? pace : undefined} />
                  {r.note && <span className="mt-1.5 block text-[13px] leading-snug text-muted">{r.note}</span>}
                  <span className="mt-1.5 block truncate text-[13px] text-faint">
                    {mode !== "plan" && <><Money cents={r.spentCents} whole /> spent</>}
                    {/* A one-off inside that: cash covers it, it takes nothing from your days. */}
                    {mode !== "plan" && (r.oneOffCents ?? 0) >= 100 && <> · <Money cents={r.oneOffCents!} whole /> one-off aside</>}
                    {mode !== "plan" && planned > 0 && " · "}
                    {planned > 0 && <><Money cents={planned} whole /> planned</>}
                    {hot && <span className="text-warn"> · ahead of pace</span>}
                  </span>
                </span>
              </button>
              <span className="flex shrink-0 flex-col items-end">
                <span className="text-[16px] font-semibold tabular" style={{ color: tone === "var(--color-warn-fill)" ? "var(--color-warn)" : tone === "var(--color-brand-fill)" ? "var(--color-brand)" : tone }}>
                  <Money cents={Math.abs(free)} whole /> <span className="text-[13px] font-medium">{isOver ? (r.spentCents <= r.budgetCents && planned > 0 ? "over with plans" : "over") : mode === "past" ? "unspent" : "free"}</span>
                </span>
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
        <NewCategoryButton variant="row" label="Add a category" />
      </ListGroup>
      {open && <CategorySheet r={open} onClose={() => setOpenCat(null)} monthKey={monthKey} monthName={monthName} mode={mode} history={history} items={items} plans={plans} />}
    </div>
  );
}

/** One category, opened: its budget (change it here), what's planned inside it, and its history. */
export function CategorySheet({ r: open, onClose, monthKey, monthName, mode, history, items, plans = {} }: {
  r: EverydayRow;
  onClose: () => void;
  monthKey: string;
  monthName: string;
  mode: "now" | "past" | "plan";
  history: SpendingReport;
  items: Record<string, CategoryItem[]>;
  plans?: Record<string, EventView>;
}) {
  return (
    <Modal open onClose={onClose} icon={open.category} title={open.category} subtitle={monthName}>
      <div className="space-y-5">
        <SheetBudget r={open} monthKey={monthKey} monthName={monthName} mode={mode} />
        {open.planned.length > 0 && (
          <ListGroup label="Planned inside it" hint={`Total ${"$" + Math.round(open.planned.reduce((t, p) => t + p.cents, 0) / 100).toLocaleString("en-US")}`}>
            {repeatGroups(open.planned).map((g) => (
              <div key={g.ruleId} className="flex items-center gap-3 px-5 py-3">
                <Glyph name={open.category} size="md" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[16px] font-semibold text-ink">{g.label}</span>
                  <span className="block truncate text-[13px] text-faint">{g.dates.length}× in {monthName} · <Money cents={g.cents * g.dates.length} whole /></span>
                </span>
                <AmountBox editKey={`rule:${g.ruleId}`} label={`${g.label}, each time`} month={monthName} cents={g.cents} onSave={(c, scope) => setRuleAmount(g.ruleId, monthKey, c, scope)} />
              </div>
            ))}
            {open.planned.filter((p) => !p.ruleId).map((p) => (
              <PlanEditRow key={(p.id ?? p.label) + p.date} view={p.id ? plans[p.id] : undefined} className="flex items-center gap-3 px-5 py-3">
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
  // Over only because of plans: amber, since those plans fit your money.
  const tone = over > 0 && r.spentCents <= budget && mode !== "past" ? "warn" : "danger";
  const fit = () => {
    edited.set?.(used);
    if (demo) return;
    start(async () => {
      const res = await setCategoryBudget(r.category, monthKey, used, "month");
      if (res.ok) router.refresh();
    });
  };
  return (
    <div className="rounded-3xl bg-surface p-4 shadow-[var(--card-shadow)]">
      <div className="flex items-center justify-between gap-3">
        <span className="text-[15px] font-semibold text-ink">Budget for {monthName}</span>
        <AmountBox boxed editKey={`cat:${r.category}`} label={r.category} month={monthName} cents={budget} tone={over > 0 ? tone : "ink"} onSave={(c, scope) => setCategoryBudget(r.category, monthKey, c, scope)} />
      </div>
      <TriBar spent={r.spentCents} planned={planned} budget={r.budgetCents} color={over > 0 ? `var(--color-${tone})` : "var(--color-brand-fill)"} />
      <p className="mt-2 text-[13px] text-faint">
        {mode === "plan" && r.spentCents === 0 ? "Nothing spent yet" : <>Spent <Money cents={r.spentCents} whole className="font-semibold text-ink" /></>}
        {planned > 0 && <> · Planned <Money cents={planned} whole className="font-semibold text-ink" /></>}
        {" · "}
        {over > 0 ? <span className={`font-semibold ${tone === "warn" ? "text-warn" : "text-warn"}`}><Money cents={over} whole /> over{tone === "warn" ? " once plans happen" : ""}</span> : <><Money cents={-over} whole className="font-semibold text-ink" /> left</>}
      </p>
      {r.fixed && (
        <p className="mt-2 text-[13px] text-faint">
          {r.fixed.label} (<Money cents={r.fixed.cents} whole /> in {monthName}) is in Fixed costs, not part of this budget.
        </p>
      )}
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
      <div className="flex items-end justify-between gap-2 px-5 pb-3 pt-4">
        {months.map((m) => (
          <div key={m.label} className="flex flex-1 flex-col items-center gap-1.5">
            <span className="text-[12px] tabular text-faint"><Money cents={m.cents} whole /></span>
            <div className="flex h-24 w-full max-w-9 flex-col justify-end overflow-hidden rounded-lg bg-surface-2">
              {m.now && m.cents > m.done && <div className="w-full bg-brand/35" style={{ height: `${((m.cents - m.done) / max) * 100}%` }} />}
              <div className="w-full bg-brand" style={{ height: `${((m.now ? m.done : m.cents) / max) * 100}%` }} />
            </div>
            <span className={`text-[13px] ${m.now ? "font-semibold text-ink" : "text-faint"}`}>{m.label}</span>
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
    <p className={`text-[13px] ${over ? "bg-warn/10 text-warn" : "bg-brand/10 text-brand"} ${className}`} aria-live="polite">
      <span className="text-muted">{name}: </span>
      {balanced ? <b className="font-semibold">✓ Balanced</b> : <><b className="font-semibold"><Money cents={Math.abs(left)} whole /></b> {over ? "over your income" : past ? "left over" : "with no job yet"}</>}
    </p>
  );
}

/** The month in one bar: what's gone out, what's still planned (striped), and what's free. */
function MonthStack({ gone, planned, free, over, past }: { gone: number; planned: number; free: number; over: number; past: boolean }) {
  const still = Math.max(0, planned - gone);
  const scale = Math.max(gone + still + free, 1);
  const seg = (c: number) => ({ flexGrow: c / scale, flexBasis: 0, minWidth: c > 0 ? 6 : 0 });
  return (
    <div className="mt-6 px-1">
      <div className="flex h-3 gap-[3px]" role="img" aria-label={`${fmt(gone)} gone, ${fmt(still)} still planned, ${fmt(free)} free`}>
        {gone > 0 && <span className="rounded-full bg-brand" style={seg(gone)} />}
        {still > 0 && <span className="planned-fill rounded-full" style={{ ...seg(still), ["--c" as string]: "var(--color-brand-fill)" }} />}
        {free > 0 && <span className="rounded-full border border-dashed border-brand/60" style={seg(free)} />}
      </div>
      <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-muted">
        {gone > 0 && <Key swatch={<span className="h-2.5 w-2.5 rounded-sm bg-brand" />}><Money cents={gone} whole className="font-semibold text-ink" /> gone</Key>}
        {still > 0 && <Key swatch={<span className="planned-fill h-2.5 w-2.5 rounded-sm" style={{ ["--c" as string]: "var(--color-brand-fill)" }} />}><Money cents={still} whole className="font-semibold text-ink" /> still planned</Key>}
        {free > 0 && <Key swatch={<span className="h-2.5 w-2.5 rounded-sm border border-dashed border-brand/70" />}><Money cents={free} whole className="font-semibold text-ink" /> {past ? "left over" : "free"}</Key>}
        {over > 0 && <span className="font-semibold text-warn"><Money cents={over} whole /> more planned than coming in</span>}
      </p>
    </div>
  );
}

const fmt = (c: number) => "$" + Math.round(c / 100).toLocaleString("en-US");
const Key = ({ swatch, children }: { swatch: React.ReactNode; children: React.ReactNode }) => <span className="inline-flex items-center gap-1.5">{swatch}<span>{children}</span></span>;

/** Spent (solid), planned (striped), the rest empty; a tick for where today is in the month. */
function TriBar({ spent, planned, budget, color, pace }: { spent: number; planned: number; budget: number; color: string; pace?: number }) {
  const scale = Math.max(budget, spent + planned, 1);
  return (
    <span className="bar-track relative mt-2 flex h-2 gap-[2px] rounded-full" aria-hidden>
      {spent > 0 && <span className="rounded-full" style={{ width: `${(spent / scale) * 100}%`, minWidth: 4, backgroundColor: color }} />}
      {/* A sliver of stripes reads as a stray "%": show the planned part only once it's wide enough to see. */}
      {planned > 0 && (spent <= 0 || planned / scale >= 0.03) && <span className="planned-fill rounded-full" style={{ width: `${(planned / scale) * 100}%`, minWidth: 6, ["--c" as string]: color }} />}
      {/* Where you'd be at an even pace today. Only while the bar is to budget scale (not once you're over). */}
      {pace != null && pace > 0 && pace < 1 && scale === Math.max(budget, 1) && <span className="absolute -top-[3px] h-3 w-0.5 rounded-full bg-ink/50" style={{ left: `${pace * 100}%` }} />}
    </span>
  );
}

/** One bill (or savings move) inside its section on Budget. */
export type FixedItem = { key: string; label: string; cents: number; date: ISODate | null; done: boolean; icon: string };

/** Bills or savings on Budget: one section that opens to show every item. */
export type FixedRow = { key: "bills" | "save"; name: string; href: string; cents: number; done: number; items: FixedItem[] };

/** Percentages of pay read as noise beside the dollars: rows show dollars only. */
const pctOf = (_c: number, _of: number) => "";

/** Which sections are open, remembered on this device. */
function useOpen(initial: Record<string, boolean>) {
  const [open, setOpen] = useState<Record<string, boolean>>(() => {
    try {
      const saved = typeof window !== "undefined" ? window.localStorage.getItem("budget-open") : null;
      return saved ? { ...initial, ...JSON.parse(saved) } : initial;
    } catch {
      return initial;
    }
  });
  const toggle = (k: string) =>
    setOpen((o) => {
      const n = { ...o, [k]: !o[k] };
      try { window.localStorage.setItem("budget-open", JSON.stringify(n)); } catch { /* private mode */ }
      return n;
    });
  return [open, toggle] as const;
}

/** A section's header: name and share of income, the total, one thin bar; tap to open or close. */
function SectionHead({ name, pct, cents, open, onToggle, bar, action }: { name: string; pct: string; cents: number; open: boolean; onToggle: () => void; bar: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="flex items-center gap-2 px-5 py-3.5">
      <button type="button" onClick={onToggle} aria-expanded={open} className="press flex min-w-0 flex-1 items-center gap-3 text-left">
        <ChevronRight size={16} className={`shrink-0 text-faint transition-transform duration-200 ${open ? "rotate-90" : ""}`} aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline justify-between gap-3">
            {/* The note under the name gets its own room ("$2,210 budget + $24 over" never cut off on a phone). */}
            <span className="min-w-0 flex flex-wrap items-baseline gap-x-2">
              <span className="truncate text-[16px] font-semibold text-ink">{name}</span>
              {pct && <span className="text-[13px] font-medium text-faint tabular">{pct}</span>}
            </span>
            <Money cents={cents} whole className="shrink-0 text-[16px] font-semibold tabular text-ink" />
          </span>
          {bar}
        </span>
      </button>
      {action}
    </div>
  );
}

/**
 * Budget's list: Bills, Savings and Everyday as sections that open and close. Each shows its share
 * of what's coming in; inside, every bill or category in one tight row. Everyday rows show what's
 * truly free after what's spent and what's already planned (striped), green on pace, amber ahead of
 * pace, red over. Tap a category to open it; Edit changes every amount in place.
 */
export function BudgetList({ fixed, rows, pace, mode, monthKey, monthName, history, items, plans, income }: {
  fixed: FixedRow[];
  rows: EverydayRow[];
  /** How far into the month today is (0–1); only for the month you're in. */
  pace?: number;
  mode: "now" | "past" | "plan";
  monthKey: string;
  monthName: string;
  history: SpendingReport;
  items: Record<string, CategoryItem[]>;
  plans?: Record<string, EventView>;
  /** What's coming in this month, for each share. */
  income: number;
}) {
  const [openCat, setOpenCat] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [open, toggle] = useOpen({ bills: false, save: false, everyday: true });
  const edits = useEdits();
  const billShift = useSectionShift("bills");
  const saveShift = useSectionShift("save");
  rows = rows.map((r) => ({
    ...r,
    budgetCents: edits[`cat:${r.category}`] ?? r.budgetCents,
    planned: r.planned.map((p) => (p.ruleId && edits[`rule:${p.ruleId}`] != null ? { ...p, cents: edits[`rule:${p.ruleId}`]! } : p)),
  }));
  const budget = rows.reduce((t, r) => t + r.budgetCents, 0);
  const spent = rows.reduce((t, r) => t + r.spentCents, 0);
  const planned = rows.reduce((t, r) => t + r.planned.reduce((u, p) => u + p.cents, 0), 0);
  // The budgets themselves (the hero's "of $X"); spending past a budget is said beside it, not folded in.
  const everydayOver = rows.reduce((t, r) => t + Math.max(0, r.spentCents + r.planned.reduce((u, p) => u + p.cents, 0) - r.budgetCents), 0);
  const openRow = rows.find((r) => r.category === openCat);
  return (
    <div className="space-y-3">
      {fixed.map((f) => {
        const total = f.cents + (f.key === "bills" ? billShift : saveShift);
        const done = mode === "plan" ? 0 : f.done;
        return (
          <div key={f.key} className="list-group overflow-hidden">
            <SectionHead name={f.name} pct={pctOf(total, income)} cents={total} open={!!open[f.key]} onToggle={() => toggle(f.key)}
              bar={<TriBar spent={done} planned={Math.max(0, total - done)} budget={total} color="var(--color-bar-neutral)" />} />
            {open[f.key] && (
              <div className="border-t border-line/60 py-1">
                {f.items.map((i) => (
                  <Link key={i.key} href={f.href} className="press flex items-center gap-3 px-5 py-2.5">
                    <Glyph name={i.icon} size="sm" />
                    <span className="min-w-0 flex-1 truncate text-[15px] text-ink">{i.label}<span className="ml-1.5 text-[13px] text-faint tabular">{pctOf(i.cents, income)}</span></span>
                    <span className={`shrink-0 text-[13px] ${i.done ? "text-brand" : "text-faint"}`}>{i.done ? "✓ Paid" : i.date ? formatShort(i.date) : ""}</span>
                    <Money cents={i.cents} whole className={`w-16 shrink-0 text-right text-[15px] font-semibold tabular ${i.done ? "text-muted" : "text-ink"}`} />
                  </Link>
                ))}
              </div>
            )}
          </div>
        );
      })}
      {rows.length > 0 && (
        <div className="list-group overflow-hidden">
          <SectionHead name="Everyday" pct={everydayOver > 0 ? `$${Math.round(budget / 100).toLocaleString("en-US")} budget + $${Math.round(everydayOver / 100).toLocaleString("en-US")} over` : pctOf(budget, income)} cents={budget + everydayOver} open={!!open.everyday} onToggle={() => toggle("everyday")}
            bar={<TriBar spent={mode === "plan" ? 0 : spent} planned={planned} budget={budget} color="var(--color-brand-fill)" pace={mode === "now" ? pace : undefined} />}
          />
          {open.everyday && (
            <div className="border-t border-line/60 py-1">
              {/* Edit sits inside the list, so the section's amount lines up with the two above it. */}
              <div className="flex justify-end px-5 pb-1 pt-2">
                <button type="button" onClick={() => setEditing((e) => !e)} className={`press shrink-0 rounded-full px-3.5 py-1.5 text-[13px] font-semibold ${editing ? "bg-brand text-brand-ink" : "bg-surface-2 text-ink"}`}>
                  {editing ? "Done" : "Edit budgets"}
                </button>
              </div>
              {rows.map((r) => {
                const p = r.planned.reduce((t, x) => t + x.cents, 0);
                if (r.category === ONE_OFFS) return <OneOffRow key={r.category} cents={r.spentCents} />;
                const { free, isOver, planOver, tone } = statusOf(r, mode, pace);
                const catColor = styleFor(r.category)?.[1] ?? "var(--color-brand-fill)";
                return (
                  <div key={r.category} className="flex items-center gap-3 px-5 py-2.5">
                    <button type="button" onClick={() => setOpenCat(r.category)} className="press flex min-w-0 flex-1 items-center gap-3 text-left">
                      <Glyph name={r.category} size="md" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[15px] font-semibold text-ink">{r.category}<span className="ml-1.5 text-[13px] font-normal text-faint tabular">{pctOf(r.budgetCents, income)}</span></span>
                        <span className="block [&>span]:mt-1.5 [&>span]:h-[5px]">
                          <TriBar spent={r.spentCents} planned={p} budget={r.budgetCents} color={isOver ? tone : "var(--color-brand-fill)"} pace={mode === "now" ? pace : undefined} />
                        </span>
                      </span>
                      {!editing && (
                        <span className="w-[96px] shrink-0 text-right leading-tight sm:w-auto sm:min-w-[96px]">
                          <span className="block text-[15px] font-bold tabular" style={{ color: isOver ? "var(--color-warn)" : undefined }}>
                            {!isOver && mode !== "past" && p > 0 && free < 50 ? <><Money cents={p} whole /> planned</> : <><Money cents={Math.abs(free)} whole /> {isOver ? "over" : mode === "past" ? "unspent" : "left"}</>}
                          </span>
                          {/* Left counts what's planned in it too: say so, so it agrees with "spent" on Activity and Insights. */}
                          <span className="block text-[13px] text-faint sm:whitespace-nowrap"><>of <Money cents={r.budgetCents} whole /></></span>
                        </span>
                      )}
                    </button>
                    {editing && (
                      <AmountBox boxed editKey={`cat:${r.category}`} label={r.category} month={monthName} cents={r.budgetCents} onSave={(c, scope) => setCategoryBudget(r.category, monthKey, c, scope)} />
                    )}
                  </div>
                );
              })}
              {editing && <NewCategoryButton variant="row" label="Add a category" className="!py-2.5" />}
            </div>
          )}
        </div>
      )}
      {openRow && <CategorySheet r={openRow} onClose={() => setOpenCat(null)} monthKey={monthKey} monthName={monthName} mode={mode} history={history} items={items} plans={plans} />}
    </div>
  );
}

/** One category's standing: what's truly free, and its colour (green on pace, amber ahead of pace, red over). */
/** The month's one-offs, as a quiet row of their own: nothing to set, nothing "over". */
function OneOffRow({ cents }: { cents: number }) {
  return (
    <div className="flex items-center gap-3 px-5 py-3">
      <Glyph name="Other" size="md" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15px] font-semibold text-ink">One-offs</span>
        <span className="block text-[13px] text-faint">Outside your budgets · cash covers these</span>
      </span>
      <span className="shrink-0 text-[15px] font-semibold tabular text-ink"><Money cents={cents} whole /></span>
    </div>
  );
}

function statusOf(r: EverydayRow, mode: "now" | "past" | "plan", pace?: number) {
  const planned = r.planned.reduce((t, p) => t + p.cents, 0);
  const free = r.budgetCents - r.spentCents - planned;
  const isOver = free < -50;
  // Over only once plans happen (what's spent is still inside the budget): amber, not red, since those plans fit your money.
  const planOver = isOver && r.spentCents <= r.budgetCents && mode !== "past";
  const hot = !isOver && mode === "now" && pace != null && r.spentCents > r.budgetCents * pace + Math.max(2500, r.budgetCents * 0.1);
  const tone = isOver ? "var(--color-warn-fill)" : hot ? "var(--color-warn-fill)" : "var(--color-brand-fill)";
  return { free, isOver, planOver, hot, tone };
}

/** Something landing on a day of the month, for a drill screen's timeline. */
export type DayDot = { date: ISODate; cents: number; label: string; done: boolean };

/**
 * The top of Bills, Savings, Income and Everyday: the same language as Budget's hero.
 * One number, one bar (done solid, still to come striped, free dashed), and the month as a line
 * with each bill or plan on its day, so you see what's behind you and what's still coming.
 */
export function DrillStage({ eyebrow, big, caption, done, total, free = 0, over = 0, doneWord, stillWord, section, dots = [], start, end, today, monthName, past }: {
  eyebrow: string;
  /** Which amount is the big number. */
  big: "still" | "done" | "free" | "total";
  caption: React.ReactNode;
  done: number;
  total: number;
  /** Budgeted but not planned (Everyday). */
  free?: number;
  /** Spent and planned past a category's budget (Everyday): its own piece, so free and planned match the pay key. */
  over?: number;
  doneWord: string;
  stillWord: string;
  section?: BudgetSectionId;
  dots?: DayDot[];
  start: ISODate;
  end: ISODate;
  today: ISODate;
  monthName: string;
  past: boolean;
}) {
  const moved = useSectionShift(section ?? "bills");
  const shift = section ? moved : 0;
  const all = total + shift;
  free = section === "everyday" ? Math.max(0, free + shift) : free;
  const still = Math.max(0, all - done - free - over);
  const cents = { still, done, free, total: all }[big];
  const scale = Math.max(done + still + free + over, 1);
  const seg = (c: number) => ({ flexGrow: c / scale, flexBasis: 0, minWidth: c > 0 ? 6 : 0 });
  return (
    <section className="stage overflow-hidden rounded-3xl p-5 pt-6 shadow-[0_1px_2px_rgba(20,40,28,0.06),0_12px_32px_-18px_rgba(20,40,28,0.35)] sm:p-7">
      <p className="text-[12px] font-semibold text-muted">{eyebrow}</p>
      <p className="font-display mt-2 text-[56px] leading-[0.95] text-display sm:text-[56px]"><Money cents={cents} whole /></p>
      <p className="mt-2.5 text-[13px] leading-snug text-muted">{caption}</p>
      <div className="mt-6 flex h-3 gap-[3px]" aria-hidden>
        {done > 0 && <span className="rounded-full bg-brand" style={seg(done)} />}
        {still > 0 && <span className="planned-fill rounded-full" style={{ ...seg(still), ["--c" as string]: "var(--color-brand-fill)" }} />}
        {free > 0 && <span className="rounded-full border border-dashed border-brand/60" style={seg(free)} />}
        {over > 0 && <span className="rounded-full bg-warn" style={seg(over)} />}
        {done + still + free === 0 && <span className="flex-1 rounded-full bg-surface-2" />}
      </div>
      <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-muted">
        {done > 0 && <Key swatch={<span className="h-2.5 w-2.5 rounded-sm bg-brand" />}><Money cents={done} whole className="font-semibold text-ink" /> {doneWord}</Key>}
        {still > 0 && <Key swatch={<span className="planned-fill h-2.5 w-2.5 rounded-sm" style={{ ["--c" as string]: "var(--color-brand-fill)" }} />}><Money cents={still} whole className="font-semibold text-ink" /> {stillWord}</Key>}
        {free > 0 && <Key swatch={<span className="h-2.5 w-2.5 rounded-sm border border-dashed border-brand/70" />}><Money cents={free} whole className="font-semibold text-ink" /> {past ? "unspent" : "free"}</Key>}
        {over > 0 && <Key swatch={<span className="h-2.5 w-2.5 rounded-sm bg-warn" />}><Money cents={over} whole className="font-semibold text-ink" /> over budget</Key>}
      </p>
      {dots.length > 0 && <MonthLine dots={dots} start={start} end={end} today={today} past={past} />}
      <MonthLeft name={monthName} past={past} className="mt-5 -mx-1 rounded-full px-3 py-1.5" />
    </section>
  );
}

/** The month as a line: each day's bills or plans as a dot sized by amount; filled once done. */
function MonthLine({ dots, start, end, today, past }: { dots: DayDot[]; start: ISODate; end: ISODate; today: ISODate; past: boolean }) {
  const days = Number(end.slice(8));
  const byDay = new Map<number, DayDot[]>();
  for (const d of dots) {
    if (d.date < start || d.date > end) continue;
    const n = Number(d.date.slice(8));
    byDay.set(n, [...(byDay.get(n) ?? []), d]);
  }
  const max = Math.max(...[...byDay.values()].map((l) => l.reduce((t, d) => t + d.cents, 0)), 1);
  const at = (n: number) => `${((n - 0.5) / days) * 100}%`;
  const todayN = !past && today >= start && today <= end ? Number(today.slice(8)) : null;
  const next = [...byDay.entries()].filter(([, l]) => l.some((d) => !d.done)).sort((x, y) => x[0] - y[0])[0];
  return (
    <div className="mt-6">
      <div className="relative h-10">
        <span className="absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-line" aria-hidden />
        {todayN != null && <span className="absolute top-1/2 h-px -translate-y-1/2 bg-brand/70" style={{ left: 0, width: at(todayN) }} aria-hidden />}
        {[...byDay.entries()].map(([n, list]) => {
          const sum = list.reduce((t, d) => t + d.cents, 0);
          const size = 10 + Math.round(Math.sqrt(sum / max) * 14);
          const allDone = list.every((d) => d.done);
          return (
            <span
              key={n}
              title={`${formatShort(list[0]!.date)}: ${list.map((d) => d.label).join(", ")} · ${fmt(sum)}`}
              className={`absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full ${allDone ? "bg-brand" : "border-2 border-brand bg-surface"}`}
              style={{ left: at(n), width: size, height: size }}
            />
          );
        })}
        {todayN != null && (
          <span className="absolute -top-1 bottom-[-2px] w-0.5 -translate-x-1/2 rounded-full bg-ink/70" style={{ left: at(todayN) }} aria-hidden />
        )}
      </div>
      <div className="relative mt-1 h-4 text-[12px] text-faint">
        <span className="absolute left-0">{formatShort(start)}</span>
        {todayN != null && todayN > 4 && todayN < days - 4 && <span className="absolute -translate-x-1/2 font-semibold text-ink" style={{ left: at(todayN) }}>Today</span>}
        <span className="absolute right-0">{formatShort(end)}</span>
      </div>
      {next && (
        <p className="mt-2 text-[13px] text-muted">
          Next: <span className="font-semibold text-ink">{next[1].filter((d) => !d.done).map((d) => d.label).join(", ")}</span> · {formatShort(next[1][0]!.date)} · <Money cents={next[1].filter((d) => !d.done).reduce((t, d) => t + d.cents, 0)} whole />
        </p>
      )}
    </div>
  );
}
