/**
 * Plan › Days: every day ahead, one line each (its limit and where your balance lands), the lowest
 * day, and, below your minimum, how much to move and by when. Pure, shared by the website and the iPhone.
 */
import { addDays, dayOfWeek, nextBusinessDay, type ISODate } from "../dates";
import type { Cents } from "../money";
import { notSpendingTxn } from "../categories";
import { everydayCash } from "../engine/everyday-cash";
import type { EngineInput, Forecast } from "../engine/types";
import type { DailyPlan } from "../engine/advisor";
import type { Snapshot } from "../data/snapshot";
import { dayRoom, isNeedTxn } from "./day-shape";
import { paceLimit, type SpendToday } from "./spend-today";

/** A calendar plan on a day: what it's set to cost, and what it takes from that day's limit. */
export interface DayPlan {
  id: string;
  date: ISODate;
  title: string;
  /** Shown on the day (its cap, or its estimate). */
  cents: Cents;
  /** What it takes from the day's limit. */
  capCents: Cents;
  /** Above zero when it's meant to cost something. */
  plannedCents: Cents;
}

export interface DayLimit {
  /** Left to spend (today: after what's already spent). */
  cents: Cents;
  /** This pay period's limit; later ones are a first look (~). */
  firm: boolean;
  reasons: string[];
  spent: Cents;
}

export interface PlanDayRow {
  date: ISODate;
  limit: DayLimit | null;
  /** End of day if you keep to your limits (card purchases leave cash with their statement). */
  land: Cents | null;
  /** End of day at your usual pace. */
  usualLand: Cents | null;
  /** What makes the day matter, in a few words: its plan, or its biggest bill or paycheck. */
  label: string | null;
  plans: DayPlan[];
  hasIn: boolean;
  hasOut: boolean;
  tripLikely: boolean;
  lean: boolean;
  low: boolean;
  /** Below your minimum from here: the move goes on this day. */
  moveHere: boolean;
  /** What the day's everyday limit is, plans aside (for its weekday history). */
  everydayLimit: Cents;
}

export interface PlanDays {
  rows: PlanDayRow[];
  /** The lowest day at your limits. */
  limitsLow: { date: ISODate; cents: Cents };
  /** To move so you stay above your minimum at your usual pace (0 when you do). */
  need: Cents;
  firstUnder: ISODate | null;
  moveBy: ISODate;
  /** The savings to move it from (never a protected goal's account). */
  from: { id: string; name: string } | null;
  /** The short list: two weeks, plus the lowest day when it's further out. */
  short: ISODate[];
  /**
   * A card bill not yet closed, at your limits: what's on it now and scheduled (the forecast item),
   * plus the everyday spending and plans that go on it before it closes. By forecast item id.
   * End of day already counts all of it on the day it's paid; this makes the bill's line say so.
   */
  cardAtLimits: Record<string, { onCard: Cents; toCome: Cents }>;
}

/** What goes on a card's bill (due that day) at your limits: everyday spending and plans before it closes. */
const cardToCome = (cash: ReturnType<typeof everydayCash>) => (accountId: string, dueDate: ISODate): Cents => {
  const key = `${accountId}|${dueDate}`;
  return Math.round((cash.onStatement.get(key) ?? 0) + (cash.plansOnStatement.get(key) ?? 0));
};

/**
 * The same for the account screen: one card's bill at your limits, on top of what's on it now and
 * scheduled. Exactly what Day by day takes from cash on the due date.
 */
export function cardBillToCome(input: EngineInput, f: Forecast, m: { plan: DailyPlan; baselineByDay: Record<ISODate, Cents> }, accountId: string, dueDate: ISODate): Cents {
  const baseOn = (d: ISODate) => m.plan.days.find((x) => x.date === d)?.baseCents ?? m.baselineByDay[d] ?? 0;
  return cardToCome(everydayCash(input, f, baseOn))(accountId, dueDate);
}

