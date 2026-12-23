"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { coverShortfall, setDayRoom } from "@/app/app/actions";
import { avgDailyCardSpend, buildForecast, HORIZONS } from "@/lib/engine";
import { addDays, dayOfWeek, diffDays, eachDay, formatShort, formatWeekday, type ISODate } from "@/lib/dates";
import { tidyLabel } from "@/lib/labels";
import { dollars } from "@/lib/view/afford-text";
import { ReasonRows } from "@/components/reason-rows";
import { toEngineInput, type Snapshot } from "@/lib/data/snapshot";
import { lowWhy, realLine } from "@/lib/view/real-line";
import { cardBills } from "@/lib/view/card-room";
import { CashPath } from "./cash-path";
import { Glyph } from "./icon";
import { Info } from "./info";
import { CountUpMoney, Money } from "./privacy";
import { EmptyState, PageHeader } from "./ui";
import { PlanTabs } from "./plan-tabs";
import { buildDashboard } from "@/lib/view/dashboard";
import { pastWeekdays, planDays, roomSuggestion, type RoomSuggestion } from "@/lib/view/plan-days";
import { emptyDayNote } from "@/lib/view/category-days";
import { BudgetPills } from "./budget-pill";
import { dayRoom } from "@/lib/view/day-shape";
import { ChevronDown, Lightbulb } from "lucide-react";

/** "CREDIT CARD ••8224 statement payment (in full)" reads better as "Card ••8224: statement payment (in full)". */
const tidy = tidyLabel;

const KIND_GLYPH: Record<string, string> = { income: "income", bill: "bill", subscription: "Subscriptions", loan_payment: "Debt", card_payment: "card", savings_transfer: "save", expense: "spend" };

/**
 * Where your cash is going, insight first: the number at the end (with real life in it), one clean
 * chart, the few days that matter, and the full day-by-day only if you want it.
 */
export function ForecastView({ snapshot, today }: { snapshot: Snapshot; today: ISODate }) {
  const [horizon, setHorizon] = useState<number>(snapshot.settings.defaultHorizonDays);
  const f = useMemo(() => buildForecast(toEngineInput(snapshot, today), horizon), [snapshot, today, horizon]);
  const life = useMemo(() => realLine(snapshot, today, f), [snapshot, today, f]);
  const why = useMemo(() => lowWhy(toEngineInput(snapshot, today), f, life.byDay, life.low.date), [snapshot, today, f, life]);
  if (snapshot.accounts.length === 0) return <EmptyState icon="plan" title="Your days ahead show up here" action={<a className="btn btn-primary btn-sm" href="/app/onboarding">Set up</a>}>Add your checking account and payday, and every day ahead gets a limit and a balance.</EmptyState>;

  const end = life.real.at(-1) ?? f.endingCashCents;
  const below = life.low.cents < f.floorCents;
  const items = f.days.flatMap((d) => d.items.map((it) => ({ ...it, day: d })));
  const paydays = items.filter((i) => i.kind === "income" && i.cashEffectCents > 0);
  const bills = items.filter((i) => i.cashEffectCents < 0);
  const realOn = (d: ISODate): number | null => {
    const i = f.days.findIndex((x) => x.date === d);
    return i < 0 ? null : life.real[i]!;
  };

  return (
    <>
      <PageHeader title="Plan" />
      <PlanTabs />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
        <section className="hero-soft overflow-hidden" aria-labelledby="fc-title">
          <div className="p-4 sm:p-5">
            <div className="flex items-center justify-between gap-2">
              <h2 id="fc-title" className="text-sm font-bold text-muted">
                Lowest in {horizon} days
              </h2>
              <div role="group" aria-label="Forecast horizon" className="flex rounded-full bg-surface-2 p-1">
                {HORIZONS.map((h) => (
                  <button key={h} type="button" onClick={() => setHorizon(h)} aria-pressed={horizon === h}
                    className={`min-h-8 tap rounded-full px-3.5 text-xs font-bold transition ${horizon === h ? "bg-seg text-ink shadow-sm" : "text-muted hover:text-ink"}`}>
                    {h}d
                  </button>
                ))}
              </div>
            </div>
            <p className={`font-num mt-3 text-6xl leading-none tracking-tight tabular ${below ? "text-warn" : "text-ink"}`}><CountUpMoney cents={life.low.cents} whole sign={life.low.cents < 0} /></p>
            <p className="mt-2 text-sm">
              <span className={`font-semibold ${below ? "text-warn" : "text-brand"}`}>
                {below ? <><Money cents={f.floorCents - life.low.cents} whole /> under your minimum</> : <><Money cents={life.low.cents - f.floorCents} whole /> above your minimum</>}
              </span>
              <span className="text-faint"> · {formatShort(life.low.date)}</span>
            </p>
            {why.length > 1 && (
              <details className="group mt-3 rounded-2xl bg-surface-3/60 px-3.5 py-2.5">
                <summary className="flex cursor-pointer list-none items-center justify-between text-[13px] font-semibold text-ink">
                  Why it gets this low by {formatShort(life.low.date)}
                  <ChevronDown aria-hidden className="h-4 w-4 text-faint transition group-open:rotate-180" />
                </summary>
                {/* How it's worked out, said once here instead of an ⓘ on the title. */}
                <p className="mt-2 text-[13px] leading-snug text-muted">The lowest your checking balance will get, looking ahead. We start from today&apos;s balance, add each paycheck, subtract each bill, card payment and plan{life.hasModel ? ", and also subtract your usual everyday spending (learned from your habits)" : ""}. The lowest point is when money is tightest. If it stays above your minimum, you&apos;re safe.</p>
                <ul className="mt-2 space-y-1.5 text-[13px]">
                  {why.map((r) => (
                    <li key={r.key} className="flex justify-between gap-3">
                      <span className="text-muted">{r.label}{r.key === "everyday" ? " (estimate)" : ""}</span>
                      <span className={`tabular font-semibold ${r.key === "start" ? "text-ink" : r.cents > 0 ? "text-brand" : "text-ink"}`}>{r.key === "start" ? "" : r.cents > 0 ? "+" : "−"}<Money cents={Math.abs(r.cents)} whole /></span>
                    </li>
                  ))}
                  <li className="flex justify-between gap-3 border-t border-line pt-1.5 font-bold">
                    <span className="text-ink">Lowest, {formatShort(life.low.date)}</span>
                    <span className={`tabular ${below ? "text-warn" : "text-ink"}`}><Money cents={why.reduce((t, r) => t + r.cents, 0)} whole sign={life.low.cents < 0} /></span>
                  </li>
                </ul>
              </details>
            )}
            <div className="mt-4">
              <CashPath
                dates={f.days.map((d) => d.date)}
                floorCents={f.floorCents}
                height={150}
                markLowest
                lines={[
                  { id: "real", label: life.hasModel ? "With usual spending" : "Cash", cents: life.real, color: below ? "text-warn" : "text-brand" },
                ]}
              />
            </div>
          </div>
          <p className="flex items-center justify-between gap-2 border-t border-line px-4 py-3 text-sm sm:px-5">
            <span className="text-muted">Ends {formatShort(f.endDate)} at</span>
            <span><Money cents={end} whole className="font-semibold text-ink" /> <span className="text-xs text-faint">after {paydays.length} payday{paydays.length === 1 ? "" : "s"} and {bills.length} bill{bills.length === 1 ? "" : "s"}</span></span>
          </p>
        </section>

        <DayByDay f={f} snapshot={snapshot} today={today} realOn={realOn} usualOn={(d) => life.byDay[d] ?? 0} horizon={horizon} setHorizon={setHorizon} lowDate={life.low.date} />

        {!f.complete && (
          <p className="px-1 text-xs text-warn">
            {`${f.issues.filter((i) => i.makesIncomplete).length} input(s) missing or stale`}
            <Info label="Assumptions">
              {f.issues.map((i) => i.message).join(" ")} {f.assumptions.join(" ")}
            </Info>
          </p>
        )}
      </div>
    </>
  );
}

