/**
 * How each day ahead is likely to go, from your own habits, so daily limits follow real life:
 * busier weekdays and payday get more room, quiet days less, and a trip that's due (groceries
 * every ~6 days, last one 8 days ago) gets room on the day it's likely. Pure and deterministic.
 */
import { knownWeeks } from "./usual";
import { addDays, dayOfWeek, diffDays, eachDay, type ISODate } from "../dates";
import type { Cents } from "../money";
import { isNotSpending, notSpendingTxn } from "../categories";
import type { Snapshot } from "../data/snapshot";
import { spendModel, typicalDay } from "./patterns";

export interface DueTrip {
  category: string;
  /** The day it's likely (today when it's overdue). */
  date: ISODate;
  cents: Cents;
  everyDays: number;
  lastDate: ISODate;
  overdue: boolean;
}

const ROUTINE = new Set(["Groceries", "Transport", "Car", "Personal care", "Health", "Home", "Fitness", "Services"]);

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)]! : 0;
};

/** "Not today" on a likely trip: corrections "trip_later:<category>" → { until }, while still ahead. */
export function tripLater(s: Pick<Snapshot, "corrections">, today: ISODate): Map<string, ISODate> {
  const out = new Map<string, ISODate>();
  for (const c of s.corrections) {
    if (c.kind !== "preference" || !c.matchKey.startsWith("trip_later:")) continue;
    const until = (c.value as { until?: string } | null)?.until;
    if (typeof until === "string" && until > today) out.set(c.matchKey.slice(11), until as ISODate);
  }
  return out;
}

/** Everyday things you do every few days (groceries, gas, a haircut), and when each is next due. */
export function dueTrips(s: Snapshot, today: ISODate, until: ISODate): DueTrip[] {
  const from = addDays(today, -120);
  const byCat = new Map<string, Map<ISODate, Cents>>();
  for (const t of s.transactions) {
    if (t.status !== "posted" || t.direction !== "out" || t.date < from || t.date >= today || t.calendarEventId || notSpendingTxn(t)) continue;
    const c = t.category ?? "Other";
    // Routine needs you restock on a rhythm; wants (shopping, dining out) aren't "due".
    if (!ROUTINE.has(c)) continue;
    const days = byCat.get(c) ?? new Map<ISODate, Cents>();
    days.set(t.date, (days.get(t.date) ?? 0) + t.amountCents);
    byCat.set(c, days);
  }
  const later = tripLater(s, today);
  const out: DueTrip[] = [];
  for (const [category, days] of byCat) {
    const dates = [...days.keys()].sort();
    if (dates.length < 4) continue;
    const gaps = dates.slice(1).map((d, i) => diffDays(dates[i]!, d));
    const every = median(gaps);
    // Trips, not daily habits (coffee) and not rare one-offs.
    if (every < 3 || every > 35) continue;
    const steady = gaps.filter((g) => Math.abs(g - every) <= Math.max(2, every * 0.5)).length >= gaps.length * 0.6;
    if (!steady) continue;
    const cents = median([...days.values()]);
    const last = dates[dates.length - 1]!;
    let next = addDays(last, every);
    let overdue = next < today;
    if (overdue) next = today;
    // "Not today": you said it isn't happening until then, so it starts there instead.
    const wait = later.get(category);
    if (wait && next < wait) {
      next = wait;
      overdue = false;
    }
    for (let d = next, first = true; d <= until; d = addDays(d, every), first = false) {
      out.push({ category, date: d, cents, everyDays: every, lastDate: last, overdue: overdue && first });
    }
  }
  return out;
}

/**
 * "More room on Saturdays": corrections "day_room:<weekday 0-6>" → { mult }. A weekday you gave more room
 * gets that many times its usual share of everyday money; the other days get a little less, same total.
 * A mult of 1 means you said no (or went back to usual), so it isn't suggested again.
 */
export function dayRoom(s: Pick<Snapshot, "corrections">): Record<string, number> {
  const out: Record<string, number> = {};
  for (const c of s.corrections) {
    if (c.kind !== "preference" || !c.matchKey.startsWith("day_room:")) continue;
    const wd = Number(c.matchKey.slice(9));
    const mult = Number((c.value as { mult?: number } | null)?.mult);
    if (Number.isInteger(wd) && wd >= 0 && wd <= 6 && Number.isFinite(mult) && mult >= 1 && mult <= 3) out[String(wd)] = mult;
  }
  return out;
}

export interface DayShape {
  /** Relative weight per day (1 = an average day). */
  weights: Record<ISODate, number>;
  /** Plain-words reasons a day is higher or lower than usual. */
  reasons: Record<ISODate, string[]>;
}

