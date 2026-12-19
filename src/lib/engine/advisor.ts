import { addDays, diffDays, formatShort, type ISODate } from "../dates";
import { allocate, formatCents, friendlyRoundDown, friendlyRoundUp, type Cents } from "../money";
import { everydayPaySplit } from "./everyday-cash";
import { spendingBaseline, spentOn, type SpendingBaseline } from "./spending";
import type { EngineInput, Forecast } from "./types";

// ---------------------------------------------------------------------------
// Safe-to-spend allowance
// ---------------------------------------------------------------------------

export interface PayPeriod {
  start: ISODate;
  end: ISODate;
  days: number;
  /** Income that starts this period (undefined for the current, already-started period). */
  startsWithIncome: boolean;
  dailyRateCents: Cents;
  budgetCents: Cents;
}

export type AllowanceStatus = "ok" | "tight" | "shortfall";

export interface Allowance {
  status: AllowanceStatus;
  /** Most you could spend today without any future day dropping below your minimum. */
  safeToSpendCents: Cents;
  /**
   * How far cash dips below the floor before any flexible spending (0 if none). A cash-flow problem:
   * it's fixed by moving money in, and only cuts spending when spending would deepen it.
   */
  shortfallCents: Cents;
  shortfallDate: ISODate | null;
  /** Even daily rate you could sustain every day of the horizon. */
  sustainableDailyCents: Cents;
  periods: PayPeriod[];
  current: PayPeriod;
  explanation: string[];
  /**
   * Your cash is held for a bill until this day, but your card has room: put everyday spending on the
   * card until then (it's paid later, from later paychecks), and the limits assume you do.
   */
  cardFirst?: { accountId: string; until: ISODate } | null;
  /**
   * Per forecast day: the most a debit purchase that day can be, taken out of that pay period's
   * everyday money, without any later day going below the floor. Everyday money you'd put on a card
   * isn't in your account until its bill, so swapping it for cash now can dip below it first.
   * (null: no limit beyond the pay period's own money.)
   */
  cashRoomCents: Array<Cents | null>;
  /** The day that holds today's limit down: the bill everyday spending has to leave room for. */
  bindDate: ISODate;
}

/** How everyday spending is paid: each card's share; the rest is debit (leaves cash that day). */
export type PaySplit = Array<{ accountId: string; share: number }>;

/**
 * When a dollar of everyday spending on each day leaves cash: debit the same day, a card's share on
 * the pay date of the statement it lands on (the forecast's last day, if that's past it).
 */
function spendTiming(forecast: Forecast, split: PaySplit) {
  const days = forecast.days;
  const index = new Map(days.map((d, i) => [d.date, i]));
  const debit = Math.max(0, 1 - split.reduce((t, x) => t + x.share, 0));
  const cards = split.map((x) => {
    const sts = forecast.cards.find((c) => c.accountId === x.accountId)?.statements ?? [];
    const pay = days.map((d) => {
      const st = sts.find((st) => st.closingDate >= d.date);
      const j = st ? index.get(st.payDate ?? st.dueDate) : undefined;
      // Paid after the forecast ends: count it on the last day, so it still has to fit.
      return j ?? days.length - 1;
    });
    return { share: x.share, pay };
  });
  /** Cash out by day k from spending 1¢ a day on days a..b. */
  return (a: number, b: number, k: number): number => {
    let w = debit * Math.max(0, Math.min(b, k) - a + 1);
    for (const c of cards) {
      let n = 0;
      for (let j = a; j <= b; j++) if (c.pay[j]! <= k) n++;
      w += c.share * n;
    }
    return w;
  };
}

interface Split {
  aStar: number;
  periods: PayPeriod[];
  /** The day that holds this period's rate down. */
  bind: number;
  room: Array<number | null>;
}