/**
 * A card's next bill: what's on it so far this cycle (solid), where it's heading by the closing date
 * (dashed, your usual card spending plus anything scheduled), against a dotted line at the last bill.
 * Then the one thing that matters for cash: how much leaves, and when.
 */
export function CardBillForecast({ card, snapshot, today, realOn }: { card: ReturnType<typeof buildForecast>["cards"][number]; snapshot: Snapshot; today: ISODate; realOn: (d: ISODate) => number | null }) {
  const data = useMemo(() => {
    const next = card.statements.find((s) => s.isProjected) ?? card.statements.find((s) => s.dueDate >= today);
    if (!next) return null;
    const prev = snapshot.statements.filter((s) => s.accountId === card.accountId && s.closingDate <= today).sort((a, b) => (a.closingDate < b.closingDate ? 1 : -1))[0];
    const start = prev ? addDays(prev.closingDate, 1) : addDays(next.closingDate, -30);
    const input = toEngineInput(snapshot, today);
    const perDay = avgDailyCardSpend(input, card.accountId);
    const left = Math.max(0, diffDays(today, next.closingDate));
    const expected = next.isProjected ? next.balanceCents + perDay * left : next.balanceCents;
    // On the card so far this cycle.
    const days = eachDay(start, next.closingDate);
    let run = 0;
    const byDay = new Map<string, number>();
    for (const t of snapshot.transactions) {
      if (t.accountId !== card.accountId || t.status !== "posted" || t.date < start || t.date > today) continue;
      byDay.set(t.date, (byDay.get(t.date) ?? 0) + (t.direction === "out" ? t.amountCents : -t.amountCents));
    }
    const actual: number[] = [];
    for (const d of days) {
      if (d > today) break;
      run += byDay.get(d) ?? 0;
      actual.push(run);
    }
    // Match what's actually owed since the last statement (purchases can predate the app's records).
    const owedSince = card.currentOwedCents - (prev && prev.status !== "paid" ? prev.statementBalanceCents - prev.paidCents : 0);
    const end = actual[actual.length - 1] ?? 0;
    if (owedSince > 0 && actual.length > 1 && owedSince !== end) {
      for (let i = 0; i < actual.length; i++) actual[i] = end > 0 ? Math.round((actual[i]! * owedSince) / end) : Math.round((owedSince * i) / (actual.length - 1));
    }
    // Where it's heading: straight from today to the expected bill at closing.
    const tIdx = Math.max(0, actual.length - 1);
    const from = actual[tIdx] ?? 0;
    const proj = days.map((_, i) => (i < tIdx ? null : from + ((expected - from) * (i - tIdx)) / Math.max(1, days.length - 1 - tIdx)));
    return { next, prev, days, actual, proj, expected, perDay };
  }, [card, snapshot, today]);
  if (!data) return null;
  const { next, prev, days, actual, proj, expected } = data;
  const last = prev?.statementBalanceCents ?? null;
  const diff = last != null ? expected - last : 0;
  const trend = last == null ? null : Math.abs(diff) <= last * 0.05 ? "in line with" : diff > 0 ? "above" : "below";
  const W = 300;
  const H = 90;
  const top = Math.max(expected, last ?? 0, ...actual) * 1.12 || 1;
  const x = (i: number) => (i / Math.max(1, days.length - 1)) * W;
  const y = (c: number) => H - (c / top) * H;
  const path = (pts: Array<number | null>) => pts.map((c, i) => (c == null ? "" : `${pts.slice(0, i).some((v) => v != null) ? "L" : "M"}${x(i).toFixed(1)},${y(c).toFixed(1)}`)).join("");
  const name = card.name.split(" ")[0];
  return (
    <section className="panel p-4 sm:p-5" aria-labelledby={`bill-${card.accountId}`}>
      <div className="flex items-baseline justify-between gap-2">
        <h2 id={`bill-${card.accountId}`} className="text-base font-bold text-ink">
          {name} next bill
          <Info label="How this is projected">Your card collects purchases for about a month, then &ldquo;closes&rdquo; and sends a bill. This estimates that bill: what&apos;s on the card so far, plus your usual card spending (about {"$"}{Math.round(data.perDay / 100)} a day) and anything scheduled, until it closes {formatShort(next.closingDate)}. You pay it from checking on {formatShort(next.dueDate)}. That&apos;s when the money actually leaves your account. The dotted line is your last bill, so you can see if this one is running higher or lower.</Info>
        </h2>
        <span className="text-xs text-faint">closes {formatShort(next.closingDate)}</span>
      </div>
      <p className="mt-1 flex flex-wrap items-baseline gap-x-2">
        <Money cents={expected} whole className="font-num text-3xl text-display" />
        {trend && (
          <span className={`text-sm font-semibold ${trend === "above" ? "text-warn" : trend === "below" ? "text-brand" : "text-muted"}`}>
            {trend === "in line with" ? "in line with last bill" : <>{trend === "above" ? "↑" : "↓"} <Money cents={Math.abs(diff)} whole /> {trend} last bill</>}
          </span>
        )}
      </p>
      <div className="relative mt-3" style={{ height: H }}>
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible" aria-hidden>
          {last != null && <line x1="0" x2={W} y1={y(last)} y2={y(last)} stroke="currentColor" className="text-faint" strokeDasharray="2 4" strokeWidth="1.25" vectorEffect="non-scaling-stroke" />}
          <path d={`${path(actual)}L${x(actual.length - 1)},${H}L0,${H}Z`} fill="currentColor" className="text-brand opacity-[0.1]" />
          <path d={path(actual)} fill="none" stroke="currentColor" className="text-brand" strokeWidth="2" vectorEffect="non-scaling-stroke" />
          <path d={path(proj)} fill="none" stroke="currentColor" className={trend === "above" ? "text-warn" : "text-brand"} strokeWidth="2" strokeDasharray="5 4" vectorEffect="non-scaling-stroke" />
        </svg>
        {last != null && (
          <span className="absolute left-0 -translate-y-full text-[11px] text-faint" style={{ top: `${(y(last) / H) * 100}%` }}>
            Last bill <Money cents={last} whole />
          </span>
        )}
      </div>
      <p className="mt-1 flex justify-between text-[11px] text-faint">
        <span>{formatShort(days[0]!)}</span>
        <span>Today</span>
        <span>{formatShort(next.closingDate)}</span>
      </p>
      <div className="mt-3 flex items-center gap-2.5 rounded-2xl bg-surface-2/60 p-3">
        <Glyph name="card" size="sm" />
        <span className="min-w-0 flex-1 text-sm">
          <span className="block font-semibold text-ink">
            <Money cents={-expected} whole sign className="font-bold text-out" /> from cash on {formatShort(next.dueDate)}
          </span>
          {realOn(next.dueDate) != null && (
            <span className="block text-[11px] text-faint">
              Cash after: <Money cents={realOn(next.dueDate)!} whole className="font-semibold text-muted" />
            </span>
          )}
        </span>
      </div>
    </section>
  );
}

