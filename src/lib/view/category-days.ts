/**
 * Your budget, day by day, one category at a time. Each everyday category's money still open this
 * month (budget − spent − the plans ahead inside it) lands on the days that category really happens,
 * by its own rhythm in your history:
 *
 * - runs: a handful of trips a month (groceries, gas, a haircut). The money sits on the days a run is
 *   likely, split across the runs still ahead this month.
 * - weekdays: follows the days of the week you spend it (transport on work days, dining at weekends).
 * - lumpy: now and then, in uneven amounts (gifts, a big buy). It's set aside for when it comes up and
 *   never raises a day's limit.
 * - even: no pattern yet, so it's spread over the days left.
 *
 * A category's days and its set-aside add up to exactly what it has left. Pure and deterministic.
 */
import { addDays, dayOfWeek, diffDays, eachDay, type ISODate } from "../dates";
import { allocate, type Cents } from "../money";
import { notSpendingTxn } from "../categories";
import type { Snapshot } from "../data/snapshot";
import type { BudgetMonth } from "./budget-month";
import { highFence, typicalAmount } from "./estimate";

export type CategoryKind = "runs" | "weekdays" | "lumpy" | "even";

export interface CategoryRhythm {
  category: string;
  kind: CategoryKind;
  /** Days you spent on it in the last 12 weeks. */
  seen: number;
  /** runs: about every this many days, the last one, and a typical run. */
  everyDays?: number;
  lastDate?: ISODate;
  runCents?: Cents;
  /** weekdays: what a usual Sunday…Saturday comes to (an unusually big day counts at the edge of the usual range). */
  weekday?: number[];
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)]! : 0;
};
const WD = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"];
const nameOf = (t: { category?: string | null }) => t.category || "Other";

/**
 * How each category behaves, from the last 120 days (plans' own charges and confirmed one-offs left out):
 * runs when it's a trip on a steady rhythm (3+ of them, every 4–35 days); lumpy when it's rare (under
 * 6 days in 12 weeks) or two days make up most of it; otherwise by weekday.
 */
export function categoryRhythms(s: Pick<Snapshot, "transactions">, today: ISODate): Map<string, CategoryRhythm> {
  const from = addDays(today, -120);
  const recent = addDays(today, -84);
  const byCat = new Map<string, Map<ISODate, Cents>>();
  for (const t of s.transactions) {
    if (t.status !== "posted" || t.direction !== "out" || t.date < from || t.date >= today || t.calendarEventId || t.oneOff || t.flexible === false || t.excluded || notSpendingTxn(t)) continue;
    const days = byCat.get(nameOf(t)) ?? new Map<ISODate, Cents>();
    days.set(t.date, (days.get(t.date) ?? 0) + t.amountCents);
    byCat.set(nameOf(t), days);
  }
  const out = new Map<string, CategoryRhythm>();
  for (const [category, days] of byCat) {
    const dates = [...days.keys()].sort();
    const last12 = dates.filter((d) => d >= recent);
    const seen = last12.length;
    const gaps = dates.slice(1).map((d, i) => diffDays(dates[i]!, d));
    const every = median(gaps);
    const steady = gaps.length >= 2 && gaps.filter((g) => Math.abs(g - every) <= Math.max(2, every * 0.5)).length >= gaps.length * 0.6;
    if (dates.length >= 3 && every >= 4 && every <= 35 && steady) {
      out.set(category, { category, kind: "runs", seen, everyDays: every, lastDate: dates[dates.length - 1]!, runCents: typicalAmount([...days.values()]).cents });
      continue;
    }
    const amounts = last12.map((d) => days.get(d)!);
    const total = amounts.reduce((a, b) => a + b, 0);
    const top2 = [...amounts].sort((a, b) => b - a).slice(0, 2).reduce((a, b) => a + b, 0);
    if (seen < 6 || (seen < 12 && top2 * 10 >= total * 6)) {
      out.set(category, { category, kind: "lumpy", seen });
      continue;
    }
    const fence = highFence(amounts) ?? Infinity;
    const weekday = [0, 0, 0, 0, 0, 0, 0];
    for (const d of last12) weekday[dayOfWeek(d)]! += Math.min(days.get(d)!, fence) / 12;
    out.set(category, { category, kind: "weekdays", seen, weekday: weekday.map((w) => Math.round(w)) });
  }
  return out;
}

