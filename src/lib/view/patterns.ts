/**
 * Patterns and predictions. Pure and deterministic.
 *
 * Your money has two sides:
 *  - organized life: paychecks, bills and the plans on your calendar (the forecast already knows these);
 *  - everyday life: groceries, coffee, a Saturday dinner, the shopping after payday. Nobody puts that
 *    on a calendar, but it has a rhythm.
 *
 * This file learns that rhythm from your history (how much a day, which weekdays cost more, how much
 * more you spend right after payday, the big costs that come every few months) and uses it to
 * predict everyday life ahead, so budgets come from your real life, not a static last-month copy.
 */
import { addDays, addMonths, dayOfWeek, diffDays, eachDay, endOfMonth, formatShort, startOfMonth, type ISODate } from "../dates";
import type { Cents } from "../money";
import { ruleOccurrences, type OneTimeTransaction } from "../engine";
import { isNotSpending, notSpendingTxn } from "../categories";
import type { Snapshot } from "../data/snapshot";
import { mainIncome } from "./spend";
import { cleanName } from "./recurring";
import { weekdayShape } from "./insights";
import { monthlyEquivalent } from "./dashboard";
import { usualCap } from "./usual";

const DOW = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"];
/** Days counted as "right after payday": payday and the two days after it. */
const PAYDAY_WINDOW = 3;
const SCHEDULED_KINDS = new Set(["bill", "subscription", "loan_payment", "expense"]);

export interface LumpyCost {
  category: string;
  /** Typical amount each time. */
  avgCents: Cents;
  /** Typical days between them. */
  everyDays: number;
  lastDate: ISODate;
  /** When the next one is likely. */
  nextAround: ISODate;
  /** What to set aside each month so it never surprises you. */
  monthlyCents: Cents;
}

export interface SpendModel {
  from: ISODate;
  /** Days of history learned from. */
  days: number;
  /** Everyday spending per day on an average day. */
  perDayCents: Cents;
  byCategory: Array<{ category: string; perDayCents: Cents }>;
  /** Multiplier per weekday (0 = Sunday). 1 = an average day. */
  weekday: number[];
  /** Multiplier for payday and the two days after. 1 = no payday effect. */
  payday: number;
  paydays: ISODate[];
  lumpy: LumpyCost[];
  /** Categories left to the forecast (bills, repeating items) or to lumpy costs. */
  excluded: string[];
  /** The most one purchase counts for in a category (the top of its own range); absent: no cap. */
  caps: Record<string, Cents>;
  /** Rare, big categories: kept out of the daily rate. */
  rare: string[];
  /** The top of the range of all your everyday purchases: the cap for a category with too little history of its own. */
  capAll?: Cents;
  /** Yearly memory, January first: how each month ran against your average month (1 = average). Only with 13+ full months of history. */
  season?: number[];
}

/** Spending that the forecast doesn't already know about: not bills, not plans, not transfers. */
function everyday(s: Snapshot, from: ISODate, to: ISODate): OneTimeTransaction[] {
  const scheduled = scheduledCategories(s);
  return s.transactions.filter(
    (t) =>
      t.status === "posted" &&
      t.direction === "out" &&
      t.date >= from &&
      t.date <= to &&
      !t.calendarEventId &&
      !t.oneOff &&
      !notSpendingTxn(t) &&
      !scheduled.has(t.category ?? "Other"),
  );
}

/** Words that mark a category as a fixed cost (bank categories included, like "Loans" or "Rent & Utilities"). */
const FIXED_WORDS = /\b(loans?|mortgage|rent|insurance|utilities|subscriptions?|debt|bills?|housing|phone|internet|tuition|childcare|fees?|taxes|savings)\b/i;

/**
 * Categories that are fixed costs, not habits: a payment that's the same every month isn't "running
 * hot" because it landed early in the month. Named that way, set up as a bill / subscription / loan,
 * or mostly made of charges that repeat at about the same amount across months.
 */
