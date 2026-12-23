/**
 * What smart help reads: plain-text facts built from the app's own numbers. Pure and deterministic,
 * so it's testable and Claude never has to do the math (it only reads and explains). Only what each
 * feature needs: names, categories, amounts and dates. No account numbers, no bank details.
 */
import { addDays, addMonths, daysInMonth, endOfMonth, parts, startOfMonth, type ISODate } from "../dates";
import { formatCents, type Cents } from "../money";
import { notSpendingTxn } from "../categories";
import { ruleOccurrences } from "../engine";
import { buildForecast } from "../engine/forecast";
import { toEngineInput, type Snapshot } from "../data/snapshot";
import { monthlyByCategory } from "../view/budget";
import { cashFlow, monthBuckets } from "../view/spend";
import { noticed } from "../view/noticed";
import { fixedCategories } from "../view/patterns";
import { realLine } from "../view/real-line";
import { buildEventViews } from "../view/dashboard";

/** Whole dollars, as people read them ("$1,101", "−$1,101"); Claude repeats what it's given. */
const usd = (c: Cents) => formatCents(Math.round(c / 100) * 100).replace(/\.00$/, "").replace(/^-/, "−");
const MONTH = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const monthName = (d: ISODate) => `${MONTH[parts(d).m - 1]} ${parts(d).y}`;

/** Savings that are never to be suggested as a source of money (protected goals' accounts). */
export function protectedAccounts(s: Snapshot): string[] {
  const ids = new Set(s.goals.filter((g) => g.protected && g.accountId).map((g) => g.accountId!));
  return s.accounts.filter((a) => ids.has(a.id)).map((a) => a.name);
}

/** The rules every answer follows, whatever the feature. */
/** How smart help sounds, everywhere: a sharp friend, not a report. */
import { type AiVoice } from "./voice";
export { AI_VOICES, aiVoicePref, type AiVoice } from "./voice";
import { aiVoicePref } from "./voice";

const STYLE: Record<AiVoice, string> = {
  plain: "Style: clear and calm, like a sharp friend who's good with money texting them. Plain words, no cheerleading.",
  friendly: "Style: warm and encouraging, like a friend who's good with money texting them. A light touch of warmth is fine; still no exclamation marks.",
  brief: "Style: just the facts, as short as possible. Fragments are fine. No warmth words, no reassurance.",
};

export function voiceFor(v: AiVoice): string {
  return [
    STYLE[v],
    "Lead with what it means for them, then the one reason. One idea per sentence, each under 16 words.",
    "Never chain clauses with colons, semicolons, dashes or 'plus'. No 'so you've got', 'just not', 'the busy one', 'lands', 'slack'.",
    "At most two numbers in a sentence and three in the whole answer; pick the ones that matter.",
    "Get days right: use the weekday given with each date, and never put a plan on a different day than the facts say.",
    "Never contradict the facts' warnings: if money dips below their minimum or there's a shortfall, don't say they have room.",
    "Name real things: the place, the day, the plan ('Saturday's dinner at Mitsuru', 'rent on the 1st'), not 'expenses in this category'.",
    "Never open with 'Based on your spending', 'It looks like', 'According to', 'Great news' or their name. No filler, no hedging, no exclamation marks, no emojis.",
    "Contractions, everyday words. Dollars as $1,234, whole dollars unless cents matter.",
    "Bad: 'Friday's the busy one: Mitsuru Saturday at about $200 for two, plus the Christmas outings. Earnest's $399 lands Wed the 23rd, and the low point is $590 on the 28th, so you've got room, just not a lot of slack.' Good: 'Tight until payday. This weekend's plans and Earnest on the 23rd take you to $590 by the 28th.'",
  ].join("\n");
}

export const VOICE = voiceFor("plain");

export function houseRules(s: Snapshot): string {
  const locked = protectedAccounts(s);
  return [
    "You are the smart help inside Runway Tomorrow, a personal money app that looks ahead: it forecasts cash day by day from bills, paychecks, plans and the person's usual spending.",
    "Their own money (balances, what they spent, totals, what's coming up): use only the numbers in the facts. Never invent or add up new totals; if it isn't in the facts, say you can't tell from what you have.",
    "Prices of places and things (a restaurant, a trip, a concert): when they ask what something will cost, give a confident ballpark from what you know about that place or kind of thing (price level, typical per-person spend, party size, city), as ONE likely number with a reason of ten words or fewer (for example: Sorellina, upscale Italian, 2 people), and say it's an estimate. Never give a range, and never quote the spread of their past charges (a line like 'ranged from $40 to $460' is noise). If they've been there or somewhere similar, use what they actually paid there.",
    voiceFor(aiVoicePref(s)),
    "Don't give investment, tax or legal advice.",
    locked.length
      ? `Never suggest using, moving or borrowing from these protected savings: ${locked.join(", ")}.`
      : "Never suggest dipping into savings goals the person has protected.",
    "Never tell the person to cut a budget as if it were decided; you may point out choices they could make.",
  ].join("\n");
}