function splitPeriods(forecast: Forecast, slack: number[], bounds: Array<[number, number, boolean]>, split: PaySplit): Split | null {
  const days = forecast.days;
  const n = days.length;
  const W = spendTiming(forecast, split);
  let aStar = Number.POSITIVE_INFINITY;
  for (let k = 0; k < n; k++) {
    const w = W(0, n - 1, k);
    if (w > 0) aStar = Math.min(aStar, Math.floor(slack[k]! / w));
  }
  if (!Number.isFinite(aStar)) return null;
  aStar = Math.max(0, aStar);

  const spentBefore = new Array<number>(n).fill(0); // cash out by day k from earlier periods
  const periods: PayPeriod[] = [];
  let bind = 0;
  for (const [pi, [a, b, inc]] of bounds.entries()) {
    const len = b - a + 1;
    let rate = Number.POSITIVE_INFINITY;
    for (let k = a; k < n; k++) {
      const w = W(a, b, k);
      if (w <= 0) continue;
      const room = slack[k]! - spentBefore[k]! - aStar * W(b + 1, n - 1, k); // later days reserved at a*
      const r = Math.floor(room / w);
      if (r < rate) {
        rate = r;
        if (pi === 0) bind = k;
      }
    }
    rate = Number.isFinite(rate) ? Math.max(aStar, Math.max(0, rate)) : aStar;
    for (let k = a; k < n; k++) spentBefore[k]! += rate * W(a, b, k);
    periods.push({
      start: days[a]!.date,
      end: days[b]!.date,
      days: len,
      startsWithIncome: inc,
      dailyRateCents: rate,
      budgetCents: rate * len,
    });
  }
  // A debit purchase of X in period [a,b] in place of X of its everyday money: by day k, cash is down
  // X·(1 − share of that money already out by k), and has to stay within what's left over at k.
  const room = new Array<number | null>(n).fill(null);
  for (const [a, b] of bounds) {
    const len = b - a + 1;
    let low = Number.POSITIVE_INFINITY;
    for (let k = n - 1; k >= a; k--) {
      const gone = 1 - W(a, b, k) / len;
      if (gone > 1e-9) low = Math.min(low, Math.max(0, slack[k]! - spentBefore[k]!) / gone);
      if (k <= b) room[k] = Number.isFinite(low) ? Math.floor(low) : null;
    }
  }
  return { aStar, periods, bind, room };
}

/**
 * Split flexible money across pay periods.
 *
 * slack(d) = closing(d) − floor. Everyday spending leaves cash when it's really paid: debit the same
 * day, card purchases on their statement's pay date. The sustainable rate a* is the largest daily
 * amount that, spent every day from today, keeps every day ≥ floor. Each pay period then gets the
 * largest rate that still leaves a* per day for every later day, so near-term money never borrows
 * from a later bill.
 *
 * So a card bill that's already set (last month's statement) is a cash-flow matter: if it takes your
 * cash below the floor, that's fixed by moving money in, and spending you put on the card now is
 * limited by next month's bill instead: what your paychecks can pay without savings.
 */