export function fixedCategories(s: Snapshot, today: ISODate): Set<string> {
  const out = new Set<string>();
  for (const r of s.rules) {
    if (r.active === false || r.toAccountId || !["bill", "subscription", "loan_payment"].includes(r.kind)) continue;
    out.add(r.kind === "loan_payment" ? "Debt" : (r.category ?? r.name));
  }
  const from = startOfMonth(addMonths(startOfMonth(today), -6));
  const byCat = new Map<string, Map<string, OneTimeTransaction[]>>();
  const totals = new Map<string, number>();
  for (const t of s.transactions) {
    if (t.status !== "posted" || t.direction !== "out" || notSpendingTxn(t) || t.date < from || t.date > today) continue;
    const c = t.category?.trim() || "Uncategorized";
    if (FIXED_WORDS.test(c)) out.add(c);
    totals.set(c, (totals.get(c) ?? 0) + t.amountCents);
    const m = byCat.get(c) ?? new Map<string, OneTimeTransaction[]>();
    const key = cleanName(t.description) || t.description.toLowerCase();
    m.set(key, [...(m.get(key) ?? []), t]);
    byCat.set(c, m);
  }
  for (const [c, groups] of byCat) {
    let repeating = 0;
    for (const list of groups.values()) {
      const months = new Set(list.map((t) => t.date.slice(0, 7)));
      const amounts = list.map((t) => t.amountCents);
      // Once a month or so, at about the same amount, three months or more.
      if (months.size >= 3 && list.length <= months.size + 1 && Math.max(...amounts) <= Math.min(...amounts) * 1.15) repeating += amounts.reduce((a, b) => a + b, 0);
    }
    if (repeating >= (totals.get(c) ?? 0) * 0.7) out.add(c);
  }
  return out;
}

function scheduledCategories(s: Snapshot): Set<string> {
  const out = new Set<string>();
  for (const r of s.rules) if (r.active !== false && SCHEDULED_KINDS.has(r.kind) && !r.toAccountId) out.add(r.kind === "loan_payment" ? "Debt" : (r.category ?? r.name));
  return out;
}

const shrink = (raw: number, n: number, k = 6) => Math.min(3, Math.max(0.3, (raw * n + k) / (n + k)));

function paydayList(s: Snapshot, from: ISODate, to: ISODate): ISODate[] {
  const rule = mainIncome(s);
  if (!rule) return [];
  return ruleOccurrences(rule, s.overrides, from, to).map((o) => o.date);
}

/** Learn your everyday rhythm from up to the last 90 days. Null with under three weeks of history. */
/** Same snapshot, same day, same answer: several screens and the day plan all ask for it. */
const models = new WeakMap<Snapshot, Map<string, SpendModel | null>>();
export function spendModel(s: Snapshot, today: ISODate, windowDays = 90): SpendModel | null {
  let byKey = models.get(s);
  if (!byKey) models.set(s, (byKey = new Map()));
  const key = `${today}:${windowDays}`;
  if (!byKey.has(key)) byKey.set(key, learnSpendModel(s, today, windowDays));
  return byKey.get(key)!;
}

