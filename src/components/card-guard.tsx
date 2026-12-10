"use client";

import { useMemo, useState } from "react";
import { ChevronDown } from "lucide-react";
import { formatShort, type ISODate } from "@/lib/dates";
import type { Snapshot } from "@/lib/data/snapshot";
import { cardBills, cardGuard } from "@/lib/view/card-room";
import { Glyph } from "./icon";
import { Money } from "./privacy";
import { StatusPill } from "./ui";

const STRIPES = (c: string) => `repeating-linear-gradient(135deg, ${c} 0 4px, color-mix(in srgb, ${c} 35%, transparent) 4px 8px)`;

/**
 * The spending guardrail: what you buy on a card now is paid next month, so the question is whether that
 * bill stays within what your paychecks can pay without savings. One bar per card: on it so far, still
 * coming at your usual pace (and plans), against the most you can pay.
 */
export function CardGuards({ snapshot, today }: { snapshot: Snapshot; today: ISODate; base?: string }) {
  const [open, setOpen] = useState<string | null>(null);
  const guards = useMemo(
    () =>
      snapshot.accounts
        .filter((a) => a.kind === "credit_card" && !a.archived)
        .map((a) => ({ card: a, g: cardGuard(cardBills(snapshot, today, a.id), today) }))
        .filter((x): x is { card: typeof x.card; g: NonNullable<typeof x.g> } => !!x.g && x.g.billCents > 0)
        .slice(0, 2),
    [snapshot, today],
  );
  if (guards.length === 0) return null;
  return (
    <section aria-labelledby="card-guard-title" className="card p-4 sm:p-5">
      <div className="flex items-center justify-between gap-2">
        <h2 id="card-guard-title" className="text-sm font-bold text-muted">Next card bill</h2>
      </div>
      <ul className="mt-1 divide-y divide-line">
        {guards.map(({ card, g }) => {
          const fits = g.gapCents >= 0;
          const tight = fits && g.gapCents < g.maxCents * 0.05;
          const tone = !fits ? "var(--color-danger)" : tight ? "var(--color-warn)" : "var(--color-brand)";
          const scale = Math.max(g.billCents, g.maxCents, 1) * 1.04;
          const pct = (c: number) => `${(Math.max(0, c) / scale) * 100}%`;
          return (
            <li key={card.id} className="py-3.5 first:pt-3 last:pb-0">
              <div className="flex items-center gap-3">
                <Glyph name="card" size="md" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[15px] font-semibold text-ink">{card.name}</p>
                  <p className="text-xs text-faint">
                    Due {formatShort(g.due)}
                    {g.closes ? ` · what you buy until ${formatShort(g.closes)} goes on it` : ""}
                  </p>
                </div>
                <StatusPill tone={!fits ? "bad" : tight ? "warn" : "good"}>{!fits ? "Over" : tight ? "Tight" : "On track"}</StatusPill>
              </div>

              <p className="mt-3 flex items-baseline gap-1.5">
                <span className="font-num text-[28px] leading-none text-display">~<Money cents={g.billCents} whole /></span>
                <span className="text-sm text-faint">of <Money cents={Math.max(0, g.maxCents)} whole /> you can pay</span>
              </p>

              <div className="relative mt-3 h-3 rounded-full bg-surface-3" role="img" aria-label={`On the card ${Math.round(g.onCardCents / 100)} dollars, about ${Math.round(g.comingCents / 100)} more coming, most you can pay ${Math.round(g.maxCents / 100)} dollars.`}>
                <span className="absolute inset-y-0 left-0 rounded-l-full" style={{ width: pct(g.onCardCents), background: tone }} />
                <span className="absolute inset-y-0" style={{ left: pct(g.onCardCents), width: pct(g.comingCents), background: STRIPES(tone) }} />
                {g.maxCents > 0 && (
                  <span className="absolute -bottom-1.5 -top-1.5 w-0.5 rounded-full bg-ink/70" style={{ left: `calc(${pct(Math.min(g.maxCents, scale))} - 1px)` }} />
                )}
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
                <span className="flex items-center gap-1.5"><i className="h-2 w-2 rounded-full" style={{ background: tone }} /><Money cents={g.onCardCents} whole /> on it</span>
                <span className="flex items-center gap-1.5"><i className="h-2 w-2 rounded-full" style={{ background: STRIPES(tone) }} /><span>~<Money cents={g.comingCents} whole /> still coming</span></span>
                <span className="flex items-center gap-1.5"><i className="h-2.5 w-0.5 rounded-full bg-ink/70" />most without savings</span>
              </div>

              <p className={`mt-3 rounded-xl px-3 py-2 text-[13px] leading-snug ${fits ? "bg-brand/[0.07] text-muted" : "bg-danger/[0.08] text-muted"}`}>
                {fits ? (
                  <>
                    <b className="text-ink">✓ <Money cents={g.gapCents} whole /> to spare</b> at your usual pace. Your paychecks pay it in full on {formatShort(g.due)}, without savings.
                  </>
                ) : (
                  <>
                    <b className="text-ink">⚠ <Money cents={-g.gapCents} whole /> more than your paychecks can pay</b> on {formatShort(g.due)}.{" "}
                    {g.perDayCents != null && g.daysLeft != null ? (
                      <>Spend about <b className="text-ink"><Money cents={g.perDayCents} whole /> a day less</b> on it until {formatShort(g.closes!)} to keep savings out of it.</>
                    ) : (
                      <>Spending less on it keeps savings out of it.</>
                    )}
                  </>
                )}
              </p>
              <button type="button" aria-expanded={open === card.id} onClick={() => setOpen(open === card.id ? null : card.id)} className="mt-2 flex items-center gap-1 text-xs font-semibold text-brand">
                How it adds up <ChevronDown size={13} className={`transition ${open === card.id ? "rotate-180" : ""}`} aria-hidden />
              </button>
              {open === card.id && (
                <div className="fade-up mt-2 grid gap-3 sm:grid-cols-2">
                  <Sums title={`The bill on ${formatShort(g.due)}`} lines={g.billLines} total={{ label: "Expected bill", cents: g.billCents }} />
                  <Sums title={`Most you can pay on ${formatShort(g.due)}`} lines={g.maxLines} total={{ label: "Max without savings", cents: g.maxCents }}>
                    {g.savingsInCents > 0 && (
                      <p className="pt-1 text-[11px] text-faint">Not counted: <Money cents={g.savingsInCents} whole /> you&apos;ve planned to move in from savings before then.</p>
                    )}
                  </Sums>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Sums({ title, lines, total, children }: { title: string; lines: Array<{ label: string; cents: number }>; total: { label: string; cents: number }; children?: React.ReactNode }) {
  return (
    <div className="space-y-1 rounded-xl bg-surface-2/70 p-3 text-[13px]">
      <p className="pb-1 text-xs font-semibold text-ink">{title}</p>
      {lines.map((l) => (
        <p key={l.label} className="flex justify-between gap-3 text-muted">
          <span className="min-w-0">{l.label}</span>
          <Money cents={l.cents} whole sign={l.cents < 0} className="shrink-0 tabular text-ink" />
        </p>
      ))}
      <p className="mt-1 flex justify-between gap-3 border-t border-line pt-1.5 font-semibold text-ink">
        <span>{total.label}</span>
        <Money cents={total.cents} whole className="shrink-0 tabular" />
      </p>
      {children}
    </div>
  );
}
