"use client";

import { useState } from "react";
import { ArrowUpDown } from "lucide-react";
import type { FlowGroup, FlowSide } from "@/lib/view/spend";
import type { FlowCardData } from "@/lib/view/flow-cards";
import { Glyph } from "./icon";
import { Money, useHideAmounts } from "./privacy";
import { formatCents } from "@/lib/money";

/** "$459", "$1.4k": short enough to sit above a bar without wrapping. */
const compact = (c: number, hide: boolean) =>
  hide ? "•••" : c >= 100_000 ? "$" + (c / 100_000).toFixed(1).replace(/\.0$/, "") + "k" : "$" + Math.round(c / 100).toLocaleString("en-US");

/** Money in vs out by month or pay period: this period at a glance (so far, or expected with plans and budgets), then tap any period for what's behind it. */
export function CashFlowCard({ data: d }: { data: FlowCardData }) {
  const hide = useHideAmounts();
  const [mode, setMode] = useState<"month" | "period">("month");
  const [view, setView] = useState<"so_far" | "expected">("so_far");
  const [sel, setSel] = useState<number | null>(null);
  const [allOut, setAllOut] = useState(false);
  const byPeriod = mode === "period" && d.periods && d.periodDetail;
  const data = byPeriod ? d.periods! : d.months;
  const details = byPeriod ? d.periodDetail! : d.monthDetail;
  if (d.months.every((b) => !b.inCents && !b.outCents)) return null;
  const idx = sel != null && sel < data.length ? sel : data.length - 1;
  // Each bar: what happened; the current one follows the toggle (so far, or with everything still coming).
  const sideOf = (i: number): FlowSide => {
    const x = details[i]!;
    return data[i]!.current && view === "expected" && x.expected ? x.expected : x.soFar;
  };
  const max = Math.max(1, ...data.map((_, i) => Math.max(sideOf(i).inCents, sideOf(i).outCents)));
  const curIdx = data.findIndex((b) => b.current);
  const cur = curIdx >= 0 ? details[curIdx]! : null;
  const b = data[idx]!;
  const side = sideOf(idx);
  const net = side.inCents - side.outCents;
  const showToggle = !!cur?.expected;
  const outs = allOut ? side.outs : side.outs.slice(0, 6);
  const maxOut = Math.max(1, ...side.outs.map((g) => g.cents));
  const maxIn = Math.max(1, ...side.ins.map((g) => g.cents));
  const pick = (i: number) => { setSel(i); setAllOut(false); };
  return (
    <section className="panel p-4 sm:p-5" aria-labelledby="flow-title">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="flow-title" className="text-base font-bold text-ink">In vs out</h2>
        {d.periods && (
          // One quiet text switch, so the card keeps a single segmented control ("So far" / "With plans & budgets").
          <button type="button" className="press tap inline-flex min-h-9 items-center gap-1 rounded-full px-2 text-[13px] font-semibold text-muted hover:text-ink"
            aria-label={`Grouped ${mode === "month" ? "by month" : "by pay period"}. Switch to ${mode === "month" ? "pay periods" : "months"}`}
            onClick={() => { setMode(mode === "month" ? "period" : "month"); setSel(null); }}>
            {mode === "month" ? "By month" : "By pay period"} <ArrowUpDown size={14} aria-hidden />
          </button>
        )}
      </div>
      {/* At a glance: the period you're in, so far or as it's expected to end. */}
      {cur && curIdx >= 0 && (
        <div className="mt-3 flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-[13px] font-medium text-muted">{data[curIdx]!.label} · {view === "expected" && cur.expected ? "expected by the end" : "so far"}</p>
            {(() => {
              const s = view === "expected" && cur.expected ? cur.expected : cur.soFar;
              const n = s.inCents - s.outCents;
              return (
                <>
                <p className="flex items-baseline gap-2 leading-tight">
                  <span className="font-display text-[28px] tabular-nums text-ink"><Money cents={n} whole sign /></span>
                  <span className="text-[13px] text-muted">{n >= 0 ? "more in than out" : "spent more than earned"}</span>
                </p>
                  {/* Ties this to the "after bills" number above: so far, pay that hasn't landed yet isn't counted. */}
                  {view !== "expected" && cur.expected && n < 0 && cur.expected.inCents > s.inCents && <p className="mt-0.5 text-[13px] text-muted">So far: <Money cents={cur.expected.inCents - s.inCents} whole /> of pay hasn&apos;t landed yet.</p>}
                </>
              );
            })()}
          </div>
          {showToggle && (
            <div role="group" aria-label="Which numbers" className="flex rounded-full bg-surface-2 p-0.5">
              <button type="button" className={pill(view === "so_far")} aria-pressed={view === "so_far"} onClick={() => setView("so_far")}>So far</button>
              <button type="button" className={pill(view === "expected")} aria-pressed={view === "expected"} onClick={() => setView("expected")}>With plans & budgets</button>
            </div>
          )}
        </div>
      )}
      <ol className="mt-4 grid h-40 items-end gap-1.5 sm:gap-3" style={{ gridTemplateColumns: `repeat(${data.length}, minmax(0, 1fr))` }} aria-label="Money in and out">
        {data.map((x, i) => {
          const s = sideOf(i);
          const n = s.inCents - s.outCents;
          const active = i === idx;
          const ahead = x.current && view === "expected" && !!details[i]!.expected;
          return (
            <li key={x.start} className="flex h-full flex-col">
              <button type="button" onClick={() => pick(i)} aria-pressed={active}
                aria-label={`${x.label}: ${hide ? "hidden" : `${formatCents(s.inCents)} in, ${formatCents(s.outCents)} out`}`}
                className={`flex h-full flex-col items-center justify-end rounded-xl px-0.5 pb-1 pt-1 transition ${active ? "bg-surface-3" : "hover:bg-surface-2"}`}>
                <span className={`mb-1 whitespace-nowrap text-[11px] font-semibold tabular sm:text-xs ${n >= 0 ? "text-in" : "text-out"}`}>{n >= 0 ? "+" : "−"}{compact(Math.abs(n), hide)}</span>
                <span className="flex w-full flex-1 items-end justify-center gap-0.5">
                  <span className={`w-1/2 max-w-4 rounded-t bg-in ${ahead ? "bar-ahead" : ""}`} style={{ height: `${(s.inCents / max) * 100}%` }} />
                  <span className={`w-1/2 max-w-4 rounded-t bg-flow-out ${ahead ? "bar-ahead" : ""}`} style={{ height: `${(s.outCents / max) * 100}%` }} />
                </span>
              </button>
              <span className={`mt-1 truncate text-center text-[11px] sm:text-xs ${active ? "font-semibold text-ink" : "text-faint"}`}>{x.label}</span>
            </li>
          );
        })}
      </ol>
      <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted" aria-label="Key">
        <li className="flex items-center gap-1.5"><span aria-hidden className="h-2.5 w-2.5 rounded-sm bg-in" />Money in</li>
        <li className="flex items-center gap-1.5"><span aria-hidden className="h-2.5 w-2.5 rounded-sm bg-flow-out" />Money out</li>
        {view === "expected" && showToggle && <li className="flex items-center gap-1.5"><span aria-hidden className="bar-ahead h-2.5 w-2.5 rounded-sm bg-flow-out" />Includes what&apos;s still coming</li>}
      </ul>
      {/* What's behind the picked period: in and out, grouped. */}
      <div className="mt-4 rounded-2xl bg-surface-2/60 p-3.5">
        <p className="flex flex-wrap items-baseline justify-between gap-2">
          <span className="font-semibold text-ink">{b.label}{b.current && <span className="font-normal text-muted"> · {view === "expected" && details[idx]!.expected ? "expected" : "so far"}</span>}</span>
          <span className={`text-lg font-bold tabular-nums ${net >= 0 ? "text-in" : "text-out"}`}><Money cents={net} whole sign /></span>
        </p>
        <FlowList title="Money in" total={side.inCents} tone="in" groups={side.ins} max={maxIn} />
        <FlowList title="Money out" total={side.outCents} tone="out" groups={outs} max={maxOut} />
        {side.outs.length > 6 && (
          <button type="button" onClick={() => setAllOut((v) => !v)} className="mt-1 inline-flex min-h-11 items-center text-[13px] font-semibold text-brand-strong">
            {allOut ? "Show fewer" : `Show all ${side.outs.length}`}
          </button>
        )}
      </div>
    </section>
  );
}