export function planDays(
  s: Pick<Snapshot, "accounts" | "goals">,
  input: EngineInput,
  f: Forecast,
  real: Cents[],
  m: { plan: DailyPlan; baselineByDay: Record<ISODate, Cents>; leanDates: ISODate[]; leanReasons: Record<ISODate, string[]> },
  plans: DayPlan[] = [],
  /** Today's number and the budget's pace (spend-today.ts): with it, each day's limit follows both rules. */
  st: SpendToday | null = null,
): PlanDays {
  const today = input.today;
  const capOf = new Map(m.plan.days.map((d) => [d.date, d]));
  const leanSet = new Set(m.leanDates);
  const realOn = (d: ISODate): number | null => {
    const i = f.days.findIndex((x) => x.date === d);
    return i < 0 ? null : real[i]!;
  };
  // Lands at: your balance that night if you keep to your limits (the plan), with card purchases
  // leaving cash when their statement is paid. Your usual pace is in each day's detail.
  // With a budget, a day's everyday amount is the lower of cash's and the budget's pace (spend-today.ts).
  const cashBase = (d: ISODate) => m.plan.days.find((x) => x.date === d)?.baseCents ?? m.baselineByDay[d] ?? 0;
  const todayEvents = m.plan.days.find((x) => x.date === today)?.eventCents ?? 0;
  const baseOn = (d: ISODate) => (d === today ? Math.max(0, paceLimit(st, today, d, cashBase(d), todayEvents) - todayEvents) : paceLimit(st, today, d, cashBase(d), 0));
  const cash = everydayCash(input, f, baseOn);
  const atLimits = new Map(f.days.map((d, i) => [d.date, d.closingCents - cash.cumulative[i]!]));
  const limitsLow = [...atLimits.entries()].reduce((b, e) => (e[1] < b[1] ? e : b), [f.days[0]!.date, Infinity] as [ISODate, number]);
  // Below your minimum at your usual pace (the cautious view): how much to move, from where, by when.
  const usualLow = f.days.reduce((b, d) => { const v = realOn(d.date); return v != null && (b == null || v < b.cents) ? { date: d.date, cents: v } : b; }, null as { date: ISODate; cents: number } | null);
  // The first day your balance goes under your minimum is when money has to be there; it's sized to
  // cover the lowest point after it, so one move covers every dip.
  const firstUnder = usualLow && usualLow.cents < f.floorCents ? f.days.find((d) => { const v = realOn(d.date); return v != null && v < f.floorCents; })?.date ?? usualLow.date : null;
  const need = firstUnder && usualLow ? Math.ceil((f.floorCents - usualLow.cents) / 5_000) * 5_000 : 0;
  const protectedIds = new Set(s.goals.filter((g) => g.protected).map((g) => g.accountId));
  const fromAcct = need ? s.accounts.filter((a) => a.kind === "savings" && !a.archived && !protectedIds.has(a.id) && (a.balanceCents ?? 0) > 0).sort((a, b) => (b.balanceCents ?? 0) - (a.balanceCents ?? 0))[0] : undefined;
  let moveBy = firstUnder ? addDays(firstUnder, -1) : today;
  while (moveBy > today && nextBusinessDay(moveBy) !== moveBy) moveBy = addDays(moveBy, -1);
  if (moveBy < today) moveBy = today;
  const plansOn = (d: ISODate) => plans.filter((p) => p.date === d);
  const limit = (d: ISODate): DayLimit | null => {
    const c = capOf.get(d);
    if (c) return { cents: paceLimit(st, today, d, c.baseCents, c.eventCents), firm: true, reasons: c.reasons ?? [], spent: c.date === today ? c.spentCents ?? 0 : 0 };
    const base = m.baselineByDay[d];
    if (base == null) return null;
    return { cents: paceLimit(st, today, d, base, plansOn(d).reduce((t, p) => t + p.capCents, 0)), firm: false, reasons: m.leanReasons[d] ?? [], spent: 0 };
  };
  const rows = f.days.map((d): PlanDayRow => {
    const l = limit(d.date);
    const ps = plansOn(d.date);
    const big = [...d.items].sort((x, y) => Math.abs(y.cashEffectCents) - Math.abs(x.cashEffectCents))[0];
    return {
      date: d.date,
      limit: l,
      land: atLimits.get(d.date) ?? realOn(d.date),
      usualLand: realOn(d.date),
      label: ps.find((p) => p.plannedCents > 0)?.title ?? (big && Math.abs(big.cashEffectCents) >= 2_500 ? big.label : null),
      // Only plans that cost something: a work meeting is not a money item.
      plans: ps.filter((p) => p.plannedCents > 0 || p.capCents > 0),
      hasIn: d.items.some((i) => i.cashEffectCents > 0),
      // A bill or payment, not everyday spending already done (a lunch isn't a bill).
      hasOut: d.items.some((i) => i.cashEffectCents < 0 && !(i.source === "one_time" && i.kind === "expense")),
      // A likely shop, unless that day already has it scheduled (groceries bill on the day): the open day shows the same.
      tripLikely: !!l?.reasons.some((r) => {
        const what = r.match(/^(.+?) likely/)?.[1]?.toLowerCase();
        return !!what && ![...d.items, ...d.nonCashItems].some((it) => (it.category ?? "").toLowerCase() === what || it.label.toLowerCase().includes(what));
      }),
      lean: leanSet.has(d.date),
      low: d.date === limitsLow[0],
      moveHere: need > 0 && firstUnder === d.date,
      everydayLimit: l ? Math.max(0, l.cents + l.spent - ps.reduce((t, p) => t + p.capCents, 0)) : 0,
    };
  });
  // The short list always shows the lowest day, even when it's further out.
  const lowIdx = f.days.findIndex((d) => d.date === limitsLow[0]);
  const short = (lowIdx >= 14 ? [...f.days.slice(0, 13), f.days[lowIdx]!] : f.days.slice(0, 14)).map((d) => d.date);
  const cardAtLimits: Record<string, { onCard: Cents; toCome: Cents }> = {};
  const toComeOn = cardToCome(cash);
  for (const c of f.cards) {
    for (const st of c.statements) {
      const toCome = toComeOn(c.accountId, st.dueDate);
      const id = `card:${c.accountId}:${st.closingDate}`;
      const item = f.days.flatMap((d) => d.items).find((it) => it.id === id);
      if (item && toCome > 0) cardAtLimits[id] = { onCard: -item.cashEffectCents, toCome };
    }
  }
  return {
    cardAtLimits,
    rows,
    limitsLow: { date: limitsLow[0], cents: limitsLow[1] },
    need,
    firstUnder,
    moveBy,
    from: fromAcct ? { id: fromAcct.id, name: fromAcct.name } : null,
    short,
  };
}

