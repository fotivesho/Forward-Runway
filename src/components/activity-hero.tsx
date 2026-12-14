"use client";

import { useState } from "react";
import type { ActivityMonth } from "@/lib/view/activity";
import type { ISODate } from "@/lib/dates";
import { Money } from "./privacy";
import { Glyph } from "./icon";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/**
 * Activity's top card: this month's spending adding up day by day (the solid line), against where a
 * usual month would be by each day (the dashed line, carried to month end). Above the dashed line is
 * ahead of usual; below is under. The biggest day is marked.
 */
export function ActivityHero({ m, today }: { m: ActivityMonth; today: ISODate }) {
  const mi = Number(today.slice(5, 7)) - 1;
  const month = MONTHS[mi] ?? "";
  const y = Number(today.slice(0, 4));
  const monthDays = new Date(Date.UTC(y, mi + 1, 0)).getUTCDate();
  const n = m.days.length;
  const cum: number[] = [];
  m.days.reduce((t, c, i) => (cum[i] = t + c), 0);
  const usualMonth = m.usualDayCents * monthDays;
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
  const ahead = m.usualDayCents > 0 && m.vsUsualCents < 0;
  return (
    <section className="mb-4 rounded-[24px] bg-[#12271a] px-4 pb-3 pt-3.5 text-[#f6f1e4] sm:px-5" aria-label={`Spending in ${month}`}>
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-[13px] text-[#b4bcaa]">Spent in {month} so far</p>
        {m.usualDayCents > 0 && (
          <p className={`text-[13px] font-bold ${ahead ? "text-[#ff8a7a]" : "text-[#7fd39a]"}`}>
            <Money cents={Math.abs(m.vsUsualCents)} whole /> {ahead ? "ahead of" : "under"} usual
          </p>
        )}
      </div>
      <p className="mt-0.5 font-display text-[34px] leading-none"><Money cents={m.spentCents} whole /></p>

      <div className="relative mt-4 h-[120px]">
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible" role="img"
          aria-label={`Spending adds up to ${Math.round(m.spentCents / 100)} dollars by day ${n}${m.usualDayCents > 0 ? `, against about ${Math.round((m.usualDayCents * n) / 100)} dollars in a usual month by now` : ""}.`}>
          {[0.25, 0.5, 0.75].map((f) => <line key={f} x1="0" x2={W} y1={H * f} y2={H * f} stroke="#2b4a36" strokeWidth="1" vectorEffect="non-scaling-stroke" />)}
          <path d={area} fill="#7fd39a" fillOpacity="0.14" />
          {m.usualDayCents > 0 && (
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
        {m.usualDayCents > 0 && (
          <span className="absolute right-0 -translate-y-full whitespace-nowrap pb-0.5 text-[10.5px] text-[#b4bcaa]" style={{ top: pct(yv(usualMonth), H) }}>
            usual month <Money cents={usualMonth} whole />
          </span>
        )}
      </div>
      <div aria-hidden className="relative mt-1 h-4 text-[10.5px] text-[#b4bcaa]">
        <span className="absolute left-0">1</span>
        {n > 3 && n < monthDays - 3 && <span className="absolute -translate-x-1/2 font-semibold text-[#d9dccf]" style={{ left: pct(x(n), W) }}>today</span>}
        <span className="absolute right-0">{monthDays}</span>
      </div>
      <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-[#b4bcaa]">
        <span className="inline-flex items-center gap-1.5"><span aria-hidden className="h-0.5 w-3.5 rounded bg-[#7fd39a]" />this month, adding up</span>
        {m.usualDayCents > 0 && <span className="inline-flex items-center gap-1.5"><span aria-hidden className="w-3.5 border-t-[1.5px] border-dashed border-[#b4bcaa]" />a usual month, <Money cents={m.usualDayCents} whole /> a day</span>}
      </div>
      {m.usualDayCents > 0 && <UsualMonth m={m} usualMonth={usualMonth} />}
    </section>
  );
}

const SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const shortDate = (d: ISODate) => `${SHORT[Number(d.slice(5, 7)) - 1] ?? ""} ${Number(d.slice(8, 10))}`;

/** What makes up the usual month: the categories behind the dashed line, and the biggest buys in it. */
function UsualMonth({ m, usualMonth }: { m: ActivityMonth; usualMonth: number }) {
  const [all, setAll] = useState(false);
  const top = m.usual.filter((u) => u.usualCents > 0).slice(0, all ? undefined : 6);
  const rest = m.usual.slice(top.length).reduce((t, u) => t + u.usualCents, 0);
  const scale = Math.max(1, ...top.map((u) => Math.max(u.usualCents, u.nowCents)));
  return (
    <details className="group mt-3 border-t border-[#2b4a36] pt-2.5">
      <summary className="flex cursor-pointer list-none items-center justify-between text-[13px] font-semibold text-[#d9dccf] [&::-webkit-details-marker]:hidden">
        What makes up a usual month
        <span aria-hidden className="text-[#b4bcaa] transition group-open:rotate-180">⌄</span>
      </summary>
      <p className="mt-1.5 text-[11.5px] leading-snug text-[#b4bcaa]">
        Your last 3 months of spending, averaged to <Money cents={usualMonth} whole /> a month. Trips and one-offs you&apos;ve confirmed are left out.
      </p>
      <ul className="mt-2.5 space-y-2">
        {top.map((u) => (
          <li key={u.category} className="grid grid-cols-[auto_1fr_auto] items-center gap-x-2.5">
            <Glyph name={u.category} size="xs" />
            <div className="min-w-0">
              <p className="truncate text-[13px]">{u.category}</p>
              <div aria-hidden className="mt-1 h-1.5 overflow-hidden rounded-full bg-[#173022]">
                <div className="h-full rounded-full bg-[#b4bcaa]/60" style={{ width: `${(u.usualCents / scale) * 100}%` }} />
              </div>
              <div aria-hidden className="mt-0.5 h-1.5 overflow-hidden rounded-full bg-[#173022]">
                <div className={`h-full rounded-full ${u.nowCents > u.usualCents ? "bg-[#ff8a7a]" : "bg-[#7fd39a]"}`} style={{ width: `${(u.nowCents / scale) * 100}%` }} />
              </div>
            </div>
            <p className="text-right text-[12px] leading-tight">
              <span className="font-semibold"><Money cents={u.usualCents} whole /></span><span className="text-[#b4bcaa]"> usual</span>
              <br /><span className="text-[#b4bcaa]"><Money cents={u.nowCents} whole /> so far</span>
            </p>
          </li>
        ))}
      </ul>
      {rest > 0 && (
        <button type="button" onClick={() => setAll(true)} className="mt-2 text-[11.5px] text-[#b4bcaa]">
          Everything else: <Money cents={rest} whole /> a month <span className="font-semibold text-[#7fd39a]">Show all</span>
        </button>
      )}
      {m.bigOnes.length > 0 && (
        <>
          <p className="mt-3 text-[12px] font-semibold text-[#d9dccf]">Biggest buys in those months</p>
          <ul className="mt-1 space-y-1">
            {m.bigOnes.map((b) => (
              <li key={b.id} className="flex items-baseline justify-between gap-2 text-[12.5px]">
                <span className="min-w-0 truncate">{b.description} <span className="text-[#b4bcaa]">· {shortDate(b.date)} · {b.category}</span></span>
                <Money cents={b.amountCents} whole className="font-semibold" />
              </li>
            ))}
          </ul>
        </>
      )}
      <p className="mt-3 text-[11.5px] leading-snug text-[#b4bcaa]">
        Looks too high? Anything that isn&apos;t really spending (paying off a card, moving money to savings) should be set to Card payment or Transfer, and a trip can be marked as a one-off. Either way it drops out of usual.
      </p>
    </details>
  );
}