export function dayShape(s: Snapshot, today: ISODate, until: ISODate): DayShape | null {
  const m = spendModel(s, today);
  if (!m || m.perDayCents <= 0) return null;
  const trips = dueTrips(s, today, until);
  // The usual daily amount already includes these trips spread out; take them out, then put them on their day.
  const tripCats = new Set(trips.map((t) => t.category));
  const tripShare = Math.min(0.8, m.byCategory.filter((c) => tripCats.has(c.category)).reduce((a, c) => a + c.perDayCents, 0) / m.perDayCents);
  const expected: Record<ISODate, number> = {};
  const reasons: Record<ISODate, string[]> = {};
  const usual = weekdayHabits(s, today, () => true);
  for (const d of eachDay(today, until)) {
    const t = typicalDay(m, d);
    const onDay = trips.filter((x) => x.date === d);
    expected[d] = t.cents * (1 - tripShare) + onDay.reduce((a, x) => a + x.cents, 0);
    const why: string[] = [];
    if (t.why) why.push(t.why[0]!.toUpperCase() + t.why.slice(1));
    for (const x of onDay) {
      const ago = diffDays(x.lastDate, today);
      why.push(x.overdue ? `${x.category} likely: last time was ${ago} days ago, usually every ${x.everyDays}` : `${x.category} likely (about every ${x.everyDays} days)`);
    }
    // What this weekday's money usually goes to (habits only), so the limit has a picture.
    const top = (usual.get(dayOfWeek(d)) ?? []).filter((h) => !onDay.some((x) => x.category === h.cat)).slice(0, 3);
    if (top.length) why.push(`Usually: ${top.map((h) => `${h.cat} $${Math.round(h.cents / 100)}`).join(" · ")}`);
    if (why.length) reasons[d] = why;
  }
  const vals = Object.values(expected);
  const avg = vals.reduce((a, b) => a + b, 0) / Math.max(1, vals.length) || 1;
  // Mostly your pattern (weekends and payday where you really spend), a little even so a quiet day isn't zero.
  const weights: Record<ISODate, number> = {};
  const room = dayRoom(s);
  for (const [d, v] of Object.entries(expected)) {
    const wd = dayOfWeek(d);
    const r = room[String(wd)] ?? 1;
    weights[d] = (0.2 + 0.8 * (v / avg)) * r;
    if (r > 1) (reasons[d] ??= []).push(`More room on ${WD[wd]}: you chose this`);
  }
  return { weights, reasons };
}

