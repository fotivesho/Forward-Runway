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
import { cardBills, cardGuard } from "../view/card-room";
import { weekRecap } from "../view/streak";
import { spendModel } from "../view/patterns";
import { notSpendingTxn } from "../categories";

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
    `Today's limit (what's safe to spend today on everyday things and stays on budget): ${usd(m.spendToday.cents)}.`,
    m.spendToday.by === "budget" ? `Cash alone would allow ${usd(m.spendToday.cashCents)}; the budget sets today's limit.` : "",
    m.nextPayday ? `Next payday: ${when(m.nextPayday, today)} (${diffDays(today, m.nextPayday)} days).` : "No regular payday found.",
    period ? `Free for everyday spending until then: ${usd(period.freeCents)}, about ${usd(period.perDayCents)} a day.` : "",
    `Lowest bank balance in the next 30 days: ${usd(m.forecast.lowest.cents)} on ${when(m.forecast.lowest.date, today)}. They like to stay above ${usd(m.forecast.floorCents)}.`,
    m.lean ? `Money is tight: limits cover needs only until ${when(m.lean.until, today)}.` : "",
    m.plan.allowance.shortfallDate
      ? `Warning shown on screen: ${usd(m.plan.allowance.shortfallCents)} short of their minimum by ${when(m.plan.allowance.shortfallDate, today)}, with a Fix it button. Don't call this week roomy.`
      : "",
  ];
  // This month's budget: where it stands, and the categories that matter this week.
  const st = m.spendToday;
  if (st.status !== "none" && m.budgetMonth.mode === "now") {
    const cats = m.budgetMonth.everyday.categories;
    const spent = cats.reduce((t, c) => t + c.spentCents, 0);
    const word = st.status === "over" ? "over budget" : st.status === "hot" ? "running hot (ahead of an even pace)" : st.status === "tight" ? "cash is tight" : "on track";
    lines.push(`This month's everyday budget: ${usd(spent)} spent of ${usd(st.budgetTotalCents)}, ${word}; ${st.daysLeft} days left in the month.`);
    if (st.aheadCents > 2_500) lines.push(`Spent ${usd(st.aheadCents)} more than an even pace would by today.`);
    if (st.leftCents < 0) lines.push(`With plans still to come, the month ends ${usd(-st.leftCents)} over budget.`);
    else if (st.daysLeft > 0) lines.push(`To stay on budget: about ${usd(st.perDayCents)} a day on everyday things for the rest of the month (${usd(st.leftCents)} left after plans).`);
    const over = cats.filter((c) => c.spentCents > c.budgetCents + 50).sort((a, b) => (b.spentCents - b.budgetCents) - (a.spentCents - a.budgetCents)).slice(0, 3);
    if (over.length) lines.push("Categories over budget:", ...over.map((c) => `- ${c.category}: ${usd(c.spentCents)} spent of ${usd(c.budgetCents)} (${usd(c.spentCents - c.budgetCents)} over)`));
  }
  const roomOf = (cat: string | null) => {
    const c = cat ? m.budgetMonth.everyday.categories.find((x) => x.category === cat) : undefined;
    return c ? ` (${c.category}: ${usd(Math.max(0, c.budgetCents - c.spentCents))} left before plans)` : "";
  };
  const coming = m.upcoming.filter((i) => i.date <= week && i.cashEffectCents !== 0).slice(0, 8);
  if (coming.length) lines.push("Money in and out this week, in order:", ...coming.map((i) => `- ${when(i.date, today)}: ${i.label} ${i.cashEffectCents > 0 ? "+" : "−"}${usd(i.cashEffectCents)}`));
  const plans = m.events.filter((v) => !v.duplicate && v.event.date <= week && v.event.decision !== "skip").slice(0, 6);
  if (plans.length) lines.push("Plans this week, in order:", ...plans.map((v) => `- ${when(v.event.date, today)}: ${v.event.title.trim()}, about ${usd(v.advice?.capCents ?? v.estimate.cents)}${roomOf(planCategory(v))}`));
  else lines.push("No plans on the calendar this week.");
  return lines.filter(Boolean).join("\n");
}

