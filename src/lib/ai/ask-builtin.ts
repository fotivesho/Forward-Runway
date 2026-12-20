import { addDays, formatShort, formatWeekday, type ISODate } from "../dates";
import type { DashboardModel } from "../view/dashboard";

const $ = (cents: number) => `$${Math.round(Math.abs(cents) / 100).toLocaleString("en-US")}`;

/**
 * Answers for a few starter questions straight from the app's own numbers, for when smart help isn't
 * available (the public demo without a key). The same numbers Today shows, said in a sentence or two.
 * Returns null for a question it doesn't cover.
 */
export function builtinAnswer(m: DashboardModel, today: ISODate, question: string): string | null {
  const pay = m.nextPayday;
  const period = m.payPeriods[0];
  if (question === "Why is today's limit this number?") {
    const st = m.spendToday;
    if (st.by === "budget") {
      return `Today's limit is ${$(st.cents)}. Your budgets have ${$(st.leftCents)} left for the ${st.daysLeft} days left this month (planned spending already counted), which is about ${$(st.perDayCents)} a day. Your cash would allow ${$(st.cashCents)} today (today's share of your spare cash until payday), so your budgets are the tighter of the two.`;
    }
    if (!period) return null;
    const days = m.plan.days.filter((d) => d.date >= today && d.date <= period.end);
    const plans = days.reduce((t, d) => t + d.eventCents, 0);
    const until = pay ? `until payday (${formatWeekday(pay)} ${formatShort(pay)})` : `until ${formatShort(period.end)}`;
    return `Today's limit is ${$(st.cents)}. You have ${$(period.freeCents)} of spare cash ${until}: your money after bills, savings and plans. It's shared across the ${days.length} days left${plans > 0 ? `, with ${$(plans)} already set aside for plans on their days` : ""}, and quieter days get a little less.`;
  }
  if (question === "What's coming up this week?") {
    const end = addDays(today, 7);
    // Bills, pay and card charges (a card charge is paid later, so its amount is what goes on the card), and your plans.
    const amount = (it: DashboardModel["upcoming"][number]) => (it.cashEffectCents !== 0 ? it.cashEffectCents : -it.postings.reduce((t, p) => t + Math.max(0, -p.deltaCents), 0));
    const rows = [
      ...m.upcoming.filter((it) => it.date > today && it.date <= end).map((it) => ({ date: it.date, label: it.label, cents: amount(it), card: it.cashEffectCents === 0 })),
      ...m.events.filter((v) => !v.duplicate && v.plannedCents > 0 && v.event.date > today && v.event.date <= end).map((v) => ({ date: v.event.date, label: v.event.title, cents: -v.plannedCents, card: false })),
    ]
      .filter((r) => r.cents !== 0)
      .sort((x, y) => (x.date < y.date ? -1 : 1))
      .slice(0, 6)
      .map((r) => `${r.label} ${r.cents > 0 ? "+" : ""}${$(r.cents)}${r.card ? " on your card" : ""} (${formatWeekday(r.date)})`);
    if (!rows.length) return "Nothing scheduled in the next 7 days besides your usual everyday spending.";
    return `In the next 7 days: ${rows.join(", ")}. Your daily limits already count all of it.`;
  }
  if (question === "Am I on track this month?") {
    const st = m.spendToday;
    if (st.status === "none") return `You've spent ${$(m.spending.monthTotal)} on everyday things this month. Set a budget in Money to see how that compares.`;
    if (st.status === "tight") return `Cash is tight until payday, so today's limit follows your cash, not your budgets. Keeping to ${$(st.cents)} today keeps you above your minimum.`;
    if (st.status === "over") return `You're ${$(-st.leftCents)} over your budgets this month, counting what's planned. About ${$(st.perDayCents)} a day from here brings it back.`;
    if (st.aheadCents > 0) return `Against your budgets, a little ahead of pace: ${$(st.aheadCents)} more than an even pace through the month by today. About ${$(st.perDayCents)} a day for the ${st.daysLeft} days left keeps you on budget.`;
    return `Yes, against your budgets: you're ${$(-st.aheadCents)} under an even pace through the month by today, with ${$(st.leftCents)} of your budgets left for the ${st.daysLeft} days left.`;
  }
  if (question === "What's my biggest cost coming up?") {
    const big = m.events.filter((v) => !v.duplicate && v.plannedCents > 0 && v.event.date >= today).sort((a, b) => b.plannedCents - a.plannedCents)[0];
    if (!big) return "No plans with a cost coming up.";
    return `${big.event.title} on ${formatShort(big.event.date)}, about ${$(big.plannedCents)}. Open it in Plan to see what it does to your spare cash and lowest balance.`;
  }
  return null;
}
