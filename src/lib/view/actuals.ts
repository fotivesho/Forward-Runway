/**
 * How your plans actually went: each finished plan matched to the real charge, planned vs actual,
 * and per kind of plan how close the estimates run. That error feeds back into new estimates, so
 * every finished plan makes the next one sharper. Pure and deterministic.
 */
import { addDays, diffDays, type ISODate } from "../dates";
import type { Cents } from "../money";
import { isNotSpending, notSpendingTxn } from "../categories";
import type { Snapshot } from "../data/snapshot";
import { estimatePlan, isKindWord, readTitle, scalesWithPeople, typicalAmount, type LearnedCost } from "./estimate";

export interface PlanResult {
  eventId: string;
  title: string;
  date: ISODate;
  category: string;
  plannedCents: Cents;
  /** The charge it was matched to, or null if none was found. */
  actual: { cents: Cents; description: string; date: ISODate; txnId: string } | null;
  /** You confirmed the match ("That's it"). */
  confirmed?: boolean;
  /** actual − planned (negative = under plan). */
  diffCents: Cents | null;
  /** Priced automatically: its "planned" is a stand-in, so it teaches what plans cost, not how far off you run. */
  auto?: boolean;
}

export interface Accuracy {
  category: string;
  plans: number;
  /** Average |actual − planned| / planned. */
  withinPct: number;
  /** Median actual / planned: 1.06 = plans usually run 6% over. */
  bias: number;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
const STOP = new Set(["with", "and", "the", "for", "dinner", "lunch", "night", "trip", "plan", "party"]);

export function planResults(s: Snapshot, today: ISODate, days = 60): PlanResult[] {
  const from = addDays(today, -days);
  const used = new Set<string>();
  const out: PlanResult[] = [];
  const events = s.calendarEvents
    .filter((e) => !e.cancelled && !e.duplicateOf && e.decision !== "skip" && e.date >= from && e.date < today)
    .sort((a, b) => (a.date < b.date ? -1 : 1));
  // Your answers to "How did it go?": a confirmed match, or a charge that wasn't it.
  // `not`: every charge you said wasn't it, so it keeps looking (the real one may not have posted yet).
  const checks = new Map<string, { ok?: boolean; txnId?: string; not?: string[] }>();
  for (const c of s.corrections) if (c.kind === "preference" && c.matchKey.startsWith("plan_check:")) checks.set(c.matchKey.slice(11), c.value as { ok?: boolean; txnId?: string; not?: string[] });
  // Charges you paired by hand: each belongs to its plan, whatever its name, date or amount, and no other plan takes it.
  const pinned = new Map<string, string>();
  for (const [eventId, c] of checks) if (c.ok === true && c.txnId) pinned.set(c.txnId, eventId);
  for (const e of events) {
    // A plan priced automatically (no amount of its own) still teaches: its title's plain estimate stands in.
    const facts = e.capCents == null && e.estimateCents == null && e.estimateSource !== "not_spending" ? readTitle(e.title, e.category) : null;
    const planned = e.capCents ?? e.estimateCents ?? (facts?.known ? estimatePlan(facts, null).cents : null);
    const check = checks.get(e.id);
    if (check?.ok === false && !check.txnId) continue; // "Didn't spend": nothing to learn from.
    if (!planned || planned <= 0 || e.estimateSource === "not_spending") continue;
    const category = e.category ?? readTitle(e.title).category;
    const words = norm(`${e.title} ${e.location ?? ""}`).split(" ").filter((w) => w.length > 3 && !STOP.has(w));
    let best: { id: string; score: number; cents: Cents; description: string; date: ISODate } | null = null;
    const own = check?.ok === true && check.txnId ? s.transactions.find((t) => t.id === check.txnId && t.direction === "out") : undefined;
    if (own) best = { id: own.id, score: Number.POSITIVE_INFINITY, cents: own.amountCents, description: own.description, date: own.date };
    for (const t of own ? [] : s.transactions) {
      if (pinned.has(t.id) && pinned.get(t.id) !== e.id) continue;
      if (check?.ok === false && check.txnId === t.id) continue;
      if (check?.not?.includes(t.id)) continue;
      if (check?.ok === true && check.txnId && check.txnId !== t.id) continue;
      if (used.has(t.id) || t.status !== "posted" || t.direction !== "out" || notSpendingTxn(t)) continue;
      const gap = diffDays(e.date, t.date);
      if (gap < -1 || gap > 2) continue;
      const ratio = t.amountCents / planned;
      if (ratio < 0.4 || ratio > 2.5) continue;
      const nameHit = words.some((w) => norm(t.description).includes(w));
      const catHit = (t.category ?? "") === category;
      if (!nameHit && !catHit) continue;
      const score = (nameHit ? 3 : 0) + (catHit ? 2 : 0) + (gap === 0 ? 1 : 0) - Math.abs(Math.log(ratio));
      if (!best || score > best.score) best = { id: t.id, score, cents: t.amountCents, description: t.description, date: t.date };
    }
    if (best) used.add(best.id);
    out.push({
      eventId: e.id,
      title: e.title,
      date: e.date,
      category,
      plannedCents: planned,
      actual: best && { cents: best.cents, description: best.description, date: best.date, txnId: best.id },
      confirmed: check?.ok === true,
      diffCents: best ? best.cents - planned : null,
      ...(facts ? { auto: true } : {}),
    });
  }
  return out.reverse();
}

export function accuracy(results: PlanResult[]): Accuracy[] {
  const by = new Map<string, PlanResult[]>();
  for (const r of results) if (r.actual && !r.auto) by.set(r.category, [...(by.get(r.category) ?? []), r]);
  return [...by.entries()]
    .map(([category, rs]) => {
      const ratios = rs.map((r) => r.actual!.cents / r.plannedCents).sort((a, b) => a - b);
      return {
        category,
        plans: rs.length,
        withinPct: rs.reduce((a, r) => a + Math.abs(r.diffCents!) / r.plannedCents, 0) / rs.length,
        bias: ratios.length % 2 ? ratios[(ratios.length - 1) / 2]! : (ratios[ratios.length / 2 - 1]! + ratios[ratios.length / 2]!) / 2,
      };
    })
    .sort((a, b) => b.plans - a.plans);
}

/** Past plans like this one (same person or place) and what they really cost. */
export interface LikeLastTime {
  /** The shared word that ties them ("sam", "osteria"). */
  word: string;
  count: number;
  /** What those plans typically really cost (typicalAmount, so one unusual one doesn't skew it). */
  avgActualCents: Cents;
  /** What they were planned at, on average. */
  avgPlannedCents: Cents;
  /** A rounder number to plan this one at (nearest $5). */
  suggestCents: Cents;
}

/**
 * "Dinners with Sam came to $91 on average; you planned $70." Finished plans that share a name or place
 * word with this one, matched to their real charges (2+ needed). Only when this plan's amount is off by
 * 10% and $5 or more. A suggestion only: the plan keeps its amount until you change it.
 */
export function likeLastTime(results: PlanResult[], title: string, location: string | null | undefined, plannedCents: Cents, eventId?: string): LikeLastTime | null {
  const words = norm(`${title} ${location ?? ""}`).split(" ").filter((w) => w.length > 2 && !STOP.has(w));
  let best: LikeLastTime | null = null;
  for (const word of words) {
    const rs = results.filter((r) => r.actual && r.eventId !== eventId && norm(r.title).split(" ").includes(word));
    if (rs.length < 2) continue;
    // Typical, not the plain average: one unusual night out doesn't move it.
    const avgActualCents = typicalAmount(rs.map((r) => r.actual!.cents)).cents;
    const avgPlannedCents = Math.round(rs.reduce((t, r) => t + r.plannedCents, 0) / rs.length);
    if (!best || rs.length > best.count) best = { word, count: rs.length, avgActualCents, avgPlannedCents, suggestCents: Math.max(500, Math.round(avgActualCents / 500) * 500) };
  }
  if (!best || plannedCents <= 0) return null;
  const off = best.avgActualCents - plannedCents;
  return Math.abs(off) >= 500 && Math.abs(off) / plannedCents >= 0.1 ? best : null;
}

/**
 * What your past plans with the same person or place really cost, for a new plan's estimate. Words in its
 * title and place that aren't just the kind of plan ("sam", "osteria", not "dinner"), matched against
 * finished plans with a real charge (2+ needed; the word with the most wins). Per person where the cost
 * grows with people (each past plan's own head count, from its title), and typical, not the plain
 * average, so one unusual night doesn't skew it.
 */
export function learnedCost(results: PlanResult[], title: string, location: string | null | undefined, eventId?: string): LearnedCost | null {
  const words = [...new Set(norm(`${title} ${location ?? ""}`).split(" ").filter((w) => w.length > 2 && !STOP.has(w) && !isKindWord(w)))];
  const places = new Set(norm(`${readTitle(title).place ?? ""} ${location ?? ""}`).split(" "));
  let best: LearnedCost | null = null;
  for (const word of words) {
    const rs = results.filter((r) => r.actual && r.eventId !== eventId && norm(r.title).split(" ").includes(word));
    if (rs.length < 2 || (best && rs.length <= best.count)) continue;
    const per = rs.map((r) => {
      const f = readTitle(r.title, r.category);
      return Math.round(r.actual!.cents / (scalesWithPeople(f.category) ? Math.max(1, f.people) : 1));
    });
    const t = typicalAmount(per);
    const sorted = [...per].sort((a, b) => a - b);
    const at = (p: number) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.round((sorted.length - 1) * p)))]!;
    best = { word, at: places.has(word), count: rs.length, perPersonCents: t.cents, lowCents: at(0.2), highCents: at(0.85), trimmedHigh: t.trimmedHigh, trimmedLow: t.trimmedLow };
  }
  return best;
}

