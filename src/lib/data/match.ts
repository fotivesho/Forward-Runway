import { addDays, diffDays, type ISODate } from "@/lib/dates";
import { ruleOccurrences, type OccurrenceOverride, type OneTimeTransaction, type RecurringRule } from "@/lib/engine";
import { cleanName } from "@/lib/view/recurring";

const sameName = (a: string, b: string) => {
  const ka = cleanName(a);
  const kb = cleanName(b);
  return ka && kb ? ka === kb || ka.startsWith(kb) || kb.startsWith(ka) : a.trim().toLowerCase() === b.trim().toLowerCase();
};

/**
 * Categories where several different ones on the same card are normal (subscriptions, everyday
 * spending): there a charge must carry the item's own name. Without this, HBO Max at $10.99 would
 * count as a Paramount+ payment just for being a similar-priced subscription on the same card.
 */
export const MANY_PER_CARD = new Set([
  "Subscriptions", "Entertainment", "Dining", "Groceries", "Coffee", "Shopping", "Transport", "Personal care", "Travel", "Gifts", "Celebrations", "Services", "Health", "Fees",
]);

/**
 * Does this charge look like that repeating item? Same name (any amount within half to double), or,
 * for a bill you named yourself ("Rent" paid by bank transfer), same account and category at nearly
 * the same amount, but only in categories where you'd have one of them.
 */
export function looksLike(rule: RecurringRule, t: OneTimeTransaction): boolean {
  if (t.direction !== (rule.kind === "income" ? "in" : "out")) return false;
  const ratio = t.amountCents / Math.max(1, rule.amountCents);
  // The same name counts from any of your accounts (a loan paid from checking one month, savings the next).
  if ((!!cleanName(t.description) && cleanName(t.description) === cleanName(rule.name)) || (!cleanName(t.description) && sameName(t.description, rule.name))) return ratio >= 0.5 && ratio <= 2;
  // Only part of the name ("Amazon" for your "Amazon Prime"): a store can sell many things, so it has to be
  // nearly the same amount, and in the same category when the charge has one. Amazon gifts aren't Prime.
  // With no category to go on, only a near-exact amount counts.
  if (sameName(t.description, rule.name)) return Math.abs(ratio - 1) <= (t.category || !rule.category ? 0.15 : 0.05) && (!t.category || !rule.category || t.category === rule.category);
  if (t.accountId !== rule.accountId) return false;
  // Paychecks rarely arrive under the name you gave them ("ACME PAYROLL" for "Paycheck"): the same amount into the same account is enough.
  if (rule.kind === "income") return Math.abs(ratio - 1) <= 0.03;
  return !!rule.category && !MANY_PER_CARD.has(rule.category) && t.category === rule.category && Math.abs(ratio - 1) <= 0.15;
}

/**
 * When the real charge for a repeating item shows up (from your bank, or logged by hand), that
 * date counts as done, even if the amount differs a little, so it isn't counted twice: once in
 * the balance and again as still coming. Returns "posted" marks for those dates, at the real amount.
 */
export function autoPosted(rules: RecurringRule[], transactions: OneTimeTransaction[], overrides: OccurrenceOverride[], today: ISODate): OccurrenceOverride[] {
  const used = new Set<string>();
  const out: OccurrenceOverride[] = [];
  for (const rule of rules) {
    if (rule.active === false || rule.toAccountId) continue;
    const candidates = transactions.filter((t) => t.date <= addDays(today, 1) && t.date >= addDays(today, -60) && looksLike(rule, t));
    if (candidates.length === 0) continue;
    for (const o of ruleOccurrences(rule, overrides, addDays(today, -45), addDays(today, 10))) {
      if (o.posted || o.overridden) continue;
      const hit = candidates
        .filter((t) => !used.has(t.id) && diffDays(o.date, t.date) >= -6 && diffDays(o.date, t.date) <= 3)
        .sort((a, b) => Math.abs(diffDays(o.date, a.date)) - Math.abs(diffDays(o.date, b.date)))[0];
      if (!hit) continue;
      used.add(hit.id);
      out.push({ id: `auto:${rule.id}:${o.originalDate}`, ruleId: rule.id, originalDate: o.originalDate, action: "posted", amountCents: hit.amountCents, note: `Matched “${hit.description}” on ${hit.date}` });
    }
  }
  return out;
}

/**
 * Charges you paired with a plan by hand ("That's it"): each carries its plan, the same as a charge
 * logged from the plan itself, so the budget counts it as the plan's money and not as everyday spending.
 */
export function planLinks(transactions: OneTimeTransaction[], corrections: Array<{ kind: string; matchKey: string; value: unknown }>): OneTimeTransaction[] {
  const pinned = new Map<string, string>();
  for (const c of corrections) {
    if (c.kind !== "preference" || !c.matchKey.startsWith("plan_check:")) continue;
    const v = c.value as { ok?: boolean; txnId?: string } | null;
    if (v?.ok === true && v.txnId) pinned.set(v.txnId, c.matchKey.slice(11));
  }
  if (pinned.size === 0) return transactions;
  return transactions.map((t) => (!t.calendarEventId && pinned.has(t.id) ? { ...t, calendarEventId: pinned.get(t.id)! } : t));
}
