import { addDays, diffDays, type ISODate } from "../dates";
import { buildForecast, cardRoomFor, type CardRoomResult } from "../engine";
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
  /** The most your cash and paychecks can pay on its due date without savings. */
  maxCents: number;
  /** max − bill: room to spare (positive) or over (negative). */
  gapCents: number;
  /** Days until it closes, today included (null when we don't know the close). */
  daysLeft: number | null;
  /** The gap spread over those days: a day's extra room, or how much less a day keeps savings out of it. */
  perDayCents: number | null;
}

/**
 * The spending guardrail for a card: the bill that's still open (what you buy now lands on it) against the
 * most you can pay without savings. Under it, you're on track; over it, spending less until it closes
 * keeps savings out of it.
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
  };
}
