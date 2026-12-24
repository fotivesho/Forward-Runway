import { addDays, diffDays, type ISODate } from "../dates";
import { buildForecast, cardRoomFor, checkAffordability, type AffordContext, type CardRoomResult } from "../engine";
import { toEngineInput, type Snapshot } from "../data/snapshot";
import { budgetPill, type BudgetDays, type BudgetPill } from "./category-days";
import { predict, spendModel } from "./patterns";
import { planCosts } from "./plan-costs";

export type CardRoom = CardRoomResult;

/** Usual everyday spending by day for the 90 days ahead (Plan's model); undefined without enough history. */
export function usualDays(s: Snapshot, today: ISODate): Record<ISODate, number> | undefined {
  const m = spendModel(s, today);
  return m ? predict(m, today, addDays(today, 90)).byDay : undefined;
}

/** The max card bill for this card's next bills: the one calculation What if uses too. */
export function cardRoom(s: Snapshot, today: ISODate, accountId: string): CardRoom[] {
  return cardRoomFor(toEngineInput(s, today), accountId, undefined, usualDays(s, today));
}

export interface CardBill extends CardRoomResult {
  /** When its statement closes (null when the forecast doesn't know). */
  closes: ISODate | null;
  /** The day after the previous statement closed: where its spending starts. */
  from: ISODate | null;
  /** What's on the card for it already (the open statement only; a closed bill is all on it). */
  onCard: number;
}

/**
 * A card's bills, one each: the bill against the most you can pay from cash on its due date, when its
 * statement closes, and how much of it is already on the card.
 */
export function cardBills(s: Snapshot, today: ISODate, accountId: string): CardBill[] {
  const rooms = cardRoom(s, today, accountId);
  const f = buildForecast(toEngineInput(s, today), 90);
  const proj = f.cards.find((c) => c.accountId === accountId);
  const stmts = proj?.statements ?? [];
  // What's already on the card for the statement that hasn't closed yet.
  const prev = s.statements
    .filter((st) => st.accountId === accountId && st.closingDate <= today)
    .sort((a, b) => (a.closingDate < b.closingDate ? 1 : a.closingDate > b.closingDate ? -1 : 0))[0];
  const onCardNow = Math.max(0, (proj?.currentOwedCents ?? 0) - (prev && prev.status !== "paid" ? prev.statementBalanceCents - prev.paidCents : 0));
  let openTaken = false;
  let prevClose: ISODate | null = prev?.closingDate ?? null;
  return rooms.map((r) => {
    const st = stmts.find((x) => x.dueDate === r.due);
    const closes = st?.closingDate ?? null;
    const from = prevClose ? addDays(prevClose, 1) : null;
    if (closes) prevClose = closes;
    if (!r.projected) return { ...r, closes, from, onCard: r.billCents };
    const isOpen = !openTaken && (!closes || closes >= today);
    if (isOpen) openTaken = true;
    return { ...r, closes, from, onCard: isOpen ? Math.min(onCardNow, r.billCents) : 0 };
  });
}

export interface CardGuard {
  due: ISODate;
  closes: ISODate | null;
  /** On the card for this bill already. */
  onCardCents: number;
  /** Still to come before it closes: your usual card spending, card bills and plans on it. */
  comingCents: number;
  /** The bill at that pace. */
  billCents: number;
  /** The most the money you'll have can pay on its due date. */
  maxCents: number;
  /** max − bill: room to spare (positive) or over (negative). */
  gapCents: number;
  /** Days until it closes, today included (null when we don't know the close). */
  daysLeft: number | null;
  /** The gap spread over those days: a day's extra room, or how much less a day keeps savings out of it. */
  perDayCents: number | null;
  /** How the bill adds up: on the card now, card bills and subscriptions still to post, plans, everyday spending. */
  billLines: Array<{ label: string; cents: number }>;
  /** How the max adds up (the same lines as Accounts and What if). */
  maxLines: Array<{ label: string; cents: number }>;
  /** Planned moves in from savings before it's due (counted in the max, on their own line). */
  savingsInCents: number;
}

