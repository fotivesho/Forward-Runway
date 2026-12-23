"use client";

import { useState } from "react";
import type { ActivityMonth } from "@/lib/view/activity";
import type { ISODate } from "@/lib/dates";
import { Money } from "./privacy";
import { Glyph } from "./icon";
import { Modal } from "./modal";
import { Plane } from "lucide-react";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/**
 * Activity's top card: this month's spending adding up day by day (the solid line), against where a
 * usual month would be by each day (the dashed line, carried to month end). Above the dashed line is
 * ahead of usual; below is under. The biggest day is marked.
 */
export function ActivityHero({ m, today }: { m: ActivityMonth; today: ISODate }) {
  const [explain, setExplain] = useState(false);
  const mi = Number(today.slice(5, 7)) - 1;
  const month = MONTHS[mi] ?? "";
  const y = Number(today.slice(0, 4));
  const monthDays = new Date(Date.UTC(y, mi + 1, 0)).getUTCDate();
  const n = m.days.length;
  const cum: number[] = [];
  m.days.reduce((t, c, i) => (cum[i] = t + c), 0);
  const usualMonth = m.usualMonthCents;
  const max = Math.max(1, usualMonth, cum[n - 1] ?? 0) * 1.08;
  const W = 600;
  const H = 120;
  const x = (day: number) => (day / monthDays) * W; // the end of day `day`
  const yv = (c: number) => H - (c / max) * H;
  const pts = cum.map((c, i) => `L${x(i + 1).toFixed(1)},${yv(c).toFixed(1)}`).join(" ");
  const line = `M0,${H} ${pts}`;
  const area = `M0,${H} ${pts} L${x(n).toFixed(1)},${H} Z`;
  const big = m.days.reduce((b, c, i) => (c > (m.days[b] ?? 0) ? i : b), 0);
  const bigC = m.days[big] ?? 0;
  const showBig = bigC > 0 && bigC > m.usualDayCents * 3;
  const pct = (v: number, of: number) => `${(v / of) * 100}%`;
  const ahead = m.usualMonthCents > 0 && m.vsUsualCents < 0;
  // The line takes today's colour: coral when you're more than $25 over a normal month by now, green otherwise.
  const tone = m.usualMonthCents > 0 && m.vsUsualCents <= -2500 ? "var(--color-danger)" : "var(--color-brand)";
  return (
    <section className="hero-soft mb-4 px-4 pb-3 pt-3.5 text-ink sm:px-5" aria-label={`Spending in ${month}`}>
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-[13px] text-muted">Everyday spending in {month}</p>
        {m.usualMonthCents > 0 && (
          <button type="button" onClick={() => setExplain(true)} aria-label="What does this mean?"
            className="flex h-6 w-6 items-center justify-center rounded-full bg-surface-2 text-[13px] font-bold text-muted">i</button>
        )}
      </div>
      <p className="mt-0.5 font-display text-[34px] leading-none"><Money cents={m.spentCents} whole /></p>
      {m.usualMonthCents > 0 && (
        <p className="mt-1.5 text-[13px] text-ink">
          {Math.abs(m.vsUsualCents) < 2500 ? "Right where you normally are by now." : <>
            <span className={`font-bold ${ahead ? "text-danger" : "text-brand"}`}><Money cents={Math.abs(m.vsUsualCents)} whole /> {ahead ? "more" : "less"}</span> than you normally spend by now.
          </>}
          {m.oneOffCents >= 100 && <span className="text-muted"> <Money cents={m.oneOffCents} whole /> one-off aside.</span>}
        </p>
      )}

      <div className="relative mt-4 h-[120px]">
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible" role="img"
          aria-label={`Spending adds up to ${Math.round(m.spentCents / 100)} dollars by day ${n}${m.usualMonthCents > 0 ? `, against about ${Math.round((m.usualDayCents * n) / 100)} dollars in a normal month by now` : ""}.`}>
          {[0.25, 0.5, 0.75].map((f) => <line key={f} x1="0" x2={W} y1={H * f} y2={H * f} stroke="var(--color-line)" strokeWidth="1" vectorEffect="non-scaling-stroke" />)}
          <path d={area} fill={tone} fillOpacity="0.14" />
          {m.usualMonthCents > 0 && (
            <line x1="0" y1={H} x2={W} y2={yv(usualMonth)} stroke="var(--color-muted)" strokeWidth="1.5" strokeDasharray="5 4" vectorEffect="non-scaling-stroke" />
          )}
          <path d={line} fill="none" stroke={tone} strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
          <line x1={x(n)} x2={x(n)} y1="0" y2={H} stroke="var(--color-muted)" strokeOpacity="0.35" strokeWidth="1" vectorEffect="non-scaling-stroke" />
        </svg>
        <span aria-hidden className="absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-surface" style={{ background: tone, left: pct(x(n), W), top: pct(yv(cum[n - 1] ?? 0), H) }} />
        {showBig && (
          <span className="absolute -translate-x-1/2 whitespace-nowrap rounded-md bg-surface-2 px-1.5 py-0.5 text-[11px] font-semibold text-ink"
            style={{ left: `clamp(2.5rem, ${pct(x(big + 1), W)}, calc(100% - 2.5rem))`, top: `calc(${pct(yv(cum[big] ?? 0), H)} - 1.6rem)` }}>
            {month.slice(0, 3)} {big + 1} · <Money cents={bigC} whole />
          </span>
        )}
        {m.usualMonthCents > 0 && (
          <button type="button" onClick={() => setExplain(true)} className="absolute right-0 -translate-y-full whitespace-nowrap pb-0.5 text-[11px] text-muted underline decoration-dotted underline-offset-2" style={{ top: pct(yv(usualMonth), H) }}>
            normal month <Money cents={usualMonth} whole />
          </button>
        )}
      </div>
      <div aria-hidden className="relative mt-1 h-4 text-[11px] text-muted">
        <span className="absolute left-0">1</span>
        {n > 3 && n < monthDays - 3 && <span className="absolute -translate-x-1/2 font-semibold text-ink" style={{ left: pct(x(n), W) }}>today</span>}
        <span className="absolute right-0">{monthDays}</span>
      </div>
      <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted">
        <span className="inline-flex items-center gap-1.5"><span aria-hidden className="h-0.5 w-3.5 rounded" style={{ background: tone }} />this month, adding up</span>
        {m.usualMonthCents > 0 && (
          <button type="button" onClick={() => setExplain(true)} className="inline-flex items-center gap-1.5 text-left">
            <span aria-hidden className="w-3.5 border-t-[1.5px] border-dashed border-muted" />a normal month
            <span className="font-semibold text-brand">What&apos;s this?</span>
          </button>
        )}
      </div>
      {m.usualMonthCents > 0 && <UsualMonth m={m} open={explain} onClose={() => setExplain(false)} />}
    </section>
  );
}

const SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const shortDate = (d: ISODate) => `${SHORT[Number(d.slice(5, 7)) - 1] ?? ""} ${Number(d.slice(8, 10))}`;
const listOf = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);

/** The usual month, explained: its biggest parts against this month, and the trips and big buys left out of it. */
function UsualMonth({ m, open, onClose }: { m: ActivityMonth; open: boolean; onClose: () => void }) {
  const [all, setAll] = useState(false);
  const parts = m.usual.filter((u) => u.usualCents > 0);
  const shown = all ? parts : parts.slice(0, 5);
  return (
    <Modal open={open} onClose={onClose} title="What's a normal month?" subtitle={<>About <Money cents={m.usualMonthCents} whole /> of everyday spending</>}>
      <div className="space-y-2.5 text-sm leading-relaxed text-muted">
        <p>It&apos;s what you usually spend on day-to-day things like groceries, eating out and shopping: the middle of your last 3 months, not their average.</p>
        <p><span className="font-semibold text-ink">Not included:</span> rent, bills and subscriptions (they&apos;re about the same every month, so they live in Bills), and trips or big one-time buys (so one pricey month doesn&apos;t throw it off).</p>
        <p><span className="font-semibold text-ink">Reading the chart:</span> the dashed line is a normal month adding up day by day. If your green line is above it, you&apos;re spending faster than usual. Below it, slower.</p>
      </div>
      <h3 className="mt-5 text-xs font-bold uppercase tracking-wide text-faint">Where it usually goes · this month so far</h3>
      <ul className="mt-3 space-y-3">
        {shown.map((u) => {
          const over = u.nowCents > u.usualCents;
          return (
            <li key={u.category} className="grid grid-cols-[auto_1fr] items-center gap-x-3">
              <Glyph name={u.category} size="sm" />
              <div className="min-w-0">
                <div className="flex items-baseline justify-between gap-2 text-sm">
                  <span className="truncate font-semibold text-ink">{u.category}</span>
                  <span className="shrink-0 tabular text-muted">
                    <Money cents={u.nowCents} whole className={over ? "font-semibold text-danger" : "font-semibold text-ink"} /> of <Money cents={u.usualCents} whole />
                  </span>
                </div>
                <div aria-hidden className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface-3">
                  <div className={`h-full rounded-full ${over ? "bg-danger" : "bg-brand"}`} style={{ width: `${Math.min(100, (u.nowCents / Math.max(1, u.usualCents)) * 100)}%` }} />
                </div>
              </div>
            </li>
          );
        })}
      </ul>
      {parts.length > shown.length && (
        <button type="button" onClick={() => setAll(true)} className="mt-3 text-sm font-semibold text-brand">Show all {parts.length}</button>
      )}
      {m.lumpyCents > 0 && (
        <section className="mt-5 rounded-2xl bg-surface-2 p-4">
          <p className="flex items-center gap-2 text-sm font-bold text-ink">
            <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[#3aa0b8] text-white"><Plane size={15} aria-hidden /></span>
            Trips &amp; big buys: about <Money cents={m.lumpyCents} whole /> a month on average
          </p>
          <p className="mt-2 text-sm text-muted">
            Mostly {listOf(m.lumpyFrom)}. These come and go, so they&apos;re left out of a normal month. Planning one? Add it in Plan and we&apos;ll make room for it.
          </p>
          {m.bigOnes.length > 0 && (
            <ul className="mt-3 space-y-1 text-[13px]">
              {m.bigOnes.map((b) => (
                <li key={b.id} className="flex items-baseline justify-between gap-2">
                  <span className="min-w-0 truncate text-ink">{b.description} <span className="text-faint">· {shortDate(b.date)}</span></span>
                  <Money cents={b.amountCents} whole className="font-semibold tabular text-ink" />
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      <p className="mt-4 text-xs text-faint">Something here isn&apos;t spending, like a card payment or a move to savings? Set it to Card payment or Transfer and it drops out.</p>
    </Modal>
  );
}
