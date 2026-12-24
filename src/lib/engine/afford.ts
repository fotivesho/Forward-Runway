import { cardRoomFor } from "./card-room";
import { everydayCash } from "./everyday-cash";
import { addDays, addMonths, dayOfWeek, diffDays, formatShort, maxDate, parts as dateParts, type ISODate } from "../dates";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const formatMonthYear = (d: ISODate) => `${MONTHS[dateParts(d).m - 1]} ${dateParts(d).y}`;
import { formatCents, type Cents } from "../money";
import { planDailySpending, type PlannedEvent } from "./advisor";
import { buildForecast } from "./forecast";
import { planPurchase, purchaseItem, type PurchasePlan } from "./purchase";
import { avgDailyCardSpend, spendingBaseline } from "./spending";
import type { EngineInput, Forecast } from "./types";

/**
 * "Can I afford it?"
 *
 * People think in a pot of flexible money per pay period, with plans already taking slices of
 * it. So the question is: does this fit in the FREE flexible money of the pay period when the cash
 * actually leaves (the purchase date for debit, the statement due date for a card)? "Free" means
 * after bills, savings transfers, card payments and the plans already budgeted. The 90-day forecast
 * is also checked so cash never drops below the floor.
 *
 * If it doesn't fit, every option comes with its trade-off: use savings (and the rebuild), run
 * lean for a while, skip a plan, cut it down, or wait.
 */

export type AffordVerdict = "yes" | "yes_with_plan" | "not_yet";

export interface AffordAction {
  kind: "go" | "move" | "lean" | "skip_plan" | "goal" | "cheaper" | "wait" | "none";
  title: string;
  /** The trade-off, in plain words. */
  detail: string;
  /** What doing it changes, so the app can do it for you in one tap. */
  apply?: {
    /** Savings to move into cash, by this date. */
    moves?: Array<{ fromAccountId: string; cents: Cents }>;
    date?: ISODate;
    /** Other plans to skip. */
    skipEventIds?: string[];
    /** What skipping them frees (their caps), so a preview adds exactly that back. */
    freesCents?: Cents;
    /** Spend at most this on it. */
    capCents?: Cents;
    /** Move it to this date. */
    newDate?: ISODate;
    /** Pay with this account (a card: cash leaves on its statement due date). */
    paymentAccountId?: string | null;
  };
}

export interface AffordCheck {
  verdict: AffordVerdict;
  headline: string;
  /** Free flexible money in the pay period when the cash leaves, before and after this purchase. */
  /** `borrowed`: a small amount taken from the next pay period(s) in a plain "yes". */
  /** `usualAhead`: in cash, your usual everyday spending from today to the end of this pay period.
   * `keep`: in cash, the part of a savings move that keeps half of that for everyday things (on top of the shortfall). */
  room: { start: ISODate; end: ISODate; before: Cents; after: Cents; shortfall: Cents; borrowed: Cents; usualAhead?: Cents; keep?: Cents; cushion?: Cents };
  lowest: { before: { cents: Cents; date: ISODate }; after: { cents: Cents; date: ISODate } };
  /** The same, with your usual everyday spending in it (the line Forecast draws, and what max assumes). */
  lowestUsual?: { before: { cents: Cents; date: ISODate }; after: { cents: Cents; date: ISODate } };
  /** Your minimum balance, for showing how much cushion the lowest point keeps. */
  floorCents: Cents;
  /** Cash already dips under your minimum without this purchase: how far, and when (not this purchase's doing). */
  alreadyShort?: { cents: Cents; date: ISODate } | null;
  /** What was already set aside for it in your daily limits (the request's reservedCents), for showing spare cash with it. */
  reservedCents?: Cents;
  /** With this purchase and your usual everyday spending: the first day checking goes below $0 (an overdraft), if any. */
  belowZero?: { cents: Cents; date: ISODate } | null;
  /** The biggest thing going out that day, so the overdraft date has a reason ("the Visa Rewards bill"). */
  zeroCause?: { label: string; kind: string; cents: Cents; date: ISODate } | null;
  /** When the money actually leaves your cash. */
  cash: { date: ISODate; viaCard: string | null; statementCloses: ISODate | null; beyondHorizon: boolean };
  /** Paying by card: the statement it lands on, usual vs. with this purchase (incl. typical card spending). */
  /**
   * Paying by card: the statement it lands on. `usualCents` = what's already headed for that statement
   * (card bills + `typicalCents` of usual everyday card spending before it closes). `capCents` = the
   * biggest statement you can pay in full on the due date without savings or squeezing everyday
   * spending (usual + that pay period's free money).
   */
  card: {
    name: string;
    due: ISODate;
    closes: ISODate;
    /** Already on the card for this statement: current balance plus card bills before it closes. */
    onCardCents: Cents;
    typicalCents: Cents;
    usualCents: Cents;
    withCents: Cents;
    capCents: Cents;
    /** How max adds up, line by line (the same lines Accounts and Forecast show). */
    capLines?: Array<{ label: string; cents: Cents; note?: string }>;
  } | null;
  action: AffordAction;
  alternatives: AffordAction[];
  plan: PurchasePlan;
}

