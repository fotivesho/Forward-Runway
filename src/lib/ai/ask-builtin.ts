import { addDays, formatShort, formatWeekday, type ISODate } from "../dates";
import { monthlyEquivalent, type DashboardModel } from "../view/dashboard";
import { toEngineInput, type Snapshot } from "../data/snapshot";
import { buildForecast } from "../engine";
import { realLine } from "../view/real-line";
import { profileFor } from "../view/profile";
import { checkAffordability } from "../engine";
import { answerLine, explain } from "../view/afford-text";
import { affordAmount, affordDate, typedTopic } from "./ask-chips";
import { goalLines } from "../view/accounts";
import { goalPace } from "../engine/goal-fit";
import { spendingByCategory } from "../engine/spending";
import { cardBills } from "../view/card-room";
import { askWhatIf } from "./ask-whatif";
export { BUILTIN_QUESTIONS } from "./ask-chips";


const $ = (cents: number) => `$${Math.round(Math.abs(cents) / 100).toLocaleString("en-US")}`;
/** Cents when there are any, as the hero shows today's amount ("$43.65"). */
const $c = (cents: number) => (cents % 100 === 0 ? $(cents) : `$${(Math.abs(cents) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);

/**
 * Answers for a few starter questions straight from the app's own numbers, for when smart help isn't
 * available (the public demo without a key). The same numbers Today shows, said in a sentence or two.
 * Returns null for a question it doesn't cover.
 */
export function builtinAnswer(m: DashboardModel, today: ISODate, question: string, s?: Snapshot): string | null {
  // A what-if is run by the forecast itself (ask-whatif.ts).
  if (s && affordAmount(question) == null) {
    const w = askWhatIf(s, today, question);
    if (w) return w.answer;
  }
  const pay = m.nextPayday;
  const period = m.payPeriods[0];
  if (question === "Why is today's limit this number?") {
    const st = m.spendToday;
    // "Left" and "limit" said the way the hero says them: left of today's limit, after what's spent so far.
    const spent = m.plan.todayCap.spentCents;
    const lead = spent > 0 ? `You have ${$c(st.cents)} left of today's ${$c(st.cents + spent)} (${$c(spent)} spent so far). ` : "";
    if (st.by === "budget") {
      // Where the cash number comes from: the spare cash until payday, shared across the days left.
      const cashDays = period ? m.plan.days.filter((d) => d.date >= today && d.date <= period.end).length : 0;
      const cashWhy = period && cashDays > 0 ? `, today's share of ${$(period.freeCents)} spare cash until ${pay ? `payday (${formatShort(pay)})` : formatShort(period.end)}. It isn't an even split over the ${cashDays} days: days you usually spend more on get a bigger share` : " (today's share of your spare cash until payday)";
      return `${lead}${spent > 0 ? "Today's limit is" : `Today's limit is ${$c(st.cents)},`} set by your budgets. They have ${$(st.leftCents)} left for the ${st.daysLeft} days left this month (planned spending already counted), about ${$(st.perDayCents)} a day. Your cash alone would allow ${$(st.cashCents)} today${cashWhy}. Today's limit is the lower of the two.`;
    }
    if (!period) return null;
    const days = m.plan.days.filter((d) => d.date >= today && d.date <= period.end);
    const plans = days.reduce((t, d) => t + d.eventCents, 0);
    const until = pay ? `until payday (${formatWeekday(pay)} ${formatShort(pay)})` : `until ${formatShort(period.end)}`;
    return `${lead || `Today's limit is ${$c(st.cents)}. `}You have ${$(period.freeCents)} of spare cash ${until}: your money after bills, savings and plans. It's shared across the ${days.length} days left${plans > 0 ? `, with ${$(plans)} already set aside for plans on their days` : ""}, and quieter days get a little less.`;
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
    const big = m.allEvents.filter((v) => !v.duplicate && v.plannedCents > 0 && v.event.date >= today).sort((a, b) => b.plannedCents - a.plannedCents)[0];
    if (!big) return "No plans with a cost coming up.";
    return `${big.event.title} on ${formatShort(big.event.date)}, about ${$(big.plannedCents)}. Open it in Plan to see what it does to your spare cash and lowest balance.`;
  }
  if (question === "How much have I set aside for plans?") {
    const ahead = m.allEvents.filter((v) => !v.duplicate && v.plannedCents > 0 && v.event.date >= today);
    if (!ahead.length) return "Nothing set aside for plans right now.";
    const total = ahead.reduce((t, v) => t + v.plannedCents, 0);
    const top = [...ahead].sort((a, b) => b.plannedCents - a.plannedCents).slice(0, 3).map((v) => `${v.event.title} ${$(v.plannedCents)}`);
    return `${$(total)} across ${ahead.length} plan${ahead.length === 1 ? "" : "s"} in the next 90 days. The biggest: ${top.join(", ")}. It's already taken out of your spare cash on each plan's day.`;
  }
  if (question === "Which budget am I furthest over?") {
    const rows = m.budgetMonth.everyday.categories.filter((c) => c.budgetCents > 0).map((c) => ({ c: c.category, over: c.spentCents + c.planned.reduce((t, p) => t + p.cents, 0) - c.budgetCents }));
    if (!rows.length) return "You haven't set budgets yet. Set them in Money to see this.";
    const worst = rows.filter((x) => x.over > 50).sort((a, b) => b.over - a.over)[0];
    if (!worst) {
      const close = [...rows].sort((a, b) => b.over - a.over)[0]!;
      return `None this month, counting what's planned. The closest is ${close.c}, with ${$(-close.over)} left.`;
    }
    return `${worst.c}: ${$(worst.over)} over its budget this month, counting what's planned, as the Budget bars show it.`;
  }
  if (question === "How long would my savings last?") {
    if (!s) return null;
    const r = profileFor(s, today).runway;
    if (!r) return "There isn't a savings account to measure yet. Add one in Accounts to see this.";
    // Protected goals (a wedding fund) are never touched, so they're left out of what would last.
    const locked = m.goals.filter((g) => g.goal.protected).reduce((t, g) => t + Math.max(0, g.balanceCents), 0);
    const usable = Math.max(0, r.savingsCents - locked);
    const months = Math.round((usable * 10) / r.monthlyCents) / 10;
    const lockedNote = locked > 0 ? ` That leaves out ${$(locked)} in protected goals, which is never used; with it, about ${r.months} months.` : "";
    return `About ${months} months. ${$(usable)} of savings you could use would cover home, bills and subscriptions (${$(r.monthlyCents)} a month) if no pay came in.${lockedNote}`;
  }
  if (question === "When is my lowest balance?") {
    if (!s) return null;
    const f = buildForecast(toEngineInput(s, today), s.settings.defaultHorizonDays);
    const low = realLine(s, today, f).low;
    const gap = low.cents - f.floorCents;
    return `${formatWeekday(low.date)} ${formatShort(low.date)}: checking gets to about ${$(low.cents)}, counting bills, card payments, plans and your usual everyday spending. That's ${gap >= 0 ? `${$(gap)} above` : `${$(gap)} below`} your minimum of ${$(f.floorCents)}.`;
  }
  if (question === "What's coming out before payday?") {
    if (!pay) return null;
    // Not a purchase you already made today (still pending): that is spent, not coming out.
    const rows = m.upcoming.filter((it) => it.date >= today && it.date < pay && it.cashEffectCents < 0 && !(it.source === "one_time" && it.date <= today));
    const plans = m.allEvents.filter((v) => !v.duplicate && v.plannedCents > 0 && v.event.date >= today && v.event.date < pay);
    const total = rows.reduce((t, it) => t - it.cashEffectCents, 0) + plans.reduce((t, v) => t + v.plannedCents, 0);
    // Repeating charges on a card land on its bill later, not in checking now: named, but not in the total.
    const onCard = m.upcoming.filter((it) => it.date >= today && it.date < pay && it.cashEffectCents === 0 && it.source === "rule" && it.kind === "card_purchase")
      .map((it) => ({ label: it.label, cents: it.postings.reduce((t, p) => t + Math.abs(p.deltaCents), 0) })).filter((x) => x.cents > 0);
    const list = [...rows.map((it) => `${it.label} ${$(it.cashEffectCents)}`), ...plans.map((v) => `${v.event.title} ${$(v.plannedCents)}`)].slice(0, 6);
    const cardNote = onCard.length ? ` On your card (paid with its bill): ${onCard.slice(0, 4).map((x) => `${x.label} ${$(x.cents)}`).join(", ")}.` : "";
    if (!list.length) return `Nothing comes out of checking before payday (${formatWeekday(pay)} ${formatShort(pay)}) besides your usual everyday spending.${cardNote}`;
    return `${$(total)} comes out of checking before payday (${formatWeekday(pay)} ${formatShort(pay)}): ${list.join(", ")}.${cardNote} Plus your usual everyday spending, which today's limit already allows for.`;
  }
  // A typed "Can I afford $X?": the same check as the Can I afford it? sheet, said in two lines.
  const amount = affordAmount(question);
  if (amount != null && s) {
    // "on payday", "tomorrow", "on Saturday": checked for that day, as the sheet's day picker does.
    const date = affordDate(question, today, m.nextPayday);
    // "on the visa", "on my card", "with credit": checked on that card, as the sheet's card choice does.
    const cards = s.accounts.filter((a) => a.kind === "credit_card" && !a.archived);
    const ql = question.toLowerCase();
    const card = /\b(card|credit|visa|mastercard|amex)\b/.test(ql) ? cards.find((a) => a.name.toLowerCase().split(/\W+/).some((w) => w.length > 2 && ql.includes(w))) ?? cards[0] : undefined;
    const check = checkAffordability({ input: toEngineInput(s, today), events: m.planned, calendarIncomplete: m.coverage.incomplete, nextPayday: m.nextPayday, usualByDay: m.usualByDay }, { amountCents: amount, date, paymentAccountId: card?.id ?? null });
    const why = explain(check).why;
    const first = why.match(/^.*?[.!?](?=\s+[A-Z(]|$)/)?.[0] ?? why;
    const when = date === today ? "today" : `on ${date === m.nextPayday ? "payday, " : ""}${formatWeekday(date)} ${formatShort(date)}`;
    return `${$(amount)} ${when}${card ? ` on ${card.name}` : ""}: ${answerLine(check, date === today && !card ? { amountCents: amount, leftTodayCents: m.spendToday.cents } : undefined)} ${first}`;
  }
  const topic = typedTopic(question);
  if (topic === "spend") {
    const st = m.spendToday;
    const until = pay ? `payday (${formatWeekday(pay)} ${formatShort(pay)})` : period ? formatShort(period.end) : "payday";
    const days = period ? m.plan.days.filter((d) => d.date >= today && d.date <= period.end).length : 0;
    // One daily figure: today's limit. The spare cash it comes from, and which rule set it, follow.
    return `${$(st.cents)} today. It comes from your ${period ? $(period.freeCents) : "$0"} spare cash until ${until}, after bills, savings and plans${days > 1 ? `, shared over the ${days} days` : ""}${st.by === "budget" ? "; your budgets set a slower pace this month, so today's limit follows them" : ""}.`;
  }
  if (topic === "cardbill" && s) {
    // The same bill the card's sheet shows (its next one not yet due).
    const cards = s.accounts.filter((a) => a.kind === "credit_card" && !a.archived);
    const ql = question.toLowerCase();
    const card = cards.find((a) => a.name.toLowerCase().split(/\W+/).some((w) => w.length > 2 && ql.includes(w))) ?? cards[0];
    if (!card) return "You don't have a credit card added. Add one in Accounts.";
    const bill = cardBills(s, today, card.id).find((r) => r.due >= today);
    if (!bill) return `${card.name}: no bill coming up in the next 90 days.`;
    const fits = bill.maxCents >= bill.billCents;
    return `${card.name}: next bill ${bill.projected ? "about " : ""}${$(bill.billCents)}, due ${formatWeekday(bill.due)} ${formatShort(bill.due)}${bill.projected && bill.closes ? ` (the statement closes ${formatShort(bill.closes)}, so it can still change)` : ""}. ${fits ? "Checking covers it in full that day." : `That's ${$(bill.billCents - bill.maxCents)} more than checking can cover that day; the card's sheet in Accounts shows how.`}`;
  }
  if (topic === "spent" && s) {
    const t = question.toLowerCase();
    const from = `${today.slice(0, 8)}01`;
    const rows = spendingByCategory(toEngineInput(s, today), from, today).filter((r) => r.cents > 0);
    const row = rows.find((r) => t.includes(r.category.toLowerCase())) ?? rows.find((r) => r.category.toLowerCase().split(/\W+/).some((w) => w.length > 3 && t.includes(w.replace(/s$/, ""))));
    const total = rows.reduce((x, r) => x + r.cents, 0);
    if (!row) return `${$(total)} spent this month so far${rows.length ? `; the most on ${[...rows].sort((a, b) => b.cents - a.cents).slice(0, 3).map((r) => `${r.category} ${$(r.cents)}`).join(", ")}` : ""}.`;
    const budget = m.budgetMonth.everyday.categories.find((c) => c.category === row.category);
    return `${row.category}: ${$(row.cents)} spent this month so far (${row.count} ${row.count === 1 ? "purchase" : "purchases"}).${budget && budget.budgetCents > 0 ? ` Your budget is ${$(budget.budgetCents)}.` : ""}`;
  }
  if (topic === "payday") {
    if (!pay) return "There's no paycheck coming up in your repeating money. Add your pay in Bills to see it.";
    const inc = m.upcoming.find((it) => it.date === pay && it.cashEffectCents > 0);
    return `Next payday is ${formatWeekday(pay)} ${formatShort(pay)}${inc ? `: ${inc.label} +${$(inc.cashEffectCents)}` : ""}.${period ? ` Until then you have ${$(period.freeCents)} of spare cash after bills, savings and plans.` : ""}`;
  }
  if (topic === "budget") {
    const t = question.toLowerCase();
    const rows = m.budgetMonth.everyday.categories.filter((c) => c.budgetCents > 0);
    const row = rows.find((c) => t.includes(c.category.toLowerCase())) ?? rows.find((c) => c.category.toLowerCase().split(/\W+/).some((w) => w.length > 3 && t.includes(w.replace(/s$/, ""))));
    if (!row) return rows.length ? `I couldn't tell which budget. You have budgets for ${rows.map((c) => c.category).join(", ")}.` : "You haven't set budgets yet. Set them in Budget to see this.";
    const planned = row.planned.reduce((x, p) => x + p.cents, 0);
    const left = row.budgetCents - row.spentCents - planned;
    return `${row.category}: ${left >= 0 ? `${$(left)} left` : `${$(-left)} over`} of your ${$(row.budgetCents)} budget this month. ${$(row.spentCents)} spent${planned > 0 ? `, ${$(planned)} planned (${[...new Set(row.planned.map((p) => p.label))].slice(0, 3).join(", ")})` : ""}.`;
  }
  if (topic === "goal" && s) {
    const t = question.toLowerCase();
    const lines = new Map(goalLines(s, today, m.forecast).map((l) => [l.id, l]));
    const goal = s.goals.find((g) => t.includes(g.name.toLowerCase()) || (g.kind && t.includes(g.kind))) ?? s.goals[0];
    if (!goal) return "You don't have a savings goal yet. Add one in Accounts.";
    const l = lines.get(goal.id)!;
    const left = Math.max(0, goal.targetCents - l.balance);
    if (left === 0) return `${goal.name}: done. ${$(l.balance)} saved of ${$(goal.targetCents)}.`;
    const gp = goalPace(goal, l.balance, l.reach, today);
    const head = `${goal.name}: ${$(l.balance)} saved of ${$(goal.targetCents)}, ${$(left)} to go${goal.targetDate ? ` by ${formatShort(goal.targetDate)}` : ""}.`;
    if (!gp || l.reach == null) return `${head} Open it in Accounts to set a date and see the pace.`;
    if (l.reach >= goal.targetCents) return `${head} You're on track at your current pace.`;
    return `${head} At your current pace (about ${$(gp.paceCents)} a month) you'd be ${$(goal.targetCents - l.reach)} short. Save about ${$(gp.needCents)} a month to make it; the goal in Accounts shows how much of that fits right now, and can raise your monthly move to it.`;
  }
  if (question === "How much cash do I have?") {
    if (!s) return null;
    const cash = s.accounts.filter((a) => !a.archived && a.isSpendable).reduce((t, a) => t + (a.balanceCents ?? 0), 0);
    const floor = m.forecast.floorCents;
    return `${$(cash)} in checking right now, ${cash >= floor ? `${$(cash - floor)} above your ${$(floor)} minimum` : `${$(floor - cash)} under your ${$(floor)} minimum`}.` + lowestAhead();
    function lowestAhead() {
      const f = buildForecast(toEngineInput(s!, today), s!.settings.defaultHorizonDays);
      const low = realLine(s!, today, f).low;
      return ` Lowest ahead: about ${$(low.cents)} on ${formatWeekday(low.date)} ${formatShort(low.date)}, counting bills, plans and your usual spending.`;
    }
  }
  if (question === "What are all my subscriptions?") {
    if (!s) return null;
    const subs = s.rules.filter((r) => r.kind === "subscription" && r.active !== false).map((r) => ({ name: r.name, cents: monthlyEquivalent(r) })).sort((a, b) => b.cents - a.cents);
    if (!subs.length) return "No subscriptions found among your repeating payments.";
    const total = subs.reduce((t, x) => t + x.cents, 0);
    return `${subs.length} subscription${subs.length === 1 ? "" : "s"}, about ${$(total)} a month: ${subs.map((x) => `${x.name} ${$(x.cents)}`).join(", ")}. You can pause or cancel any of them under Bills.`;
  }
  return null;
}