export interface PastWeekday {
  date: ISODate;
  needs: Cents;
  extras: Cents;
  total: Cents;
}

/**
 * How that weekday usually goes: your last six of them, what you spent on everyday things each time,
 * against this day's everyday limit (plans aside). Null when none of them had any spending.
 */
export function pastWeekdays(s: Pick<Snapshot, "transactions">, today: ISODate, date: ISODate, everydayLimit: Cents): { days: PastWeekday[]; typical: Cents; within: number; scale: number } | null {
  let last = addDays(today, -1);
  while (dayOfWeek(last) !== dayOfWeek(date)) last = addDays(last, -1);
  const dates = Array.from({ length: 6 }, (_, k) => addDays(last, -7 * (5 - k)));
  const counts = (t: Snapshot["transactions"][number]) => t.status === "posted" && t.direction === "out" && t.flexible !== false && !t.calendarEventId && !t.excluded && !notSpendingTxn(t);
  const days = dates.map((d) => {
    const txns = s.transactions.filter((t) => t.date === d && counts(t));
    const needs = txns.filter((t) => isNeedTxn(t)).reduce((a, t) => a + t.amountCents, 0);
    const total = txns.reduce((a, t) => a + t.amountCents, 0);
    return { date: d, needs, extras: total - needs, total };
  });
  if (days.every((x) => x.total === 0)) return null;
  const med = (xs: number[]) => {
    const v = [...xs].sort((a, b) => a - b);
    return Math.round((v[2]! + v[3]!) / 2);
  };
  // The typical day: the median, so one big day doesn't set it.
  const typical = med(days.map((x) => x.total));
  // Scaled to the ordinary days: a day far bigger than the rest reaches the top.
  const sorted = days.map((x) => x.total).sort((a, b) => b - a);
  const scale = Math.max(everydayLimit * 1.25, sorted[0]! > sorted[1]! * 2 ? sorted[1]! : sorted[0]!, 1);
  return { days, typical, within: days.filter((x) => x.total <= everydayLimit + 100).length, scale };
}

export interface RoomSuggestion {
  /** 0 = Sunday. */
  weekday: number;
  /** The next one of them. */
  date: ISODate;
  /** What that weekday usually comes to (your last six). */
  typical: Cents;
  /** Its everyday limit now. */
  limit: Cents;
  /** How much more of a share it would get. */
  mult: number;
}

/**
 * A weekday that keeps running over its limit (4+ of the last 6, by $15+ and a quarter more): offer it
 * more room, taken a little from the other days. Only a suggestion: nothing changes unless you say yes,
 * and a weekday you answered (yes or no) isn't offered again. The biggest gap in the week ahead wins.
 */
export function roomSuggestion(s: Pick<Snapshot, "transactions" | "corrections">, today: ISODate, rows: PlanDayRow[]): RoomSuggestion | null {
  const room = dayRoom(s);
  let best: RoomSuggestion | null = null;
  for (const r of rows.slice(1, 8)) {
    if (!r.limit || r.lean || r.everydayLimit <= 0) continue;
    const wd = dayOfWeek(r.date);
    if (room[String(wd)] !== undefined) continue;
    const pw = pastWeekdays(s, today, r.date, r.everydayLimit);
    if (!pw || pw.within > 2) continue;
    const gap = pw.typical - r.everydayLimit;
    if (gap < 1_500 || pw.typical < r.everydayLimit * 1.25) continue;
    if (best && gap <= best.typical - best.limit) continue;
    best = { weekday: wd, date: r.date, typical: pw.typical, limit: r.everydayLimit, mult: Math.min(2, Math.round((pw.typical / r.everydayLimit) * 10) / 10) };
  }
  return best;
}