/** This month so far against the same point in past months, by category. */
function monthSoFar(s: Snapshot, today: ISODate): string[] {
  const { d } = parts(today);
  const thisMonth = startOfMonth(today);
  const past = [3, 2, 1].map((k) => addMonths(thisMonth, -k));
  const sums = new Map<string, number[]>();
  for (const t of s.transactions) {
    if (t.status !== "posted" || t.direction !== "out" || notSpendingTxn(t) || t.date > today || t.oneOff) continue;
    if (parts(t.date).d > d) continue;
    const i = t.date >= thisMonth ? 3 : past.findIndex((m) => t.date >= m && t.date <= endOfMonth(m));
    if (i < 0) continue;
    const c = t.category?.trim() || "Uncategorized";
    const arr = sums.get(c) ?? [0, 0, 0, 0];
    arr[i]! += t.amountCents;
    sums.set(c, arr);
  }
  const fixed = fixedCategories(s, today);
  const rows = [...sums]
    .map(([c, a]) => ({ c, now: a[3]!, usual: Math.round((a[0]! + a[1]! + a[2]!) / 3) }))
    .filter((r) => r.now > 0 || r.usual > 0)
    .sort((x, y) => Math.max(y.now, y.usual) - Math.max(x.now, x.usual));
  const habits = rows.filter((r) => !fixed.has(r.c)).slice(0, 12).map((r) => `- ${r.c}: ${usd(r.now)} so far (by this day it's usually about ${usd(r.usual)})`);
  const bills = rows.filter((r) => fixed.has(r.c) && r.now > 0).slice(0, 8).map((r) => `- ${r.c}: ${usd(r.now)} paid so far this month`);
  return [
    ...habits,
    ...(bills.length ? ["", "Bills and fixed payments this month (paid on their due dates, so don't compare them by day of the month):", ...bills] : []),
  ];
}

/** Cash ahead: the lowest point and the big dated items, from the forecast with everyday life in it. */
function cashAhead(s: Snapshot, today: ISODate, days = 45): string[] {
  const input = toEngineInput(s, today);
  const f = buildForecast(input, days);
  const line = realLine(s, today, f, input);
  const out = [`- Lowest cash in the next ${days} days: ${usd(line.low.cents)} on ${line.low.date} (they like to stay above ${usd(s.settings.cashFloorCents)}).`];
  const items: string[] = [];
  for (const r of s.rules) {
    if (r.active === false) continue;
    for (const o of ruleOccurrences(r, s.overrides, today, addDays(today, 21))) items.push(`${o.date} ${r.kind === "income" ? "+" : "−"}${usd(o.amountCents)} ${r.name}`);
  }
  for (const e of buildEventViews(s, today, today, addDays(today, 21))) {
    if (!e.duplicate && e.plannedCents > 0) items.push(`${e.event.date} −${usd(e.plannedCents)} ${e.event.title} (plan)`);
  }
  if (items.length) out.push(`- Coming up in the next 3 weeks: ${items.sort().slice(0, 25).join("; ")}.`);
  return out;
}

/** For "Explain my month": the month so far, what stands out, and what's ahead. */
export function monthFacts(s: Snapshot, today: ISODate): string {
  const { y, m, d } = parts(today);
  const [last, now] = cashFlow(s, today, monthBuckets(today, 2));
  const lines = [
    `Today is ${today}, day ${d} of ${daysInMonth(y, m)} in ${monthName(today)}.`,
    "",
    "Money in and out (savings transfers count as out but are still theirs):",
    last ? `- ${monthName(last.start)}: ${usd(last.inCents)} in, ${usd(last.outCents)} out, of which ${usd(last.savingsCents)} to savings.` : "",
    now ? `- ${monthName(now.start)} so far plus what's scheduled: ${usd(now.inCents)} in, ${usd(now.outCents)} out.` : "",
    "",
    "Everyday spending this month by category, against the same day in past months:",
    ...monthSoFar(s, today),
    "",
    "What the app noticed (already checked, most important first):",
    ...noticed(s, today, 6).map((n) => `- ${n.title} (${n.stat}): ${n.detail}`),
    "",
    "Ahead:",
    ...cashAhead(s, today),
  ];
  return lines.filter((l, i, a) => !(l === "" && a[i - 1] === "")).join("\n");
}