function learnSpendModel(s: Snapshot, today: ISODate, windowDays: number): SpendModel | null {
  const end = addDays(today, -1);
  const earliest = everyday(s, addDays(today, -400), end).reduce<ISODate | null>((m, t) => (!m || t.date < m ? t.date : m), null);
  if (!earliest) return null;
  const from = earliest > addDays(end, -(windowDays - 1)) ? earliest : addDays(end, -(windowDays - 1));
  const days = diffDays(from, end) + 1;
  if (days < 21) return null;

  // Big, rare costs (car repairs, a vet bill): kept out of the daily rate, predicted on their own.
  const longFrom = addDays(today, -365);
  const byCatLong = new Map<string, OneTimeTransaction[]>();
  for (const t of everyday(s, longFrom, end)) {
    const c = t.category ?? "Other";
    byCatLong.set(c, [...(byCatLong.get(c) ?? []), t]);
  }
  const lumpy: LumpyCost[] = [];
  const rare = new Set<string>();
  for (const [category, list] of byCatLong) {
    const amounts = list.map((t) => t.amountCents).sort((a, b) => a - b);
    const median = amounts[Math.floor(amounts.length / 2)]!;
    if (list.length > 8 || median < 10_000) continue;
    rare.add(category);
    if (list.length < 2) continue;
    const dates = [...new Set(list.map((t) => t.date))].sort();
    const gaps = dates.slice(1).map((d, i) => diffDays(dates[i]!, d));
    const everyDays = Math.round(gaps.reduce((a, b) => a + b, 0) / gaps.length);
    if (everyDays < 40) continue; // roughly monthly: that's a repeating bill, not a surprise
    // The middle one, not the mean: one huge repair doesn't set what the next is "usually around".
    const mid = amounts.length >> 1;
    const avgCents = amounts.length % 2 ? amounts[mid]! : Math.round((amounts[mid - 1]! + amounts[mid]!) / 2);
    const lastDate = dates[dates.length - 1]!;
    let nextAround = addDays(lastDate, everyDays);
    if (nextAround < today) nextAround = addDays(today, 7);
    lumpy.push({ category, avgCents, everyDays, lastDate, nextAround, monthlyCents: Math.round((avgCents * 30.4) / everyDays) });
  }

  // One unusually big purchase is evened out to the top of its category's own range, so it can't set
  // the daily rate, a suggested budget or the forecast.
  const raw = everyday(s, from, end).filter((t) => !rare.has(t.category ?? "Other"));
  const capOf = new Map<string, number>();
  for (const t of raw) {
    const c = t.category ?? "Other";
    if (!capOf.has(c)) capOf.set(c, usualCap(raw.filter((x) => (x.category ?? "Other") === c).map((x) => x.amountCents)));
  }
  const txns = raw.map((t) => ({ ...t, amountCents: Math.min(t.amountCents, capOf.get(t.category ?? "Other")!) }));
  const total = txns.reduce((a, t) => a + t.amountCents, 0);
  const daily = new Map<ISODate, Cents>();
  const cats = new Map<string, Cents>();
  for (const t of txns) {
    daily.set(t.date, (daily.get(t.date) ?? 0) + t.amountCents);
    const c = t.category ?? "Other";
    cats.set(c, (cats.get(c) ?? 0) + t.amountCents);
  }

  const paydays = paydayList(s, addDays(from, -20), addDays(today, 400));
  const inWindow = (d: ISODate) => paydays.some((p) => d >= p && diffDays(p, d) < PAYDAY_WINDOW);
  const all = eachDay(from, end);
  const normal = all.filter((d) => !inWindow(d));
  const mean = (ds: ISODate[]) => (ds.length ? ds.reduce((a, d) => a + (daily.get(d) ?? 0), 0) / ds.length : 0);
  const base = mean(normal) || total / days || 1;
  const weekday = [0, 1, 2, 3, 4, 5, 6].map((w) => {
    const ds = normal.filter((d) => dayOfWeek(d) === w);
    return shrink(mean(ds) / base, ds.length);
  });
  const pdDays = all.filter(inWindow);
  const payday = pdDays.length >= PAYDAY_WINDOW ? shrink(mean(pdDays) / base, pdDays.length) : 1;

  const capAll = usualCap(raw.map((t) => t.amountCents));
  const season = seasonOf(s, today, rare, (c) => capOf.get(c) ?? capAll);
  return {
    from,
    days,
    perDayCents: Math.round(total / days),
    byCategory: [...cats.entries()].map(([category, c]) => ({ category, perDayCents: c / days })).sort((a, b) => b.perDayCents - a.perDayCents),
    weekday,
    payday,
    paydays,
    lumpy: lumpy.sort((a, b) => (a.nextAround < b.nextAround ? -1 : 1)),
    excluded: [...new Set([...scheduledCategories(s), ...rare])],
    caps: Object.fromEntries([...capOf].filter(([, v]) => Number.isFinite(v)).sort(([a], [b]) => (a < b ? -1 : 1))),
    rare: [...rare].sort(),
    ...(Number.isFinite(usualCap(raw.map((t) => t.amountCents))) ? { capAll: usualCap(raw.map((t) => t.amountCents)) } : {}),
    ...(season ? { season } : {}),
  };
}

/** The day's weight within its week and pay cycle. */
function dayWeight(m: SpendModel, d: ISODate): number {
  return m.paydays.some((p) => d >= p && diffDays(p, d) < PAYDAY_WINDOW) ? m.payday : m.weekday[dayOfWeek(d)]!;
}

/** That, times how its month ran last year (the history's own months divide back out in `norm`). */
function weightOf(m: SpendModel, d: ISODate): number {
  return dayWeight(m, d) * (m.season?.[Number(d.slice(5, 7)) - 1] ?? 1);
}

/**
 * Yearly memory: each calendar month's everyday spending per day against the average of the last twelve
 * full months. One year is thin evidence, so each month moves only halfway from average, within 0.75–1.5.
 * Needs thirteen full months of history with spending in each; big rare costs stay out, and a steady
 * rise or fall across the year is taken out first.
 */
