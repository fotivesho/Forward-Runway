import { addDays, diffDays, type ISODate } from "../dates";
import { buildForecast, cardRoomFor, checkAffordability, type AffordContext, type CardRoomResult } from "../engine";
import { toEngineInput, type Snapshot } from "../data/snapshot";

export type CardRoom = CardRoomResult;

/** The max card bill for this card's next bills: the one calculation What if uses too. */
export function cardRoom(s: Snapshot, today: ISODate, accountId: string): CardRoom[] {
  return cardRoomFor(toEngineInput(s, today), accountId);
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
  const b = bills.find((x) => x.projected && (!x.closes || x.closes >= today));
  if (!b) return null;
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
  return s.calendarEvents
    .filter((e) => !e.cancelled && !e.duplicateOf && e.date >= today && e.decision !== "skip" && e.decision !== "postpone" && e.estimateSource !== "not_spending")
    .filter((e) => (e.capCents ?? e.estimateCents ?? 0) > 0 && (e.paymentAccountId === accountId || !e.paymentAccountId))
    .filter((e) => (!b.from || e.date >= b.from) && e.date <= b.closes!)
    .sort((x, y) => (y.capCents ?? y.estimateCents ?? 0) - (x.capCents ?? x.estimateCents ?? 0))
    .map((e) => e.title);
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
