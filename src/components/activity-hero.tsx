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
  return (
    <section className="mb-4 rounded-[24px] bg-[#12271a] px-4 pb-3 pt-3.5 text-[#f6f1e4] sm:px-5" aria-label={`Spending in ${month}`}>
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-[13px] text-[#b4bcaa]">Everyday spending in {month}</p>
        {m.usualMonthCents > 0 && (
          <p className={`text-[13px] font-bold ${ahead ? "text-[#ff8a7a]" : "text-[#7fd39a]"}`}>
            <Money cents={Math.abs(m.vsUsualCents)} whole /> {ahead ? "ahead of" : "under"} usual
          </p>
        )}
      </div>
      <p className="mt-0.5 font-display text-[34px] leading-none"><Money cents={m.spentCents} whole /></p>

      <div className="relative mt-4 h-[120px]">
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible" role="img"
          aria-label={`Spending adds up to ${Math.round(m.spentCents / 100)} dollars by day ${n}${m.usualMonthCents > 0 ? `, against about ${Math.round((m.usualDayCents * n) / 100)} dollars in a usual month by now` : ""}.`}>
          {[0.25, 0.5, 0.75].map((f) => <line key={f} x1="0" x2={W} y1={H * f} y2={H * f} stroke="#2b4a36" strokeWidth="1" vectorEffect="non-scaling-stroke" />)}
          <path d={area} fill="#7fd39a" fillOpacity="0.14" />
          {m.usualMonthCents > 0 && (
            <line x1="0" y1={H} x2={W} y2={yv(usualMonth)} stroke="#b4bcaa" strokeWidth="1.5" strokeDasharray="5 4" vectorEffect="non-scaling-stroke" />
          )}
          <path d={line} fill="none" stroke="#7fd39a" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
          <line x1={x(n)} x2={x(n)} y1="0" y2={H} stroke="#b4bcaa" strokeOpacity="0.35" strokeWidth="1" vectorEffect="non-scaling-stroke" />
        </svg>
        <span aria-hidden className="absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#7fd39a] ring-2 ring-[#12271a]" style={{ left: pct(x(n), W), top: pct(yv(cum[n - 1] ?? 0), H) }} />
        {showBig && (
          <span className="absolute -translate-x-1/2 whitespace-nowrap rounded-md bg-[#1d3a28] px-1.5 py-0.5 text-[10.5px] font-semibold text-[#d9dccf]"
            style={{ left: `clamp(2.5rem, ${pct(x(big + 1), W)}, calc(100% - 2.5rem))`, top: `calc(${pct(yv(cum[big] ?? 0), H)} - 1.6rem)` }}>
            {month.slice(0, 3)} {big + 1} · <Money cents={bigC} whole />
          </span>
        )}
        {m.usualMonthCents > 0 && (
          <button type="button" onClick={() => setExplain(true)} className="absolute right-0 -translate-y-full whitespace-nowrap pb-0.5 text-[10.5px] text-[#b4bcaa] underline decoration-dotted underline-offset-2" style={{ top: pct(yv(usualMonth), H) }}>
            usual month <Money cents={usualMonth} whole />
          </button>
        )}
      </div>
      <div aria-hidden className="relative mt-1 h-4 text-[10.5px] text-[#b4bcaa]">
        <span className="absolute left-0">1</span>
        {n > 3 && n < monthDays - 3 && <span className="absolute -translate-x-1/2 font-semibold text-[#d9dccf]" style={{ left: pct(x(n), W) }}>today</span>}
        <span className="absolute right-0">{monthDays}</span>
      </div>
      <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-[#b4bcaa]">
        <span className="inline-flex items-center gap-1.5"><span aria-hidden className="h-0.5 w-3.5 rounded bg-[#7fd39a]" />this month, adding up</span>
        {m.usualMonthCents > 0 && (
          <button type="button" onClick={() => setExplain(true)} className="inline-flex items-center gap-1.5 text-left">
            <span aria-hidden className="w-3.5 border-t-[1.5px] border-dashed border-[#b4bcaa]" />a usual month
            <span className="font-semibold text-[#7fd39a]">What&apos;s usual?</span>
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
    <Modal open={open} onClose={onClose} title={<>Your usual month: <Money cents={m.usualMonthCents} whole /></>} subtitle="What the dashed line is made of">
      <p className="text-sm text-muted">
        Everyday spending only: rent, bills, loans and subscriptions are on Autopilot. For each category, a typical month from your last 3, added up, so one big trip or buy doesn&apos;t move it.
      </p>
      <ul className="mt-4 space-y-3">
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
            Trips &amp; big buys: about <Money cents={m.lumpyCents} whole /> a month
          </p>
          <p className="mt-2 text-sm text-muted">
            On top of usual, mostly {listOf(m.lumpyFrom)}. They come and go, so they&apos;re left out of the line. Add the next one on Plan and you&apos;ll see it coming.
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