function seasonOf(s: Snapshot, today: ISODate, rare: Set<string>, cap: (category: string) => number): number[] | undefined {
  const first = startOfMonth(today);
  const months = Array.from({ length: 13 }, (_, k) => startOfMonth(addMonths(first, -(k + 1))));
  // The history has to reach back before the oldest of those months, or that month is only part of one.
  if (!everyday(s, addDays(months[12]!, -31), addDays(months[12]!, -1)).length) return undefined;
  const txns = everyday(s, months[12]!, addDays(first, -1)).filter((t) => !rare.has(t.category ?? "Other"));
  // One unusually big purchase counts for no more than the top of its category's range, as in the daily rate.
  // And a category counts for no more than twice its own middle month: a week away in March (or anything
  // bought in one month only) isn't a season you repeat. Thirteen totals per category, oldest month last.
  const byCat = new Map<string, number[]>();
  for (const x of txns) {
    const k = months.findIndex((mm) => x.date >= mm && x.date <= endOfMonth(mm));
    if (k < 0) continue;
    const c = x.category ?? "Other";
    const arr = byCat.get(c) ?? new Array<number>(13).fill(0);
    arr[k]! += Math.min(x.amountCents, cap(c));
    byCat.set(c, arr);
  }
  const sums = new Array<number>(13).fill(0);
  for (const arr of byCat.values()) {
    const top = [...arr].sort((a, b) => a - b)[6]! * 2;
    arr.forEach((v, k) => (sums[k]! += Math.min(v, top)));
  }
  const rate = months.map((mm, k) => sums[k]! / (diffDays(mm, endOfMonth(mm)) + 1));
  if (rate.some((r) => r <= 0)) return undefined;
  // Spending that grew or shrank over the year isn't a season: a straight line through all thirteen months
  // (in ratios) gives the drift, and each older month is brought to today's level first. Too much drift (a
  // history that only fills in lately) and the year can't be compared at all.
  const ys = rate.map((r) => Math.log(r));
  const my = ys.reduce((a, b) => a + b, 0) / 13;
  const slope = ys.reduce((t, y, k) => t + (k - 6) * (y - my), 0) / 182; // Σ(k−6)² over 0…12
  const drift = Math.exp(-12 * slope);
  if (drift < 0.5 || drift > 2) return undefined;
  for (let k = 0; k < 12; k++) rate[k] = rate[k]! * Math.exp(-slope * k);
  const avg = rate.slice(0, 12).reduce((a, b) => a + b, 0) / 12;
  const out = new Array<number>(12).fill(1);
  for (let k = 0; k < 12; k++) {
    const x = 1 + (rate[k]! / avg - 1) * 0.5;
    out[Number(months[k]!.slice(5, 7)) - 1] = Math.round(Math.min(1.5, Math.max(0.75, x)) * 1000) / 1000;
  }
  return out;
}

/** The average weight over the history, so predictions add up to the same total as the past. */
function norm(m: SpendModel): number {
  const ds = eachDay(m.from, addDays(m.from, m.days - 1));
  return ds.reduce((a, d) => a + weightOf(m, d), 0) / ds.length || 1;
}

export interface Prediction {
  totalCents: Cents;
  byCategory: Array<{ category: string; cents: Cents }>;
  byDay: Record<ISODate, Cents>;
  /** Big rare costs likely in this range. */
  lumpy: LumpyCost[];
}

/** Everyday spending you'll likely have from `start` to `end`, day by day and by category. */
export function predict(m: SpendModel, start: ISODate, end: ISODate): Prediction {
  const n = norm(m);
  const byDay: Record<ISODate, Cents> = {};
  let weights = 0;
  for (const d of eachDay(start, end)) {
    const w = weightOf(m, d) / n;
    weights += w;
    byDay[d] = Math.round(m.perDayCents * w);
  }
  const byCategory = m.byCategory.map((c) => ({ category: c.category, cents: Math.round(c.perDayCents * weights) })).filter((c) => c.cents >= 100);
  const lumpy = m.lumpy.filter((l) => l.nextAround >= start && l.nextAround <= end);
  return { totalCents: Object.values(byDay).reduce((a, b) => a + b, 0), byCategory, byDay, lumpy };
}

/** A typical amount for one day, with the reason it's higher or lower. */
export function typicalDay(m: SpendModel, d: ISODate): { cents: Cents; why: string | null } {
  const n = norm(m);
  const pd = m.paydays.some((p) => d >= p && diffDays(p, d) < PAYDAY_WINDOW);
  const w = dayWeight(m, d);
  return {
    cents: Math.round((m.perDayCents * weightOf(m, d)) / n),
    why: pd && m.payday >= 1.25 ? "right after payday" : w >= 1.25 ? `${DOW[dayOfWeek(d)]} run high` : w <= 0.75 ? `${DOW[dayOfWeek(d)]} run quiet` : null,
  };
}

export interface Insight {
  id: string;
  icon: string;
  /** One short line. */
  title: string;
  /** The number that matters, shown big. */
  stat: string;
  /** The rest, behind ⓘ. */
  detail: string;
  tone: "good" | "warn" | "info";
  /** A subscription whose price went up: what it was and is (for "ask for the old price"). */
  price?: { name: string; cents: number; oldCents: number };
}

const usd = (c: Cents) => `$${Math.round(c / 100).toLocaleString("en-US")}`;
const times = (x: number) => `${x.toFixed(1).replace(/\.0$/, "")}×`;

