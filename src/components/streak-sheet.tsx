"use client";

import { useMemo, useState } from "react";
import { addDays, dayOfWeek, formatShort, formatWeekday, type ISODate } from "@/lib/dates";
import type { Snapshot } from "@/lib/data/snapshot";
import { daySpend, streakHistory, type DayResult } from "@/lib/view/streak";
import { Glyph, styleFor } from "./icon";
import { useCategoryStyles } from "./custom-glyph";
import { Modal } from "./modal";
import { Money } from "./privacy";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/**
 * A day of your streak, opened: what you spent it on, by category, against that morning's limit, and
 * every day further back (about six months) to tap through.
 */
export function StreakSheet({ snapshot, today, start, run, onClose }: { snapshot: Snapshot; today: ISODate; start: ISODate; run: number; onClose: () => void }) {
  const history = useMemo(() => streakHistory(snapshot, today), [snapshot, today]);
  const byDate = useMemo(() => new Map(history.results.map((r) => [r.date, r])), [history]);
  const [date, setDate] = useState<ISODate>(start);
  const day = byDate.get(date) ?? null;
  const parts = useMemo(() => daySpend(snapshot, today, date), [snapshot, today, date]);
  const { styles } = useCategoryStyles();
  const color = (c: string) => styleFor(c, styles[c])?.[1] ?? "var(--color-brand)";
  const [openCat, setOpenCat] = useState<string | null>(null);

  // Months, newest first, from the first day written down.
  const months = useMemo(() => {
    const first = history.results[0]?.date ?? addDays(today, -1);
    const out: string[] = [];
    let m = today.slice(0, 7);
    while (m >= first.slice(0, 7)) {
      out.push(m);
      const y = Number(m.slice(0, 4)), mo = Number(m.slice(5, 7));
      m = mo === 1 ? `${y - 1}-12` : `${y}-${String(mo - 1).padStart(2, "0")}`;
    }
    return out;
  }, [history, today]);

  const spent = day?.spentCents ?? parts.reduce((t, p) => t + p.cents, 0);
  const limit = day?.limitCents ?? 0;
  const scale = Math.max(limit, spent, 1);

  return (
    <Modal open onClose={onClose} icon={<Glyph name="goal" size="md" />} title="Your streak" subtitle={`${run > 0 ? `${run} day${run === 1 ? "" : "s"} under in a row · ` : ""}best ${history.best}`}>
      <div className="space-y-5">
        <section aria-live="polite" className="rounded-2xl bg-surface-2/50 p-4">
          <p className="flex items-baseline justify-between gap-2">
            <span className="text-sm font-bold text-ink">{formatWeekday(date)} {formatShort(date)}</span>
            {day && (day.under
              ? <span className={`text-xs font-bold ${day.lean ? "text-warn" : "text-brand"}`}>✓ <Money cents={Math.max(0, day.limitCents - day.spentCents)} whole /> under{day.lean ? " · on a small limit" : ""}</span>
              : <span className="text-xs font-bold text-out"><Money cents={day.spentCents - day.limitCents} whole /> over</span>)}
          </p>
          <p className="mt-1 flex items-baseline gap-1.5">
            <Money cents={spent} whole className="font-num text-[28px] leading-none text-display" />
            {day ? <span className="text-sm text-faint">of <Money cents={limit} whole /> limit</span> : <span className="text-sm text-faint">spent · no limit written down that day</span>}
          </p>
          {/* Each category's share, against that morning's limit (the line). */}
          <div className="relative mt-3 h-3 rounded-full bg-surface-3/70">
            <div className="absolute inset-y-0 left-0 flex gap-[2px] overflow-hidden rounded-full" style={{ width: `${(spent / scale) * 100}%` }}>
              {parts.map((p) => <span key={p.category} className="h-full" style={{ flexGrow: p.cents, background: color(p.category) }} />)}
            </div>
            {day && <span aria-hidden className="absolute -inset-y-1 w-[2px] rounded-full bg-ink" style={{ left: `calc(${(limit / scale) * 100}% - 1px)` }} />}
          </div>
          {parts.length === 0 ? (
            <p className="mt-3 text-sm text-muted">No everyday spending that day.</p>
          ) : (
            <ul className="mt-3 divide-y divide-line/60">
              {parts.map((p) => {
                const open = openCat === p.category;
                return (
                  <li key={p.category} className="py-2">
                    <button type="button" onClick={() => setOpenCat(open ? null : p.category)} aria-expanded={open} className="flex w-full items-center gap-2.5 text-left">
                      <Glyph name={p.category} size="xs" />
                      <span className="min-w-0 flex-1 truncate text-sm font-semibold text-ink">{p.category}</span>
                      <span className="text-xs text-faint">{p.items.length > 1 ? `${p.items.length} buys · ` : ""}{limit > 0 ? `${Math.round((p.cents / limit) * 100)}% of limit` : ""}</span>
                      <Money cents={p.cents} className="text-sm font-semibold tabular text-ink" />
                    </button>
                    {open && (
                      <ul className="mt-1.5 space-y-1 pl-8">
                        {p.items.map((it) => (
                          <li key={it.id} className="flex justify-between gap-3 text-xs text-muted"><span className="truncate">{it.description}</span><Money cents={it.cents} /></li>
                        ))}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          <p className="mt-2 text-[11px] text-faint">Only everyday spending counts. Bills, plans already set aside and excluded charges don&apos;t.</p>
        </section>

        <section aria-label="Every day">
          <p className="flex items-baseline justify-between">
            <span className="text-sm font-bold text-ink">Every day</span>
            <span className="text-xs text-faint">{history.under} of {history.of} days under</span>
          </p>
          <ol aria-hidden className="mt-2 grid max-w-sm grid-cols-7 gap-1 text-center text-[10px] font-semibold text-faint">
            {["M", "T", "W", "T", "F", "S", "S"].map((d, i) => <li key={i}>{d}</li>)}
          </ol>
          <div className="mt-1 max-w-sm space-y-4">
            {months.map((m) => {
              const y = Number(m.slice(0, 4)), mo = Number(m.slice(5, 7));
              const first = `${m}-01` as ISODate;
              const daysIn = new Date(Date.UTC(y, mo, 0)).getUTCDate();
              const lead = (dayOfWeek(first) + 6) % 7;
              const inMonth = history.results.filter((r) => r.date.startsWith(m));
              return (
                <div key={m}>
                  <p className="mb-1.5 flex justify-between text-xs"><span className="font-semibold text-muted">{MONTHS[mo - 1]}{y !== Number(today.slice(0, 4)) ? ` ${y}` : ""}</span>{inMonth.length > 0 && months.length > 1 && <span className="text-faint">{inMonth.filter((r) => r.under).length} of {inMonth.length} under</span>}</p>
                  <ol className="grid grid-cols-7 gap-1">
                    {Array.from({ length: lead }, (_, k) => <li key={`l${k}`} aria-hidden />)}
                    {Array.from({ length: daysIn }, (_, k) => {
                      const d = `${m}-${String(k + 1).padStart(2, "0")}` as ISODate;
                      const r: DayResult | undefined = byDate.get(d);
                      const on = d === date;
                      const tone = !r ? "bg-surface-2/50 text-faint" : r.under ? (r.lean ? "bg-warn/20 text-warn" : "bg-brand/15 text-brand") : "bg-out/15 text-out";
                      return (
                        <li key={d}>
                          <button type="button" disabled={d >= today} onClick={() => setDate(d)} aria-pressed={on}
                            aria-label={`${formatShort(d)}${r ? (r.under ? ": under" : ": over") : ""}`}
                            className={`flex aspect-square w-full items-center justify-center rounded-md text-[10px] font-bold transition disabled:opacity-30 ${tone} ${on ? "ring-2 ring-ink" : ""}`}>
                            {r ? (r.under ? "✓" : k + 1) : k + 1}
                          </button>
                        </li>
                      );
                    })}
                  </ol>
                </div>
              );
            })}
          </div>
          <p className="mt-3 text-[11px] text-faint">A ✓ is a day under that morning&apos;s limit (gold: under a smaller limit than usual). A number with no colour is a day with no limit written down.</p>
        </section>
      </div>
    </Modal>
  );
}