/** How much to adjust new estimates per kind of plan (only once there are 2+ finished plans). */
export function biasByCategory(s: Snapshot, today: ISODate): Record<string, number> {
  const out: Record<string, number> = {};
  for (const a of accuracy(planResults(s, today))) if (a.plans >= 2 && Math.abs(a.bias - 1) >= 0.03) out[a.category] = Math.min(1.5, Math.max(0.67, a.bias));
  return out;
}

/** A finished plan and the charge it's paired with (if any), for the transaction pop-up. */
export interface TxnPlanItem {
  eventId: string;
  title: string;
  date: ISODate;
  plannedCents: number;
  txnId: string | null;
  confirmed: boolean;
  category?: string | null;
}

/** The plans a charge can be paired with: finished ones from the last 60 days, with their current pair. */
export function plansForPairing(results: PlanResult[]): TxnPlanItem[] {
  return results.map((r) => ({ eventId: r.eventId, title: r.title, date: r.date, plannedCents: r.plannedCents, txnId: r.actual?.txnId ?? null, confirmed: !!r.confirmed, category: r.category }));
}

/** A charge you could pair a plan with. */
export interface PairOption { id: string; description: string; date: ISODate; cents: Cents }

/** Charges near a plan's date (ten days either side), closest day first, then closest amount. */
export function pairOptions(s: Snapshot, date: ISODate, plannedCents: number, n = 6): PairOption[] {
  return s.transactions
    .filter((t) => t.status === "posted" && t.direction === "out" && !notSpendingTxn(t) && Math.abs(diffDays(date, t.date)) <= 10)
    .sort((a, b) => Math.abs(diffDays(date, a.date)) - Math.abs(diffDays(date, b.date)) || Math.abs(a.amountCents - plannedCents) - Math.abs(b.amountCents - plannedCents))
    .slice(0, n)
    .map((t) => ({ id: t.id, description: t.description, date: t.date, cents: t.amountCents }));
}
