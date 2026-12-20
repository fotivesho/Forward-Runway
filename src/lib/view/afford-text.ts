import { diffDays, formatShort, type ISODate } from "@/lib/dates";
import type { AffordCheck } from "@/lib/engine";
import { verdictWord } from "@/lib/engine/afford";

/**
 * "Can I afford it?" in plain words, shared by the website and the app (AffordText.swift), so both
 * say the same thing with the same whole-dollar numbers.
 */

/** Estimates read better in whole dollars. */
export const dollars = (c: number) => (c < 0 ? "−$" : "$") + Math.abs(Math.round(c / 100)).toLocaleString("en-US");
/** "Nov 25–28" within a month, "Nov 29–Dec 12" across months. */
export const span = (a: ISODate, b: ISODate) =>
  a === b ? formatShort(a) : a.slice(0, 7) === b.slice(0, 7) ? `${formatShort(a)}–${Number(b.slice(8))}` : `${formatShort(a)}–${formatShort(b)}`;

/** "$81.40" → "$81". */
const wholeText = (x: string) => "$" + Math.round(Number(x.replace(/[$,]/g, ""))).toLocaleString("en-US");

/** The change it takes, as one short sentence from the main option. */
export function doableTitle(a: AffordCheck["action"]): string {
  const amt = a.title.match(/\$[\d,]+(?:\.\d\d)?/)?.[0];
  switch (a.kind) {
    case "move":
    {
      // Name the account when it all comes from one ("Needs $1,186 from Emergency fund.").
      const from = a.title.match(/^Move \$[\d,.]+ from (.+?) by [A-Z][a-z]{2} \d+$/)?.[1];
      return amt ? `Needs ${wholeText(amt)} from ${from && !from.includes(" and ") ? from : "savings"}${a.detail.includes("includes $100") ? ", including a $100 buffer" : ""}.` : "Needs money from savings.";
    }
    case "skip_plan":
      // Name the plan ("Needs you to skip Ski weekend."), in whole dollars.
      return a.title.startsWith("Skip ") ? `Needs you to skip ${a.title.slice(5).replace(/\$[\d,]+(?:\.\d\d)?/g, wholeText)}.` : "Needs you to skip another plan.";
    case "lean": {
      if (a.title.startsWith("Keep to about ")) return `Fits if you keep to about ${a.title.slice(14)}.`;
      // Name the real trim: nothing extra until payday, then a smaller daily amount until the date.
      const m = a.detail.match(/^Spend nothing extra until ([^.]+)\. After that, keep everyday spending about (\$[\d,.]+) a day lower until ([^.]+)\./);
      return m ? `Fits if you spend $0 on everyday things through ${m[1]}, then about ${wholeText(m[2]!)} a day less until ${m[3]}.` : a.title.replace(/^Run lean until (.*)$/, "Needs smaller daily limits until $1.");
    }
    case "wait":
      return "Needs you to wait a little.";
    case "cheaper":
      return amt ? `Fits at ${wholeText(amt)}.` : "Fits for less.";
    default:
      return "Needs a change.";
  }
}

/** Fits with room to spare: yes, and even at your usual pace the balance stays at or above your minimum.
 * The bar for suggesting another way to pay (a card) as the easy answer. */
export function fitsOutright(check: AffordCheck): boolean {
  return shownVerdict(check) === "yes" && (check.lowestUsual ?? check.lowest).after.cents >= check.floorCents;
}

/** In cash, a yes that leaves less than half of what you usually spend on everyday things before the pay
 * period ends: it only holds if you spend a lot less. (Budgets sit a little under your usual pace by design.) */
export function leavesTooLittle(check: AffordCheck): boolean {
  const r = check.room;
  return check.verdict === "yes" && check.headline !== "Yes, it's already planned." && r.cushion == null && r.usualAhead != null && r.after * 2 < r.usualAhead;
}

