"use client";

import { useState } from "react";
import type { AskWhatIf } from "@/lib/ai/ask-whatif";
import { formatShort } from "@/lib/dates";

const usd = (c: number) => (c < 0 ? "−$" : "$") + Math.abs(Math.round(c / 100)).toLocaleString("en-US");
const W = 320;
const H = 132;
const PAD = { l: 6, r: 6, t: 14, b: 18 };

const TONE: Record<AskWhatIf["verdict"], { label: string; cls: string }> = {
  yes: { label: "Fits", cls: "bg-brand/15 text-brand" },
  tight: { label: "Tight", cls: "bg-warn/15 text-warn" },
  no: { label: "Doesn't fit", cls: "bg-danger/15 text-danger" },
  info: { label: "What if", cls: "bg-info/15 text-info" },
};

/**
 * A what-if Ask ran, drawn: your cash as things stand (grey, dashed) and with the change (green), your
 * minimum, and the lowest point with the change. Drag across it to read any day.
 */
export function AskWhatIfChart({ w }: { w: AskWhatIf }) {
  const { dates, now, then, floorCents, mark, low } = w.chart;
  const [at, setAt] = useState<number | null>(null);
  const n = dates.length;
  const all = [...now, ...then, floorCents];
  const min = Math.min(...all);
  const max = Math.max(...all);
  const span = Math.max(1, max - min);
  const x = (i: number) => PAD.l + (i / Math.max(1, n - 1)) * (W - PAD.l - PAD.r);
  const y = (c: number) => PAD.t + (1 - (c - min) / span) * (H - PAD.t - PAD.b);
  const path = (line: number[]) => line.map((c, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(c).toFixed(1)}`).join("");
  const lowAt = Math.max(0, dates.indexOf(low.then.date));
  const markAt = Math.max(0, dates.indexOf(mark));
  const pick = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    setAt(Math.max(0, Math.min(n - 1, Math.round(((px - PAD.l) / (W - PAD.l - PAD.r)) * (n - 1)))));
  };
  const tone = w.kind === "late" && w.verdict === "yes" ? { ...TONE.yes, label: "Covered" } : TONE[w.verdict];
  const i = at ?? lowAt;
  // The low point's label stays inside the chart.
  const labelX = Math.max(PAD.l + 34, Math.min(W - PAD.r - 34, x(lowAt)));
  const labelBelow = y(then[lowAt]!) < PAD.t + 16;
  return (
    <figure className="w-full max-w-[92%] rounded-2xl rounded-bl-md border border-line bg-surface p-3">
      <figcaption className="flex items-start justify-between gap-2">
        <span className="text-[13px] font-semibold leading-snug text-ink">{w.title}</span>
        <span className={`shrink-0 rounded-full px-2 py-0.5 text-[12px] font-semibold ${tone.cls}`}>{tone.label}</span>
      </figcaption>
      <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[12px] text-muted tabular-nums" aria-live="polite">
        <span className="text-faint">{formatShort(dates[i]!)}{at == null ? " · lowest" : ""}</span>
        <span className="inline-flex items-center gap-1"><svg width="14" height="6" aria-hidden><line x1="0" y1="3" x2="14" y2="3" stroke="var(--color-faint)" strokeWidth="2" strokeDasharray="3 3" /></svg>{w.labels.now} <b className="font-semibold text-ink">{usd(now[i]!)}</b></span>
        <span className="inline-flex items-center gap-1"><svg width="14" height="6" aria-hidden><line x1="0" y1="3" x2="14" y2="3" stroke="var(--color-brand-fill)" strokeWidth="2" /></svg>{w.labels.then} <b className="font-semibold text-ink">{usd(then[i]!)}</b></span>
      </p>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="mt-1 block w-full touch-none select-none"
        role="img"
        aria-label={`${w.labels.now} and ${w.labels.then}: cash over the next ${n} days. Lowest with the change ${usd(low.then.cents)} on ${formatShort(low.then.date)}; as things stand ${usd(low.now.cents)}. Minimum ${usd(floorCents)}.`}
        onPointerDown={pick}
        onPointerMove={(e) => (e.pointerType === "mouse" || e.buttons ? pick(e) : undefined)}
        onPointerLeave={() => setAt(null)}
      >
        {/* Your minimum. */}
        <line x1={PAD.l} x2={W - PAD.r} y1={y(floorCents)} y2={y(floorCents)} stroke="var(--color-warn-fill)" strokeWidth="1" strokeDasharray="2 4" opacity="0.7" />
        <text x={W - PAD.r} y={y(floorCents) - 3} textAnchor="end" fontSize="9" fill="var(--color-faint)">minimum {usd(floorCents)}</text>
        {/* The day it happens. */}
        <line x1={x(markAt)} x2={x(markAt)} y1={PAD.t} y2={H - PAD.b} stroke="var(--color-line)" strokeWidth="1" />
        <path d={path(now)} fill="none" stroke="var(--color-faint)" strokeWidth="2" strokeDasharray="4 4" strokeLinejoin="round" strokeLinecap="round" />
        <path d={path(then)} fill="none" stroke="var(--color-brand-fill)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
        {/* The lowest point with the change. */}
        <circle cx={x(lowAt)} cy={y(then[lowAt]!)} r="4.5" fill="var(--color-brand-fill)" stroke="var(--color-surface)" strokeWidth="2" />
        {at == null && <text x={labelX} y={y(then[lowAt]!) + (labelBelow ? 16 : -9)} textAnchor="middle" fontSize="10" fontWeight="600" fill="var(--color-ink)">{usd(low.then.cents)}</text>}
        {at != null && (
          <>
            <line x1={x(at)} x2={x(at)} y1={PAD.t} y2={H - PAD.b} stroke="var(--color-muted)" strokeWidth="1" />
            <circle cx={x(at)} cy={y(now[at]!)} r="3.5" fill="var(--color-faint)" stroke="var(--color-surface)" strokeWidth="2" />
            <circle cx={x(at)} cy={y(then[at]!)} r="3.5" fill="var(--color-brand-fill)" stroke="var(--color-surface)" strokeWidth="2" />
          </>
        )}
        <text x={PAD.l} y={H - 4} fontSize="9" fill="var(--color-faint)">{formatShort(dates[0]!)}</text>
        <text x={x(markAt)} y={H - 4} textAnchor={markAt < n * 0.15 ? "start" : markAt > n * 0.85 ? "end" : "middle"} fontSize="9" fill="var(--color-muted)">{markAt > n * 0.12 && markAt < n * 0.86 ? formatShort(mark) : ""}</text>
        <text x={W - PAD.r} y={H - 4} textAnchor="end" fontSize="9" fill="var(--color-faint)">{formatShort(dates[n - 1]!)}</text>
      </svg>
    </figure>
  );
}