export interface AffordContext {
  input: EngineInput;
  events: PlannedEvent[];
  calendarIncomplete: boolean;
  nextPayday: ISODate | null;
  /** Usual everyday spending by day, as Plan's "with usual spending" line has it: when given, the
   * lowest point here is the same one Plan shows. */
  usualByDay?: Record<ISODate, Cents>;
}

export interface AffordRequest {
  amountCents: Cents;
  date: ISODate;
  paymentAccountId?: string | null;
  /** Checking one of your own calendar plans: the amount its cap already sets aside (never counted twice). */
  reservedCents?: Cents | null;
  /** Checking one of your own calendar plans: its id, so the lowest point is worked out without it, then with it (never twice). */
  planId?: string | null;
}

/** "$790" when the amount is whole dollars, "$66.52" otherwise. */
const money = (c: Cents) => (c % 100 === 0 ? "$" + (c / 100).toLocaleString("en-US") : formatCents(c));
const range = (a: ISODate, b: ISODate) => (a === b ? formatShort(a) : `${formatShort(a)}–${formatShort(b)}`);

/** The forecast and day plan without the purchase: the same for every check against one context. */
const baseFor = new WeakMap<AffordContext, Map<string, { base: Forecast; dp: ReturnType<typeof planDailySpending> }>>();

