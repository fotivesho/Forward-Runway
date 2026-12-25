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
import { addDays, dayOfWeek, diffDays, eachDay, startOfMonth, type ISODate } from "../dates";
import { allocate, type Cents } from "../money";
import { notSpendingTxn } from "../categories";
import type { Snapshot } from "../data/snapshot";
import type { BudgetMonth } from "./budget-month";
import { highFence, typicalAmount } from "./estimate";
import { isNeedCategory } from "./day-shape";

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
/** As budgets name it (spending.ts). */
export const categoryName = (t: { category?: string | null }) => t.category?.trim() || "Uncategorized";
const nameOf = categoryName;

/**
 * How each category behaves, from the last 120 days (plans' own charges and confirmed one-offs left out):
 * runs when it's a trip on a steady rhythm (4+ of them, every 4–35 days, the last one recent enough that
 * the rhythm still holds); lumpy when it's rare (under 6 days in 12 weeks) or two days make up most of it;
 * otherwise by weekday.
 */
/**
 * The month's rhythms: how each category behaves is read once, as of the 1st (like the budget), so a
 * purchase this month can't change a category's kind, its usual run or its weekday sizes: spending more
 * never makes a later day's number rise, and nothing flips overnight. Only where the next run falls
 * follows what you really did: a real run this month (half a usual run or more in a day) moves the anchor.
 */