/**
 * Every day ahead, one quiet line each: the day, its limit, and where your balance lands. Tap a day
 * for the rest: why the limit is what it is, plans, bills and paychecks, and usual everyday spending.
 */
/** Below your minimum: one quiet line, how much to move and by when, a tap to plan it. */
function MoveLine({ need, by, from }: { need: number; by: ISODate; from: { id: string; name: string } | null }) {
  const router = useRouter();
  const [done, setDone] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const demo = typeof window !== "undefined" && window.location.pathname.startsWith("/demo");
  return (
    <p className="flex flex-wrap items-center gap-x-2 px-1 pb-2 text-[11px] text-warn">
      <span>Below your minimum · move <Money cents={need} whole className="font-semibold" />{from ? <> from {from.name}</> : null} by {formatShort(by)}</span>
      {from && (done ? <span className="text-brand">{done}</span> : (
        <button type="button" disabled={busy} className="font-semibold text-brand underline underline-offset-2"
          onClick={() => start(async () => {
            if (demo) return setDone("Demo: not saved");
            const r = await coverShortfall(from.id, need, by);
            setDone(r.ok ? "✓ Planned" : (r.error ?? "Couldn't plan it"));
            if (r.ok) router.refresh();
          })}>Plan it</button>
      ))}
    </p>
  );
}

/**
 * How that weekday usually goes: your last six of them, what you spent on everyday things each time,
 * against this day's everyday limit (plans aside), and what it usually goes on.
 */
