/**
 * One category over time, as its pop-up shows it: a bar per month (or pay period), the average of the
 * finished ones, how this one compares, and the trend (the last three finished against the three before).
 *
 * Pure. The iPhone app ports this line for line (ios/RunwayKit CategoryHistory.swift), checked against
 * fixtures from src/lib/engine/ios-golden.test.ts.
 */
import { diffDays } from "../dates";
import type { Cents } from "../money";
import type { SpendingReport } from "./budget";

export interface CategoryHistory {
  /** The periods to draw: from the first with spending (at least the last three). */
  bars: Array<{ month: string; label: string; cents: Cents; current: boolean }>;
  /** Average of finished periods since the first with spending (0 when none). */
  avgCents: Cents;
  /** The latest period so far. */
  nowCents: Cents;
  /** This period against the average, or against your usual pace while it's still going. */
  vs: { text: string; tone: "warn" | "brand" | "muted" } | null;
  /** Percent change, recent three against the three before (null with too little history). */
  trend: number | null;
  /** "Steady", "24%", "3×". */
  trendText: string | null;
  trendTone: "warn" | "brand" | "muted";
  /** Which periods the trend compares, "Sep–Nov vs Jun–Aug". */
  trendLabel: string;
  /** The tallest bar (or the average when higher), for scaling. */
  maxCents: Cents;
}

/** Average of the periods from the first with spending in `c`. */
export function avgSince(periods: SpendingReport, c: string): number {
  const first = periods.findIndex((m) => (m.categories[c] ?? 0) > 0);
  if (first < 0) return 0;
  const list = periods.slice(first);
  return Math.round(list.reduce((t, m) => t + (m.categories[c] ?? 0), 0) / list.length);
}

const usd = (c: number) => `$${Math.round(Math.abs(c) / 100).toLocaleString("en-US")}`;

/** This period against the average. `frac`: how far into the period (under 1 while it's still going). */
export function vsAverage(now: number, avg: number, frac = 1): CategoryHistory["vs"] {
  if (avg <= 0) return now > 0 ? { text: "new", tone: "muted" } : null;
  if (frac < 1 && now < avg * 0.9) {
    // Still going: compare with where you usually are by now. Too early to say in the first days.
    if (frac < 0.2) return null;
    const p = Math.round((now / (avg * frac) - 1) * 100);
    if (Math.abs(p) < 10) return { text: "on pace", tone: "muted" };
    const d = Math.round(now - avg * frac);
    return { text: `${d > 0 ? "+" : "−"}${usd(d)} vs pace`, tone: p > 0 ? "warn" : "brand" };
  }
  const pct = Math.round((now / avg - 1) * 100);
  if (Math.abs(pct) < 5) return { text: "≈ avg", tone: "muted" };
  // Dollars, not percent: what it means for your month.
  return { text: `${now > avg ? "+" : "−"}${usd(now - avg)} vs avg`, tone: pct > 0 ? "warn" : "brand" };
}

export function categoryHistory(data: SpendingReport, cat: string, frac = 1, by: "month" | "period" = "month"): CategoryHistory {
  const full = data.filter((m) => !m.current);
  const avg = avgSince(full, cat);
  const vals = data.map((m) => m.categories[cat] ?? 0);
  const first = vals.findIndex((v) => v > 0);
  const shown = first < 0 ? data : data.slice(Math.min(first, Math.max(0, data.length - 3)));
  const now = data[data.length - 1]!;
  const nowCents = now.categories[cat] ?? 0;
  // Trend: the last three finished periods against the three before.
  const doneP = full.slice(Math.max(0, first));
  const done = doneP.map((m) => m.categories[cat] ?? 0);
  const recent = done.slice(-3);
  const before = done.slice(-6, -3);
  const nameOf = (m: SpendingReport[number]) => (by === "month" ? m.label : `${Number(m.month.slice(5, 7))}/${Number(m.month.slice(8))}`);
  const spanOf = (ps: SpendingReport) => (ps.length ? (ps.length === 1 ? nameOf(ps[0]!) : `${nameOf(ps[0]!)}–${nameOf(ps[ps.length - 1]!)}`) : "");
  const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
  const trend = recent.length >= 2 && before.length >= 2 && mean(before) > 0 ? Math.round(((mean(recent) - mean(before)) / mean(before)) * 100) : null;
  const steady = trend == null || Math.abs(trend) < 10;
  return {
    bars: shown.map((m) => ({ month: m.month, label: nameOf(m), cents: m.categories[cat] ?? 0, current: m.current })),
    avgCents: avg,
    nowCents,
    vs: vsAverage(nowCents, avg, now.current ? frac : 1),
    trend,
    trendText: trend == null ? null : Math.abs(trend) < 10 ? "Steady" : trend >= 200 ? `${Math.round(trend / 100 + 1)}×` : `${Math.abs(trend)}%`,
    trendTone: steady ? "muted" : trend! > 0 ? "warn" : "brand",
    trendLabel: `${spanOf(doneP.slice(-3))} vs ${spanOf(doneP.slice(-6, -3))}`,
    maxCents: Math.max(1, avg, ...shown.map((m) => m.categories[cat] ?? 0)),
  };
}

export interface CategoryRow {
  c: string;
  /** Average of the finished periods, from the first with spending. */
  avg: Cents;
  /** In the target period. */
  now: Cents;
  /** Across all the periods shown. */
  total: Cents;
}

/**
 * The Categories list on Reports and Trends: every category in the periods shown, with its amount in
 * the target period (the picked one or the latest) against its average, biggest first.
 */
export function categoryRows(data: SpendingReport, target: SpendingReport[number], inGroup: (c: string) => boolean = () => true): CategoryRow[] {
  const full = data.filter((m) => !m.current);
  const names = new Set<string>();
  for (const m of data) for (const c of Object.keys(m.categories)) if (inGroup(c)) names.add(c);
  return [...names]
    .map((c) => ({ c, avg: avgSince(full, c), now: target.categories[c] ?? 0, total: data.reduce((t, m) => t + (m.categories[c] ?? 0), 0) }))
    .sort((a, b) => b.now - a.now || b.total - a.total || (a.c < b.c ? -1 : a.c > b.c ? 1 : 0));
}

/** How far into a period `today` is: 1 once it's over (or for a past one). */
export function periodFrac(p: { month: string; end: string; current: boolean } | undefined, today?: string): number {
  if (!p?.current || !today) return 1;
  return Math.min(1, (diffDays(p.month, today) + 1) / (diffDays(p.month, p.end) + 1));
}