/** The verdict as shown (its colour and word): a yes that only holds if you keep to your daily limits,
 * dipping under your minimum at your usual pace, or that leaves less than you usually spend before payday,
 * reads as needing a change, not as a clean fit. */
export function shownVerdict(check: AffordCheck): AffordCheck["verdict"] {
  if (check.verdict !== "yes" || check.headline === "Yes, it's already planned.") return check.verdict;
  return (check.lowestUsual ?? check.lowest).after.cents < check.floorCents || leavesTooLittle(check) ? "yes_with_plan" : "yes";
}

/** What a purchase today does to today's limit, in whole dollars: "Leaves $32 of today's $57 limit." or, over it,
 * "That's $43 over today's $57 limit, so the days ahead get a little less." Only for a clean fit (a change says its own numbers). */
export function todayLine(check: AffordCheck, amountCents: number, leftTodayCents: number, budget?: { daysLeft: number } | null): string | null {
  const left = Math.round(leftTodayCents / 100);
  const amt = Math.round(amountCents / 100);
  if (left <= 0 || amt <= 0 || shownVerdict(check) !== "yes") return null;
  // Past spare cash, into the extra already in checking: just say how far over today it is (the answer says the rest).
  if (check.room.cushion != null) return amt > left ? `That's ${dollars((amt - left) * 100)} more than the ${dollars(left * 100)} left today.` : null;
  if (amt <= left) return `Leaves ${dollars((left - amt) * 100)} of the ${dollars(left * 100)} left today.`;
  // Over it: the rest comes off the days until payday, said as a number.
  const over = amt - left;
  // When your budgets set today's limit, the rest of the month's days share it; otherwise the days until payday.
  if (budget) {
    const rest = Math.max(0, budget.daysLeft - 1);
    const ahead = rest > 0 ? `, so your budgets give the other ${rest === 1 ? "day" : `${rest} days`} this month about ${dollars(Math.max(1, Math.round(over / rest)) * 100)}${rest === 1 ? "" : " a day"} less` : ", so it comes out of this month's budgets";
    return `That's ${dollars(over * 100)} more than the ${dollars(left * 100)} left today${ahead}.`;
  }
  const days = Math.max(0, diffDays(check.room.start, check.room.end));
  const ahead = days > 0 ? `, so ${days === 1 ? "tomorrow gets" : `the next ${days} days, through ${formatShort(check.room.end)}, get`} about ${dollars(Math.max(1, Math.round(over / days)) * 100)}${days === 1 ? "" : " a day"} less` : ", so it comes from your spare cash";
  return `That's ${dollars(over * 100)} more than the ${dollars(left * 100)} left today${ahead}.`;
}

/** The answer in one plain line, before any detail: "Yes, you can.", "Only with savings.", "Not yet." */
export function answerLine(check: AffordCheck, today?: { amountCents: number; leftTodayCents: number }): string {
  const v = shownVerdict(check);
  if (v === "yes" && check.headline === "Yes, it's already planned.") return "Yes, it's already planned.";
  // From the extra money already in checking, with little left above your minimum: still a yes, said plainly.
  // Tight: say how tight, in the headline (the margin above your minimum at the lowest point).
  const tight = `Yes, but it leaves you ${dollars(Math.max(0, (check.lowestUsual ?? check.lowest).after.cents - check.floorCents))} above your minimum.`;
  if (v === "yes" && check.room.cushion != null && (check.lowestUsual ?? check.lowest).after.cents - check.floorCents < 25_000) return tight;
  // Any yes that leaves under $500 above your minimum at the lowest point is tight too.
  if (v === "yes" && check.room.cushion == null && nearFloor(check)) return tight;
  // Within spare cash, but it leaves less than your usual spending until payday (the extra money in checking covers that).
  if (v === "yes" && check.room.cushion != null && !(check.card && !check.cash.beyondHorizon) && check.room.cushion - (check.room.keep ?? 0) <= 0) return "Yes, but it leaves less than you usually spend before payday.";
  // Past this pay period's spare cash (or the max card bill): a yes, but never the same yes as a coffee.
  if (v === "yes" && check.room.cushion != null) return check.cash.viaCard && !check.cash.beyondHorizon ? "Yes, but the bill goes past your spare cash." : "Yes, but it's over your spare cash.";
  // Bought today and more than today's limit (within spare cash): the days ahead get a little less, so say so.
  if (v === "yes" && today && todayLine(check, today.amountCents, today.leftTodayCents)?.startsWith("That's")) return "Yes, but it's over today's limit.";
  if (v === "yes") return "Yes, you can.";
  if (v === "yes_with_plan") return check.action.kind === "move" ? "Only with savings." : "Only with a change.";
  return "Not yet.";
}