function PastWeekdays({ snapshot, today, date, everydayLimit }: { snapshot: Snapshot; today: ISODate; date: ISODate; everydayLimit: number }) {
  const data = useMemo(() => pastWeekdays(snapshot, today, date, everydayLimit), [snapshot, today, date, everydayLimit]);
  if (!data) return null;
  const scale = data.scale;
  const name = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][dayOfWeek(date)]!;
  const pct = (c: number) => Math.min(100, (c / scale) * 100);
  return (
    <div className="border-t border-line pt-2.5">
      <p className="mb-2 flex items-center justify-between text-xs">
        <span className="font-semibold text-ink">Your last 6 {name}s</span>
        <span className="flex items-center gap-2.5 text-[11px] text-faint">
          <span className="flex items-center gap-1"><i className="inline-block h-2 w-2 rounded-sm bg-brand" />needs</span>
          <span className="flex items-center gap-1"><i className="inline-block h-2 w-2 rounded-sm bg-[#d6a136]" />extras</span>
        </span>
      </p>
      <div className="relative">
        <div className="absolute inset-x-0 border-t border-dashed border-ink/40" style={{ bottom: `calc(1rem + ${(pct(everydayLimit) / 100) * 3.5}rem)` }} aria-hidden>
          <span className="absolute -top-3.5 left-0 z-10 rounded bg-surface-2 px-1 text-[11px] font-semibold text-muted">everyday limit <Money cents={everydayLimit} whole /></span>
        </div>
        <ol className="grid grid-cols-6 items-end gap-2">
          {data.days.map((x) => {
            const clipped = x.total > scale;
            const h = x.total ? Math.max(6, pct(x.total)) : 2;
            return (
              <li key={x.date} className="flex flex-col items-center">
                <span className={`mb-0.5 text-[11px] tabular ${clipped ? "font-semibold text-ink" : "text-muted"}`}>{Math.round(x.total / 100) ? `$${Math.round(x.total / 100).toLocaleString("en-US")}` : "–"}</span>
                <span className="flex h-14 w-full items-end justify-center">
                  <span className="relative flex w-full max-w-[18px] flex-col-reverse overflow-hidden rounded-full bg-surface-3" style={{ height: `${h}%` }} title={`${formatShort(x.date)}: needs ${Math.round(x.needs / 100)}, extras ${Math.round(x.extras / 100)}`}>
                    <span className="block w-full bg-brand" style={{ height: `${x.total ? (x.needs / x.total) * 100 : 0}%` }} />
                    <span className="block w-full bg-[#d6a136]" style={{ height: `${x.total ? (x.extras / x.total) * 100 : 0}%` }} />
                    {clipped && <span className="absolute inset-x-0 top-1.5 h-[3px] bg-surface-2/90" aria-hidden />}
                  </span>
                </span>
                <span className="mt-1 h-3 text-[11px] text-faint">{Number(x.date.slice(5, 7))}/{Number(x.date.slice(8))}</span>
              </li>
            );
          })}
        </ol>
      </div>
      <p className="mt-2 flex flex-wrap items-baseline justify-between gap-x-2 text-xs">
        <span className="text-muted">Middle of these 6 <Money cents={data.typical} whole className="font-semibold text-ink" /></span>
        {/* No score against a $0 limit: "0 of 6" reads as a scolding. */}
        {everydayLimit > 0 && <span className="text-faint">within the limit {data.within} of 6</span>}
      </p>
    </div>
  );
}

