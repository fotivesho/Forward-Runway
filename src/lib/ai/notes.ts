/**
 * Smart notes: a few words from smart help where the app would otherwise show only numbers.
 * The engine decides every number; smart help only says them like a person would. Any amount it
 * writes must already be in what it was given, or the note isn't shown.
 */
import type { ISODate } from "../dates";
import { addDays, diffDays, formatShort, formatWeekday } from "../dates";
import { buildDashboard, type DashboardModel } from "../view/dashboard";
import { buildBudget, spendingReport, type BudgetPlan, type SpendingReport } from "../view/budget";
import { planCategory } from "../view/estimate";
import type { Snapshot } from "../data/snapshot";
import { amountsIn } from "./insights";

const usd = (c: number) => `$${Math.round(Math.abs(c) / 100).toLocaleString("en-US")}`;
const when = (d: ISODate, today: ISODate) => (d === today ? "today" : d === addDays(today, 1) ? "tomorrow" : `${formatWeekday(d)} ${formatShort(d)}`);

/** True when every dollar amount and percentage in `text` appears in `source`. */
export function checks(text: string, source: string): boolean {
  const allowed = new Set(amountsIn(source));
  return amountsIn(text).every((a) => allowed.has(a));
}

/** A small stable hash for cache keys. */
export function hash(s: string): string {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

/* ------------------------------------------------------------------ Today's note */

/** What the morning note may talk about: today's limit and the week ahead, nothing else. */
export function todayFacts(m: DashboardModel): string {
  const today = m.today;
  const week = addDays(today, 7);
  const period = m.payPeriods[0];
  const lines = [
    `Today is ${formatWeekday(today)} ${formatShort(today)}.`,
    `Today's limit (what's safe to spend today on everyday things): ${usd(m.plan.todayCap.capCents)}.`,
    m.nextPayday ? `Next payday: ${when(m.nextPayday, today)} (${diffDays(today, m.nextPayday)} days).` : "No regular payday found.",
    period ? `Free for everyday spending until then: ${usd(period.freeCents)}, about ${usd(period.perDayCents)} a day.` : "",
    `Lowest bank balance in the next 30 days: ${usd(m.forecast.lowest.cents)} on ${when(m.forecast.lowest.date, today)}. They like to stay above ${usd(m.forecast.floorCents)}.`,
    m.lean ? `Money is tight: limits cover needs only until ${when(m.lean.until, today)}.` : "",
  ];
  const coming = m.upcoming.filter((i) => i.date <= week && i.cashEffectCents !== 0).slice(0, 8);
  if (coming.length) lines.push("Coming up this week:", ...coming.map((i) => `- ${when(i.date, today)}: ${i.label} ${i.cashEffectCents > 0 ? "+" : "−"}${usd(i.cashEffectCents)}`));
  const plans = m.events.filter((v) => !v.duplicate && v.event.date <= week && v.event.decision !== "skip").slice(0, 6);
  if (plans.length) lines.push("Plans this week:", ...plans.map((v) => `- ${when(v.event.date, today)}: ${v.event.title.trim()}, about ${usd(v.advice?.capCents ?? v.estimate.cents)}`));
  else lines.push("No plans on the calendar this week.");
  return lines.filter(Boolean).join("\n");
}

export const todayNoteKey = (m: DashboardModel) => `today:${m.today}:${hash(todayFacts(m))}`;

/* ------------------------------------------------------------------ The budget, in words */

/** Why each everyday budget is what it is: its amount, where it came from, plans inside, recent months. */
export function budgetFacts(plan: BudgetPlan, history: SpendingReport): string {
  const past = history.filter((h) => h.month < plan.month).slice(-3);
  const monthName = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleString("en-US", { month: "long", timeZone: "UTC" });
  const from = { pattern: "predicted from their habits this month (weekends, paydays)", usual: "their usual month", "set-aside": "a monthly set-aside for a cost that comes every few months", yours: "set by them" } as const;
  const cats = plan.categories.filter((c) => !c.bill && c.budgetCents > 0);
  const lines = [
    `Budget for ${monthName(plan.month)}. Income about ${usd(plan.incomeCents)}; savings ${usd(plan.savingsCents)}; calendar plans ${usd(plan.plansCents)}.`,
    plan.unassignedCents < 0 ? `It doesn't all fit: ${usd(plan.unassignedCents)} over.` : `Left unassigned: ${usd(plan.unassignedCents)}.`,
    plan.plans.length ? `Plans this month: ${plan.plans.slice(0, 10).map((p) => `${p.title} (${usd(p.cents)})`).join("; ")}.` : "",
    `Everyday categories (category | budget | where it came from | plans inside | ${past.map((p) => monthName(p.month)).join(", ")}):`,
    ...cats.map((c) => `- ${c.category} | ${usd(c.budgetCents)} | ${from[c.basis]} | ${c.planCents ? usd(c.planCents) : "none"} | ${past.map((p) => usd(p.categories[c.category] ?? 0)).join(", ")}`),
  ];
  return lines.filter(Boolean).join("\n");
}

export const budgetNotesKey = (plan: BudgetPlan) =>
  `budget:${plan.month}:${hash(plan.categories.map((c) => `${c.category}=${c.budgetCents}`).join("|"))}`;

export interface BudgetNotes { headline: string; notes: Array<{ category: string; note: string }> }

/** Only notes whose numbers check out, for categories that exist. */
export function applyBudgetNotes(smart: BudgetNotes | null, source: string, plan: BudgetPlan): { headline: string | null; notes: Record<string, string> } {
  if (!smart) return { headline: null, notes: {} };
  const names = new Set(plan.categories.map((c) => c.category));
  const notes: Record<string, string> = {};
  for (const n of smart.notes) {
    const t = n.note.trim().slice(0, 160);
    if (names.has(n.category) && !(n.category in notes) && t && checks(t, source)) notes[n.category] = t;
  }
  const h = smart.headline.trim().slice(0, 220);
  return { headline: h && checks(h, source) ? h : null, notes };
}

/** The month's budget exactly as the Budget page builds it (so the notes match what's shown). */
export function budgetInputs(s: Snapshot, today: ISODate, now: Date): { plan: BudgetPlan; history: SpendingReport } {
  const m = buildDashboard(s, today, 30, now);
  const plans = m.allEvents.map((v) => ({ title: v.event.title, date: v.event.date, cents: v.advice?.capCents ?? 0, category: planCategory(v) }));
  return { plan: buildBudget(s, today, plans), history: spendingReport(s, today, 6) };
}