/** One category's share of a day. */
export interface DayPart {
  category: string;
  cents: Cents;
  kind: CategoryKind;
  /** "a run is likely (about every 6 days)", "usual for Tuesdays". */
  why: string;
}
export interface BudgetDay {
  cents: Cents;
  parts: DayPart[];
}
/** Budget that isn't on any day: there when it comes up. */
export interface BudgetReserve {
  month: ISODate;
  category: string;
  cents: Cents;
  kind: CategoryKind;
}
export interface BudgetDays {
  days: Record<ISODate, BudgetDay>;
  reserves: BudgetReserve[];
  /** Categories already past their budget this month (spent + plans ahead), and by how much. */
  over: Array<{ month: ISODate; category: string; cents: Cents }>;
  /** Today as the day began: what the budget gave today before today's spending. */
  todayStartCents: Cents;
}

export interface BudgetDayOptions {
  /** Everyday spending already done today, by category: today's share is set as the day began. */
  spentToday?: Record<string, Cents>;
  /** "More room on Saturdays": weekday (0–6) → multiplier, for categories that follow the week. */
  room?: Record<string, number>;
  /** "Not today" on a likely run: category → not before this day. */
  later?: Map<string, ISODate>;
}

/**
 * Each day from today to `until`: what your budgets give it, category by category. `months` are the
 * budget months that cover those days (this month as it stands, later ones as planned).
 */
export function budgetDays(months: BudgetMonth[], rhythms: Map<string, CategoryRhythm>, today: ISODate, until: ISODate, o: BudgetDayOptions = {}): BudgetDays {
  const days: Record<ISODate, BudgetDay> = {};
  for (const d of eachDay(today, until)) days[d] = { cents: 0, parts: [] };
  const reserves: BudgetReserve[] = [];
  const over: BudgetDays["over"] = [];
  let todayStart = 0;
  // A category's likely runs from today on, on its own rhythm (carried across months).
  const runsOf = new Map<string, ISODate[]>();
  const runDates = (r: CategoryRhythm): ISODate[] => {
    const had = runsOf.get(r.category);
    if (had) return had;
    let next = addDays(r.lastDate!, r.everyDays!);
    if (next < today) next = today;
    const wait = o.later?.get(r.category);
    if (wait && next < wait) next = wait;
    const out: ISODate[] = [];
    for (let d = next; d <= until; d = addDays(d, r.everyDays!)) out.push(d);
    runsOf.set(r.category, out);
    return out;
  };
  for (const m of months) {
    const start = m.start > today ? m.start : today;
    const end = m.end < until ? m.end : until;
    if (start > end || m.mode === "past") continue;
    const ds = [...eachDay(start, end)];
    for (const c of m.everyday.categories) {
      const planned = c.planned.reduce((t, p) => t + p.cents, 0);
      const left = c.budgetCents - c.spentCents - planned;
      if (left < 0) over.push({ month: m.start, category: c.category, cents: -left });
      const r = rhythms.get(c.category) ?? { category: c.category, kind: "even" as const, seen: 0 };
      // Where this category's money goes: a weight per day, and why.
      let weights: number[];
      let why: (d: ISODate) => string;
      if (r.kind === "lumpy") {
        if (left > 0) reserves.push({ month: m.start, category: c.category, cents: left, kind: "lumpy" });
        continue;
      } else if (r.kind === "runs") {
        const runs = new Set(runDates(r).filter((d) => d >= start && d <= end));
        // No run likely before the month ends: it's there if you go.
        if (runs.size === 0) {
          if (left > 0) reserves.push({ month: m.start, category: c.category, cents: left, kind: "runs" });
          continue;
        }
        weights = ds.map((d) => (runs.has(d) ? 1 : 0));
        why = () => `likely, you go about every ${r.everyDays} days`;
      } else if (r.kind === "weekdays" && r.weekday!.some((w) => w > 0)) {
        weights = ds.map((d) => r.weekday![dayOfWeek(d)]! * (o.room?.[String(dayOfWeek(d))] ?? 1));
        // Only days of the week you never spend it on are left: spread it over them.
        if (!weights.some((w) => w > 0)) weights = ds.map(() => 1);
        why = (d) => `usual for ${WD[dayOfWeek(d)]}`;
      } else {
        weights = ds.map(() => 1);
        why = () => "spread over the days left";
      }
      const put = (cents: Cents, from: number) => {
        const w = weights.slice(from);
        // Its days are behind it this month (the last run was today): the rest is there if you need it.
        if (!w.some((x) => x > 0)) {
          if (cents > 0) reserves.push({ month: m.start, category: c.category, cents, kind: r.kind });
          return [] as Cents[];
        }
        return allocate(cents, w);
      };
      const add = (d: ISODate, cents: Cents) => {
        if (cents <= 0) return;
        days[d]!.cents += cents;
        days[d]!.parts.push({ category: c.category, cents, kind: r.kind, why: why(d) });
      };
      if (start === today && m.mode === "now") {
        // Today's share is set as the day began; the days after share what's left once it's used.
        const spent = Math.max(0, Math.min(o.spentToday?.[c.category] ?? 0, c.spentCents));
        const first = put(Math.max(0, left + spent), 0)[0] ?? 0;
        todayStart += first;
        add(today, Math.max(0, first - spent));
        const rest = put(Math.max(0, left - Math.max(0, first - spent)), 1);
        rest.forEach((cents, i) => add(ds[i + 1]!, cents));
      } else {
        put(Math.max(0, left), 0).forEach((cents, i) => add(ds[i]!, cents));
      }
    }
  }
  for (const d of Object.values(days)) d.parts.sort((a, b) => b.cents - a.cents || (a.category < b.category ? -1 : 1));
  return { days, reserves, over, todayStartCents: todayStart };
}