/** Under $500 above your minimum at the lowest point after this. */
function nearFloor(check: AffordCheck): boolean {
  return (check.lowestUsual ?? check.lowest).after.cents - check.floorCents < 50_000;
}

/** The small label over an amber yes: tight before payday (within spare cash) or past spare cash. Null otherwise. */
export function yesEyebrow(check: AffordCheck): string | null {
  if (shownVerdict(check) !== "yes" || check.headline === "Yes, it's already planned.") return null;
  // Close to your minimum says the most, so it comes first.
  if (nearFloor(check)) return "Fits, but close to your minimum";
  if (check.room.cushion == null) return null;
  const keepOnly = !(check.card && !check.cash.beyondHorizon) && check.room.cushion - (check.room.keep ?? 0) <= 0;
  return keepOnly ? "Little spare until payday" : "Fits from extra cash";
}

/** What a plan does to the days around it, in cash: "Takes $1,081 of your spare cash for Jan 20 – Feb 2, about $78 a day less those days."
 * Null on a card, when nothing is taken, or when it needs a change (the change says its own numbers). */
export function daysLine(check: AffordCheck): string | null {
  const r = check.room;
  if ((check.card && !check.cash.beyondHorizon) || shownVerdict(check) !== "yes" || r.before <= 0) return null;
  const take = r.before - Math.max(0, r.after);
  const days = Math.max(1, diffDays(r.start, r.end) + 1);
  if (take < 100 || days < 2) return null;
  // All of it: never a "$81 a day less" bigger than the days' own limits.
  if (r.after <= 0) return `Takes all ${dollars(take)} of your spare cash for ${span(r.start, r.end)}, so those days have nothing left for everyday things.`;
  return `Takes ${dollars(take)} of your spare cash for ${span(r.start, r.end)}, about ${dollars(Math.ceil(take / days / 100) * 100)} a day less those days.`;
}

/** A purchase and a goal that's behind: "Slows your Wedding goal: you could add up to $580 more a month to it now, $380 after this." */
export function goalSlowText(g: { name: string; beforeCents: number; afterCents: number }): string {
  const after = g.afterCents > 0 ? `${dollars(g.afterCents)} after this` : "nothing after this";
  return `Slows your ${g.name} goal: you could add up to ${dollars(g.beforeCents)} more a month to it now, ${after}.`;
}

/** Why checking goes under $0 that day: ", when the $3,295 Visa Rewards bill is paid" (that day), or
 * ", after the $3,295 Visa Rewards bill on Jan 15" (earlier that week). */
export function zeroWhen(check: AffordCheck): string {
  const c = check.zeroCause;
  if (!c || !check.belowZero) return "";
  const what = c.kind === "card_payment" ? `the ${dollars(c.cents)} ${c.label.replace(/ statement payment.*$/, "")} bill` : `${c.label} (${dollars(c.cents)})`;
  if (c.date && c.date !== check.belowZero.date) return `, after ${what} on ${formatShort(c.date)}`;
  return c.kind === "card_payment" ? `, when ${what} is paid` : `, when ${what} comes out`;
}

