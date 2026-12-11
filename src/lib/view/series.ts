/**
 * Which charges are "the same thing": one merchant (whatever the bank calls it, whichever account paid),
 * and, when one merchant has two subscriptions (YouTube Premium and YouTube TV), the one at this amount.
 * Pure and deterministic. Smart help can add merchant aliases ("dept education" is "department education");
 * everything else here is plain rules.
 */
import type { OneTimeTransaction, RecurringRule } from "../engine";
import { looksLike } from "../data/match";
import { cleanName } from "./recurring";

/** Merchant names smart help (or you) said are the same company: cleaned name → the name to use. */
export type MerchantAliases = ReadonlyMap<string, string>;

/** The merchant behind a description, as a key ("NETFLIX.COM 866-579" and "Netflix" → "netflix"). */
export function merchantOf(description: string, aliases?: MerchantAliases): string {
  const clean = cleanName(description);
  if (!clean) return description.trim().toLowerCase();
  return aliases?.get(clean) ?? clean;
}

/** Same merchant: the same key once cleaned up and aliased (the merchant's own name variants come from smart help). */
export function sameMerchant(a: string, b: string, aliases?: MerchantAliases): boolean {
  return merchantOf(a, aliases) === merchantOf(b, aliases);
}

const month = (t: OneTimeTransaction) => t.date.slice(0, 7);

/**
 * One merchant's charges, split by amount when they're really separate things: two or more steady
 * amounts that run side by side (both in the same months). A bill whose amount just wanders
 * (electricity) stays one. Each group is sorted by date.
 */
export function splitByAmount(list: OneTimeTransaction[]): OneTimeTransaction[][] {
  const byDate = [...list].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : 1));
  if (byDate.length < 4) return [byDate];
  const byAmount = [...byDate].sort((a, b) => a.amountCents - b.amountCents || (a.date < b.date ? -1 : 1));
  const clusters: OneTimeTransaction[][] = [[byAmount[0]!]];
  for (const t of byAmount.slice(1)) {
    const cur = clusters[clusters.length - 1]!;
    const prev = cur[cur.length - 1]!;
    // A clear step up (a quarter more, and over $3) starts another amount.
    if (t.amountCents > prev.amountCents * 1.25 && t.amountCents - prev.amountCents > 300) clusters.push([t]);
    else cur.push(t);
  }
  const real = clusters.filter((c) => c.length >= 2);
  if (real.length < 2) return [byDate];
  // Each steady amount comes about once a month at most, and they overlap in time.
  const oncePerMonth = (c: OneTimeTransaction[]) => new Set(c.map(month)).size >= c.length - 1;
  const months = real.map((c) => new Set(c.map(month)));
  const overlap = months.slice(1).some((m) => [...m].some((x) => months[0]!.has(x)));
  if (!real.every(oncePerMonth) || !overlap) return [byDate];
  // Odd one-offs join the nearest steady amount.
  const out = real.map((c) => [...c]);
  for (const c of clusters.filter((c) => c.length < 2)) {
    const t = c[0]!;
    const near = out.reduce((best, g, i) => (Math.abs(g[0]!.amountCents - t.amountCents) < Math.abs(out[best]![0]!.amountCents - t.amountCents) ? i : best), 0);
    out[near]!.push(t);
  }
  return out.map((g) => g.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : 1)));
}

/**
 * The charges that are the same thing as this one: same direction and merchant, from any of your
 * accounts, posted by `today`, and at this amount when the merchant has two side by side.
 */
export function seriesOf(txn: OneTimeTransaction, txns: OneTimeTransaction[], today: string, aliases?: MerchantAliases): OneTimeTransaction[] {
  const same = txns.filter((t) => t.direction === txn.direction && t.date <= today && t.status === "posted" && sameMerchant(t.description, txn.description, aliases));
  const groups = splitByAmount(same);
  return groups.find((g) => g.some((t) => t.id === txn.id)) ?? groups.reduce((best, g) => (Math.abs(g[0]!.amountCents - txn.amountCents) < Math.abs(best[0]!.amountCents - txn.amountCents) ? g : best), groups[0] ?? []);
}

/** Merchant aliases from your preferences ("merchant_alias:<cleaned name>" → { as: "<merchant>" }). */
export function aliasesFrom(corrections: Array<{ kind: string; matchKey: string; value: unknown }>): Map<string, string> {
  const out = new Map<string, string>();
  for (const c of corrections) {
    if (c.kind !== "preference" || !c.matchKey.startsWith("merchant_alias:")) continue;
    const as = String((c.value as { as?: string } | null)?.as ?? "").trim().toLowerCase();
    const from = c.matchKey.slice(15);
    if (as && from && as !== from) out.set(from, as);
  }
  return out;
}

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