export function monthRhythms(s: Pick<Snapshot, "transactions">, today: ISODate): Map<string, CategoryRhythm> {
  const month = startOfMonth(today);
  const out = categoryRhythms(s, month);
  const byCat = new Map<string, Map<ISODate, Cents>>();
  for (const t of s.transactions) {
    if (t.status !== "posted" || t.direction !== "out" || t.date < month || t.date >= today || t.calendarEventId || t.oneOff || t.flexible === false || t.excluded || notSpendingTxn(t)) continue;
    const days = byCat.get(nameOf(t)) ?? new Map<ISODate, Cents>();
    days.set(t.date, (days.get(t.date) ?? 0) + t.amountCents);
    byCat.set(nameOf(t), days);
  }
  for (const r of out.values()) {
    if (r.kind !== "runs" || !r.runCents) continue;
    const runs = [...(byCat.get(r.category) ?? [])].filter(([, c]) => c * 2 >= r.runCents!).map(([d]) => d).sort();
    if (runs.length) r.lastDate = runs[runs.length - 1]!;
  }
  return out;
}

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
    // Three charges aren't a rhythm, and one that stopped isn't "likely" any more.
    const fresh = dates.length > 0 && diffDays(dates[dates.length - 1]!, today) <= every * 2;
    if (dates.length >= 4 && every >= 4 && every <= 35 && steady && fresh) {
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
  /** A need shown although its budget is used up. */
  needOnly?: boolean;
  /** The part of cents that isn't from the budget: a need topped up to its usual day. */
  floorCents?: Cents;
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
  /** Months whose budgets are past in total (every category together, plans ahead counted), and by how much. */
  monthOver: Array<{ month: ISODate; cents: Cents }>;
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
  const monthOver: BudgetDays["monthOver"] = [];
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
  const spentAll = Object.values(o.spentToday ?? {}).reduce((t, c) => t + c, 0);
  for (const m of months) {
    const start = m.start > today ? m.start : today;
    const end = m.end < until ? m.end : until;
    if (start > end || m.mode === "past") continue;
    const ds = [...eachDay(start, end)];
    // One budget, needs first: what a category is over by comes out of the extras' money left, in
    // proportion. Needs (groceries, transport) are never cut for it, and a need that has used its own
    // budget still gets its usual days.
    // (One-offs are already out of spentCents: they sit in their own row, which gives the days nothing.)
    const raw = m.everyday.categories.map((c) => (c.oneOffRow ? 0 : c.budgetCents - c.spentCents - c.planned.reduce((t, p) => t + p.cents, 0)));
    const need = m.everyday.categories.map((c) => isNeedCategory(c.category));
    const room = raw.map((x) => Math.max(0, x));
    const extras = room.map((x, i) => (need[i] ? 0 : x));
    const extrasAll = extras.reduce((t, x) => t + x, 0);
    const overAll = raw.reduce((t, x) => t + Math.max(0, -x), 0);
    const cut = overAll > 0 && extrasAll > 0 ? allocate(Math.min(overAll, extrasAll), extras) : room.map(() => 0);
    const net = raw.reduce((t, x) => t + x, 0);
    if (net < 0) monthOver.push({ month: m.start, cents: -net });
    interface Line {
      category: string;
      spentCents: Cents;
      kind: CategoryKind;
      left: Cents;
      weights: number[];
      why: (d: ISODate) => string;
      /** The most one day takes: about one and a half of a usual one. The rest is set aside. */
      cap: (d: ISODate) => number;
    }
    const lines: Line[] = [];
    const aside = (category: string, kind: CategoryKind, cents: Cents) => {
      if (cents > 0) reserves.push({ month: m.start, category, cents, kind });
    };
    m.everyday.categories.forEach((c, i) => {
      if (raw[i]! < 0) over.push({ month: m.start, category: c.category, cents: -raw[i]! });
      const left = room[i]! - cut[i]!;
      const r = rhythms.get(c.category) ?? { category: c.category, kind: "even" as const, seen: 0 };
      // A need past its budget has nothing to place; its usual days are added below, as every need's floor.
      if (need[i] && left <= 0) return;
      const line = { category: c.category, spentCents: c.spentCents, kind: r.kind, left };
      if (r.kind === "lumpy") return aside(c.category, "lumpy", left);
      if (r.kind === "runs") {
        const runs = new Set(runDates(r).filter((d) => d >= start && d <= end));
        // No run likely before the month ends: it's there if you go.
        if (runs.size === 0) return aside(c.category, "runs", left);
        const most = r.runCents! > 0 ? Math.round(r.runCents! * 1.5) : Infinity;
        lines.push({ ...line, weights: ds.map((d) => (runs.has(d) ? 1 : 0)), why: () => `likely, you go about every ${r.everyDays} days`, cap: () => most });
        return;
      }
      const usual = r.kind === "weekdays" ? ds.map((d) => r.weekday![dayOfWeek(d)]! * (o.room?.[String(dayOfWeek(d))] ?? 1)) : [];
      if (usual.some((w) => w > 0)) {
        lines.push({ ...line, weights: usual, why: (d) => `usual for ${WD[dayOfWeek(d)]}`, cap: (d) => Math.round(usual[ds.indexOf(d)]! * 1.5) });
        return;
      }
      // No pattern (or only days of the week you never spend it on are left): spread it.
      lines.push({ ...line, kind: r.kind === "weekdays" ? "even" : r.kind, weights: ds.map(() => 1), why: () => "spread over the days left", cap: () => Infinity });
    });
    const share = (l: Line, cents: Cents, from: number): { got: Cents[]; extra: Cents } => {
      if (cents <= 0) return { got: [], extra: 0 };
      const w = l.weights.slice(from);
      // Its days are behind it this month (the last run was today): the rest is there if you need it.
      if (!w.some((x) => x > 0)) return { got: [], extra: cents };
      const got = allocate(cents, w).map((x, k) => Math.min(x, l.cap(ds[from + k]!)));
      return { got, extra: cents - got.reduce((t, x) => t + x, 0) };
    };
    const add = (l: Line, d: ISODate, cents: Cents) => {
      if (cents <= 0) return;
      days[d]!.cents += cents;
      days[d]!.parts.push({ category: l.category, cents, kind: l.kind, why: l.why(d) });
    };
    if (start === today && m.mode === "now") {
      // Today's share is set as the day began; everything spent today comes off it, whatever it was on.
      // The days after share what's left once today's is used.
      const firsts = lines.map((l) => share(l, l.left + Math.max(0, Math.min(o.spentToday?.[l.category] ?? 0, l.spentCents)), 0).got[0] ?? 0);
      const began = firsts.reduce((t, x) => t + x, 0);
      todayStart += began;
      const leftToday = Math.max(0, began - spentAll);
      const mine = leftToday > 0 ? allocate(leftToday, firsts) : firsts.map(() => 0);
      lines.forEach((l, i) => {
        const now = Math.min(mine[i]!, l.left);
        add(l, today, now);
        const rest = share(l, l.left - now, 1);
        rest.got.forEach((cents, k) => add(l, ds[k + 1]!, cents));
        aside(l.category, l.kind, rest.extra);
      });
    } else {
      for (const l of lines) {
        const all = share(l, l.left, 0);
        all.got.forEach((cents, k) => add(l, ds[k]!, cents));
        aside(l.category, l.kind, all.extra);
      }
    }
    // A need's floor: each of its usual days gets at least its usual size (less what went on it today),
    // whether its budget has a little left or is used up. So going over never makes a day's number rise.
    m.everyday.categories.forEach((c, i) => {
      const r = rhythms.get(c.category);
      if (!need[i] || !r || (r.kind !== "runs" && r.kind !== "weekdays")) return;
      // Its own planned runs ahead (a weekly grocery shop you set up) already hold its days: no floor on top.
      if (c.planned.some((p) => p.date >= start)) return;
      const runsOn = r.kind === "runs" ? new Set(runDates(r)) : null;
      for (const d of ds) {
        const usual = runsOn ? (runsOn.has(d) ? (r.runCents ?? 0) : 0) : (r.weekday![dayOfWeek(d)] ?? 0);
        const want = Math.max(0, usual - (d === today ? (o.spentToday?.[c.category] ?? 0) : 0));
        const part = days[d]!.parts.find((x) => x.category === c.category);
        const more = want - (part?.cents ?? 0);
        if (more <= 0) continue;
        days[d]!.cents += more;
        if (part) {
          part.cents += more;
          part.floorCents = more;
        } else days[d]!.parts.push({ category: c.category, cents: more, kind: r.kind, why: "a need, past its budget", needOnly: true, floorCents: more });
      }
    });
  }
  for (const d of Object.values(days)) d.parts.sort((a, b) => b.cents - a.cents || (a.category < b.category ? -1 : 1));
  return { days, reserves, over, monthOver, todayStartCents: todayStart };
}