/** Needs you keep buying even on a needs-only day. Dining out, coffee, shopping and fun are left out. */
const LEAN_NEEDS = new Set(["Groceries", "Transport", "Car", "Health", "Home", "Personal care", "Fitness", "Services"]);
/** The same, for categories named your own way ("Gas", "Auto", "Transportation", "Supermarket"). */
const NEED_NAME = /grocer|supermarket|food market|transport|transit|commut|\bgas\b|gasoline|fuel|parking|\btolls?\b|\bcar\b|\bauto|pharm|health|medical|doctor|dental|utilit|child ?care|daycare/i;
/** And for well-known needs merchants: gas stations, supermarkets, transit, pharmacies. */
const NEED_MERCHANT =
  /\b(shell|exxon|mobil|chevron|bp|sunoco|citgo|speedway|marathon|valero|arco|76|whole foods|trader joe'?s|shoprite|stop ?& ?shop|kroger|safeway|publix|aldi|wegmans|h-?e-?b|food lion|giant food|harris teeter|sprouts|mta|nj ?transit|septa|wmata|clipper|ventra|cvs|walgreens|rite aid)\b/i;

/** Is this a need, by one standard rule for everyone: its category, or who it was paid to. */
export function isNeedCategory(category: string | null | undefined): boolean {
  const c = category ?? "";
  return LEAN_NEEDS.has(c) || NEED_NAME.test(c);
}
export function isNeedTxn(t: { category?: string | null; description: string }): boolean {
  return isNeedCategory(t.category) || NEED_MERCHANT.test(t.description);
}
/** Needs under this much a day are grouped as "Small needs". */
const SMALL_NEED = 1_000;
const WD = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"];

/**
 * Lean days: what each day ahead needs, and nothing else. Routine trips (groceries every ~6 days)
 * land on the day they're due. Every other need follows the weekday: your average on that weekday
 * over the last 12 weeks, so gas every 8 days counts a little on every day instead of $0 on most.
 * A one-off big need (a car repair) is trimmed so it can't inflate every week.
 */
export function leanDays(s: Snapshot, today: ISODate, until: ISODate): Record<ISODate, { cents: Cents; reasons: string[] }> {
  const from = addDays(today, -84);
  const needs = s.transactions.filter(
    (t) => t.status === "posted" && t.direction === "out" && t.date >= from && t.date < today && !t.calendarEventId && t.flexible !== false && !t.excluded && !notSpendingTxn(t) && isNeedTxn(t),
  );
  const trips = dueTrips(s, today, until).filter((t) => isNeedCategory(t.category));
  const tripCats = new Set(trips.map((t) => t.category));
  const label = (t: { category?: string | null }) => t.category || "Needs";
  // Per need, per weekday: what each of those days came to.
  const days: Record<string, Map<ISODate, number>> = {};
  for (const t of needs) {
    if (tripCats.has(t.category ?? "")) continue;
    const k = `${label(t)}|${dayOfWeek(t.date)}`;
    const m = (days[k] ??= new Map());
    m.set(t.date, (m.get(t.date) ?? 0) + t.amountCents);
  }
  // The weeks there's history for, up to 12.
  const weeks = knownWeeks(s.transactions, today, 12);
  // A need is routine when it happened on 3+ days in the last 12 weeks (any weekday). Each day it
  // happened is trimmed to 3× its usual size, so one big repair doesn't count as a habit.
  const byCat = new Map<string, number[]>();
  for (const [k, m] of Object.entries(days)) {
    const cat = k.split("|")[0]!;
    byCat.set(cat, [...(byCat.get(cat) ?? []), ...m.values()]);
  }
  const habits: Array<{ cat: string; wd: number; cents: number; seen: number }> = [];
  for (const [k, m] of Object.entries(days)) {
    const [cat, wd] = k.split("|");
    const all = byCat.get(cat!)!;
    if (all.length < 3) continue;
    const cap = median(all) * 3;
    const cents = [...m.values()].reduce((a, v) => a + Math.min(v, cap), 0) / weeks;
    if (cents >= 100) habits.push({ cat: cat!, wd: Number(wd), cents, seen: m.size });
  }
  const usd = (c: number) => "$" + Math.round(c / 100);
  const out: Record<ISODate, { cents: Cents; reasons: string[] }> = {};
  for (const d of eachDay(today, until)) {
    const w = dayOfWeek(d);
    let cents = 0;
    const reasons: string[] = [];
    // Small needs (under $10 each) are one line, so a lean day isn't a list of $3 crumbs.
    const small: typeof habits = [];
    for (const h of habits.filter((x) => x.wd === w).sort((a, b) => b.cents - a.cents)) {
      cents += h.cents;
      if (h.cents < SMALL_NEED) small.push(h);
      else reasons.push(`${h.cat} ${usd(h.cents)} · usual for ${WD[w]}`);
    }
    if (small.length === 1) reasons.push(`${small[0]!.cat} ${usd(small[0]!.cents)} · usual for ${WD[w]}`);
    else if (small.length > 1) {
      const sum = small.reduce((a, h) => a + h.cents, 0);
      reasons.push(`Small needs ${usd(sum)} · ${small.map((h) => `${h.cat.toLowerCase()} ${usd(h.cents)}`).join(", ")}`);
    }
    for (const t of trips.filter((x) => x.date === d)) {
      cents += t.cents;
      reasons.push(`${t.category} ${usd(t.cents)} · likely, you go about every ${t.everyDays} days`);
    }
    out[d] = { cents: Math.round(cents / 100) * 100, reasons: reasons.length ? ["Lean: needs only", ...reasons] : ["Lean: needs only. Nothing routine today"] };
  }
  return out;
}

/**
 * Your everyday habits by weekday: a category counts on a weekday when it happened on that weekday
 * in at least 4 of the last 12 weeks, at its typical (median) amount scaled by how often. Biggest first.
 */
export function weekdayHabits(s: Snapshot, today: ISODate, keep: (category: string) => boolean): Map<number, Array<{ cat: string; cents: number; seen: number }>> {
  const from = addDays(today, -84);
  const BILLS = new Set(["Housing", "Utilities", "Insurance", "Subscriptions", "Debt", "Savings", "Fees"]);
  const days: Record<string, Map<ISODate, number>> = {};
  for (const t of s.transactions) {
    const c = t.category ?? "Other";
    if (t.status !== "posted" || t.direction !== "out" || t.date < from || t.date >= today || t.calendarEventId || t.flexible === false || notSpendingTxn(t) || BILLS.has(c) || !keep(c)) continue;
    const k = `${c}|${dayOfWeek(t.date)}`;
    const m = (days[k] ??= new Map());
    m.set(t.date, (m.get(t.date) ?? 0) + t.amountCents);
  }
  const out = new Map<number, Array<{ cat: string; cents: number; seen: number }>>();
  for (const [k, m] of Object.entries(days)) {
    if (m.size < 4) continue;
    const [cat, wd] = k.split("|");
    const cents = median([...m.values()]) * Math.min(1, m.size / 12);
    if (cents < 100) continue;
    out.set(Number(wd), [...(out.get(Number(wd)) ?? []), { cat: cat!, cents, seen: m.size }]);
  }
  for (const list of out.values()) list.sort((a, b) => b.cents - a.cents);
  return out;
}