export function computeAllowance(forecast: Forecast, split: PaySplit = []): Allowance {
  const floor = forecast.floorCents;
  const days = forecast.days;
  const slack = days.map((d) => d.closingCents - floor);
  const minSlack = Math.min(...slack);
  const minIdx = slack.indexOf(minSlack);
  const explanation: string[] = [];

  // Pay periods: split at each cash income date after today.
  const incomeIdx: number[] = [];
  days.forEach((d, i) => {
    if (i > 0 && d.items.some((it) => it.kind === "income" && it.cashEffectCents > 0)) incomeIdx.push(i);
  });
  let bounds: Array<[number, number, boolean]> = [];
  if (incomeIdx.length === 0) {
    for (let s = 0; s < days.length; s += 14) bounds.push([s, Math.min(days.length - 1, s + 13), false]);
  } else {
    let s = 0;
    for (const i of incomeIdx) {
      if (i > s) bounds.push([s, i - 1, s > 0]);
      s = i;
    }
    bounds.push([s, days.length - 1, true]);
    bounds = bounds.filter(([a, b]) => b >= a);
  }

  let res = splitPeriods(forecast, slack, bounds, split) ?? splitPeriods(forecast, slack, bounds, [])!;
  // Cash is held for a bill, but the card has room: spending on the card until then keeps limits.
  let cardFirst: Allowance["cardFirst"] = null;
  const main = [...split].sort((x, y) => y.share - x.share)[0];
  if (main && split.reduce((t, x) => t + x.share, 0) < 0.999) {
    const onCard = splitPeriods(forecast, slack, bounds, [{ accountId: main.accountId, share: 1 }]);
    const now = res.periods[0]!.dailyRateCents;
    if (onCard && onCard.periods[0]!.dailyRateCents >= now + 500 && onCard.periods[0]!.dailyRateCents >= now * 1.2) {
      cardFirst = { accountId: main.accountId, until: days[res.bind]!.date };
      res = onCard;
    }
  }
  const { aStar, periods } = res;
  const current = periods[0]!;

  // Name the biggest payments behind the lowest point, so it isn't a mystery.
  const outs = days
    .slice(0, minIdx + 1)
    .flatMap((d) => d.items.filter((it) => it.cashEffectCents < 0))
    .sort((x, y) => x.cashEffectCents - y.cashEffectCents)
    .slice(0, 2);
  const nextIncome = days.slice(minIdx + 1).find((d) => d.items.some((it) => it.kind === "income" && it.cashEffectCents > 0));
  const cause = outs.length
    ? ` Mainly ${outs.map((it) => `${it.label} (${formatCents(-it.cashEffectCents)} on ${formatShort(it.date)})`).join(" and ")}${nextIncome ? `, before your next income on ${formatShort(nextIncome.date)}` : ""}.`
    : "";

  if (minSlack < 0 && current.dailyRateCents === 0) {
    explanation.push(
      `Even if you spend nothing extra, your account is on track to drop ${formatCents(-minSlack)} below your ${formatCents(floor)} minimum on ${formatShort(days[minIdx]!.date)}.${cause}`,
      "So everyday spending is set to $0 for now, to protect your bills. To fix it: move money from savings, pay less on a card this month, push back a bill, or add income. What if shows the options.",
    );
    return {
      status: "shortfall",
      safeToSpendCents: 0,
      shortfallCents: -minSlack,
      shortfallDate: days[minIdx]!.date,
      sustainableDailyCents: 0,
      periods,
      current,
      explanation,
      cardFirst,
      cashRoomCents: res.room,
      bindDate: days[res.bind]!.date,
    };
  }

  const status: AllowanceStatus = current.dailyRateCents < 1_500 || minSlack < floor * 0.25 ? "tight" : "ok";
  if (minSlack < 0) {
    explanation.push(
      `Your account is on track to drop ${formatCents(-minSlack)} below your ${formatCents(floor)} minimum on ${formatShort(days[minIdx]!.date)}.${cause} Move that much in before then.`,
      `That's cash flow, not spending: what you put on your card now is paid later, so your limits stay at what next month's card bill can take.`,
    );
  } else {
    explanation.push(
      `Lowest projected cash is ${formatCents(days[minIdx]!.closingCents)} on ${formatShort(days[minIdx]!.date)}, ${formatCents(minSlack)} above your minimum.`,
      `This pay period (${formatShort(current.start)}–${formatShort(current.end)}) can absorb ${formatCents(current.budgetCents)} of flexible spending while every bill, card payment and savings transfer still clears.`,
    );
  }
  if (cardFirst) {
    explanation.push(`Your cash is set aside for bills until ${formatShort(cardFirst.until)}: put everyday spending on your card until then. It's paid later, from later paychecks.`);
  }
  return {
    status,
    safeToSpendCents: Math.max(0, minSlack),
    shortfallCents: Math.max(0, -minSlack),
    shortfallDate: minSlack < 0 ? days[minIdx]!.date : null,
    sustainableDailyCents: aStar,
    periods,
    current,
    explanation,
    cardFirst,
    cashRoomCents: res.room,
    bindDate: days[res.bind]!.date,
  };
}

// ---------------------------------------------------------------------------
// Events and daily caps
// ---------------------------------------------------------------------------

export type Recommendation = "proceed" | "cheaper" | "postpone" | "skip";

export interface PlannedEvent {
  id: string;
  title: string;
  date: ISODate;
  estimateCents: Cents;
  /** true when the estimate is confirmed by the user rather than guessed. */
  estimateConfirmed: boolean;
  /** User-chosen cap; overrides the computed cap. */
  userCapCents?: Cents | null;
  /** User's decision, if they've made one. */
  decision?: Recommendation | null;
  essential?: boolean;
  /** Paid with this account (card → shows up on a statement). */
  paymentAccountId?: string | null;
  /** Hidden as a duplicate of another event. */
  duplicateOf?: string | null;
  needsEstimate?: boolean;
}

export interface EventAdvice {
  eventId: string;
  recommendation: Recommendation;
  /** Suggested spending cap for the event (0 for skip/postpone). */
  capCents: Cents;
  estimateCents: Cents;
  reason: string;
  suggestedDate?: ISODate;
  impacts: string[];
  /** Follows a decision the user already made. */
  userDecided: boolean;
}