/** What your history says, most useful first. Short on purpose. */
export function insights(s: Snapshot, today: ISODate, m: SpendModel | null = spendModel(s, today)): Insight[] {
  const out: Array<Insight & { score: number }> = [];
  if (m) {
    // Payday effect.
    if (m.payday >= 1.3) {
      const pd = Math.round((m.perDayCents * m.payday * PAYDAY_WINDOW) / norm(m));
      const usual = Math.round((m.perDayCents * PAYDAY_WINDOW) / norm(m));
      out.push({
        id: "payday", icon: "💸", stat: `+${usd(pd - usual)}`, tone: "warn", score: m.payday * 2,
        title: "Payday splurge",
        detail: `In the 3 days after you get paid, you usually spend about ${usd(pd)}, compared with ${usd(usual)} over 3 normal days. It's very common. Planning one payday treat ahead of time keeps the rest of the pay period comfortable.`,
      });
    }
    // Busiest weekday: the same typical day as Your week (the middle of your last 12 of it), so both say one number.
    const shape = weekdayShape(s.transactions, today);
    const big = shape.reduce((b, d) => (d.typical > b.typical ? d : b), shape[0]!);
    const avgDay = shape.reduce((t, d) => t + d.typical, 0) / shape.length;
    const ratio = avgDay > 0 ? big.typical / avgDay : 0;
    if (ratio >= 1.3) {
      const name = DOW[big.wd]!;
      out.push({
        id: "weekday", icon: "📆", stat: `~${usd(big.typical)}`, tone: "info", score: ratio * 1.5,
        title: `${name} are your big day`,
        detail: `A typical ${name.replace(/s$/, "")} comes to about ${usd(big.typical)}, ${times(ratio)} your average day. That's fine: your budget and calendar already expect it, so it won't catch you off guard.`,
      });
    }
    // Big rare costs.
    for (const l of m.lumpy.slice(0, 2)) {
      const soon = diffDays(today, l.nextAround) <= 45;
      out.push({
        id: `lumpy-${l.category}`, icon: "🧰", stat: `~${usd(l.avgCents)}`, tone: soon ? "warn" : "info", score: soon ? 3 : 1.2,
        title: `${l.category} every ~${Math.round(l.everyDays / 30.4)} mo`,
        detail: `This cost shows up about every ${l.everyDays} days and is usually around ${usd(l.avgCents)}. The next one is likely around ${formatShort(l.nextAround)}. Setting aside ${usd(l.monthlyCents)} a month means it's already covered when it comes.`,
      });
    }
  }

  // Creeping categories: up over the last three full months (and not down last month).
  const months = [3, 2, 1].map((k) => startOfMonth(addMonths(startOfMonth(today), -k)));
  const fixed = fixedCategories(s, today);
  const rare = new Set(m?.lumpy.map((l) => l.category) ?? []);
  const sums = new Map<string, number[]>();
  const counts = new Map<string, number[]>();
  for (const t of s.transactions) {
    if (t.status !== "posted" || t.direction !== "out" || notSpendingTxn(t)) continue;
    const i = months.findIndex((mm) => t.date >= mm && t.date <= endOfMonth(mm));
    if (i < 0) continue;
    const c = t.category ?? "Other";
    const arr = sums.get(c) ?? [0, 0, 0];
    arr[i]! += t.amountCents;
    sums.set(c, arr);
    const n = counts.get(c) ?? [0, 0, 0];
    n[i]! += 1;
    counts.set(c, n);
  }
  // A real habit (a few charges every month, $50+ to start with), not a fixed bill or one big purchase.
  const creeping = [...sums.entries()]
    .filter(([cat]) => !fixed.has(cat) && !rare.has(cat) && counts.get(cat)!.every((n) => n >= 2))
    .filter(([, [a, b, c]]) => a! >= 5_000 && b! >= a! * 0.9 && c! >= b! && c! >= a! * 1.2 && c! - a! >= 3_000)
    .map(([cat, [a, , c]]) => ({ cat, pct: (c! - a!) / a!, a: a!, c: c! }))
    .sort((x, y) => y.c - y.a - (x.c - x.a));
  for (const k of creeping.slice(0, 2)) {
    out.push({
      id: `creep-${k.cat}`, icon: "📈", stat: `+${usd(k.c - k.a)} in 3 mo`, tone: "warn", score: 2 + Math.min(1, k.pct),
      title: `${k.cat} is creeping up`,
      detail: `Up three months in a row: ${usd(k.a)}, then more, then ${usd(k.c)} last month.`,
    });
  }

  // Subscriptions: what they add up to, and any that quietly went up.
  const price = (c: number) => (c % 100 === 0 ? `$${c / 100}` : `$${(c / 100).toFixed(2)}`);
  const subs = s.rules.filter((r) => r.active !== false && r.kind === "subscription");
  const charges = new Map<string, OneTimeTransaction[]>();
  for (const t of s.transactions) {
    if (t.status !== "posted" || t.direction !== "out" || t.date < addDays(today, -200)) continue;
    const isSub = t.category === "Subscriptions" || subs.some((r) => cleanName(r.name) === cleanName(t.description));
    if (!isSub) continue;
    const key = cleanName(t.description);
    charges.set(key, [...(charges.get(key) ?? []), t]);
  }
  for (const list of charges.values()) {
    const sorted = [...list].sort((a, b) => (a.date < b.date ? -1 : 1));
    if (sorted.length < 3) continue;
    const last = sorted[sorted.length - 1]!;
    const prev = sorted[sorted.length - 2]!;
    const first = sorted[0]!;
    if (last.amountCents > first.amountCents * 1.03 && last.amountCents >= prev.amountCents) {
      out.push({
        // Said per year, so a $1 rise reads as the $12 it is; a small one ranks below real trends.
        id: `price-${cleanName(last.description)}`, icon: "🔺", stat: `+$${Math.round(((last.amountCents - first.amountCents) * 12) / 100)}/yr`, tone: "warn", score: (last.amountCents - first.amountCents) * 12 >= 3_000 ? 2.5 : 0.5,
        title: `${last.description} went up`,
        price: { name: last.description, cents: last.amountCents, oldCents: first.amountCents },
        detail: `This charge used to be ${price(first.amountCents)} and is now ${price(last.amountCents)} a month. Subscription prices often rise without notice. If you don't use it much anymore, cancelling saves that every month.`,
      });
    }
  }
  const unscheduled = [...charges.values()].filter((l) => l.length >= 2 && !subs.some((r) => cleanName(r.name) === cleanName(l[0]!.description)));
  const subMonthly = subs.reduce((a, r) => a + monthlyEquivalent(r), 0) + unscheduled.reduce((a, l) => a + [...l].sort((x, y) => (x.date < y.date ? 1 : -1))[0]!.amountCents, 0);
  const subCount = subs.length + unscheduled.length;
  if (subCount >= 2) {
    out.push({
      id: "subs", icon: "🔁", stat: `${usd(subMonthly * 12)}/yr`, tone: "info", score: 1.4,
      title: `${subCount} subscriptions`,
      detail: `Your subscriptions add up to ${usd(subMonthly)} a month. If there's one you don't use, cancelling it adds that money straight back to what you can spend.`,
    });
  }

  return out.sort((a, b) => b.score - a.score).map(({ score: _s, ...i }) => i);
}