/**
 * The spending guardrail for a card: the bill that's still open (what you buy now lands on it) against the
 * most you can pay. Under it, you're on track; over it, spending less until it closes keeps it payable.
 */
export function cardGuard(bills: CardBill[], today: ISODate): CardGuard | null {
  const open = bills.find((x) => x.projected && (!x.closes || x.closes >= today));
  if (!open) return null;
  // Each bill's room already looks ahead to your lowest day after it, so a shortfall caused later shows on
  // every bill before it. The bill to name is the last one still that short: the one nearest the low day.
  const gapOf = (x: CardBill) => x.maxCents - x.billCents;
  const later = gapOf(open) <= -100 ? bills.filter((x) => x.projected && x.due > open.due && gapOf(x) <= gapOf(open) + 100).pop() : undefined;
  const b = later ?? open;
  const daysLeft = b.closes ? diffDays(today, b.closes) + 1 : null;
  const gap = b.maxCents - b.billCents;
  return {
    due: b.due,
    closes: b.closes,
    onCardCents: b.onCard,
    comingCents: Math.max(0, b.billCents - b.onCard),
    billCents: b.billCents,
    maxCents: b.maxCents,
    gapCents: gap,
    daysLeft,
    perDayCents: daysLeft ? Math.floor(Math.abs(gap) / daysLeft) : null,
    billLines: [
      { label: "On the card now", cents: b.onCard },
      { label: "Card bills & subscriptions still to post", cents: Math.max(0, b.parts.scheduledCents - b.onCard) },
      { label: "Your plans on it", cents: b.parts.plansCents },
      { label: b.closes ? `Everyday spending at your usual pace, to ${b.closes.slice(5).replace("-", "/")}` : "Everyday spending at your usual pace", cents: b.parts.everydayCents },
    ],
    maxLines: b.lines.map((l) => ({ label: l.label, cents: l.cents })),
    savingsInCents: b.savingsInCents,
  };
}

/**
 * Your plans that land on this bill, by name: the ones on this card, and the ones with no card picked yet
 * (part of those goes on the card, the way your everyday spending does). The same plans toEngineInput counts.
 */
export function plansOnBill(s: Snapshot, today: ISODate, accountId: string, b: { from: ISODate | null; closes: ISODate | null }): string[] {
  if (!b.closes) return [];
  // The same plans, at the same amounts, as the bill itself counts (plan-costs.ts): auto-priced ones too.
  const titles = new Map(s.calendarEvents.map((e) => [e.id, e.title]));
  return planCosts(s, today)
    .filter((p) => p.paymentAccountId === accountId || !p.paymentAccountId)
    .filter((p) => (!b.from || p.date >= b.from) && p.date <= b.closes!)
    .sort((x, y) => y.cents - x.cents)
    .map((p) => titles.get(p.id) ?? "");
}

/**
 * A bill that fits: its room from cash, and the most a purchase on this card can be with the extra money
 * already in checking counted too (the same number "Can I afford it?" uses for "Cut it to $X" on a card).
 * Whole dollars, rounded down. Past the max bill the rest still comes out of checking on the due date, so
 * the bill's own room is the floor.
 */
export function roomWithCushion(ctx: AffordContext, accountId: string, b: { from: ISODate | null; closes: ISODate | null; maxCents: number; billCents: number }): number {
  const room = b.maxCents - b.billCents;
  if (room < 0 || !b.closes) return Math.floor(Math.max(0, room) / 100) * 100;
  const date = b.from && b.from > ctx.input.today ? b.from : ctx.input.today;
  if (date > b.closes) return Math.floor(room / 100) * 100;
  const c = checkAffordability(ctx, { amountCents: 100, date, paymentAccountId: accountId });
  const usual = (c.lowestUsual ?? c.lowest).before.cents;
  const cushion = Math.min(usual - c.floorCents, Math.max(0, c.lowest.before.cents - c.floorCents));
  // Rounded like the "extra already in checking" everywhere else, so the two agree to the dollar.
  return Math.round(Math.max(room, cushion) / 100) * 100;
}

/**
 * The open bill if you spend your budgets instead of your usual pace: the everyday part of the bill
 * scaled by budgets over usual, across the days until it closes. Null when either side is unknown.
 */