export interface DayCap {
  date: ISODate;
  baseCents: Cents;
  eventCents: Cents;
  capCents: Cents;
  spentCents: Cents;
  remainingCents: Cents;
  eventIds: string[];
  /** Why this day has more or less room than usual (from your habits). */
  reasons?: string[];
  /** The pay period is short: this day's limit is needs only. */
  lean?: boolean;
}

export interface DailyPlan {
  allowance: Allowance;
  /** Pool for the current period after holding back the unseen-plans buffer. */
  poolCents: Cents;
  bufferCents: Cents;
  days: DayCap[];
  advice: EventAdvice[];
  baseline: SpendingBaseline;
  todayCap: DayCap;
  notes: string[];
}

export interface PlanOptions {
  /** Calendar coverage is incomplete (missing, failed or stale calendars). */
  calendarIncomplete: boolean;
  /** How busy each day usually is (1 = average), from your habits; everyday money follows it. */
  dayWeights?: Record<ISODate, number>;
  dayReasons?: Record<ISODate, string[]>;
}

/**
 * Turn the allowance into realistic daily caps, reserving money for calendar
 * events and spreading the rest by the user's historical weekday pattern.
 */
export function planDailySpending(
  input: EngineInput,
  forecast: Forecast,
  events: PlannedEvent[],
  options: PlanOptions,
): DailyPlan {
  const allowance = computeAllowance(forecast, everydayPaySplit(input));
  const baseline = spendingBaseline(input);
  const notes: string[] = [];
  const active = events
    .filter((e) => !e.duplicateOf && e.date >= forecast.startDate && e.date <= forecast.endDate)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : 1));

  const advice: EventAdvice[] = [];
  const periodIndex = (date: ISODate) => allowance.periods.findIndex((p) => date >= p.start && date <= p.end);
  // Event money left per period.
  const pct = options.calendarIncomplete ? Math.min(50, Math.max(0, input.settings.unseenPlansBufferPct)) : 0;
  // Whole dollars (rounded down), so spare cash, its gaps and savings moves all add up as shown.
  const periodPools = allowance.periods.map((p) => Math.floor((p.budgetCents - Math.round((p.budgetCents * pct) / 100)) / 100) * 100);
  const bufferCents = Math.round((allowance.current.budgetCents * pct) / 100);
  if (pct > 0 && bufferCents > 0) {
    notes.push(
      `${formatCents(bufferCents)} is kept aside this pay period, just in case. Some of your calendars aren't connected or didn't sync, so there may be plans we can't see yet.`,
    );
  }
  // Keep at least half of normal daily spending for non-event days.
  const essentialPerDay = baseline.reliable ? Math.round(baseline.avgDailyCents * 0.5) : 0;
  const eventRoom = allowance.periods.map((p, i) => Math.max(0, periodPools[i]! - essentialPerDay * p.days));

  // Pass 1: user-decided and essential events claim money first.
  const ordered = [
    ...active.filter((e) => e.decision || e.essential),
    ...active.filter((e) => !e.decision && !e.essential),
  ];
  for (const e of ordered) {
    const pi = periodIndex(e.date);
    const want = e.userCapCents ?? e.estimateCents;
    const impacts = eventImpacts(input, forecast, e, want);
    if (pi < 0) continue;

    if (e.decision) {
      const cap = e.decision === "skip" || e.decision === "postpone" ? 0 : want;
      eventRoom[pi] = eventRoom[pi]! - cap;
      advice.push({
        eventId: e.id,
        recommendation: e.decision,
        capCents: cap,
        estimateCents: e.estimateCents,
        reason: decidedReason(e.decision, cap),
        impacts,
        userDecided: true,
      });
      continue;
    }
    if (e.needsEstimate && want === 0) {
      advice.push({
        eventId: e.id,
        recommendation: "proceed",
        capCents: 0,
        estimateCents: 0,
        reason: "No cost estimate yet. Add one so it can be planned for.",
        impacts,
        userDecided: false,
      });
      continue;
    }
    if (want === 0) {
      advice.push({
        eventId: e.id,
        recommendation: "proceed",
        capCents: 0,
        estimateCents: 0,
        reason: "No spending expected.",
        impacts,
        userDecided: false,
      });
      continue;
    }

    const room = eventRoom[pi]!;
    if (allowance.status === "shortfall" && !e.essential) {
      const later = laterPeriodWithRoom(allowance, eventRoom, pi, want);
      advice.push({
        eventId: e.id,
        recommendation: later != null ? "postpone" : "skip",
        capCents: 0,
        estimateCents: e.estimateCents,
        suggestedDate: later != null ? allowance.periods[later]!.start : undefined,
        reason:
          later != null
            ? `Cash is projected to fall below your minimum; after ${formatShort(allowance.periods[later]!.start)} there's room for it.`
            : "Cash is projected to fall below your minimum. Skipping keeps bills and card payments covered.",
        impacts,
        userDecided: false,
      });
      continue;
    }
    if (want <= room) {
      const cap = Math.min(friendlyRoundUp(want), room);
      eventRoom[pi] = room - cap;
      advice.push({
        eventId: e.id,
        recommendation: "proceed",
        capCents: cap,
        estimateCents: e.estimateCents,
        reason: `Fits this pay period. Keep it under ${formatCents(cap)}.`,
        impacts,
        userDecided: false,
      });
    } else if (room >= Math.round(want * 0.6) || e.essential) {
      const cap = Math.max(0, friendlyRoundDown(room));
      eventRoom[pi] = room - cap;
      advice.push({
        eventId: e.id,
        recommendation: "cheaper",
        capCents: cap,
        estimateCents: e.estimateCents,
        reason:
          cap > 0
            ? `Only ${formatCents(cap)} fits this period (estimate ${formatCents(want)}). A cheaper version keeps you on track.`
            : `Nothing is left for it this period (estimate ${formatCents(want)}).`,
        impacts,
        userDecided: false,
      });
    } else {
      const later = laterPeriodWithRoom(allowance, eventRoom, pi, want);
      if (later != null) {
        eventRoom[later] = eventRoom[later]! - want;
        advice.push({
          eventId: e.id,
          recommendation: "postpone",
          capCents: 0,
          estimateCents: e.estimateCents,
          suggestedDate: allowance.periods[later]!.start,
          reason: `Doesn't fit before payday (only ${formatCents(Math.max(0, room))} free). It fits on or after ${formatShort(allowance.periods[later]!.start)}.`,
          impacts,
          userDecided: false,
        });
      } else {
        advice.push({
          eventId: e.id,
          recommendation: "skip",
          capCents: 0,
          estimateCents: e.estimateCents,
          reason: `At ${formatCents(want)} it doesn't fit in any pay period in this forecast without cutting into bills, card payments or savings.`,
          impacts,
          userDecided: false,
        });
      }
    }
  }

  // Daily caps for the current period.
  const cur = allowance.current;
  const curDates: ISODate[] = [];
  for (let d = cur.start; d <= cur.end; d = addDays(d, 1)) curDates.push(d);
  const eventCapsByDate = new Map<ISODate, { cents: Cents; ids: string[] }>();
  for (const a of advice) {
    const ev = active.find((e) => e.id === a.eventId)!;
    if (ev.date > cur.end) continue;
    const entry = eventCapsByDate.get(ev.date) ?? { cents: 0, ids: [] };
    entry.cents += a.capCents;
    entry.ids.push(ev.id);
    eventCapsByDate.set(ev.date, entry);
  }
  const eventTotal = [...eventCapsByDate.values()].reduce((s, e) => s + e.cents, 0);
  const leftover = Math.max(0, periodPools[0]! - eventTotal);
  // Everyday money follows your usual rhythm (busier weekdays, payday, a grocery run that's due),
  // or is even when there isn't enough history. Plan days get their plan's cap on top.
  const base = allocate(leftover, curDates.map((d) => Math.max(0.1, options.dayWeights?.[d] ?? 1)));

  const dayCaps: DayCap[] = curDates.map((date, i) => {
    const ev = eventCapsByDate.get(date);
    const cap = base[i]! + (ev?.cents ?? 0);
    const spent = date === input.today ? spentOn(input, date) : 0;
    return {
      date,
      baseCents: base[i]!,
      eventCents: ev?.cents ?? 0,
      capCents: cap,
      spentCents: spent,
      remainingCents: cap,
      eventIds: ev?.ids ?? [],
      reasons: options.dayReasons?.[date],
    };
  });
  // Spending logged today is already out of the balance (and the pool), so
  // today's cap is what's still available today — no double subtraction.
  if (dayCaps[0] && dayCaps[0].spentCents > 0) {
    notes.push(`You've already spent ${formatCents(Math.round(dayCaps[0].spentCents / 100) * 100).replace(/\.00$/, "")} today. The number shown is what's left for the rest of today.`);
  }
  if (allowance.status === "shortfall") {
    notes.unshift(allowance.explanation[0]!);
  }

  const todayCap = dayCaps[0] ?? {
    date: input.today,
    baseCents: 0,
    eventCents: 0,
    capCents: 0,
    spentCents: 0,
    remainingCents: 0,
    eventIds: [],
  };
  return {
    allowance,
    poolCents: periodPools[0]!,
    bufferCents: Math.max(0, bufferCents),
    days: dayCaps,
    advice,
    baseline,
    todayCap,
    notes,
  };
}