export const todayNoteKey = (m: DashboardModel) => `today:${m.today}:${hash(todayFacts(m))}`;

/* ------------------------------------------------------------------ The budget, in words */

/**
 * The month so far, for the budget note: where each everyday category stands against its budget and
 * pace, what's still coming (plans), and the same month last year (so a seasonal month is compared
 * with its own kind, not with the month before). Every number the note may use is written here.
 */
export function budgetFacts(plan: BudgetPlan, history: SpendingReport, merchants: Record<string, Array<{ name: string; cents: number }>> = {}, today?: ISODate): string {
  const monthName = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleString("en-US", { month: "long", timeZone: "UTC" });
  const past = history.filter((h) => h.month < plan.month).slice(-3);
  const lastYear = history.find((h) => h.month === `${Number(plan.month.slice(0, 4)) - 1}${plan.month.slice(4)}`);
  const from = { pattern: "predicted from their habits", usual: "their usual month", "set-aside": "a set-aside for a cost that comes every few months", yours: "a number they set" } as const;
  const cats = plan.categories.filter((c) => !c.bill && c.budgetCents > 0);
  const daysIn = new Date(Date.UTC(Number(plan.month.slice(0, 4)), Number(plan.month.slice(5, 7)), 0)).getUTCDate();
  const day = Math.max(1, Math.round(plan.progress * daysIn));
  const pct = Math.round(plan.progress * 100);
  const budget = cats.reduce((t, c) => t + c.budgetCents, 0);
  const spent = cats.reduce((t, c) => t + c.spentCents, 0);
  const pace = plan.progress > 0 ? Math.round(spent / plan.progress) : spent;
  const status = (c: (typeof cats)[number]) => {
    const share = c.spentCents / c.budgetCents;
    if (c.spentCents > c.budgetCents) return `over by ${usd(c.spentCents - c.budgetCents)}`;
    // Plans inside are money still to come, so they don't count as running hot.
    const expected = plan.progress * (c.budgetCents - c.planCents);
    if (c.spentCents > expected * 1.25 && share > 0.5) return `running ahead of pace, ${usd(c.budgetCents - c.spentCents)} left`;
    if (c.spentCents < expected * 0.6) return `well under pace, ${usd(c.budgetCents - c.spentCents)} left`;
    return `on pace, ${usd(c.budgetCents - c.spentCents)} left`;
  };
  const upcoming = today ? plan.plans.filter((p) => p.date >= today) : plan.plans;
  const done = today ? plan.plans.filter((p) => p.date < today) : [];
  const lines = [
    `${monthName(plan.month)}, day ${day} of ${daysIn} (${pct}% through the month).`,
    `Everyday spending: ${usd(spent)} spent of a ${usd(budget)} budget; at this pace about ${usd(pace)} by month end (${pace > budget ? `${usd(pace - budget)} over` : `${usd(budget - pace)} under`}).`,
    upcoming.length ? `Plans still coming this month: ${upcoming.slice(0, 8).map((p) => `${p.title} on ${formatShort(p.date)} (${usd(p.cents)})`).join("; ")}.` : "No plans left this month.",
    done.length ? `Plans already past: ${done.slice(0, 6).map((p) => `${p.title} (${usd(p.cents)})`).join("; ")}.` : "",
    `Categories (category | budget | spent so far | standing | where the budget came from | plans inside | top places this month | ${past.map((p) => monthName(p.month)).join(", ")}${lastYear ? ` | ${monthName(lastYear.month)} last year` : ""}):`,
    ...cats.map((c) =>
      [
        `- ${c.category}`,
        usd(c.budgetCents),
        usd(c.spentCents),
        status(c),
        from[c.basis],
        c.planCents ? usd(c.planCents) : "none",
        (merchants[c.category] ?? []).slice(0, 3).map((m) => `${m.name} ${usd(m.cents)}`).join(", ") || "none yet",
        past.map((p) => usd(p.categories[c.category] ?? 0)).join(", "),
        ...(lastYear ? [usd(lastYear.categories[c.category] ?? 0)] : []),
      ].join(" | "),
    ),
  ];
  return lines.filter(Boolean).join("\n");
}