/**
 * Everyday life between today and `end`: what you'll likely spend vs what you have. "At your usual
 * pace you'll run $X short" is the early warning plans alone can't give.
 */
export function paceUntil(m: SpendModel, today: ISODate, end: ISODate, spendingMoneyCents: Cents) {
  const p = predict(m, today, end);
  const lumpyCents = p.lumpy.reduce((a, l) => a + l.avgCents, 0);
  const usualCents = p.totalCents + lumpyCents;
  return { usualCents, lumpy: p.lumpy, gapCents: spendingMoneyCents - usualCents };
}

/** Your week at a glance: a typical day for each weekday, and a typical day right after payday. */
export function rhythm(m: SpendModel): { weekday: Cents[]; payday: Cents } {
  const n = norm(m);
  return { weekday: m.weekday.map((w) => Math.round((m.perDayCents * w) / n)), payday: Math.round((m.perDayCents * m.payday) / n) };
}

const BILL_KINDS = new Set(["bill", "subscription", "expense", "loan_payment"]);

/**
 * The next `days` days in two halves. Organized: bills and calendar plans. Everyday: what your
 * patterns say you'll spend, by category, plus any big rare cost that's due. All in one place, so a
 * budget is a forecast of your real life rather than last month's copy.
 */
export function lifeAhead(
  m: SpendModel | null,
  today: ISODate,
  days: number,
  forecastDays: Array<{ date: ISODate; items: Array<{ kind: string; cashEffectCents: number; label: string }> }>,
  plans: Array<{ date: ISODate; cents: Cents; title: string }>,
) {
  const end = addDays(today, days - 1);
  let billsCents = 0;
  for (const d of forecastDays) {
    if (d.date < today || d.date > end) continue;
    for (const i of d.items) if (BILL_KINDS.has(i.kind) && i.cashEffectCents < 0) billsCents -= i.cashEffectCents;
  }
  const upcoming = plans.filter((p) => p.date >= today && p.date <= end && p.cents > 0);
  const plansCents = upcoming.reduce((a, p) => a + p.cents, 0);
  const p = m ? predict(m, today, end) : null;
  const everydayCents = p?.totalCents ?? 0;
  const rareCents = (p?.lumpy ?? []).reduce((a, l) => a + l.avgCents, 0);
  return {
    end,
    billsCents,
    plansCents,
    plans: upcoming,
    everydayCents,
    rareCents,
    categories: p?.byCategory.sort((a, b) => b.cents - a.cents) ?? [],
    lumpy: p?.lumpy ?? [],
    totalCents: billsCents + plansCents + everydayCents + rareCents,
  };
}

