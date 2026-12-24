import { dayOfWeek, formatShort, type ISODate } from "../dates";
import type { Cents } from "../money";
import { buildForecast } from "./forecast";
import { spendingBaseline } from "./spending";
import { everydayCash } from "./everyday-cash";
import type { EngineInput, Forecast } from "./types";

export interface CardRoomResult {
  due: ISODate;
  /** The bill as scheduled (actual statement, or the expected one if it hasn't closed). */
  billCents: Cents;
  projected: boolean;
  lines: Array<{ label: string; cents: Cents; note?: string }>;
  /** The biggest bill you can pay that day from the money you'll have. Exactly the sum of `lines`. */
  maxCents: Cents;
  /** The bill's parts: as scheduled (on the card, and card bills and subscriptions due on it), plans on it, everyday spending on it. */
  parts: { scheduledCents: Cents; plansCents: Cents; everydayCents: Cents };
  /** Money you've planned to move in from savings before the due date (counted, on its own line). */
  savingsInCents: Cents;
}

/**
 * The one "max card bill" used everywhere (What if, Accounts, Forecast): your cash, plus paychecks
 * before the due date, minus every other bill, card payment and plan before then, the everyday
 * spending you usually do until then, what you'll still need afterwards until the next payday, and
 * your minimum. It never assumes the expected bill fits: if money is already short, max is lower.
 */
export function cardRoomFor(input: EngineInput, accountId: string, f: Forecast = buildForecast(input, 90), usualByDay?: Record<ISODate, Cents>): CardRoomResult[] {
  const card = f.cards.find((c) => c.accountId === accountId);
  if (!card) return [];
  const base = spendingBaseline(input);
  // Usual everyday spending by day: the one model Plan and "Can I afford it?" use when there is one (it leaves out
  // categories that already repeat as bills, so they are not counted twice); else the plain weekday average.
  const everydayOn = (d: ISODate) => (usualByDay ? usualByDay[d] ?? 0 : base.reliable ? base.byWeekday[dayOfWeek(d)]! : base.avgDailyCents);
  // When everyday spending leaves cash: debit the same day, card purchases on their statement's due date.
  const cash = everydayCash(input, f, everydayOn);
  const real = f.days.map((d, i) => d.closingCents - cash.cumulative[i]!);
  const out: CardRoomResult[] = [];
  for (const st of card.statements.filter((x) => x.dueDate >= input.today && (x.payDate ?? x.dueDate) <= f.endDate && x.autoPaymentCents > 0).slice(0, 3)) {
    const pay = st.payDate ?? st.dueDate;
    const di = f.days.findIndex((d) => d.date === pay);
    if (di < 0) continue;
    const isBill = (it: { kind: string; postings: Array<{ accountId: string }>; date: ISODate }) => it.kind === "card_payment" && it.date === pay && it.postings.some((p) => p.accountId === accountId) && it.postings.length > 1;
    // Everyday purchases you'll still make on this card before it closes land in this bill: count
    // them in the bill (like What if does), and not a second time as everyday spending.
    // Everyday purchases and plans you'll put on this card before it closes are in this bill: count
    // them there, and not a second time below.
    const onCard = Math.round(cash.onStatement.get(`${accountId}|${st.dueDate}`) ?? 0);
    const plansOnCard = Math.round(cash.plansOnStatement.get(`${accountId}|${st.dueDate}`) ?? 0);
    const scheduled = -f.days[di]!.items.filter(isBill).reduce((t, it) => t + it.cashEffectCents, 0);
    const bill = scheduled + onCard + plansOnCard;
    let paydays = 0;
    let savingsIn = 0;
    let bills = 0;
    let usual = 0;
    for (let i = 0; i <= di; i++) {
      const d = f.days[i]!;
      for (const it of d.items) {
        if (isBill(it)) continue;
        // Money coming in counts whatever its source; moves from savings get their own line.
        if (it.cashEffectCents > 0 && (it.kind === "transfer" || it.kind === "savings_transfer")) savingsIn += it.cashEffectCents;
        else if (it.cashEffectCents > 0) paydays += it.cashEffectCents;
        else bills += -it.cashEffectCents;
      }
    }
    // Everyday spending that leaves cash by the due date, not counting what's inside this bill.
    const plansBy = Math.max(0, cash.plansCumulative[di]! - plansOnCard);
    usual = Math.max(0, cash.cumulative[di]! - cash.plansCumulative[di]! - onCard);
    const beforeBill = f.startingCashCents + paydays + savingsIn - bills - usual;
    // Your minimum has to hold for the rest of the forecast (as "Can I afford it?" checks), not just to the next payday.
    const lowAfter = Math.min(...real.slice(di));
    // The lowest day is already net of plans, so plans before the bill (their own line below) come off here, not twice.
    const stillNeeded = Math.max(0, beforeBill - plansBy - bill - lowAfter);
    const lines = [
      { label: "Cash now", cents: f.startingCashCents },
      { label: `Paychecks by ${formatShort(st.dueDate)}`, cents: paydays },
      ...(savingsIn > 0 ? [{ label: "Moving in from savings", cents: savingsIn }] : []),
      { label: "Bills & card payments before then", cents: -bills },
      { label: "Plans before then", cents: -plansBy },
      { label: "Everyday until then", cents: -Math.round(usual) },
      { label: "Kept for your lowest day ahead", cents: -Math.round(stillNeeded) },
      { label: "Your minimum", cents: -f.floorCents },
    ];
    out.push({
      due: st.dueDate,
      billCents: bill,
      projected: st.isProjected,
      lines,
      maxCents: lines.reduce((t, l) => t + l.cents, 0),
      parts: { scheduledCents: scheduled, plansCents: plansOnCard, everydayCents: onCard },
      savingsInCents: savingsIn,
    });
  }
  return out;
}