/** Refreshes as the month moves (each week) and as spending changes ($50 at a time), not on every charge. */
export const budgetNotesKey = (plan: BudgetPlan) =>
  `budget:v3:${plan.month}:w${Math.floor(plan.progress * 4.4)}:${hash(plan.categories.map((c) => `${c.category}=${c.budgetCents}/${Math.floor(c.spentCents / 5_000)}`).join("|"))}`;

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
export function budgetInputs(s: Snapshot, today: ISODate, now: Date): { plan: BudgetPlan; history: SpendingReport; merchants: Record<string, Array<{ name: string; cents: number }>>; today: ISODate } {
  const m = buildDashboard(s, today, 30, now);
  const plans = m.allEvents.map((v) => ({ title: v.event.title, date: v.event.date, cents: v.advice?.capCents ?? 0, category: planCategory(v) }));
  const plan = buildBudget(s, today, plans);
  // Where the money went this month, by category: the places, so the note can name them.
  const by = new Map<string, Map<string, number>>();
  for (const t of s.transactions) {
    if (t.status !== "posted" || t.direction !== "out" || t.excluded || notSpendingTxn(t) || t.date < plan.month || t.date > today) continue;
    const c = t.category ?? "Other";
    const m = by.get(c) ?? new Map<string, number>();
    const name = t.description.trim().slice(0, 40);
    m.set(name, (m.get(name) ?? 0) + t.amountCents);
    by.set(c, m);
  }
  const merchants = Object.fromEntries([...by].map(([c, m]) => [c, [...m].map(([name, cents]) => ({ name, cents })).sort((a, b) => b.cents - a.cents)]));
  // Thirteen months back, so this month can be read against the same month last year.
  return { plan, history: spendingReport(s, today, 13), merchants, today };
}

/* ------------------------------------------------------------------ Guardrails, in one sentence */

/**
 * Why money feels tight right now, from the app's own guardrails: lean days (cash for bills comes
 * first), cash dipping below your minimum, and a card bill bigger than what you can pay when it's
 * due. Null when none of them is on, so there's nothing to explain.
 */
export function guardFacts(s: Snapshot, m: DashboardModel): string | null {
  const today = m.today;
  const a = m.plan.allowance;
  const cards = s.accounts
    .filter((x) => x.kind === "credit_card" && !x.archived)
    .map((x) => ({ name: x.name, g: cardGuard(cardBills(s, today, x.id), today) }))
    .filter((x): x is { name: string; g: NonNullable<typeof x.g> } => !!x.g && x.g.billCents > 0 && x.g.gapCents < x.g.maxCents * 0.05);
  if (!m.lean && !a.shortfallDate && !cards.length) return null;
  const lines = [
    `Today is ${formatWeekday(today)} ${formatShort(today)}. Today's limit: ${usd(m.spendToday.cents)}. They like to keep at least ${usd(m.forecast.floorCents)} in the bank (their minimum).`,
    "How the app works: bills and card payments come first; what's left is spread over the days as daily limits. Spending on a card is paid when its bill is due, so today's card spending is paid from a later paycheck.",
  ];
  if (m.lean) {
    lines.push(`LEAN: limits cover needs only until ${when(m.lean.until, today)}.`);
    if (m.lean.cause) lines.push(`The biggest payment taking the room: ${m.lean.cause.label}, ${usd(m.lean.cause.cents)} on ${when(m.lean.cause.date, today)}.`);
    if (m.lean.moveCents > 0) lines.push(`About ${usd(m.lean.moveCents)} more cash by ${when(m.lean.moveBy, today)} would bring back limits at their usual pace${m.lean.from ? `; it could come from ${m.lean.from.name}` : ""}.`);
  }
  if (a.shortfallDate) {
    lines.push(`CASH DIP: the bank balance would go ${usd(a.shortfallCents)} below their minimum on ${when(a.shortfallDate, today)} unless money is moved in.`);
    if (a.explanation.length) lines.push(`The app's own words: ${a.explanation.slice(0, 2).join(" ")}`);
  }
  if (a.cardFirst) lines.push(`The app suggests paying by card until ${when(a.cardFirst.until, today)}: cash is set aside for bills until then.`);
  for (const { name, g } of cards) {
    const over = g.gapCents < 0;
    lines.push(`CARD ${over ? "OVER" : "TIGHT"}: ${name}. Next bill about ${usd(g.billCents)}, due ${when(g.due, today)}; the most they can pay then is ${usd(g.maxCents)} (${over ? `${usd(g.gapCents)} over` : `${usd(g.gapCents)} to spare`}).${g.closes ? ` What they buy until ${when(g.closes, today)} goes on this bill.` : ""}${over && g.perDayCents ? ` About ${usd(g.perDayCents)} a day less on the card until it closes would make it fit.` : ""}`);
    lines.push(`  The bill: ${g.billLines.map((l) => `${l.label} ${usd(l.cents)}`).join("; ")}.`);
  }
  return lines.join("\n");
}