export function checkAffordability(ctx: AffordContext, req: AffordRequest): AffordCheck {
  // One of your own plans is already in the usual line (cash and card): check it with that left out, so it
  // isn't counted twice (once there, once as the purchase).
  const own = req.planId ? ctx.input.plans?.find((p) => p.id === req.planId) : undefined;
  const input = own ? { ...ctx.input, plans: ctx.input.plans!.filter((p) => p !== own) } : ctx.input;
  const reserved = Math.max(0, req.reservedCents ?? 0);
  /** New money beyond what's already set aside for this plan. */
  const amt = Math.max(0, req.amountCents - reserved);
  const plan = planPurchase(input, { label: "Purchase", amountCents: Math.max(1, amt), date: req.date, paymentAccountId: req.paymentAccountId });
  const item = purchaseItem(input, { label: "Purchase", amountCents: amt, date: req.date, paymentAccountId: req.paymentAccountId });
  const floor = input.settings.cashFloorCents;

  // --- The pots: free flexible money per pay period (after plans already budgeted) ------------
  let byPlan = baseFor.get(ctx);
  if (!byPlan) baseFor.set(ctx, (byPlan = new Map()));
  let cached = byPlan.get(own?.id ?? "");
  if (!cached) {
    const b = buildForecast(input, 90);
    cached = { base: b, dp: planDailySpending(input, b, ctx.events, { calendarIncomplete: ctx.calendarIncomplete }) };
    byPlan.set(own?.id ?? "", cached);
  }
  const { base, dp } = cached;
  const periods = dp.allowance.periods;
  const pct = ctx.calendarIncomplete ? Math.min(50, Math.max(0, input.settings.unseenPlansBufferPct)) : 0;
  const eventsById = new Map(ctx.events.map((e) => [e.id, e]));
  const planned = dp.advice
    .map((a) => ({ a, e: eventsById.get(a.eventId)! }))
    .filter((x) => x.e)
    // Each plan counts at what you plan to spend (as Today, Plan and Add a plan count it), not at a lower
    // suggestion: a plan the advisor would skip still takes its money until you skip it.
    .map((x) => ({ e: x.e, a: { ...x.a, capCents: x.e.decision === "skip" || x.e.decision === "postpone" ? 0 : Math.max(x.a.capCents, x.e.userCapCents ?? x.e.estimateCents) } }))
    .filter((x) => x.a.capCents > 0);
  const pots = periods.map((p, i) => {
    const pool = i === 0 ? dp.poolCents : p.budgetCents - Math.round((p.budgetCents * pct) / 100);
    const plans = planned.filter((x) => x.e.date >= p.start && x.e.date <= p.end);
    const reservedForPlans = plans.reduce((t, x) => t + x.a.capCents, 0);
    return { ...p, start: i === 0 ? maxDate(p.start, input.today) : p.start, free: Math.max(0, pool - reservedForPlans), plans };
  });

  // --- When does the cash leave? ------------------------------------------------------------
  const payAcct = req.paymentAccountId ? input.accounts.find((a) => a.id === req.paymentAccountId) : undefined;
  const cash: AffordCheck["cash"] = { date: req.date, viaCard: null, statementCloses: null, beyondHorizon: false };
  let card: AffordCheck["card"] = null;
  if (payAcct?.kind === "credit_card") {
    cash.viaCard = payAcct.name;
    const stmtNow = base.cards.find((c) => c.accountId === payAcct.id)?.statements.find((s) => s.closingDate >= req.date);
    if (stmtNow) {
      cash.date = stmtNow.payDate ?? stmtNow.dueDate;
      cash.statementCloses = stmtNow.closingDate;
      cash.beyondHorizon = (stmtNow.payDate ?? stmtNow.dueDate) > base.endDate;
      // Typical everyday card spending still to come before this statement closes.
      const daysLeftInCycle = Math.max(0, diffDays(input.today, stmtNow.closingDate));
      const typical = avgDailyCardSpend(input, payAcct.id) * daysLeftInCycle;
      const usual = stmtNow.balanceCents + typical;
      card = {
        name: payAcct.name,
        due: stmtNow.dueDate,
        closes: stmtNow.closingDate,
        onCardCents: stmtNow.balanceCents,
        typicalCents: typical,
        usualCents: usual,
        withCents: usual + req.amountCents,
        capCents: usual,
      };
    } else cash.beyondHorizon = true;
  }

  const found = pots.findIndex((p) => cash.date >= p.start && cash.date <= p.end);
  const potIndex = cash.beyondHorizon || found < 0 ? pots.length - 1 : found;
  const pot = pots[potIndex]!;
  const withPurchase = buildForecast(input, 90, { extraItems: [item] });
  // Only the part of a dip under your minimum that this purchase causes counts against it: if money
  // is already short without it, that isn't this plan's doing (it's shown separately).
  const floorShortBefore = Math.max(0, floor - base.lowest.cents);
  const floorShort = Math.max(0, floor - withPurchase.lowest.cents - floorShortBefore);
  // On a card, the max bill is the same calculation as on Accounts and Forecast: cash and paychecks
  // minus every other bill, plan and usual everyday spending until it's due, what's still needed
  // until the next payday, and your minimum. It never assumes the expected bill fits.
  if (card && !cash.beyondHorizon) {
    const r = cardRoomFor(input, payAcct!.id, base, ctx.usualByDay).find((x) => x.due === card!.due);
    if (r) {
      // The bill as Accounts shows it (scheduled charges, plans and usual spending on the card), so
      // "becomes $X" is that bill plus this purchase.
      card.usualCents = r.billCents;
      card.typicalCents = Math.max(0, r.billCents - card.onCardCents);
      card.withCents = r.billCents + req.amountCents;
    }
    card.capCents = (r ? r.maxCents : card.usualCents + pot.free) + reserved;
    if (r) card.capLines = reserved ? [...r.lines, { label: "Already set aside for this plan", cents: reserved }] : r.lines;
  }
  // How much would have to come from savings: on a card, whatever the bill goes over max; in cash,
  // whatever this pay period's free money doesn't cover.
  // In cash it also has to fit the cash that's spare that day: everyday spending on a card is paid
  // later, so the money in the pot isn't all in your account yet.
  const di = base.days.findIndex((d) => d.date === req.date);
  const spareCash = payAcct?.kind === "credit_card" || di < 0 ? pot.free : (dp.allowance.cashRoomCents[di] ?? pot.free);
  const free = Math.min(pot.free, spareCash);
  const shortfall = card && !cash.beyondHorizon ? Math.max(0, card.withCents - card.capCents) : Math.max(0, amt - free);
  const room: AffordCheck["room"] = { start: pot.start, end: pot.end, before: free, after: Math.max(0, free - amt), shortfall, borrowed: 0 };
  // In cash, what you usually spend on everyday things until this pay period ends: a yes that leaves less
  // than that only holds if you spend less, so it's shown as needing a change (afford-text.ts shownVerdict).
  if (!(card && !cash.beyondHorizon)) {
    const b = ctx.usualByDay ? null : spendingBaseline(input);
    let usual = 0;
    for (let d = maxDate(pot.start, input.today); d <= pot.end; d = addDays(d, 1)) {
      usual += ctx.usualByDay ? (ctx.usualByDay[d] ?? 0) : b!.reliable ? b!.byWeekday[dayOfWeek(d)]! : b!.avgDailyCents;
    }
    room.usualAhead = usual;
  }
  // In cash, a purchase has to leave half your usual everyday spending until payday to be a clean fit; what it
  // leaves short of that (on top of any shortfall) is part of the change: from savings, or by spending less.
  const keepHalf = room.usualAhead != null && !(reserved > 0 && amt === 0) ? Math.ceil(room.usualAhead / 2) : 0;
  const keepShort = Math.max(0, keepHalf - Math.max(0, free - amt));
  const lowest = { before: base.lowest, after: withPurchase.lowest };
  // Your own plan: "before" is without it, and "after" puts it back in full, counted the way Plan counts it
  // (so "after" is Plan's own lowest point).
  const usualIn = input;
  const usualAfterIn = own ? { ...input, plans: [...input.plans!, { ...own, date: req.date, cents: req.amountCents, paymentAccountId: req.paymentAccountId ?? null }] } : input;
  const usualWith = own ? base : withPurchase;
  const lowestUsual = { before: usualLow(usualIn, base, ctx.usualByDay), after: usualLow(usualAfterIn, usualWith, ctx.usualByDay) };
  const belowZero = lowestUsual.after.cents < 0 ? firstBelowZero(usualAfterIn, usualWith, ctx.usualByDay) : null;

  const result = (verdict: AffordVerdict, headline: string, action: AffordAction, alternatives: AffordAction[]): AffordCheck => ({
    verdict,
    headline,
    room,
    lowest,
    lowestUsual,
    floorCents: floor,
    cash,
    card,
    action,
    alternatives,
    plan,
    alreadyShort: floorShortBefore > 0 ? { cents: floorShortBefore, date: base.lowest.date } : null,
    ...(reserved > 0 ? { reservedCents: reserved } : {}),
    belowZero,
    // (Not on the day of the purchase itself: that's the reason.)
    zeroCause: belowZero && belowZero.date !== req.date ? biggestOut(usualAfterIn, usualWith, belowZero.date, ctx.usualByDay) : null,
  });

  // Already budgeted in full.
  if (reserved > 0 && amt === 0) {
    return result("yes", "Yes, it's already planned.", {
      kind: "go",
      title: "Go ahead",
      detail: `The ${formatCents(reserved)} for this is already set aside in your daily spending limits, so nothing else changes.`,
    }, []);
  }

  // Fits in this period's free money and keeps cash above the floor.
  if (shortfall === 0 && floorShort === 0 && keepShort === 0) {
    const daysLeft = Math.max(1, diffDays(maxDate(pot.start, input.today), pot.end) + 1);
    const left = free - amt;
    if (card && !cash.beyondHorizon) {
      return result("yes", "Yes, it fits.", {
        kind: "go",
        title: "Go ahead",
        detail: `Your card bill on ${formatShort(card.due)} can be up to about ${money(Math.round(card.capCents / 100) * 100)} and still be paid off in full when it's due.${card.typicalCents > 0 ? ` That already counts about ${money(Math.round(card.typicalCents / 100) * 100)} of your normal card spending (groceries, gas, lunch) before the statement closes ${formatShort(card.closes)}.` : ""}`,
      }, []);
    }
    return result("yes", "Yes, it fits.", {
      kind: "go",
      title: "Go ahead",
      detail: `After this you'll still have ${formatCents(left)} for everyday spending from ${range(pot.start, pot.end)}${daysLeft > 1 ? `, about ${formatCents(Math.floor(left / daysLeft))} a day` : ""}. Bills and savings stay covered.`,
    }, []);
  }

  // More than this pay period's spare cash, but checking already holds a cushion above your minimum that
  // covers it: at your usual pace (every bill, plan and everyday cost counted) the balance never goes under
  // your minimum. That's money already there, so it's a plain yes: no move, and your daily limits don't change.
  // On a card too: past its max bill, the money is still there when the bill is paid.
  if (!input.strictYes && floorShort === 0 && (shortfall > 0 || keepShort > 0) && lowestUsual.after.cents >= floor) {
    room.cushion = shortfall + keepShort;
    if (keepShort > 0) room.keep = keepShort;
    room.shortfall = 0;
    return result("yes", "Yes, it fits.", {
      kind: "go",
      title: "Go ahead",
      detail: `It's more than ${card && !cash.beyondHorizon ? "what checking can cover on that card bill" : "this pay period's spare cash"}, so ${money(Math.ceil(room.cushion / 100) * 100)} comes from your cushion above your minimum. At your usual pace your balance stays at least ${money(Math.floor((lowestUsual.after.cents - floor) / 100) * 100)} above your minimum.`,
    }, []);
  }

  // A small shortfall that costs only a little everyday money over the next few weeks is a plain yes.
  // Not on a card: its max bill already counts every pay period until it's due, so over it is over.
  const next = pots.slice(potIndex + 1, potIndex + 3);
  const nextFree = next.reduce((t, p) => t + p.free, 0);
  const nextDays = next.reduce((t, p) => t + p.days, 0);
  const normalPerDay = nextDays > 0 ? Math.floor(nextFree / nextDays) : 0;
  const leanPerDay = nextDays > 0 ? Math.floor((nextFree - shortfall) / nextDays) : 0;
  const perDayCost = normalPerDay - leanPerDay;
  if (floorShort === 0 && keepShort === 0 && !(card && !cash.beyondHorizon) && next.length && shortfall <= nextFree * 0.6 && perDayCost <= Math.max(200, normalPerDay * 0.1)) {
    room.borrowed = shortfall;
    room.shortfall = 0;
    return result("yes", "Yes, it fits.", {
      kind: "go",
      title: "Go ahead",
      detail: `This is a little more than this pay period's spending money. The extra ${money(Math.ceil(shortfall / 100) * 100)} comes out of your next paycheck: about ${formatCents(Math.max(1, perDayCost))} a day less to spend until ${formatShort(next[next.length - 1]!.end)}. Bills and savings aren't touched.`,
    }, []);
  }

  // --- Options, each with its trade-off ----------------------------------------------------------
  const options: Array<AffordAction & { rank: number }> = [];
  const spanDays = Math.max(1, diffDays(pots[0]!.start, pots[pots.length - 1]!.end) + 1);
  /** Typical free flexible money per month, across the forecast. */
  const monthlyFree = (pots.reduce((t, p) => t + p.free, 0) / spanDays) * 30;
  const rebuildMonths = (cents: Cents) => [2, 3, 6, 12].find((m) => cents / m <= monthlyFree * 0.25) ?? 12;
  const round10 = (c: Cents) => Math.ceil(c / 1_000) * 1_000;
  // Savings moves are the exact gap, to the dollar, so "this is $325 more" and "move $325" agree.
  const round1 = (c: Cents) => Math.ceil(c / 100) * 100;

  // Unprotected savings only: the wedding fund (and any protected goal) is never suggested.
  const unprotected = plan.sources.filter((s) => !s.protected && s.availableCents > 0);
  const available = unprotected.reduce((t, s) => t + s.availableCents, 0);
  const savingsTitle = (cents: Cents) => {
    const parts: string[] = [];
    let left = cents;
    for (const s of unprotected) {
      if (left <= 0) break;
      const take = Math.min(left, s.availableCents);
      parts.push(`${money(take)} from ${s.name}`);
      left -= take;
    }
    return parts.join(" and ");
  };
  /** The savings moves behind a "Move $X from …" option. */
  const movesFor = (cents: Cents) => {
    const out: Array<{ fromAccountId: string; cents: Cents }> = [];
    let left = cents;
    for (const s of unprotected) {
      if (left <= 0) break;
      const take = Math.min(left, s.availableCents);
      out.push({ fromAccountId: s.accountId, cents: take });
      left -= take;
    }
    return out;
  };
  const rebuildText = (cents: Cents) => {
    const m = rebuildMonths(cents);
    return `rebuild it with ${money(Math.ceil(cents / m / 100) * 100)}/month for ${m} months`;
  };

  // 1. Use savings.
  // In cash the move also keeps half your usual everyday spending until payday (when savings allow it).
  const withKeep = shortfall + keepShort;
  const keepIt = keepShort > 0 && available >= Math.max(withKeep, floorShort);
  // In cash, the extra money already in checking covers part of it: savings only has to keep your balance at your
  // minimum at your usual pace (when that's less).
  const potGap = Math.max(keepIt ? withKeep : shortfall, floorShort);
  const cushionGap = Math.max(floorShort, floor - lowestUsual.after.cents);
  const usesCushion = !input.strictYes && cushionGap > 0 && cushionGap < potGap;
  // A little room above your minimum too ($100, never more than covering it all), so the move doesn't land you on it.
  const gap = usesCushion ? Math.min(potGap, cushionGap + 10_000) : potGap;
  const needFromSavings = Math.min(available, round1(gap));
  const savingsCovers = gap > 0 && available >= gap;
  const buffered = usesCushion && cushionGap + 10_000 < potGap && needFromSavings === round1(gap);
  if (usesCushion && savingsCovers) {
    room.cushion = Math.max(0, withKeep - needFromSavings);
    if (keepShort > 0) room.keep = keepShort;
  }
  else if (keepIt && savingsCovers && floorShort <= withKeep) room.keep = needFromSavings - round1(shortfall);
  if (savingsCovers) {
    options.push({
      kind: "move",
      rank: 3,
      title: `Move ${savingsTitle(needFromSavings)} ${cash.date <= input.today ? "today" : `by ${formatShort(cash.date)}`}`,
      detail: `Move ${savingsTitle(needFromSavings)} into checking ${cash.date <= input.today ? "today" : `by ${formatShort(cash.date)}`}, so this is paid without squeezing your everyday spending.${buffered ? " That includes $100 so you don't land right on your minimum." : ""} Afterwards, ${rebuildText(needFromSavings)} to refill your savings.`,
      apply: { moves: movesFor(needFromSavings), date: cash.date },
    });
  }

  // The flexible-money options can't fix a floor breach (that's cash, not spending money).
  if (floorShort === 0) {
    // 2. Run lean: borrow from the next pay periods' everyday money.
    // Not on a card (its max bill already counts every pay period until it's due). It means $0 for everyday
    // things until payday, so it leads only when that's a day or two; otherwise savings or waiting come first.
    const zeroDays = Math.max(0, diffDays(maxDate(pot.start, input.today), pot.end) + 1);
    if (shortfall === 0 && keepShort > 0) {
      // It fits, but leaves less than half your usual everyday spending: spending less is the change.
      // It already fits your spare cash, so spending a little less leads (never cancelling a plan with friends).
      options.push({
        kind: "lean",
        rank: 1,
        // As a daily number: what's left for everyday things, shared over the days until then.
        title: `Keep to about $${Math.round(Math.max(0, free - amt) / Math.max(1, zeroDays) / 100).toLocaleString("en-US")} a day until ${formatShort(pot.end)}`,
        detail: `It leaves ${formatCents(Math.max(0, free - amt))} for everyday things until ${formatShort(pot.end)}, and you usually spend about ${formatCents(room.usualAhead ?? 0)}. Spend less until then and nothing else changes.`,
      });
    } else if (!(card && !cash.beyondHorizon) && next.length && nextDays > 0 && shortfall <= nextFree * 0.6) {
      options.push({
        kind: "lean",
        rank: shortfall <= nextFree * 0.25 && zeroDays <= 2 ? 1 : 4,
        title: `Run lean until ${formatShort(next[next.length - 1]!.end)}`,
        detail: `Spend nothing extra until ${formatShort(pot.end)}. After that, keep everyday spending about ${formatCents(Math.max(100, perDayCost))} a day lower until ${formatShort(next[next.length - 1]!.end)}. That small trim pays for it, and savings stay untouched.`,
      });
    }

    // 3. Skip a plan that's already budgeted in that pay period (your calendar's planned spending).
    const cuttable = pot.plans.filter((x) => !x.e.essential).sort((a, b) => a.a.capCents - b.a.capCents);
    const need = shortfall + keepShort;
    const single = cuttable.find((x) => x.a.capCents >= need);
    const pair = !single && cuttable.length >= 2 ? cuttable.slice(-2) : null;
    if (single) {
      options.push({ kind: "skip_plan", rank: shortfall === 0 ? 5 : 2, title: `Skip ${single.e.title}`, detail: `Cancel or move ${single.e.title} (${formatShort(single.e.date)}). The ${money(single.a.capCents)} set aside for it pays for this instead. Nothing else changes.`, apply: { skipEventIds: [single.e.id], freesCents: single.a.capCents } });
    } else if (pair && pair[0]!.a.capCents + pair[1]!.a.capCents >= need) {
      const freed = pair[0]!.a.capCents + pair[1]!.a.capCents;
      options.push({ kind: "skip_plan", rank: 5, title: `Skip ${pair[0]!.e.title} and ${pair[1]!.e.title}`, detail: `Cancel or move both. The ${money(freed)} set aside for them that pay period pays for this instead. Nothing else changes.`, apply: { skipEventIds: [pair[0]!.e.id, pair[1]!.e.id], freesCents: freed } });
    } else if (cuttable.length && savingsCovers && shortfall > 0 && round1(shortfall - cuttable[cuttable.length - 1]!.a.capCents) < needFromSavings) {
      // Not enough on its own: skip the biggest plan and cover the rest from savings (only when that's a smaller
      // move than savings alone, which the extra money already in checking can make small).
      const biggest = cuttable[cuttable.length - 1]!;
      const rest = Math.min(available, round1(shortfall - biggest.a.capCents));
      options.push({
        kind: "skip_plan",
        rank: 3.5,
        title: `Skip ${biggest.e.title} and move ${money(rest)}`,
        detail: `Cancel or move ${biggest.e.title}: its ${money(biggest.a.capCents)} goes toward this. The other ${money(rest)} comes from savings. Afterwards, ${rebuildText(rest)} to refill them.`,
        apply: { skipEventIds: [biggest.e.id], freesCents: biggest.a.capCents, moves: movesFor(rest), date: cash.date },
      });
    }

    // 4. Wait for the next pay period (debit only; a card's cash already leaves later).
    const following = pots[potIndex + 1];
    if (!cash.viaCard && following && amt <= following.free) {
      options.push({ kind: "wait", rank: 6, title: `Wait until ${formatShort(following.start)}`, detail: `Buy it on or after ${formatShort(following.start)}, when your next paycheck lands. That pay period's spending money covers it, with nothing else changing.`, apply: { newDate: following.start } });
    }
  }

  // 5. Too big for savings: make it a goal you save for, at a pace your budget can carry.
  if (!savingsCovers && (shortfall > 0 || floorShort > 0) && monthlyFree > 0) {
    const monthly = Math.max(1_000, round10(Math.min(monthlyFree * 0.4, req.amountCents)));
    const months = Math.max(1, Math.ceil(amt / monthly));
    const ready = addMonths(input.today, months);
    options.push({
      kind: "goal",
      rank: 0,
      title: `Save up: ${money(monthly)}/month`,
      detail: `Instead of buying it now, set aside ${money(monthly)} a month and you'll have it by ${formatMonthYear(ready)}. That's about ${formatCents(Math.ceil(monthly / 30))} a day less to spend, and your savings stay untouched.`,
    });
  }

  // 6. Cut it down to what fits as is.
  // On a card: what fits under the max bill. In cash: this pay period's free money.
  // In cash it also leaves half your usual everyday spending until payday, so the smaller amount is a clean fit.
  // To the dollar, so it matches where the verdict turns (on a card, the card's "room for $X more").
  const keep = room.usualAhead != null ? Math.ceil(room.usualAhead / 2) : 0;
  // In cash, the extra money already in checking counts too: the most that keeps your usual line at your minimum.
  const cashFits = Math.max(Math.min(free - keep, Math.max(0, base.lowest.cents - floor)), Math.min(lowestUsual.before.cents - floor, Math.max(0, base.lowest.cents - floor)));
  const fitsAsIs = card && !cash.beyondHorizon ? Math.max(card.capCents - card.usualCents, Math.min(lowestUsual.before.cents - floor, Math.max(0, base.lowest.cents - floor))) : reserved + cashFits;
  // In cash, from the cushion: keep the same $100 above your minimum a savings move would, so the two options agree.
  const fromCushion = !(card && !cash.beyondHorizon) && cashFits > free - keep;
  const cheaper = Math.floor(Math.max(0, fitsAsIs - (fromCushion ? 10_000 : 0)) / 100) * 100;
  if (cheaper >= 500 && cheaper < req.amountCents) {
    options.push({ kind: "cheaper", rank: 7, title: `Cut it to ${money(cheaper)}`, detail: `Spend at most ${money(cheaper)} on it. That keeps your balance ${fromCushion ? "at least $100 above" : "at or above"} your minimum without moving anything.`, apply: { capCents: cheaper } });
  }

  options.sort((a, b) => a.rank - b.rank);
  const strip = ({ rank: _r, ...a }: AffordAction & { rank: number }): AffordAction => a;
  const [first, ...rest] = options;
  // "With a plan" needs a way to buy it now; saving up or buying something cheaper means "not yet".
  if (options.some((o) => o.kind !== "cheaper" && o.kind !== "goal")) {
    const nowFirst = options.filter((o) => o.kind !== "goal");
    const later = options.filter((o) => o.kind === "goal");
    const [primary, ...others] = [...nowFirst, ...later];
    return result("yes_with_plan", "Yes, with a plan.", strip(primary!), others.map(strip));
  }
  return result(
    "not_yet",
    "Not yet.",
    first ? strip(first) : { kind: "none", title: "Hold off for now", detail: "It doesn't fit yet, even using the savings you're free to use. Protected goals are never touched." },
    rest.map(strip),
  );
}