/** The answer in plain words: a short headline and one sentence of why, with the real numbers. */
export function explain(check: AffordCheck, reservedCents = 0, fixLabel?: string): { title: string; why: string } {
  const r = check.room;
  const period = span(r.start, r.end);
  const floor = check.floorCents;
  const after = (check.lowestUsual ?? check.lowest).after.cents;
  const afterDate = (check.lowestUsual ?? check.lowest).after.date;
  const already = (check.lowestUsual ?? check.lowest).before.cents < floor;
  // Under your minimum because of this plan, not because money was already short.
  const below = after < floor && !already;
  const card = check.card && !check.cash.beyondHorizon ? check.card : null;

  if (check.verdict === "yes") {
    if (reservedCents > 0 && check.headline === "Yes, it's already planned.") {
      return { title: "Fits · planned", why: `${dollars(reservedCents)} already set aside for this. ${r.after > 0 ? `With it, ${dollars(r.after)} of spare cash is left for ${period}.` : `It uses the rest of your spare cash for ${period}.`}` };
    }
    // It fits your limits, but at your usual pace the balance dips under your minimum: say so in the title.
    if (after < floor) {
      return { title: "Only on your limits", why: `Only if you keep to your daily limits. At your usual pace your balance dips to ${dollars(after)} on ${formatShort(afterDate)}, ${dollars(floor - after)} under your ${dollars(floor)} minimum.` };
    }
    // Past this pay period's spare cash, covered by the extra money already in checking.
    if (r.cushion != null) {
      // Named in dollars: how far above your minimum checking already sits at its lowest point.
      // Rounded like every other dollar on screen, so it matches Forecast's "$X above your minimum".
      const xtra = `your ${dollars((check.lowestUsual ?? check.lowest).before.cents - floor)} cushion above your minimum`;
      const past = r.cushion - (r.keep ?? 0);
      const stays = `Your balance stays at least ${dollars(after - floor)} above your ${dollars(floor)} minimum.`;
      if (card) return { title: "Fits", why: `${card.name} bill ${formatShort(card.due)} becomes ${dollars(card.withCents)}, ${dollars(Math.ceil(r.cushion / 100) * 100)} more than checking can cover by then, and ${xtra} covers it. ${stays}` };
      if (past <= 0) return { title: "Fits", why: `It leaves ${dollars(r.after)} of your spare cash for ${period}; ${xtra} covers the rest of your usual spending. ${stays}` };
      // Spare cash and what's past it add up to the price exactly, and spare cash is said the way the
      // spare cash tile says it (to the nearest dollar).
      const beforeD = Math.round(r.before / 100) * 100;
      return { title: "Fits", why: beforeD > 0 ? `It's more than your ${dollars(beforeD)} spare cash for ${period}, so the rest comes out of the extra money above your minimum. ${stays}` : `Your plans already use the spare cash for ${period}, so this comes from ${xtra}. ${stays}` };
    }
    if (leavesTooLittle(check)) {
      return { title: "With a change", why: `Fits if you spend less until ${formatShort(r.end)}: it leaves ${dollars(r.after)} for everyday things, and you usually spend about ${dollars(r.usualAhead!)}.` };
    }
    if (card) {
      return { title: "Fits", why: `${card.name} bill ${formatShort(card.due)} becomes ${dollars(card.withCents)}, payable in full.` };
    }
    if (r.borrowed > 0) {
      return { title: "Fits", why: `Just: uses ${dollars(r.borrowed)} of next pay period's money.` };
    }
    return { title: "Fits", why: `Your spare cash for ${period} goes from ${dollars(r.before)} to ${dollars(r.after)}.` };
  }
  // Spare cash as said beside a shortfall: whatever is past it (rounded up) and it add up to the price exactly.
  const spare = dollars(r.before + r.shortfall - Math.ceil(r.shortfall / 100) * 100);
  // Under $0 is an overdraft: say it in those words.
  // Under $0: name the first day it happens (and how low it gets, when that's later).
  const zero = check.belowZero ?? null;
  const when = zeroWhen(check);
  const zeroAt = zero && zero.date !== afterDate ? `on ${formatShort(zero.date)}${when}, down to ${dollars(Math.floor(after / 100) * 100)} on ${formatShort(afterDate)}` : `(to ${dollars(Math.floor(after / 100) * 100)}) on ${formatShort(afterDate)}${when}`;
  const dip = after < 0
    ? `checking would go below $0 ${zeroAt}: you could be charged an overdraft fee.`
    // Rounded down, so it never reads as "dip to $500, under your $500 minimum".
    : `your balance would dip to ${dollars(Math.floor(after / 100) * 100)} on ${formatShort(afterDate)}, under your ${dollars(floor)} minimum.`;
  const gap = below
    ? `Without a change, ${dip}`
    : card
      ? `${card.name} bill would be ${dollars(Math.ceil((card.withCents - card.capCents) / 100) * 100)} more than you can pay.`
      : `That's ${dollars(Math.ceil(r.shortfall / 100) * 100)} more than your spare cash for ${period} (${spare}).`;
  // With a change: one reason, the one the change answers. Past your spare cash, say where the rest comes from,
  // so the amount in the change (from savings, or a few dollars a day less) is the gap you see.
  if (check.verdict === "yes_with_plan") {
    const without = check.action.kind === "move" ? "If you don't move savings," : "Without the change,";
    const extra = dollars(Math.ceil(r.shortfall / 100) * 100);
    // Half your usual everyday spending until payday is kept too: say how much of the move that is.
    const usual = r.usualAhead != null ? ` (you usually spend about ${dollars(r.usualAhead)} until ${formatShort(r.end)})` : "";
    const keepWhy = check.action.kind === "move" && r.keep && r.keep > 0 && !card
      ? r.shortfall > 0
        ? `That's ${extra} past your ${spare} spare cash for ${period}, plus ${dollars(r.keep)} so you keep about half of what you usually spend on everyday things${usual}.`
        : `It would leave ${dollars(r.after)} for everyday things; moving this much keeps ${dollars(r.after + r.keep)} for them${usual}.`
      : null;
    const lessWhy = r.shortfall === 0 && !card && !below && r.usualAhead != null && r.after * 2 < r.usualAhead
      ? `It leaves ${dollars(r.after)} for everyday things until ${formatShort(r.end)}, and you usually spend about ${dollars(r.usualAhead)}.`
      : null;
    // Savings tops up the extra money already in checking, just enough to keep your minimum.
    // An overdraft leads with its date; the move is just what keeps your minimum.
    const cushionWhy = check.action.kind === "move" && r.cushion != null && (below || zero) ? (zero ? `Move it first: without it, ${dip}` : `${without} ${dip} The move keeps you $100 above it.`) : null;
    const why = cushionWhy ?? keepWhy ?? lessWhy ?? (r.shortfall > 0 && !card
      ? check.action.kind === "move"
        ? `That's the part past your ${spare} spare cash for ${period}.`
        : `Your spare cash for ${period} is ${spare}, so the other ${extra} ${check.action.kind === "lean" ? "comes from your next pay periods" : "needs the change"}.`
      : below ? `${without} ${dip}` : gap);
    // Savings fixes it, but only if it's moved first: say when checking would go under $0 without it.
    const overdraft = zero && !card && check.action.kind === "move" && !why.includes("below $0")
      ? ` Move it first: without it, checking goes below $0 on ${formatShort(zero.date)}${zeroWhen(check)} (to ${dollars(zero.cents)}) and you could be charged an overdraft fee.`
      : "";
    return { title: verdictWord(check), why: `${fixLabel ? `${fixLabel}.` : doableTitle(check.action)} ${why}${overdraft}` };
  }
  // Both reasons when both apply, so a savings amount bigger than the dip still adds up.
  const both = below && r.shortfall > 0 && !card ? `It's more than your spare cash for ${period} (${spare}), and ${dip}` : gap;
  return { title: "Not yet", why: `${both} Savings can't cover it yet.` };
}