function laterPeriodWithRoom(allowance: Allowance, room: number[], from: number, want: Cents): number | null {
  for (let i = from + 1; i < allowance.periods.length; i++) if (room[i]! >= want) return i;
  return null;
}

function decidedReason(d: Recommendation, cap: Cents): string {
  switch (d) {
    case "proceed":
      return `You chose to go ahead${cap ? ` with a ${formatCents(cap)} cap` : ""}.`;
    case "cheaper":
      return `You chose a cheaper version${cap ? ` capped at ${formatCents(cap)}` : ""}.`;
    case "postpone":
      return "You chose to postpone this.";
    case "skip":
      return "You chose to skip this.";
  }
}

/** Plain-language effects of spending `cents` on an event. */
export function eventImpacts(input: EngineInput, forecast: Forecast, e: PlannedEvent, cents: Cents): string[] {
  if (cents <= 0) return [];
  const out: string[] = [];
  const acct = e.paymentAccountId ? input.accounts.find((a) => a.id === e.paymentAccountId) : undefined;
  let cashDate = e.date;
  if (acct?.kind === "credit_card") {
    const card = forecast.cards.find((c) => c.accountId === acct.id);
    const stmt = card?.statements.find((s) => s.closingDate >= e.date);
    if (stmt) {
      cashDate = stmt.dueDate;
      out.push(
        `On ${acct.name}: lands on the statement closing ${formatShort(stmt.closingDate)}, paid from checking ${formatShort(stmt.dueDate)}. Cash isn't touched until then.`,
      );
    } else {
      out.push(`On ${acct.name}: paid from checking on a statement after this forecast window.`);
      cashDate = forecast.endDate > e.date ? addDays(forecast.endDate, 1) : e.date;
    }
  }
  const after = forecast.days.filter((d) => d.date >= cashDate);
  if (after.length) {
    const low = after.reduce((m, d) => (d.closingCents < m.closingCents ? d : m));
    const before = forecast.days.filter((d) => d.date < cashDate);
    const lowBefore = before.length ? Math.min(...before.map((d) => d.closingCents)) : Number.POSITIVE_INFINITY;
    const newLow = Math.min(lowBefore, low.closingCents - cents);
    out.push(
      `Lowest projected cash goes from ${formatCents(forecast.lowest.cents)} to ${formatCents(newLow)}${newLow < forecast.floorCents ? " — below your minimum" : ""}.`,
    );
  }
  const debts = input.accounts.filter((a) => a.kind === "loan" && (a.balanceCents ?? 0) > 0 && (a.aprBps ?? 0) > 0);
  const worst = debts.sort((a, b) => (b.aprBps ?? 0) - (a.aprBps ?? 0))[0];
  if (worst) {
    const saved = Math.round((cents * (worst.aprBps ?? 0)) / 10_000);
    out.push(`Put toward ${worst.name} (${((worst.aprBps ?? 0) / 100).toFixed(2)}% APR) instead, it would save about ${formatCents(saved)} in interest over a year.`);
  }
  const wedding = input.goals.find((g) => g.kind === "wedding");
  if (wedding && (wedding.monthlyContributionCents ?? 0) > 0) {
    const daysOfSaving = Math.round((cents * 30) / wedding.monthlyContributionCents!);
    out.push(`That's about ${daysOfSaving} day${daysOfSaving === 1 ? "" : "s"} of ${wedding.name} contributions.`);
  }
  return out;
}

export function periodProgress(plan: DailyPlan, today: ISODate): { dayOf: number; daysLeft: number } {
  const p = plan.allowance.current;
  return { dayOf: diffDays(p.start, today) + 1, daysLeft: diffDays(today, p.end) + 1 };
}