export function billAtBudgets(g: CardGuard, today: ISODate, budgetByDay: Record<ISODate, { cents: number }> | null | undefined, usualByDay: Record<ISODate, number> | null | undefined): number | null {
  if (!g.closes || !budgetByDay || !usualByDay) return null;
  let budget = 0;
  let usual = 0;
  for (let d = today; d <= g.closes; d = addDays(d, 1)) {
    budget += budgetByDay[d]?.cents ?? 0;
    usual += usualByDay[d] ?? 0;
  }
  if (usual <= 0) return null;
  const everyday = g.billLines[3]?.cents ?? 0;
  return g.billCents - everyday + Math.round(everyday * Math.min(3, budget / usual));
}

/**
 * The card bill in one small pill. Red: at your usual pace the bill is past what cash can pay, so
 * savings will have to cover the rest. Yellow: it fits at your usual pace, but not if you spend your
 * budgets in full. Nothing when it fits either way. The numbers sit behind the info button.
 */
export function cardPill(card: string, g: CardGuard, atBudgetsCents: number | null): BudgetPill | null {
  const usd = (c: number) => `$${Math.round(c / 100).toLocaleString("en-US")}`;
  const day = (d: ISODate) => `${Number(d.slice(5, 7))}/${Number(d.slice(8))}`;
  if (g.gapCents <= -100) {
    const over = -g.gapCents;
    // Short by more than the whole bill: cash itself runs short around then, and no card habit fixes that.
    if (over - g.billCents >= 100) {
      return {
        tone: "red",
        label: "Card bill over · expect a transfer",
        details: [
          `${card} bill about ${usd(g.billCents)}, due ${day(g.due)}`,
          "Cash can't cover it",
          `Cash runs about ${usd(over - g.billCents)} short around then even without this bill`,
        ],
      };
    }
    // "Less a day" only when it asks for at most half the everyday spending on this bill.
    const everyday = g.billLines[3]?.cents ?? 0;
    const perDay = g.perDayCents && g.closes && g.daysLeft && g.perDayCents * g.daysLeft * 2 <= everyday ? g.perDayCents : null;
    return {
      tone: "red",
      label: "Card bill over · expect a transfer",
      details: [
        `${card} bill about ${usd(g.billCents)}, due ${day(g.due)}`,
        `Cash can pay ${usd(Math.max(0, g.maxCents))}`,
        `${usd(over)} more than cash can pay`,
        ...(perDay ? [`Or about ${usd(perDay)} less a day until ${day(g.closes!)}`] : []),
      ],
    };
  }
  if (atBudgetsCents != null && atBudgetsCents - g.maxCents >= 100) {
    return {
      tone: "yellow",
      label: "Budgets run past your card bill",
      details: [
        `Spend your budgets in full and the ${card} bill is about ${usd(atBudgetsCents)}, due ${day(g.due)}`,
        `Cash can pay ${usd(g.maxCents)}`,
        `At your usual pace it's about ${usd(g.billCents)}, which fits`,
      ],
    };
  }
  return null;
}

/**
 * Every nudge for today, as pills: the next card bills first (at most two cards), then the month's budgets.
 * Empty when all is well.
 */
export function nudges(s: Snapshot, today: ISODate, days: BudgetDays | null | undefined, usualByDay: Record<ISODate, number> | null | undefined): BudgetPill[] {
  const cards = s.accounts
    .filter((a) => a.kind === "credit_card" && !a.archived)
    .map((a) => {
      const g = cardGuard(cardBills(s, today, a.id), today);
      return g && g.billCents > 0 ? cardPill(a.name, g, billAtBudgets(g, today, days?.days, usualByDay)) : null;
    })
    .filter((x): x is BudgetPill => !!x)
    .slice(0, 2);
  const month = `${today.slice(0, 7)}-01` as ISODate;
  const budget = days ? budgetPill(days, month, new Date(`${month}T12:00:00`).toLocaleString("en-US", { month: "long" })) : null;
  return [...cards, ...(budget ? [budget] : [])];
}
