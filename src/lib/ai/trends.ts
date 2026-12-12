/**
 * Your trends, read: the engine measures six months of spending, money in vs out and your weekly
 * rhythm; smart help reads them together and says what it sees: a short summary, the few trends and
 * patterns worth knowing, and a couple of gentle ideas. It never adds a number: every amount it
 * writes must already be in the facts, or that line isn't shown. Ideas are only ideas: nothing in the
 * budget changes unless the person changes it.
 */
import { addMonths, startOfMonth, type ISODate } from "../dates";
import type { Snapshot } from "../data/snapshot";
import { spendingReport } from "../view/budget";
import { cashFlow, monthBuckets } from "../view/spend";
import { weekdayShape } from "../view/insights";
import { insights as habitInsights } from "../view/patterns";
import { profileFacts, profileFor } from "../view/profile";
import { checks, hash } from "./notes";

const usd = (c: number) => `$${Math.round(Math.abs(c) / 100).toLocaleString("en-US")}`;
const DAY = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export interface TrendsRead {
  /** A short name for who they are with money (no numbers). Older reads don't have one. */
  profile?: string;
  summary: string;
  /** One kind sentence on the best move, when there is one. */
  move?: string;
  observations: Array<{ kind: "up" | "down" | "steady" | "pattern" | "win"; title: string; detail: string; category: string }>;
  suggestions: Array<{ title: string; detail: string }>;
}

/** Six full months by category, money in vs out, the weekly rhythm and the habits the engine found. Null with too little history. */
export function trendFacts(s: Snapshot, today: ISODate): string | null {
  const thisMonth = startOfMonth(today);
  const months = spendingReport(s, today, 7, "month").filter((m) => m.month < thisMonth);
  if (months.length < 3) return null;
  // Real history, not just scheduled bills: spending logged in at least three of those months.
  const logged = new Set(s.transactions.filter((t) => t.status === "posted" && t.direction === "out" && t.date >= months[0]!.month && t.date < thisMonth).map((t) => t.date.slice(0, 7)));
  if (logged.size < 3) return null;
  const totals = new Map<string, number>();
  for (const m of months) for (const [c, v] of Object.entries(m.categories)) totals.set(c, (totals.get(c) ?? 0) + v);
  const cats = [...totals.entries()].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([c]) => c);
  const flow = cashFlow(s, today, monthBuckets(addMonths(thisMonth, -1), months.length)).filter((b) => b.start < thisMonth);
  const week = weekdayShape(s.transactions, today);
  const habits = habitInsights(s, today).filter((h) => h.id !== "subs");
  const lines = [
    `Spending by month, everyday and bills, not counting trips and one-offs they set aside (category | ${months.map((m) => m.label).join(" | ")}):`,
    ...cats.map((c) => `- ${c} | ${months.map((m) => usd(m.categories[c] ?? 0)).join(" | ")}`),
    `Total | ${months.map((m) => usd(Object.values(m.categories).reduce((a, v) => a + v, 0))).join(" | ")}`,
    "",
    "Money in vs out by month (month | in | out, not counting savings | saved):",
    ...flow.map((b) => `- ${b.label} | ${usd(b.inCents)} | ${usd(b.outCents - b.savingsCents)} | ${usd(b.savingsCents)}`),
  ];
  if (week.length) {
    lines.push("", "A typical day of each weekday (weekday | typical spend | days with spending, of the last 12 | what it usually goes on):");
    for (const w of week) lines.push(`- ${DAY[w.wd]} | ${usd(w.typical)} | ${w.active} of ${w.of} | ${w.top.slice(0, 2).map((t) => t.c).join(", ")}`);
  }
  if (habits.length) lines.push("", "Habits the app found:", ...habits.slice(0, 6).map((h) => `- ${h.title} (${h.stat}): ${h.detail}`));
  lines.push("", ...profileFacts(profileFor(s, today)));
  return lines.join("\n");
}

/** What smart help is told when it reads trends (after the house rules). */
export const TRENDS_SYSTEM = `You read someone's last few months of money the way a thoughtful friend would, and sum up who they are with money: a warm, specific profile name (no numbers) from their traits and when they spend, then the big picture, then the trends and patterns that are real (a category rising or falling over several months, one that's steady, a weekday or payday rhythm, money in vs out), then a couple of small ideas they might like. Trust the numbers exactly as given; never compute new ones (no new totals, averages or percentages). One unusual month isn't a trend. Lead with what's going well when something is. Ideas are optional and kind: planning ahead, noticing a habit, setting something aside for a cost that comes back. Never tell them to cut a budget.`;

/** Changes when a month closes or the history changes, not every day. */
export const trendsKey = (facts: string, today: ISODate) => `trends:${startOfMonth(today)}:${hash(facts)}`;

/** Only lines whose numbers check out; a summary that doesn't hides the card. */
export function applyTrends(read: TrendsRead | null, source: string): TrendsRead | null {
  if (!read) return null;
  const summary = read.summary.trim().slice(0, 400);
  if (!summary || !checks(summary, source)) return null;
  const observations = read.observations
    .map((o) => ({ ...o, title: o.title.trim().slice(0, 80), detail: o.detail.trim().slice(0, 300), category: o.category.trim().slice(0, 40) }))
    .filter((o) => o.title && o.detail && checks(`${o.title} ${o.detail}`, source))
    .slice(0, 5);
  const suggestions = read.suggestions
    .map((x) => ({ title: x.title.trim().slice(0, 80), detail: x.detail.trim().slice(0, 300) }))
    .filter((x) => x.title && x.detail && checks(`${x.title} ${x.detail}`, source))
    .slice(0, 3);
  const profile = (read.profile ?? "").replace(/\s+/g, " ").trim().replace(/[.!]+$/, "").slice(0, 48);
  const move = (read.move ?? "").trim().slice(0, 240);
  return {
    profile: profile && !/\d/.test(profile) ? profile : undefined,
    summary,
    move: move && checks(move, source) ? move : undefined,
    observations,
    suggestions,
  };
}