/** A typical everyday amount for each day from today to `end` (with why it's high or low), for the calendar. */
export function typicalDays(s: Snapshot, today: ISODate, end: ISODate): Record<ISODate, { cents: Cents; why: string | null }> {
  const m = spendModel(s, today);
  if (!m) return {};
  const out: Record<ISODate, { cents: Cents; why: string | null }> = {};
  for (const d of eachDay(today, end)) out[d] = typicalDay(m, d);
  for (const l of m.lumpy) if (out[l.nextAround]) out[l.nextAround]!.why = `${out[l.nextAround]!.why ? out[l.nextAround]!.why + "; " : ""}${l.category} (~${usd(l.avgCents)}) usually comes around now`;
  return out;
}

export interface Habit {
  category: string;
  /** Days a week you usually spend on it. */
  perWeek: number;
  /** A usual purchase. */
  avgCents: Cents;
  /** Expected over the next `days` days, from your patterns. */
  expectedCents: Cents;
}

/**
 * The things you spend on almost every week (lunch, transit, coffee), how often, and what the next
 * few days will likely cost. Nobody schedules these, which is why they're predicted.
 */
export function everydayHabits(s: Snapshot, today: ISODate, days = 7, m: SpendModel | null = spendModel(s, today)): Habit[] {
  if (!m) return [];
  const end = addDays(m.from, m.days - 1);
  const p = predict(m, today, addDays(today, days - 1));
  const expected = new Map(p.byCategory.map((c) => [c.category, c.cents]));
  const by = new Map<string, { dates: Set<ISODate>; n: number; total: number }>();
  for (const t of everyday(s, m.from, end)) {
    const c = t.category ?? "Other";
    if (!expected.has(c)) continue;
    const e = by.get(c) ?? { dates: new Set(), n: 0, total: 0 };
    e.dates.add(t.date);
    e.n += 1;
    e.total += t.amountCents;
    by.set(c, e);
  }
  return [...by.entries()]
    .map(([category, e]) => ({ category, perWeek: (e.dates.size / m.days) * 7, avgCents: Math.round(e.total / e.n), expectedCents: expected.get(category) ?? 0 }))
    .filter((h) => h.perWeek >= 0.75)
    .sort((a, b) => b.expectedCents - a.expectedCents);
}

/**
 * How close the forecast was last week: everyday spending it expected for the last 7 days (learned only from
 * before them, so it's a real forecast) against what you spent. Big, rare costs it predicts on their own are
 * left out of both. Null without enough history. The same in the app (Patterns.grade).
 */
export interface ForecastGrade {
  from: ISODate;
  to: ISODate;
  expectedCents: Cents;
  actualCents: Cents;
  /** How far off, as a share of what it expected (0.08 = 8%). */
  off: number;
  grade: "spot on" | "close" | "off";
}

export function forecastGrade(s: Snapshot, today: ISODate): ForecastGrade | null {
  const from = addDays(today, -7);
  const to = addDays(today, -1);
  const m = spendModel(s, from);
  if (!m) return null;
  const expectedCents = predict(m, from, to).totalCents;
  if (expectedCents < 1_000) return null;
  const rare = new Set(m.lumpy.map((l) => l.category));
  const actualCents = everyday(s, from, to).filter((t) => !rare.has(t.category ?? "Other")).reduce((a, t) => a + t.amountCents, 0);
  const off = Math.round((Math.abs(actualCents - expectedCents) / expectedCents) * 100) / 100;
  return { from, to, expectedCents, actualCents, off, grade: off <= 0.1 ? "spot on" : off <= 0.25 ? "close" : "off" };
}

/** "Last week we expected about $420 of everyday spending. You spent $455: close (8% off)." */
export function gradeLine(g: ForecastGrade): string {
  const usd = (c: Cents) => `$${Math.round(c / 100).toLocaleString("en-US")}`;
  const pct = Math.round(g.off * 100);
  const how = g.grade === "spot on" ? "spot on" : g.grade === "close" ? `close (${pct}% off)` : `${pct}% ${g.actualCents > g.expectedCents ? "more" : "less"} than expected`;
  return `Last week we expected about ${usd(g.expectedCents)} of everyday spending. You spent ${usd(g.actualCents)}: ${how}.`;
}