/**
 * A day's budget in words, biggest first: "Groceries $83 · likely, you go about every 6 days",
 * "Transport $12 · usual for Tuesdays". Two or more parts under $3 are one line.
 */
export function budgetDayReasons(day: BudgetDay | undefined): string[] {
  const parts = day?.parts ?? [];
  const small = parts.filter((p) => p.cents < 300);
  const main = small.length >= 2 ? parts.filter((p) => p.cents >= 300) : parts;
  const out = main.map((p) => `${p.category} $${Math.round(p.cents / 100)} · ${p.why}`);
  if (small.length >= 2) out.push(`Small things $${Math.round(small.reduce((t, p) => t + p.cents, 0) / 100)} · ${small.map((p) => p.category.toLowerCase()).join(", ")}`);
  return out;
}

/** Why a day gets nothing from your budgets, in a sentence (null when it gets something). */
export function emptyDayNote(b: BudgetDays, date: ISODate, monthName: string): string | null {
  if ((b.days[date]?.cents ?? 0) > 0) return null;
  const month = `${date.slice(0, 7)}-01`;
  const rest = Object.entries(b.days).filter(([d]) => d.slice(0, 7) === date.slice(0, 7)).reduce((t, [, v]) => t + v.cents, 0);
  const over = b.over.filter((o) => o.month === month).reduce((t, o) => t + o.cents, 0);
  const aside = b.reserves.filter((r) => r.month === month).reduce((t, r) => t + r.cents, 0);
  if (rest === 0) return `${monthName}'s everyday budgets are used up${over > 0 ? ` ($${Math.round(over / 100)} over)` : ""}${aside > 0 ? `, apart from $${Math.round(aside / 100)} set aside for things that come up` : ""}.`;
  return `None of your budgets usually lands on a ${WD[dayOfWeek(date)]!.slice(0, -1)}: what's left of ${monthName} sits on the days you usually spend it.`;
}
