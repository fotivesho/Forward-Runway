/**
 * Ask runs a real What if. "Can I afford dinner at Sorellina Friday?", "What if I skip the concert?",
 * "What if my paycheck is a week late?": each is read into a scenario, run through the same forecast
 * the rest of the app uses, and answered with its own numbers and a before/after line to draw.
 * Pure and deterministic: no smart help in the numbers or the words.
 */
import { addDays, formatShort, formatWeekday, type ISODate } from "../dates";
import type { Cents } from "../money";
import { checkAffordability } from "../engine";
import type { Snapshot } from "../data/snapshot";
import { toEngineInput } from "../data/snapshot";
import { buildDashboard, type DashboardModel, type EventView } from "../view/dashboard";
import { realLine } from "../view/real-line";
import { answerLine, dollars, explain, shownVerdict } from "../view/afford-text";
import { goalDelays, goalTime } from "../view/accounts";
import { estimatePlan, readTitle } from "../view/estimate";
import { exploreData } from "../view/explore";

const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** The day a question names ("tomorrow", "on Friday", "Jan 9"), or null when it names none. */
export function askDay(question: string, today: ISODate): ISODate | null {
  const q = question.toLowerCase();
  if (/\btoday\b|\btonight\b/.test(q)) return today;
  if (/\btomorrow\b/.test(q)) return addDays(today, 1);
  if (/\bnext week\b/.test(q)) return addDays(today, 7);
  const day = DAYS.findIndex((d) => new RegExp(`\\b${d}\\b`).test(q));
  if (day >= 0) {
    const now = new Date(`${today}T12:00:00Z`).getUTCDay();
    return addDays(today, ((day - now + 7) % 7) || 7);
  }
  const md = q.match(new RegExp(`\\b(${MONTHS.join("|")})[a-z]*\\.?\\s+(\\d{1,2})\\b`));
  if (md) {
    const month = MONTHS.indexOf(md[1]!) + 1;
    let year = Number(today.slice(0, 4));
    const pad = (n: number) => String(n).padStart(2, "0");
    let d = `${year}-${pad(month)}-${pad(Math.min(31, Number(md[2])))}` as ISODate;
    if (d < today) d = `${++year}-${pad(month)}-${pad(Math.min(31, Number(md[2])))}` as ISODate;
    return d;
  }
  return null;
}

/** A dollar amount in the question ("$600", "600 dollars"), or null. */
export function askAmount(question: string): Cents | null {
  const m = question.toLowerCase().match(/\$\s?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?|(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?\s?(?:dollars|bucks)\b/);
  if (!m) return null;
  const cents = Number((m[1] ?? m[3])!.replace(/,/g, "")) * 100 + Number(((m[2] ?? m[4]) ?? "").padEnd(2, "0") || 0);
  return cents > 0 && cents <= 5_000_000 ? cents : null;
}

export type WhatIfKind = "spend" | "skip" | "late";

export interface AskWhatIf {
  kind: WhatIfKind;
  /** "Dinner with Sam · $70 · Thu, Dec 24". */
  title: string;
  verdict: "yes" | "tight" | "no" | "info";
  /** The answer, in the app's own words and numbers. */
  answer: string;
  chart: {
    dates: ISODate[];
    /** Cash each day as things stand, and with the change (both with your usual everyday spending in them). */
    now: Cents[];
    then: Cents[];
    floorCents: Cents;
    /** The day the change happens. */
    mark: ISODate;
    low: { now: { cents: Cents; date: ISODate }; then: { cents: Cents; date: ISODate } };
  };
  /** What each line is called. */
  labels: { now: string; then: string };
}

const STOP = new Set(["the", "and", "with", "for", "can", "afford", "what", "skip", "cancel", "drop", "going", "does", "this", "that", "next", "about", "pay", ...DAYS, "tomorrow", "today", "tonight"]);
const words = (t: string) => t.toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w));

/** The plan a question is about: most of its title's words are in the question (the soonest, on a tie). */
export function askedPlan(question: string, events: EventView[], today: ISODate): EventView | null {
  const q = new Set(words(question));
  // A place the question names that the plan doesn't is a different outing.
  const place = readTitle(question).place;
  const open = events.filter((v) => !v.duplicate && v.event.date >= today && v.plannedCents > 0);
  let best: { v: EventView; score: number } | null = null;
  for (const v of open) {
    const t = words(v.event.title);
    if (!t.length) continue;
    const hits = t.filter((w) => q.has(w));
    const score = hits.length / t.length;
    // Most of its name, or a word only this plan has ("the concert").
    const only = hits.some((w) => !open.some((o) => o !== v && words(o.event.title).includes(w)));
    if (!hits.length || (score < 0.5 && !only)) continue;
    if (place && !words(place).every((w) => t.includes(w))) continue;
    if (!best || score > best.score || (score === best.score && v.event.date < best.v.event.date)) best = { v, score };
  }
  return best?.v ?? null;
}