function DayByDay({ f, snapshot, today, realOn, usualOn, horizon, setHorizon, lowDate }: { f: ReturnType<typeof buildForecast>; snapshot: Snapshot; today: ISODate; realOn: (d: ISODate) => number | null; usualOn: (d: ISODate) => number; horizon: number; setHorizon: (h: number) => void; lowDate?: ISODate }) {
  const m = useMemo(() => buildDashboard(snapshot, today, 30, new Date()), [snapshot, today]);
  // A plan paid with a card: its money leaves checking with that card's bill.
  // Not picked yet: counted the way you usually pay, so checking may drop by less than the plan.
  const hasCard = snapshot.accounts.some((a) => a.kind === "credit_card" && !a.archived);
  const onCardPlan = (id: string): string | null => {
    const pay = m.allEvents.find((v) => v.event.id === id)?.event.paymentAccountId;
    if (pay) return snapshot.accounts.some((a) => a.id === pay && a.kind === "credit_card") ? "On a card: leaves checking with that card's bill" : null;
    return hasCard ? "Card or debit not picked: counted the way you usually pay" : null;
  };
  const [open, setOpen] = useState<ISODate | null>(null);
  const [all, setAll] = useState(false);
  const pd = useMemo(
    () =>
      planDays(snapshot, toEngineInput(snapshot, today), f, f.days.map((d) => realOn(d.date) ?? 0), m,
        m.allEvents.map((v) => ({ id: v.event.id, date: v.event.date, title: v.event.title, cents: v.advice?.capCents ?? v.estimate.cents, capCents: v.advice?.capCents ?? 0, plannedCents: v.plannedCents })), m.spendToday),
    // realOn follows f and the real line; f changes with it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [m, f, snapshot, today],
  );
  // Each card bill as the card's own sheet says it (your usual pace), so the two screens show one number.
  const sheetBills = useMemo(() => {
    const out: Array<{ accountId: string; due: ISODate; cents: number; onCard: number }> = [];
    for (const a of snapshot.accounts.filter((x) => x.kind === "credit_card" && !x.archived)) for (const b of cardBills(snapshot, today, a.id)) out.push({ accountId: a.id, due: b.due, cents: b.billCents, onCard: b.onCard });
    return out;
  }, [snapshot, today]);
  // Paid on the next business day when the due date falls on a weekend: the bill due up to 3 days before.
  const sheetBillFor = (it: { date: ISODate; postings: { accountId: string }[] }) => sheetBills.find((b) => it.postings.some((p) => p.accountId === b.accountId) && b.due <= it.date && diffDays(b.due, it.date) <= 3);
  const limitsLow = [pd.limitsLow.date, pd.limitsLow.cents] as const;
  // Slipping: how the low point at your limits moved since you last looked (yesterday or before).
  const [slip, setSlip] = useState<number | null>(null);
  useEffect(() => {
    if (!Number.isFinite(limitsLow[1])) return;
    try {
      const raw = localStorage.getItem("rt-low");
      const saved = raw ? (JSON.parse(raw) as { date: string; low: number; prev?: { date: string; low: number } }) : null;
      const prev = saved?.date === today ? saved.prev : saved ? { date: saved.date, low: saved.low } : undefined;
      if (prev) setSlip(limitsLow[1] - prev.low);
      localStorage.setItem("rt-low", JSON.stringify({ date: today, low: limitsLow[1], prev }));
    } catch {}
  }, [limitsLow[1], today]); // eslint-disable-line react-hooks/exhaustive-deps
  const { need, moveBy } = pd;
  const fromAcct = pd.from;
  const rowOf = new Map(pd.rows.map((r) => [r.date, r]));
  const shortSet = new Set(pd.short);
  const days = all ? f.days : f.days.filter((d) => shortSet.has(d.date));
  const room = roomSuggestion(snapshot, today, pd.rows);
  const roomy = Object.entries(dayRoom(snapshot)).filter(([, r]) => r > 1).map(([wd]) => Number(wd));
  // Lumpy categories (gifts, a big buy) aren't on any day: they're there when it comes up.
  const aside = (m.budgetDays?.reserves ?? []).filter((x) => x.month === `${today.slice(0, 7)}-01` && x.cents >= 500);
  return (
    <section className="panel p-4 lg:p-5" aria-labelledby="days-title">
      <div>
      <div className="flex items-center justify-between gap-2">
      <h2 id="days-title" className="flex items-center text-base font-bold text-ink">
        Day by day
        <Info label="Day by day">
          Each day&apos;s limit, the same as on Today. Tap a day for how that weekday usually goes.
          <span className="mt-1.5 block">The lights: taller means more room that day. Solid is known; outlined (and a ~ in the list) is a first look until that pay period starts. A dot above is a plan.</span>
          <span className="mt-1.5 block">In the list, a green dot is money in, a red dot a bill, a blue dot a plan{pd.rows.some((x) => x.tripLikely) ? ", and a bulb a likely shop" : ""}.{pd.rows.some((x) => x.lean) ? " \u201CNeeds only\u201D: bills, savings and plans use up that pay period\u2019s spare cash." : ""}</span>
          <span className="mt-1.5 block">In checking is your balance at each day&apos;s end. Card spending leaves it when the bill is paid.</span>
          {aside.length > 0 && <span className="mt-1.5 block">Set aside this month, not in any day&apos;s limit: {aside.map((x, i) => <span key={x.category}>{i > 0 && " \u00B7 "}{x.category} <Money cents={x.cents} whole className="font-semibold" /></span>)}. It&apos;s there when it comes up.</span>}
        </Info>
      </h2>
      </div>
      <DayLights rows={pd.rows.slice(0, horizon)} today={today} open={open} onPick={(d) => { setAll(true); setOpen(d); requestAnimationFrame(() => document.getElementById(`day-${d}`)?.scrollIntoView({ block: "center", behavior: "smooth" })); }} />
      {slip != null && Math.abs(slip) >= 2_500 && (
        <p className={`mt-1 text-[11px] ${slip < 0 ? "text-warn" : "text-brand"}`}>
          {slip < 0 ? "↓" : "↑"} Your low point is <Money cents={Math.abs(slip)} whole /> {slip < 0 ? "lower" : "higher"} than last time{slip < 0 ? ": spending ran over your limits" : ""}
        </p>
      )}
      {room && <RoomCard s={room} />}
      {roomy.length > 0 && <RoomUndo days={roomy} />}
      <BudgetPills days={m.budgetDays} today={today} snapshot={snapshot} usualByDay={m.usualByDay} className="mt-3 px-1" />
      <div className="mt-2 grid grid-cols-[minmax(0,1fr)_auto_auto] gap-x-3 px-1 text-[11px] font-semibold uppercase tracking-wide text-faint">
        <span>Day</span><span className="w-16 text-right">Limit</span><span className="w-20 text-right">In checking</span>
      </div>
      <ul className="mt-1 divide-y divide-line">
        {days.map((d) => {
          const r = rowOf.get(d.date)!;
          const { limit: l0, plans, land: atLimits, usualLand, moveHere, label } = r;
          // The everyday limit, as Today's chips show it: a plan's money is the blue dot and its own line below.
          const planTake = plans.reduce((t, p) => t + p.capCents, 0);
          const l = l0 ? { ...l0, cents: Math.max(0, l0.cents - planTake) } : null;
          const land = usualLand ?? atLimits;
          const low = lowDate ? d.date === lowDate : r.low;
          const on = open === d.date;
          // Card purchases that day (Streaming on a card): they leave checking later, with the bill.
          const cardItems = d.nonCashItems.filter((it) => it.kind === "card_purchase");
          const marks = d.items.length + cardItems.length + plans.length;
          return (
            <li key={d.date} id={`day-${d.date}`} className={low ? "rounded-xl bg-warn/10" : undefined}>
              <button type="button" onClick={() => setOpen(on ? null : d.date)} aria-expanded={on} className="grid w-full grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-3 px-1 py-2 text-left">
                <span className="min-w-0">
                <span className="flex min-w-0 items-center gap-1.5 whitespace-nowrap text-sm">
                  <span className={`font-semibold ${d.date === today ? "text-brand" : "text-ink"}`}>{d.date === today ? "Today" : formatWeekday(d.date)}</span>
                  <span className="text-xs text-faint">{formatShort(d.date)}</span>
                  {plans.length > 0 && <span className="h-1.5 w-1.5 rounded-full bg-info" aria-label="plan" />}
                  {r.hasIn && <span className="h-1.5 w-1.5 rounded-full bg-in" aria-label="money in" />}
                  {r.hasOut && <span className="h-1.5 w-1.5 rounded-full bg-out" aria-label="bill" />}
                  {r.tripLikely && <Lightbulb size={11} className="text-warn" aria-label="usual trip likely" />}
                  {r.lean && <span className="text-[11px] font-medium text-warn/80">needs only</span>}
                  {low && <span className="shrink-0 text-[11px] font-bold uppercase text-warn">Lowest</span>}
                </span>
                {label ? <span className="line-clamp-2 text-[11px] text-muted break-words">{label}</span> : cardItems.length > 0 && <span className="line-clamp-2 text-[11px] text-muted break-words">{cardItems.map((it) => tidy(it.label)).join(", ")} · on card</span>}

                </span>
                <span className="w-16 text-right text-base font-semibold leading-tight tabular text-display">
                  {l ? <>{l.firm ? "" : "~"}<Money cents={l.cents + planTake} whole={d.date !== today || (l.cents + planTake) % 100 === 0} /></> : "—"}
                  {l && l.spent > 0 && <span className="block font-sans text-[11px] font-normal text-faint">left</span>}
                  {/* The day's number includes its plan's money; the caption says how much of it is the plan. */}
                  {l && planTake > 0 && <span className="block font-sans text-[11px] font-medium text-info"><Money cents={planTake} whole /> plan</span>}
                </span>
                <span className="flex w-20 items-center justify-end gap-1 text-right text-xs tabular text-muted">
                  {land != null && <span className="leading-tight"><Money cents={land} whole className={land < f.floorCents ? "text-warn" : ""} />{d.date === today && <span className="block text-[11px] text-faint">tonight</span>}</span>}
                  <ChevronDown size={12} className={`text-faint transition ${on ? "rotate-180" : ""}`} aria-hidden />
                </span>
              </button>
              {moveHere && <MoveLine need={need} by={moveBy} from={fromAcct ? { id: fromAcct.id, name: fromAcct.name } : null} />}
              {on && (
                <div className="fade-up mb-2 space-y-2 rounded-2xl bg-surface-2/60 p-3 text-sm">
                  {l && l.spent > 0 && (
                    <p className="flex flex-wrap items-baseline gap-x-1.5 text-[13px] text-muted">
                      <span>Limit <Money cents={l.cents + l.spent} whole className="font-semibold text-ink" /></span><span className="text-faint">·</span>
                      <span>spent <Money cents={l.spent} className="font-semibold text-ink" /></span><span className="text-faint">·</span>
                      <span><Money cents={l.cents} whole className="font-semibold text-brand" /> left</span>
                    </p>
                  )}
                  {l && planTake > 0 && (
                    <p className="text-[13px] text-muted">
                      <Money cents={l.cents} whole className="font-semibold text-ink" /> everyday, plus <Money cents={planTake} whole className="font-semibold text-ink" /> set aside for {plans.filter((p) => p.capCents > 0).map((p) => p.title).join(" and ")}.
                    </p>
                  )}
                  {l && l.cents === 0 && !r.lean && m.budgetDays && (() => {
                    // A $0 day says why: the month's budgets are used up, or none of them lands on this weekday.
                    const note = emptyDayNote(m.budgetDays, d.date, new Date(`${d.date}T12:00:00`).toLocaleString("en-US", { month: "long" }));
                    return note && <p className="text-[13px] text-muted">{note}</p>;
                  })()}
                  {d.date === today && land != null && (
                    <p className="text-[13px] text-muted">
                      <Money cents={f.startingCashCents} whole className="font-semibold text-ink" /> in checking now. <Money cents={land} whole className="font-semibold text-ink" /> is where today ends, after {l && l.spent > 0 ? "what you've spent today and " : ""}your usual spending for the rest of it.
                    </p>
                  )}
                  {(() => {
                    // The 1st of a month where the limit steps: say why, as Today does.
                    const prev = rowOf.get(addDays(d.date, -1))?.limit;
                    if (!l || !prev || !d.date.endsWith("-01") || d.date === today || Math.abs(l.cents - prev.cents) < 500) return null;
                    return <p className="text-[13px] text-muted">New month: from {formatShort(d.date)}, limits follow {new Date(`${d.date}T12:00:00`).toLocaleString("en-US", { month: "long" })}&apos;s budgets.</p>;
                  })()}
                  {l && (() => {
                    // "Tuesdays run quiet" only when most of the last six Tuesdays agree (4 of 6), the same days the chart below shows.
                    const pw = pastWeekdays(snapshot, today, d.date, r.everydayLimit);
                    const agrees = (x: string) => !pw || (/run quiet$/.test(x) ? pw.within >= 4 : /run high$/.test(x) ? pw.within <= 2 : true);
                    const shown = l.reasons.filter((x) => !/^Usually/.test(x) && !scheduledTrip(x, [...d.items, ...cardItems]) && agrees(x));
                    // Most of the last six of this weekday went over this day's limit: say so on the day, with the chart's own number.
                    if (pw && pw.within <= 1 && pw.typical > r.everydayLimit + 500 && !shown.some((x) => /run high$/.test(x)))
                      shown.push(`Your last 6 ${["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"][dayOfWeek(d.date)]} ran about $${Math.round(pw.typical / 100)}, over this day's limit`);
                    return <ReasonRows reasons={shown} date={d.date} />;
                  })()}
                  {(() => {
                    // A small limit on a quiet day: say where that pay period's spare cash went (usually big plans).
                    const per = m.payPeriods.find((p) => p.start <= d.date && d.date <= p.end);
                    const small = l && per && per.perDayCents < 1_500 && (l.cents < 1_500 || r.lean);
                    if (!small || !per) return marks === 0 ? <p className="text-xs text-muted">Nothing scheduled. Just everyday life.</p> : null;
                    const big = m.allEvents.filter((v) => !v.duplicate && v.plannedCents > 0 && v.event.date >= per.start && v.event.date <= per.end).sort((a, b) => b.plannedCents - a.plannedCents).slice(0, 3);
                    const names = big.map((v) => `${v.event.title} ${dollars(v.plannedCents)}`).join(", ");
                    return (
                      <p className="text-xs text-muted">
                        {big.length ? <>The paycheck that covers {formatShort(per.start)} – {formatShort(per.end)} is mostly set aside for your plans ({names}), so {per.perDayCents < 500 ? "these days have almost nothing left for everyday things" : <>these days get about {dollars(per.perDayCents)} each</>}.</> : <>The paycheck that covers {formatShort(per.start)} – {formatShort(per.end)} has little left after bills and savings, so these days get about {dollars(per.perDayCents)} each.</>}
                        {" "}Checking still holds extra money above your minimum; these limits just keep that paycheck from running short.
                      </p>
                    );
                  })()}
                  {plans.length > 0 && (
                    <ul className="space-y-1">
                      {plans.map((v) => (
                        <li key={v.id} className="flex items-center justify-between gap-2">
                          <span className="flex min-w-0 items-start gap-2"><Glyph name="plan" size="xs" /><span className="min-w-0"><span className="block text-ink [overflow-wrap:anywhere]">{v.title}</span>{onCardPlan(v.id) && <span className="block text-[11px] text-faint">{onCardPlan(v.id)}</span>}</span></span>
                          <Money cents={-v.cents} sign tone="auto" whole className="shrink-0 font-semibold" />
                        </li>
                      ))}
                    </ul>
                  )}
                  {cardItems.length > 0 && (
                    <ul className="space-y-1">
                      {cardItems.map((it) => (
                        <li key={it.id} className="flex items-center justify-between gap-2">
                          <span className="flex min-w-0 items-start gap-2"><Glyph name={it.category ?? "bill"} size="xs" />
                            <span className="min-w-0"><span className="block text-ink [overflow-wrap:anywhere]">{tidy(it.label)}</span><span className="block text-[11px] text-faint">On a card: leaves checking with that card&apos;s bill</span></span>
                          </span>
                          <Money cents={it.postings.reduce((t, p) => t + Math.min(0, p.deltaCents), 0)} sign tone="auto" whole className="shrink-0 font-semibold" />
                        </li>
                      ))}
                    </ul>
                  )}
                  {d.items.length > 0 && (
                    <ul className="space-y-1">
                      {d.items.map((it) => {
                        // A card bill that hasn't closed: at your limits, like the end of day.
                        const card = pd.cardAtLimits[it.id];
                        const sheet = card ? sheetBillFor({ date: d.date, postings: it.postings }) : undefined;
                        return (
                          <li key={it.id} className="flex items-center justify-between gap-2">
                            <span className="flex min-w-0 items-start gap-2"><Glyph name={it.cashEffectCents > 0 ? "income" : (KIND_GLYPH[it.kind] ?? it.category ?? "bill")} size="xs" />
                              <span className="min-w-0">
                                <span className="block text-ink [overflow-wrap:anywhere]">{tidy(it.label)}</span>
                                {card && (
                                  <span className="block text-[11px] text-faint">
                                    {sheet ? <>Due {formatShort(sheet.due)}{sheet.due !== d.date ? ", paid the next business day" : ""} ({sheet.onCard > 0 ? <><Money cents={sheet.onCard} whole /> on it so far + ~<Money cents={Math.max(0, sheet.cents - sheet.onCard)} whole /> still to come</> : "nothing on it yet"}). The balance already counts your usual card spending day by day, so it drops by less on this day.</> : <><Money cents={card.onCard} whole /> on it now + ~<Money cents={card.toCome} whole /> at your limits until it closes</>}
                                  </span>
                                )}
                              </span>
                            </span>
                            {card
                              ? <span className="shrink-0 font-semibold text-out">~<Money cents={-(sheet ? sheet.cents : card.onCard + card.toCome)} sign whole /></span>
                              : <Money cents={it.cashEffectCents} sign tone="auto" whole={it.cashEffectCents % 100 === 0} className="shrink-0 font-semibold" />}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                  {l && <PastWeekdays snapshot={snapshot} today={today} date={d.date} everydayLimit={r.everydayLimit} />}
                  {usualLand != null && atLimits != null && atLimits - usualLand >= 1_000 && (
                    <p className="text-[11px] text-faint">Keep to your limits and you&apos;d end the day at <Money cents={atLimits} whole className={atLimits < f.floorCents ? "text-warn" : ""} /></p>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {f.days.length > 14 && (
        <button type="button" onClick={() => setAll((x) => !x)} className="mt-2 text-xs font-semibold text-brand">{all ? "Show fewer" : `Show all ${f.days.length} days`}</button>
      )}
      </div>
    </section>
  );
}

/** "Groceries likely" says nothing new on a day that already has a groceries bill scheduled. */
function scheduledTrip(reason: string, items: { category?: string | null; label: string }[]): boolean {
  const m = reason.match(/^(.+?) likely/);
  if (!m) return false;
  const what = m[1]!.toLowerCase();
  return items.some((it) => (it.category ?? "").toLowerCase() === what || it.label.toLowerCase().includes(what));
}

const WEEKDAYS = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"];

/** A weekday that keeps running over: offer it more room from the other days. Nothing changes unless you say yes. */
function RoomCard({ s }: { s: RoomSuggestion }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [done, setDone] = useState<string | null>(null);
  const day = WEEKDAYS[s.weekday]!;
  const answer = (mult: number, msg: string) =>
    start(async () => {
      if (window.location.pathname.startsWith("/demo")) return setDone(`${msg} Demo: not saved.`);
      const r = await setDayRoom(s.weekday, mult);
      setDone(r.ok ? msg : "Couldn't save that. Try again.");
      if (r.ok) router.refresh();
    });
  if (done) return <p className="mt-3 rounded-2xl bg-surface-2/70 px-3.5 py-3 text-[13px] text-muted" aria-live="polite">{done}</p>;
  return (
    <div className="mt-3 rounded-2xl bg-surface-2/70 p-3.5">
      <p className="flex items-center gap-1.5 text-[15px] font-semibold text-ink"><Lightbulb size={14} className="text-brand" aria-hidden />Give {day} more room?
        <Info label={`More room on ${day}`}>Your last 6 {day} came to about <Money cents={s.typical} whole />, but get <Money cents={s.limit} whole />. Taking a little from the other days keeps the same total and the same budgets.</Info>
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" disabled={busy} onClick={() => answer(s.mult, `${day} get more room now. The other days give a little.`)} className="btn btn-primary btn-sm">More room on {day}</button>
        <button type="button" disabled={busy} onClick={() => answer(1, `Kept even. We won't ask about ${day} again.`)} className="btn btn-secondary btn-sm">Keep it even</button>
      </div>
    </div>
  );
}

/** Weekdays you gave more room, with a way back to even. */
function RoomUndo({ days }: { days: number[] }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [gone, setGone] = useState(false);
  if (gone) return null;
  const names = days.map((d) => WEEKDAYS[d]!);
  const back = () =>
    start(async () => {
      if (!window.location.pathname.startsWith("/demo")) {
        for (const d of days) await setDayRoom(d, 1);
        router.refresh();
      }
      setGone(true);
    });
  return (
    <p className="mt-2 flex flex-wrap items-center gap-x-2 px-1 text-[13px] text-muted">
      More room on {names.join(" and ")}, by your choice.
      <button type="button" disabled={busy} onClick={back} className="inline-flex min-h-9 tap items-center font-semibold text-brand-strong">Back to even</button>
    </p>
  );
}

/** The lights, as on Today: one capsule per day on a baseline. Height is the day's room; solid is known,
 *  outline is a first look; a dot above is a plan. Tap one to open its day below. */
function DayLights({ rows, today, open, onPick }: { rows: ReturnType<typeof planDays>["rows"]; today: ISODate; open: ISODate | null; onPick: (d: ISODate) => void }) {
  // The everyday room, as the list shows it: a plan's money is the dot, not the height.
  const amount = (r: (typeof rows)[number]) => (r.limit ? Math.max(0, r.limit.cents - r.plans.reduce((t, p) => t + p.capCents, 0)) + (r.date === today ? r.limit.spent : 0) : 0);
  // Scaled to a high-but-ordinary day, so one huge day doesn't flatten the rest.
  const sorted = rows.map(amount).sort((x, y) => x - y);
  const tallest = Math.max(1, sorted[Math.floor((sorted.length - 1) * 0.9)] ?? 1);
  if (rows.length < 2) return null;
  return (
    <div className="-mx-1 mt-3 overflow-x-auto px-1 pb-1" role="group" aria-label="The days ahead">
      <ol className="flex h-[64px] items-end gap-[3px]">
        {rows.map((r, i) => {
          const h = 12 + Math.round(40 * Math.min(1, amount(r) / tallest));
          const firm = r.limit?.firm ?? false;
          const tone = r.lean ? "var(--color-warn)" : "var(--color-brand)";
          const on = open === r.date;
          return (
            <li key={r.date} className="flex h-full min-w-[7px] flex-1 flex-col items-center justify-end">
              <button type="button" onClick={() => onPick(r.date)} aria-pressed={on} aria-label={`${formatShort(r.date)}${r.limit ? `, ${dollars(r.limit.cents)}` : ""}${firm ? "" : ", first look"}${r.plans.length ? ", plan" : ""}`} className="flex h-full w-full flex-col items-center justify-end gap-1">
                <span aria-hidden className={`h-1 w-1 rounded-full ${r.plans.length ? "bg-ink" : ""}`} />
                <span aria-hidden className="light block w-full max-w-[10px] rounded-full" style={{ height: h, animationDelay: `${Math.min(i, 40) * 12}ms`, background: firm ? tone : "transparent", boxShadow: `${firm ? "" : `inset 0 0 0 1.25px color-mix(in srgb, ${tone} 55%, transparent)`}${on ? `${firm ? "" : ", "}0 0 0 2px var(--color-ink)` : ""}` || undefined }} />
              </button>
            </li>
          );
        })}
      </ol>
      <p className="mt-1 flex justify-between text-[13px] text-faint"><span>Today</span><span>{formatShort(rows[rows.length - 1]!.date)}</span></p>
    </div>
  );
}