/** For "Ask your money": balances, months by category, what repeats, plans, goals and recent charges. */
export function moneyFacts(s: Snapshot, today: ISODate, recentDays = 150): string {
  const months = [5, 4, 3, 2, 1, 0].map((k) => addMonths(startOfMonth(today), -k));
  const byMonth = monthlyByCategory(s, today, months);
  const cats = new Set<string>();
  for (const b of byMonth) for (const c of b.byCategory.keys()) cats.add(c);
  const acct = new Map(s.accounts.map((a) => [a.id, a.name]));
  const recent = s.transactions
    .filter((t) => t.date >= addDays(today, -recentDays) && t.date <= today && t.status === "posted")
    .sort((a, b) => (a.date < b.date ? 1 : -1))
    .slice(0, 700)
    .map((t) => `${t.date} | ${t.description} | ${t.category ?? "Uncategorized"}${notSpendingTxn(t) ? " (not counted as spending)" : ""} | ${t.direction === "in" ? "+" : "−"}${formatCents(t.amountCents)} | ${acct.get(t.accountId) ?? "?"}`);
  return [
    `Today is ${today}.`,
    "",
    "Accounts (balance as last updated):",
    ...s.accounts.filter((a) => !a.archived).map((a) => `- ${a.name} (${a.kind.replace("_", " ")}): ${usd(a.balanceCents ?? 0)}${a.kind === "credit_card" || a.kind === "loan" ? " owed" : ""}`),
    "",
    `Spending by category per month (${months.map(monthName).join(", ")}; the last one is so far):`,
    ...[...cats].sort().map((c) => `- ${c}: ${byMonth.map((b) => usd(b.byCategory.get(c) ?? 0)).join(", ")}`),
    "",
    "Repeating items:",
    ...s.rules.filter((r) => r.active !== false).map((r) => `- ${r.name}: ${usd(r.amountCents)} ${r.schedule.frequency}, ${r.kind.replace("_", " ")}${r.category ? `, ${r.category}` : ""}`),
    "",
    "Savings goals:",
    ...s.goals.map((g) => `- ${g.name}: target ${usd(g.targetCents)}${g.targetDate ? ` by ${g.targetDate}` : ""}${g.protected ? " (protected)" : ""}`),
    "",
    "Ahead:",
    ...cashAhead(s, today, 60),
    "",
    `Transactions, last ${recentDays} days, newest first (date | description | category | amount | account):`,
    ...recent,
  ].join("\n");
}

/** Bank-style names worth tidying: codes, store numbers, all caps, "SQ *", "TST*" and the like. */
export function messyName(description: string): boolean {
  const d = description.trim();
  if (/[*#]|\b(sq|tst|pos|ach|dbt|purchase|debit|pmt|xx+)\b/i.test(d)) return true;
  if (/\d{3,}/.test(d)) return true;
  const letters = d.replace(/[^a-z]/gi, "");
  return letters.length >= 4 && letters === letters.toUpperCase();
}

/** Distinct messy descriptions, most frequent first (what tidying would help with most). `already`: lowercased ones tried before. */
export function namesToTidy(s: Snapshot, already: Set<string>, limit = 60): string[] {
  const count = new Map<string, number>();
  for (const t of s.transactions) {
    const d = t.description.trim();
    if (!messyName(d) || already.has(d.toLowerCase().slice(0, 180))) continue;
    count.set(d, (count.get(d) ?? 0) + 1);
  }
  return [...count].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, limit).map(([d]) => d);
}

/** Names smart help already tried (lowercased), so it doesn't keep offering ones that are as clean as they get. */
export function namesTried(s: Pick<Snapshot, "corrections">): Set<string> {
  const done = new Set<string>();
  for (const c of s.corrections) if (c.kind === "preference" && c.matchKey.startsWith("name_tried:")) done.add(c.matchKey.slice(11));
  return done;
}