const pill = (active: boolean) => `min-h-9 tap rounded-full px-3 text-[13px] font-semibold transition ${active ? "bg-seg text-ink shadow-sm" : "text-muted hover:text-ink"}`;

function FlowList({ title, total, tone, groups, max }: { title: string; total: number; tone: "in" | "out"; groups: FlowGroup[]; max: number }) {
  return (
    <div className="mt-3">
      <p className="flex items-baseline justify-between text-[13px] font-semibold text-muted">
        <span>{title}</span>
        <Money cents={tone === "in" ? total : -total} whole tone={tone} />
      </p>
      {groups.length === 0 ? (
        <p className="mt-1 text-[13px] text-faint">Nothing yet.</p>
      ) : (
        <ul className="mt-1.5 grid gap-2">
          {groups.map((g) => (
            <li key={g.label} className="flex items-center gap-2.5">
              <Glyph name={g.kind === "income" ? "Income" : g.kind === "savings" ? "Savings" : g.kind === "budget" ? "cash" : g.label} size="sm" />
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline justify-between gap-2 text-[15px]">
                  <span className="truncate text-ink">{g.label}{g.kind === "budget" ? "" : g.count > 1 ? <span className="text-faint"> · {g.count}</span> : null}</span>
                  <span className="shrink-0 font-semibold tabular-nums text-ink"><Money cents={g.cents} whole /></span>
                </span>
                <span className="mt-1 block h-1 overflow-hidden rounded-full bg-line/50">
                  <span className={`block h-full rounded-full ${tone === "in" ? "bg-in" : "bg-flow-out"} ${g.kind === "budget" ? "bar-ahead" : ""}`} style={{ width: `${Math.max(2, (g.cents / max) * 100)}%` }} />
                </span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