/**
 * What the answer would look like after doing one option: the same check, re-run with that option
 * applied (savings moved in, other plans skipped, a lower cap, a later date, another way to pay).
 * Null when an option changes nothing the numbers can show (running lean is a daily habit).
 */
export function previewOption(ctx: AffordContext, req: AffordRequest, option: AffordAction): AffordCheck | null {
  const a = option.apply;
  if (!a) return null;
  const r: AffordRequest = { ...req };
  if (a.capCents != null) r.amountCents = Math.min(r.amountCents, a.capCents);
  if (a.newDate) r.date = a.newDate;
  if (a.paymentAccountId !== undefined) r.paymentAccountId = a.paymentAccountId;
  // Skipping a plan frees exactly its cap. (Re-running the whole plan would hand that money to
  // other plans' caps instead, which isn't what the option says.)
  const events = a.skipEventIds?.length && a.freesCents == null ? ctx.events.filter((e) => !a.skipEventIds!.includes(e.id)) : ctx.events;
  const c = checkAffordability({ ...ctx, events }, r);
  const moved = (a.moves ?? []).reduce((t, m) => t + m.cents, 0);
  const extra = moved + (a.skipEventIds?.length ? (a.freesCents ?? 0) : 0);
  if (!extra) return c;
  // The extra money lands exactly where it's needed: this pay period, or the card bill.
  const shortfall = Math.max(0, c.room.shortfall - extra);
  const room = { ...c.room, after: c.room.after + Math.max(0, extra - c.room.shortfall), shortfall };
  const card = c.card ? { ...c.card, capCents: c.card.capCents + extra } : null;
  const lowest = { ...c.lowest, after: { ...c.lowest.after, cents: c.lowest.after.cents + extra } };
  const lowestUsual = c.lowestUsual && { ...c.lowestUsual, after: { ...c.lowestUsual.after, cents: c.lowestUsual.after.cents + extra } };
  // In cash, the extra money already in checking covers the rest when your balance stays at your minimum.
  const cushion = !ctx.input.strictYes && shortfall > 0 && !!lowestUsual && lowestUsual.after.cents >= c.floorCents;
  if (cushion) room.cushion = shortfall + (c.room.keep ?? 0);
  if (cushion) room.shortfall = 0;
  const fits = (shortfall === 0 || cushion) && (!card || card.withCents <= card.capCents || cushion) && lowest.after.cents >= c.floorCents;
  return { ...c, room, card, lowest, lowestUsual, verdict: fits ? "yes" : c.verdict };
}

