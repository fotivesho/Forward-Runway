/**
 * Does this transaction repeat? One answer for every transaction pop-up, so they all read the same:
 * - linked: it belongs to one of your repeating items (from any account that paid it);
 * - suggest: its history comes regularly (Netflix every month), so offer to add it, prefilled;
 * - manual: no clear pattern yet, but you can still make it repeating;
 * - none: card payments and moves between your own accounts, which are never repeating items.
 * Pure and deterministic.
 */
import { addDays, addMonths, type ISODate } from "../dates";
import type { OneTimeTransaction, RecurringRule } from "../engine";
import { looksLike } from "../data/match";
import { txnHistory } from "./history";
import { merchantOf, seriesOf, type MerchantAliases } from "./series";

export type RepeatFrequency = "weekly" | "biweekly" | "monthly";

export type Repeats =
  | { kind: "none" }
  | { kind: "linked"; ruleId: string }
  | { kind: "suggest" | "manual"; frequency: RepeatFrequency; cents: number; varies: boolean; next: ISODate; accountId: string; count: number; often?: string };

/** The repeating item this transaction belongs to: same name (from any account) at about this amount, or the bank's usual match. */
export function ruleFor(txn: OneTimeTransaction, rules: RecurringRule[], aliases?: MerchantAliases): RecurringRule | undefined {
  const live = rules.filter((r) => r.active !== false && !r.toAccountId && txn.direction === (r.kind === "income" ? "in" : "out"));
  const exact = live.find((r) => looksLike(r, txn));
  if (exact) return exact;
  const key = merchantOf(txn.description, aliases);
  const named = live.filter((r) => {
    const ratio = txn.amountCents / Math.max(1, r.amountCents);
    return merchantOf(r.name, aliases) === key && ratio >= 0.7 && ratio <= 1.4;
  });
  return named.sort((a, b) => Math.abs(a.amountCents - txn.amountCents) - Math.abs(b.amountCents - txn.amountCents) || (a.id < b.id ? -1 : 1))[0];
}

const NEVER = new Set(["Card payment", "Transfer"]);

export function repeatsOf(txn: OneTimeTransaction, txns: OneTimeTransaction[], rules: RecurringRule[], today: ISODate, aliases?: MerchantAliases): Repeats {
  if (txn.category && NEVER.has(txn.category)) return { kind: "none" };
  const rule = ruleFor(txn, rules, aliases);
  if (rule) return { kind: "linked", ruleId: rule.id };
  const h = txnHistory(txn, txns, today, aliases);
  const series = seriesOf(txn, txns, today, aliases);
  const latest = series.at(-1) ?? txn;
  // Regular, one charge at a time (a bill or subscription, weekly or slower): it repeats.
  if (h && h.unit === "charge" && h.everyDays && h.everyDays >= 6 && h.nextDate) {
    const frequency: RepeatFrequency = h.everyDays <= 10 ? "weekly" : h.everyDays <= 20 ? "biweekly" : "monthly";
    const cents = h.usualCents;
    const varies = (h.items ?? []).some((i) => Math.abs(i.cents - cents) > cents * 0.1);
    return { kind: "suggest", frequency, cents, varies, next: h.nextDate, accountId: latest.accountId, count: h.count, often: h.often };
  }
  // Anything else can still be made repeating: monthly from its last date, at its usual amount.
  const cents = h?.usualCents ?? txn.amountCents;
  let next = addMonths(latest.date, 1);
  while (next <= today) next = addMonths(next, 1);
  const varies = (h?.items ?? []).some((i) => Math.abs(i.cents - cents) > cents * 0.1);
  return { kind: "manual", frequency: "monthly", cents, varies, next, accountId: latest.accountId, count: h?.count ?? 1 };
}

/** The next date for a frequency, counted from the last charge and kept after today. */
export function nextFor(frequency: RepeatFrequency, last: ISODate, today: ISODate): ISODate {
  const step = (d: ISODate) => (frequency === "monthly" ? addMonths(d, 1) : addDays(d, frequency === "weekly" ? 7 : 14));
  let d = step(last);
  while (d <= today) d = step(d);
  return d;
}
