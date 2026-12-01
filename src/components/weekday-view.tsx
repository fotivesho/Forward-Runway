"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { addDays, dayOfWeek, type ISODate } from "@/lib/dates";
import type { OneTimeTransaction } from "@/lib/engine";
import { notSpendingTxn } from "@/lib/categories";
import { isNeedTxn } from "@/lib/view/day-shape";
import { Glyph } from "@/components/icon";
import { Info } from "./info";
import { Money } from "./privacy";

const NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const ORDER = [1, 2, 3, 4, 5, 6, 0];
const GOLD = "#d6a136";

/**
 * Your week: what a typical day of each weekday comes to (the median of the last 12, so one big day
 * doesn't set it), split into needs and extras. Tap a day for what it usually goes on, and to see
 * those days in Activity.
 */
export function WeekdayView({ txns, today, base }: { txns: OneTimeTransaction[]; today: ISODate; base: string }) {
  const days = useMemo(() => {
    const counts = (t: OneTimeTransaction) => t.status === "posted" && t.direction === "out" && t.flexible !== false && !t.calendarEventId && !t.excluded && !notSpendingTxn(t);
    const from = addDays(today, -84);
    const recent = txns.filter((t) => t.date >= from && t.date < today && counts(t));
    return ORDER.map((wd) => {
      const dates: ISODate[] = [];
      for (let d = addDays(today, -1); d >= from; d = addDays(d, -1)) if (dayOfWeek(d) === wd) dates.push(d);
      const on = recent.filter((t) => dayOfWeek(t.date) === wd);
      const totals = dates.map((d) => on.filter((t) => t.date === d).reduce((a, t) => a + t.amountCents, 0)).sort((a, b) => a - b);
      const mid = totals.length ? (totals.length % 2 ? totals[(totals.length - 1) / 2]! : Math.round((totals[totals.length / 2 - 1]! + totals[totals.length / 2]!) / 2)) : 0;
      const all = on.reduce((a, t) => a + t.amountCents, 0);
      const needs = on.filter((t) => isNeedTxn(t)).reduce((a, t) => a + t.amountCents, 0);
      const byCat = new Map<string, number>();
      for (const t of on) byCat.set(t.category ?? "Other", (byCat.get(t.category ?? "Other") ?? 0) + t.amountCents);
      const top = [...byCat.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([c, v]) => ({ c, per: Math.round(v / Math.max(1, dates.length)) }));
      return { wd, typical: mid, needShare: all ? needs / all : 0, active: totals.filter((x) => x > 0).length, of: dates.length, top };
    });
  }, [txns, today]);
  const [sel, setSel] = useState<number | null>(null);
  if (days.every((d) => d.active === 0)) return null;
  const max = Math.max(...days.map((d) => d.typical), 1);
  const big = days.reduce((b, d) => (d.typical > b.typical ? d : b), days[0]!);
  const pick = sel == null ? null : days.find((d) => d.wd === sel)!;
  return (
    <section className="panel p-4 sm:p-5" aria-labelledby="week-shape">
      <div className="flex items-center justify-between gap-2">
        <h2 id="week-shape" className="flex items-center text-[15px] font-semibold text-ink">
          Your week
          <Info label="Your week">A typical day for each weekday: the middle of your last 12 of that day (so one big day doesn&apos;t set it), counting everyday spending, not bills or plans. Green is needs (groceries, gas, transit…), gold is everything else. Card purchases count on the day you made them.</Info>
        </h2>
        <span className="flex items-center gap-2.5 text-[11px] text-faint">
          <span className="flex items-center gap-1"><i className="inline-block h-2 w-2 rounded-[3px] bg-brand" />needs</span>
          <span className="flex items-center gap-1"><i className="inline-block h-2 w-2 rounded-[3px]" style={{ background: GOLD }} />extras</span>
        </span>
      </div>
      <p className="mt-1 text-xs text-muted">{NAMES[big.wd]}s are your biggest day, usually <Money cents={big.typical} whole className="font-semibold text-ink" />.</p>
      <ol className="mt-4 grid grid-cols-7 items-end gap-2" aria-label="Typical spending by weekday">
        {days.map((d) => {
          const on = sel === d.wd;
          const h = d.typical ? Math.max(8, (d.typical / max) * 100) : 3;
          return (
            <li key={d.wd}>
              <button type="button" aria-pressed={on} onClick={() => setSel(on ? null : d.wd)} className="flex w-full flex-col items-center">
                <span className={`mb-1 text-[10px] tabular ${on ? "font-semibold text-ink" : "text-muted"}`}>{d.typical ? `$${Math.round(d.typical / 100)}` : "–"}</span>
                <span className="flex h-24 w-full items-end justify-center">
                  <span className={`flex w-full max-w-[22px] flex-col-reverse overflow-hidden rounded-full transition ${on ? "opacity-100 ring-2 ring-ink/30 ring-offset-2 ring-offset-surface" : "opacity-80"}`} style={{ height: `${h}%`, background: "var(--color-surface-3)" }}>
                    <span className="block w-full bg-brand" style={{ height: `${d.needShare * 100}%` }} />
                    <span className="block w-full" style={{ height: `${(1 - d.needShare) * 100}%`, background: GOLD }} />
                  </span>
                </span>
                <span className={`mt-1.5 text-[11px] ${on ? "font-semibold text-ink" : "text-faint"}`}>{NAMES[d.wd]!.slice(0, 3)}</span>
              </button>
            </li>
          );
        })}
      </ol>
      {pick ? (
        <div className="fade-up mt-3 rounded-2xl bg-surface-2/60 p-3.5">
          <p className="flex items-baseline justify-between gap-2 text-sm">
            <span className="font-semibold text-ink">Typical {NAMES[pick.wd]}</span>
            <Money cents={pick.typical} whole className="font-num text-lg text-display" />
          </p>
          <p className="text-xs text-faint">You spent something on {pick.active} of your last {pick.of} {NAMES[pick.wd]}s.</p>
          {pick.top.length > 0 && (
            <ul className="mt-2 space-y-1">
              {pick.top.map((t) => (
                <li key={t.c} className="flex items-center justify-between gap-2 text-[13px]">
                  <span className="flex items-center gap-2 text-muted"><Glyph name={t.c} size="xs" />{t.c}</span>
                  <span className="text-xs text-faint">about <Money cents={t.per} whole className="text-ink" /> a {NAMES[pick.wd]}</span>
                </li>
              ))}
            </ul>
          )}
          <Link href={`${base}/spend/transactions?day=${pick.wd}`} className="mt-2.5 inline-flex items-center gap-1 text-xs font-semibold text-brand">
            See {NAMES[pick.wd]}s in Activity <ChevronRight size={13} aria-hidden />
          </Link>
        </div>
      ) : (
        <p className="mt-3 text-center text-[11px] text-faint">Tap a day to see what it usually goes on.</p>
      )}
    </section>
  );
}