/** The lowest your balance gets with your usual everyday spending in it (same estimate as max). */
export function usualLow(input: EngineInput, f: Forecast, byDay?: Record<ISODate, Cents>): { cents: Cents; date: ISODate } {
  const b = byDay ? null : spendingBaseline(input);
  const cash = everydayCash(input, f, (d) => (byDay ? (byDay[d] ?? 0) : b!.reliable ? b!.byWeekday[dayOfWeek(d)]! : b!.avgDailyCents));
  let low = { cents: Number.POSITIVE_INFINITY, date: f.startDate };
  for (const [i, d] of f.days.entries()) {
    const c = d.closingCents - cash.cumulative[i]!;
    if (c < low.cents) low = { cents: c, date: d.date };
  }
  return Number.isFinite(low.cents) ? low : { cents: f.startingCashCents, date: f.startDate };
}

/** The first day the balance (with your usual everyday spending) goes under $0, and how far. */
/** The biggest single thing taking cash out that day or in the week before it (at least $25), if any: what
 * pushed the balance down (the latest, of the same size). */
function biggestOut(input: EngineInput, f: Forecast, date: ISODate, byDay?: Record<ISODate, Cents>): { label: string; kind: string; cents: Cents; date: ISODate } | null {
  // A card bill counts your usual card spending and plans on it too: the whole bill, worked out the way the
  // card's details work it out (cardRoomFor), so the two say the same amount.
  const b = byDay ? null : spendingBaseline(input);
  const cash = everydayCash(input, f, (d) => (byDay ? (byDay[d] ?? 0) : b!.reliable ? b!.byWeekday[dayOfWeek(d)]! : b!.avgDailyCents));
  const out = (it: Forecast["days"][number]["items"][number], day: ISODate) => {
    let cents = -it.cashEffectCents;
    if (it.kind === "card_payment") {
      const cardId = it.postings.find((p) => p.deltaCents > 0)?.accountId;
      const st = f.cards.find((c) => c.accountId === cardId)?.statements.find((x) => (x.payDate ?? x.dueDate) === day);
      if (cardId && st) cents += Math.round((cash.onStatement.get(`${cardId}|${st.dueDate}`) ?? 0) + (cash.plansOnStatement.get(`${cardId}|${st.dueDate}`) ?? 0));
    }
    return cents;
  };
  let big: { it: Forecast["days"][number]["items"][number]; date: ISODate; cents: Cents } | null = null;
  for (const d of f.days) {
    if (d.date < addDays(date, -6) || d.date > date) continue;
    for (const it of d.items) {
      const c = out(it, d.date);
      if (c >= (big?.cents ?? 0)) big = { it, date: d.date, cents: c };
    }
  }
  return big && big.cents >= 2_500 ? { label: big.it.label, kind: big.it.kind, cents: big.cents, date: big.date } : null;
}

function firstBelowZero(input: EngineInput, f: Forecast, byDay?: Record<ISODate, Cents>): { cents: Cents; date: ISODate } | null {
  const b = byDay ? null : spendingBaseline(input);
  const cash = everydayCash(input, f, (d) => (byDay ? (byDay[d] ?? 0) : b!.reliable ? b!.byWeekday[dayOfWeek(d)]! : b!.avgDailyCents));
  for (const [i, d] of f.days.entries()) {
    const c = d.closingCents - cash.cumulative[i]!;
    if (c < 0) return { cents: c, date: d.date };
  }
  return null;
}

/** The one word for a verdict, the same everywhere (sheet, landing, plans). */
export function verdictWord(c: Pick<AffordCheck, "verdict" | "headline"> & { action?: { kind: string } }): string {
  if (c.verdict === "yes") return c.headline === "Yes, it's already planned." ? "Fits · planned" : "Fits";
  // Dipping into savings is a different kind of yes than a small trim, so it has its own word.
  if (c.verdict === "yes_with_plan") return c.action?.kind === "move" ? "With savings" : "With a change";
  return "Not yet";
}
