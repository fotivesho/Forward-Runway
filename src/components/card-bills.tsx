"use client";

import { useMemo, useState } from "react";
import { ChevronDown } from "lucide-react";
import { addDays, formatShort, type ISODate } from "@/lib/dates";
import type { Snapshot } from "@/lib/data/snapshot";
import { cardBills, plansOnBill, roomWithCushion } from "@/lib/view/card-room";
import { buildDashboard } from "@/lib/view/dashboard";
import { cardBillToCome } from "@/lib/view/plan-days";
import { toEngineInput } from "@/lib/data/snapshot";
import { Glyph } from "@/components/icon";
import { Money } from "./privacy";

const STRIPES = (c: string) => `repeating-linear-gradient(135deg, ${c} 0 4px, color-mix(in srgb, ${c} 35%, transparent) 4px 8px)`;

/**
 * A card's bills, one row each: the bill against the most you can pay from cash on its due date,
 * fits or over, and (tapped) how both numbers add up. One number per bill, the same one What if uses.
 */
export function CardBills({ snapshot, today, accountId, inSheet = false }: { snapshot: Snapshot; today: ISODate; accountId: string; /** In the card's own sheet: its title already names the card. */ inSheet?: boolean }) {
  const card = snapshot.accounts.find((a) => a.id === accountId);
  const data = useMemo(() => cardBills(snapshot, today, accountId), [snapshot, today, accountId]);
  // Each bill that hasn't closed, at your limits: what Day by day takes from cash on its due date.
  const atLimits = useMemo(() => {
    const out = new Map<string, number>();
    if (!data.some((r) => r.projected)) return out;
    const dash = buildDashboard(snapshot, today, 30);
    const input = toEngineInput(snapshot, today);
    const stmts = dash.forecast90.cards.find((c) => c.accountId === accountId)?.statements ?? [];
    for (const r of data) {
      const st = stmts.find((x) => x.dueDate === r.due);
      if (!r.projected || !st) continue;
      const more = cardBillToCome(input, dash.forecast90, dash, accountId, r.due);
      if (more > 0) out.set(r.due, st.balanceCents + more);
    }
    return out;
  }, [data, snapshot, today, accountId]);
  // A bill that fits: how much more a purchase on this card can be with the extra money already in checking
  // counted too, so this agrees with "Can I afford it?" on the card.
  const withCushion = useMemo(() => {
    const out = new Map<string, number>();
    if (!data.some((r) => r.maxCents >= r.billCents)) return out;
    const dash = buildDashboard(snapshot, today, 30);
    const ctx = { input: toEngineInput(snapshot, today), events: dash.planned, calendarIncomplete: dash.coverage.incomplete, nextPayday: dash.nextPayday, usualByDay: dash.usualByDay };
    for (const r of data) if (r.maxCents >= r.billCents) out.set(r.due, roomWithCushion(ctx, accountId, r));
    return out;
  }, [data, snapshot, today, accountId]);
  const [open, setOpen] = useState<string | null>(null);
  const [math, setMath] = useState<string | null>(null);
  if (!card || data.length === 0) return null;
  const payFrom = snapshot.accounts.find((a) => a.id === card.paymentAccountId)?.name ?? "checking";
  return (
    <section className="rounded-2xl border border-line bg-surface p-4" aria-label={`${card.name} bills`}>
      <div className="flex items-center gap-3">
        <Glyph name="card" size="md" />
        <div className="min-w-0">
          {!inSheet && <p className="truncate text-[15px] font-semibold text-ink">{card.name}</p>}
          <p className={inSheet ? "text-sm font-semibold text-ink" : "text-xs text-faint"}>{card.payInFull === false ? "Part paid each month" : "Paid in full"} from {payFrom}</p>
        </div>
      </div>
      <ul className="mt-1">
        {data.map((r) => {
          const fits = r.maxCents >= r.billCents;
          // Whole dollars you can count on: room rounds down, an overage rounds up (the same as "Can I afford it?").
          const gap = fits ? Math.floor((r.maxCents - r.billCents) / 100) * 100 : Math.ceil((r.billCents - r.maxCents) / 100) * 100;
          const scale = Math.max(r.billCents, r.maxCents, 1) * 1.04;
          const max = Math.max(0, Math.min(r.maxCents, r.billCents));
          const solid = Math.min(r.onCard, r.billCents);
          const on = open === r.due;
          const tone = fits ? "var(--color-brand-fill)" : "var(--color-warn-fill)";
          return (
            <li key={r.due} className="border-t border-line pt-3 mt-3 first:mt-3">
              <button type="button" aria-expanded={on} onClick={() => setOpen(on ? null : r.due)} className="block w-full text-left">
                <span className="flex items-baseline justify-between gap-2">
                  <span className="text-[13px] text-muted">
                    <b className="font-semibold text-ink">{formatShort(r.due)} bill</b>
                    {r.projected ? (r.closes ? ` · closes ${formatShort(r.closes)}` : " · not closed yet") : " · closed"}
                  </span>
                  <span className="font-num text-[22px] leading-none text-display">{r.projected ? "~" : ""}<Money cents={r.billCents} whole /></span>
                </span>
                <span className="relative mt-2.5 block h-2.5 rounded-full bg-surface-3" aria-hidden>
                  <span className="absolute inset-y-0 left-0 overflow-hidden rounded-full" style={{ width: `${(r.billCents / scale) * 100}%` }}>
                    {/* Within what cash covers: solid (on the card) then striped (still to come). Beyond it: amber. */}
                    <span className="absolute inset-y-0 left-0" style={{ width: `${(Math.min(solid, max) / r.billCents) * 100}%`, background: tone }} />
                    <span className="absolute inset-y-0" style={{ left: `${(Math.min(solid, max) / r.billCents) * 100}%`, width: `${(Math.max(0, max - solid) / r.billCents) * 100}%`, background: STRIPES(tone) }} />
                    {!fits && <span className="absolute inset-y-0" style={{ left: `${(max / r.billCents) * 100}%`, right: 0, background: STRIPES("var(--color-danger)") }} />}
                  </span>
                  {r.maxCents > 0 && <span className="absolute -bottom-1 -top-1 border-l-2 border-ink/55" style={{ left: `${(Math.min(r.maxCents, scale) / scale) * 100}%` }} />}
                </span>
                {/* The answer on its own line; how the bill adds up under it, so the two numbers never crowd. */}
                <span className={`mt-2 block text-[13px] font-semibold ${fits ? "text-brand" : "text-warn"}`}>{fits ? ((withCushion.get(r.due) ?? 0) > gap ? <>✓ Fits · room for <Money cents={gap} whole /> more from cash, <Money cents={withCushion.get(r.due)!} whole /> counting your cushion above your minimum</> : <>✓ Fits · room for <Money cents={gap} whole /> more</>) : <><Money cents={gap} whole /> more than cash covers</>}</span>
                <span className="mt-0.5 flex items-center justify-between gap-2 text-[13px] text-faint">
                  <span className="min-w-0">
                    {r.projected && r.onCard > 0 ? <><Money cents={r.onCard} whole /> on it so far{r.billCents > r.onCard ? <> + about <Money cents={r.billCents - r.onCard} whole /> still to come</> : null}</> : r.projected ? (r.parts.plansCents >= 10_000 ? <>nothing on it yet: about <Money cents={r.parts.plansCents} whole /> of your plans{plansOnBill(snapshot, today, accountId, r)[0] ? <> ({plansOnBill(snapshot, today, accountId, r)[0]}{plansOnBill(snapshot, today, accountId, r).length > 1 ? " and more" : ""})</> : null} and your usual card spending</> : <>nothing on it yet: your usual card spending</>) : <>you could pay up to <Money cents={Math.max(0, r.maxCents)} whole /></>}
                  </span>
                  <ChevronDown size={13} className={`shrink-0 transition ${on ? "rotate-180" : ""}`} aria-hidden />
                </span>
              </button>
              {on && (
                <div className="fade-up mt-2.5 space-y-1 rounded-xl bg-surface-2/70 p-3 text-[13px]">
                  {r.projected ? (
                    <>
                      <Line label={r.onCard > 0 ? "On the card now" : "On it so far"} cents={r.onCard} />
                      {/* What's still to come, in its parts: a big plan on the card is named as a plan, not hidden in "usual". */}
                      {r.parts.scheduledCents - r.onCard > 0 && <Line label="Card bills & subscriptions still to post" cents={r.parts.scheduledCents - r.onCard} sign />}
                      {r.parts.plansCents > 0 && (() => {
                        const names = plansOnBill(snapshot, today, accountId, r);
                        const said = names.length > 2 ? `${names.slice(0, 2).join(", ")} + ${names.length - 2} more` : names.join(", ");
                        // A plan with no card picked counts only the share you usually put on this card.
                        const split = snapshot.calendarEvents.some((e) => names.includes(e.title) && !e.paymentAccountId && !e.cancelled);
                        return (
                          <>
                            <Line label={`Your plans on it${said ? ` (${said})` : ""}`} cents={r.parts.plansCents} sign />
                            {split && <p className="text-[12px] leading-snug text-faint">A plan with no card picked counts only the part you usually put on this card. Pick a card on the plan to count all of it.</p>}
                          </>
                        );
                      })()}
                      <Line label={`Everyday spending at your usual pace${r.closes ? `, to ${formatShort(r.closes)}` : ""}`} cents={r.billCents - Math.max(r.onCard, r.parts.scheduledCents) - r.parts.plansCents} sign />
                      <Line label="Expected bill" cents={r.billCents} total />
                      {atLimits.has(r.due) && atLimits.get(r.due)! < r.billCents - 1_000 && (
                        <p className="pt-1.5 text-xs text-muted">
                          Keep to your daily limits and it&apos;s about <b className="font-semibold tabular text-brand"><Money cents={atLimits.get(r.due)!} whole /></b>.
                        </p>
                      )}
                    </>
                  ) : (
                    <Line label="This bill" cents={r.billCents} total />
                  )}
                  {/* How much cash can cover: there for whoever wants it, folded away. */}
                  <button type="button" onClick={() => setMath(math === r.due ? null : r.due)} aria-expanded={math === r.due} className="flex items-center gap-1 pt-2 text-xs font-semibold text-brand">
                    How {fits ? "it fits" : "much cash covers"} <ChevronDown size={12} className={`transition ${math === r.due ? "rotate-180" : ""}`} aria-hidden />
                  </button>
                  {math === r.due && (
                    <div className="fade-up space-y-1">
                      <p className="pt-1 text-xs font-semibold text-ink">Most you can pay {formatShort(r.due)} from cash</p>
                      {r.lines.map((l) => <Line key={l.label} label={l.label + (l.note ? ` · ${l.note}` : "")} cents={l.cents} sign faint />)}
                      <Line label="Most checking can cover" cents={r.maxCents} total />
                    </div>
                  )}
                  {!fits && <p className="pt-1 text-xs text-warn">The other <Money cents={gap} whole /> is more than cash can pay: move it in by {formatShort(addDays(r.due, -2))}, or spend less before it closes.</p>}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Line({ label, cents, sign = false, total = false, faint = false }: { label: string; cents: number; sign?: boolean; total?: boolean; faint?: boolean }) {
  return (
    <p className={`flex justify-between gap-3 ${total ? "mt-1 border-t border-line pt-1.5 font-semibold text-ink" : faint ? "text-xs text-muted" : "text-muted"}`}>
      <span className="min-w-0">{label}</span>
      <Money cents={cents} whole sign={sign} className={`shrink-0 tabular ${total ? "" : "text-ink"}`} />
    </p>
  );
}