const lowOf = (line: Cents[], dates: ISODate[]) => {
  const i = line.reduce((b, c, k) => (c < line[b]! ? k : b), 0);
  return { cents: line[i]!, date: dates[i]! };
};

/** The window to draw. */
function chartOf(m: DashboardModel, now: Cents[], then: Cents[], mark: ISODate): AskWhatIf["chart"] {
  const all = m.forecast90.days.map((d) => d.date);
  const at = (d: ISODate) => Math.max(0, all.indexOf(d));
  const lows = { now: lowOf(now, all), then: lowOf(then, all) };
  // Close in on the change: a month at least, and two weeks past the day it happens and the low it leads to.
  const n = Math.min(all.length, Math.max(31, at(lows.then.date) + 8, at(mark) + 15));
  return { dates: all.slice(0, n), now: now.slice(0, n), then: then.slice(0, n), floorCents: m.forecast90.floorCents, mark, low: lows };
}

const day = (d: ISODate) => `${formatWeekday(d)}, ${formatShort(d)}`;

export function askWhatIf(s: Snapshot, today: ISODate, question: string, now = new Date()): AskWhatIf | null {
  const q = question.toLowerCase();
  if (!s.accounts.some((a) => !a.archived && a.isSpendable)) return null;
  const late = /\b(pay ?check|payday|pay|paid|salary|income|deposit)\b.*\b(late|delayed|slips?)\b|\blate (pay ?check|payday|pay)\b/.test(q);
  const skip = /\b(skip|cancel|drop|bail on|don'?t go|not go|without)\b/.test(q);
  const spend = /\b(afford|can i (buy|spend|get|do|go)|should i (buy|spend|get|go|book)|what if i (buy|spend|book|get|go))\b/.test(q);
  if (!late && !skip && !spend) return null;
  const m = buildDashboard(s, today, 90, now);
  const base = realLine(s, today, m.forecast90).real;
  const floor = m.forecast90.floorCents;
  const dates = m.forecast90.days.map((d) => d.date);

  if (late) {
    // The next paycheck's own occurrence, moved in the forecast: every bill and limit after it is worked out again.
    const hit = m.forecast90.days.flatMap((d) => d.items).find((i) => i.date > today && i.kind === "income" && i.cashEffectCents > 0 && i.source === "rule");
    if (!hit) return null;
    const n = /\b(two|2) weeks\b/.test(q) ? 14 : /\ba week\b|\b(one|1) week\b/.test(q) ? 7 : Number(q.match(/\b(\d{1,2})\s*days?\b/)?.[1] ?? 0) || (/\bfew days\b/.test(q) ? 3 : 5);
    const original = hit.movedFrom ?? hit.date;
    const to = addDays(hit.date, Math.min(30, n));
    const s2: Snapshot = { ...s, overrides: [...s.overrides.filter((o) => !(o.ruleId === hit.sourceId && o.originalDate === original)), { id: "what-if", ruleId: hit.sourceId, originalDate: original, action: "modify", newDate: to }] };
    const m2 = buildDashboard(s2, today, 90, now);
    const then = realLine(s2, today, m2.forecast90).real;
    const chart = chartOf(m, base, then, hit.date);
    const low = chart.low.then;
    const verdict = low.cents < 0 ? "no" : low.cents < floor ? "tight" : "yes";
    const limit = m2.spendToday.cents !== m.spendToday.cents ? ` Today's limit would be ${dollars(m2.spendToday.cents)} instead of ${dollars(m.spendToday.cents)}.` : "";
    const answer =
      verdict === "yes"
        ? `You'd be fine. If your ${formatShort(hit.date)} pay (${dollars(hit.cashEffectCents)}) lands ${n} days late, your lowest point is ${dollars(low.cents)} on ${formatShort(low.date)}, still above your ${dollars(floor)} minimum.${limit}`
        : verdict === "tight"
          ? `It gets tight. If your ${formatShort(hit.date)} pay (${dollars(hit.cashEffectCents)}) lands ${n} days late, checking dips to ${dollars(low.cents)} on ${formatShort(low.date)}, ${dollars(floor - low.cents)} under your ${dollars(floor)} minimum.${limit}`
          : `You'd run short. If your ${formatShort(hit.date)} pay (${dollars(hit.cashEffectCents)}) lands ${n} days late, checking goes to ${dollars(low.cents)} on ${formatShort(low.date)}: ${dollars(-low.cents)} overdrawn.${limit}`;
    return { kind: "late", title: `Pay ${n} days late · ${formatShort(hit.date)} → ${formatShort(to)}`, verdict, answer, chart, labels: { now: "On time", then: `${n} days late` } };
  }

  const asked = askedPlan(question, m.events, today);
  const onDay = /\bpayday\b/.test(q) && m.nextPayday ? m.nextPayday : askDay(question, today);
  // "A concert on Saturday" isn't your concert on Thursday.
  const plan = asked && (skip || !onDay || onDay === asked.event.date) ? asked : null;
  const ctx = { input: toEngineInput(s, today), events: m.planned, calendarIncomplete: m.coverage.incomplete, nextPayday: m.nextPayday, usualByDay: m.usualByDay };
  // A plan with an amount you set is already in the forecast's line; an estimated one is set aside in your limits only.
  const inLine = plan ? (ctx.input.plans ?? []).find((p) => p.id === plan.event.id)?.cents ?? 0 : 0;
  const from = (d: ISODate, cents: Cents, sign: 1 | -1) => base.map((c, i) => c + (dates[i]! >= d ? sign * cents : 0));
  if (skip) {
    if (!plan) return null;
    // The forecast without the plan: its set-aside goes back to everyday money, so limits move too.
    const s2: Snapshot = { ...s, calendarEvents: s.calendarEvents.filter((e) => e.id !== plan.event.id) };
    const m2 = buildDashboard(s2, today, 90, now);
    const freed = plan.advice?.capCents ?? plan.plannedCents;
    const leaves = plan.check?.cash.date ?? plan.event.date;
    const chart = inLine > 0 ? chartOf(m, base, realLine(s2, today, m2.forecast90).real, leaves) : chartOf(m, from(leaves, freed, -1), base, leaves);
    const limit = m2.spendToday.cents !== m.spendToday.cents ? ` Today's limit would be ${dollars(m2.spendToday.cents)} instead of ${dollars(m.spendToday.cents)}.` : "";
    const moved = chart.low.then.cents !== chart.low.now.cents ? ` Your lowest point goes from ${dollars(chart.low.now.cents)} to ${dollars(chart.low.then.cents)} (${formatShort(chart.low.then.date)}).` : ` Your lowest point stays ${dollars(chart.low.now.cents)} (${formatShort(chart.low.now.date)}): it comes before the money would have left.`;
    return {
      kind: "skip",
      title: `Skip ${plan.event.title} · ${dollars(freed)} · ${day(plan.event.date)}`,
      verdict: "info",
      answer: `Skipping ${plan.event.title} frees up ${dollars(freed)}.${moved}${limit}`,
      chart,
      labels: { now: "With it", then: "Skipped" },
    };
  }

  // A purchase: one of your plans (already in the forecast), an amount you named, or a priced guess at what you named.
  const named = askAmount(question);
  if (plan && named == null) {
    const check = plan.check;
    if (!check) return null;
    const reserved = plan.advice?.capCents ?? plan.plannedCents;
    const v = shownVerdict(check);
    return {
      kind: "spend",
      title: `${plan.event.title} · ${dollars(plan.plannedCents)} · ${day(plan.event.date)}`,
      verdict: v === "yes" ? "yes" : v === "yes_with_plan" ? "tight" : "no",
      answer: `${answerLine(check)} ${explain(check, reserved).why}`.trim(),
      chart: inLine > 0 ? chartOf(m, from(check.cash.date, inLine, 1), base, check.cash.date) : chartOf(m, base, from(check.cash.date, plan.plannedCents, -1), check.cash.date),
      labels: { now: "Without it", then: "With it" },
    };
  }
  let amount = named;
  let label = "";
  let how = "";
  if (amount == null) {
    // No amount: price what they named the way a new plan would be priced.
    const what = question.replace(/^.*?\b(afford|buy|spend on|get|book|go to|do)\b/i, "").replace(/[?.!]+$/, "").trim();
    const facts = readTitle(what);
    if (!what || !facts.known) return null;
    const e = estimatePlan(facts, exploreData(s, today));
    if (!(e.cents > 0)) return null;
    amount = e.cents;
    label = what.replace(/\b(on |this |next )?(today|tonight|tomorrow|sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b.*$/i, "").trim();
    how = ` Priced at about ${dollars(amount)}, ${e.confidence === "starter" ? "a typical amount for it" : "from your own spending"}.`;
  }
  const date = onDay ?? today;
  const check = checkAffordability(ctx, { amountCents: amount, date });
  const then = from(check.cash.date, amount, -1);
  const v = shownVerdict(check);
  const goals = goalDelays(s, m.forecast90.openingByAccount, amount).slice(0, 1);
  const goal = goals.length ? ` In goal time, that's ${goalTime(goals[0]!.days)} of your ${goals[0]!.name}.` : "";
  return {
    kind: "spend",
    title: `${label ? `${label.charAt(0).toUpperCase()}${label.slice(1)} · ` : ""}${dollars(amount)} · ${day(date)}`,
    verdict: v === "yes" ? "yes" : v === "yes_with_plan" ? "tight" : "no",
    answer: `${answerLine(check)} ${explain(check).why}${how}${goal}`.trim(),
    chart: chartOf(m, base, then, check.cash.date),
    labels: { now: "Without it", then: "With it" },
  };
}

/** What to try next after a what-if. */
export function whatIfFollowUps(w: AskWhatIf): string[] {
  return w.kind === "late" ? ["What if my paycheck is two weeks late?", "When is my lowest balance?"] : ["What if my paycheck is a week late?", "When is my lowest balance?"];
}