export const guardNoteKey = (facts: string) => `guard:${hash(facts)}`;

/* ------------------------------------------------------------------ The weekly check-in */

/** The week behind (Monday to today) and the week ahead, for a calm Sunday check-in. */
export function weekFacts(s: Snapshot, m: DashboardModel): string {
  const today = m.today;
  const w = weekRecap(s, today);
  const from = w.from;
  const spent = new Map<string, number>();
  for (const t of s.transactions) {
    if (t.status !== "posted" || t.direction !== "out" || t.date < from || t.date > today || notSpendingTxn(t) || t.oneOff) continue;
    const c = t.category?.trim() || "Other";
    spent.set(c, (spent.get(c) ?? 0) + t.amountCents);
  }
  const model = spendModel(s, today);
  const usual = new Map(model?.byCategory.map((c) => [c.category, c.perDayCents * w.days.length]) ?? []);
  const top = [...spent.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
  const ahead = addDays(today, 7);
  const coming = m.upcoming.filter((i) => i.date > today && i.date <= ahead && i.cashEffectCents !== 0).slice(0, 8);
  const plans = m.events.filter((v) => !v.duplicate && v.event.date > today && v.event.date <= ahead && v.event.decision !== "skip").slice(0, 6);
  const done = m.checkins.filter((r) => r.date >= from && r.actual);
  const lines = [
    `This week: ${formatShort(from)} to ${formatShort(today)}.`,
    w.days.length ? `Days under their daily limit: ${w.under} of ${w.days.length}. Spent ${usd(w.spentCents)} on everyday things against limits of ${usd(w.limitCents)}${w.limitCents > w.spentCents ? ` (${usd(w.limitCents - w.spentCents)} kept)` : ""}.` : "",
    top.length ? "Where it went this week (category | this week | usual for that many days):" : "No everyday spending logged this week.",
    ...top.map(([c, cents]) => `- ${c} | ${usd(cents)} | ${usual.has(c) ? usd(usual.get(c)!) : "not usual"}`),
    done.length ? `Plans this week, planned vs actual: ${done.map((r) => `${r.title} ${usd(r.plannedCents)} vs ${usd(r.actual!.cents)}`).join("; ")}.` : "",
    m.lean ? `Money is tight: limits cover needs only until ${when(m.lean.until, today)}.` : "",
    coming.length ? "Next 7 days:" : "Nothing big due in the next 7 days.",
    ...coming.map((i) => `- ${when(i.date, today)}: ${i.label} ${i.cashEffectCents > 0 ? "+" : "−"}${usd(i.cashEffectCents)}`),
    plans.length ? `Plans next week: ${plans.map((v) => `${v.event.title.trim()} (${when(v.event.date, today)}, about ${usd(v.advice?.capCents ?? v.estimate.cents)})`).join("; ")}.` : "",
    `Lowest bank balance in the next 30 days: ${usd(m.forecast.lowest.cents)} on ${when(m.forecast.lowest.date, today)}; their minimum is ${usd(m.forecast.floorCents)}.`,
  ];
  return lines.filter(Boolean).join("\n");
}

export const weekNoteKey = (facts: string, today: ISODate) => `week:${today}:${hash(facts)}`;