/**
 * The weekly check-in: last week's forecast against what happened, day by day, and the day that ran
 * furthest over its share, with the reason. One charge that was a
 * plan, one charge that wasn't on your calendar, or many smaller buys. The same in the app (Patterns.weekCheck).
 */
export interface WeekMiss {
  date: ISODate;
  /** What the forecast expected that day, and what you spent. */
  expectedCents: Cents;
  actualCents: Cents;
  reason:
    | { kind: "plan"; title: string; plannedCents: Cents; cents: Cents; description: string }
    | { kind: "unplanned"; description: string; cents: Cents }
    | { kind: "spread"; count: number };
}

export interface WeekCheck {
  days: Array<{ date: ISODate; expectedCents: Cents; actualCents: Cents }>;
  /** The day furthest over what the forecast expected, and why ($10 or more over; even in a week that came in under). */
  miss: WeekMiss | null;
}

/** `plans`: finished plans and the charges they matched (actuals.ts planResults). */
export function weekCheck(s: Snapshot, g: ForecastGrade, plans: Array<{ title: string; plannedCents: Cents; actual: { txnId: string } | null }>): WeekCheck | null {
  const m = spendModel(s, g.from);
  if (!m) return null;
  const p = predict(m, g.from, g.to);
  const rare = new Set(m.lumpy.map((l) => l.category));
  const txns = everyday(s, g.from, g.to).filter((t) => !rare.has(t.category ?? "Other"));
  const days = eachDay(g.from, g.to).map((date) => ({
    date,
    expectedCents: p.byDay[date] ?? 0,
    actualCents: txns.filter((t) => t.date === date).reduce((a, t) => a + t.amountCents, 0),
  }));
  // The day furthest over its share; ties go to the earlier day.
  const worst = days.reduce((b, d) => (d.actualCents - d.expectedCents > b.actualCents - b.expectedCents ? d : b), days[0]!);
  const gap = worst.actualCents - worst.expectedCents;
  if (gap < 1_000) return { days, miss: null };
  const day = txns.filter((t) => t.date === worst.date).sort((a, b) => b.amountCents - a.amountCents || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const top = day[0]!;
  const plan = plans.find((r) => r.actual?.txnId === top.id);
  // One charge explains it when it's at least half the gap.
  const one = top.amountCents * 2 >= gap;
  const reason: WeekMiss["reason"] = one && plan
    ? { kind: "plan", title: plan.title, plannedCents: plan.plannedCents, cents: top.amountCents, description: top.description }
    : one
      ? { kind: "unplanned", description: top.description, cents: top.amountCents }
      : { kind: "spread", count: day.length };
  return { days, miss: { date: worst.date, expectedCents: worst.expectedCents, actualCents: worst.actualCents, reason } };
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/**
 * The check-in in words: a headline for the week, the day that ran over and why, and what that means.
 * "Close: $49 under the forecast" · "Saturday was $72 more than expected: Dinner with Jordan at Osteria Nove, $91."
 * · "It was a plan, so the money was set aside. It came to $6 more than planned."
 * The same in the app (Patterns.checkInText).
 */
export function checkInText(g: ForecastGrade, c: WeekCheck): { headline: string; miss: string | null; note: string | null } {
  const usd = (n: Cents) => `$${Math.round(n / 100).toLocaleString("en-US")}`;
  const diff = g.actualCents - g.expectedCents;
  const headline = g.grade === "spot on" ? "Spot on" : g.grade === "close" ? `Close: ${usd(Math.abs(diff))} ${diff > 0 ? "over" : "under"} the forecast` : `${usd(Math.abs(diff))} ${diff > 0 ? "more" : "less"} than expected`;
  const m = c.miss;
  if (!m) return { headline, miss: null, note: null };
  const lead = `${WEEKDAYS[dayOfWeek(m.date)]} was ${usd(m.actualCents - m.expectedCents)} more than expected`;
  const r = m.reason;
  if (r.kind === "plan") {
    const extra = r.cents - r.plannedCents;
    return { headline, miss: `${lead}: ${r.title}, ${usd(r.cents)}.`, note: `It was a plan, so the money was set aside.${extra >= 200 ? ` It came to ${usd(extra)} more than planned.` : ""}` };
  }
  if (r.kind === "unplanned") return { headline, miss: `${lead}, mostly ${usd(r.cents)} at ${r.description} (not a plan).`, note: "Put things like this on your calendar and your limit sets money aside first." };
  return { headline, miss: `${lead}, across ${r.count} buys.`, note: "No one big charge: just a busier day than usual." };
}