/**
 * A day's budget in words, biggest first: "Groceries $83 · likely, you go about every 6 days",
 * "Transport $12 · usual for Tuesdays". Two or more parts under $3 are one line. `limitCents`: the day's
 * everyday limit when cash makes it less than the budgets give.
 */
export function budgetDayReasons(day: BudgetDay | undefined, limitCents?: Cents): string[] {
  let parts = day?.parts ?? [];
  // Cash holds the day under what the budgets give it: each part shrinks with it, so the rows add up to the limit.
  if (day && limitCents != null && limitCents < day.cents && parts.length) {
    const scaled = limitCents > 0 ? allocate(limitCents, parts.map((p) => p.cents)) : parts.map(() => 0);
    parts = parts.map((p, i) => ({ ...p, cents: scaled[i]! })).filter((p) => p.cents > 0);
  }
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
  // Over budget is said once, by the pill above the days.
  if (over > 0) return null;
  if (rest === 0) return `${monthName}'s everyday budgets are used up${aside > 0 ? `, apart from $${Math.round(aside / 100).toLocaleString("en-US")} set aside for things that come up` : ""}.`;
  return `None of your budgets usually lands on a ${WD[dayOfWeek(date)]!.slice(0, -1)}: what's left of ${monthName} sits on the days you usually spend it.`;
}

/** One small coloured pill for a month's budgets: red when the whole month is over, yellow when only a category is. */
export interface BudgetPill {
  tone: "red" | "yellow";
  label: string;
  /** Behind the info button: the amounts and what it means, one short line each. */
  details: string[];
}

export function budgetPill(b: Pick<BudgetDays, "over" | "monthOver">, month: ISODate, monthName: string): BudgetPill | null {
  const usd = (c: Cents) => `$${Math.round(c / 100).toLocaleString("en-US")}`;
  const cats = b.over.filter((o) => o.month === month && o.cents >= 100).sort((x, y) => y.cents - x.cents || (x.category < y.category ? -1 : 1));
  const all = b.monthOver.find((o) => o.month === month);
  if (all && all.cents >= 100) {
    return {
      tone: "red",
      label: `${monthName} over · pull back`,
      details: [
        `${usd(all.cents)} over ${monthName}'s budgets, including upcoming plans`,
        ...cats.slice(0, 3).map((c) => `${c.category} ${usd(c.cents)} over`),
        "Needs like groceries and transport still have their days",
        "Extras wait for next month, or come from cash",
      ],
    };
  }
  if (!cats.length) return null;
  return {
    tone: "yellow",
    label: cats.length === 1 ? `${cats[0]!.category} over` : `${cats[0]!.category} +${cats.length - 1} more over`,
    details: [...cats.slice(0, 4).map((c) => `${c.category} ${usd(c.cents)} over`), "It comes out of your other extras", "Your plans are still covered"],
  };
}
