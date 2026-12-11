/**
 * Smart merchant matching: banks spell the same company many ways ("NETFLIX.COM", "Netflix TV",
 * "DEPT EDUCATION STUDENT LN", "Department of Education"). Smart help reads your merchant names and
 * says which are the same company; those become merchant aliases, so history, "looks like it repeats"
 * and "set up twice?" treat them as one. Two subscriptions from one company at different amounts are
 * still split by amount (series.ts). Amounts and dates are never sent, only names.
 */
import { addDays, type ISODate } from "../dates";
import type { Snapshot } from "../data/snapshot";
import { cleanName } from "../view/recurring";
import { aliasesFrom } from "../view/series";

export interface MerchantName { key: string; sample: string; count: number }
export interface MerchantAlias { from: string; as: string; name: string }

/** The merchant names to read: from the last year of charges and deposits, and your repeating items. Most used first. */
export function merchantNames(s: Pick<Snapshot, "transactions" | "rules" | "corrections">, today: ISODate, limit = 250): MerchantName[] {
  const aliased = aliasesFrom(s.corrections);
  const no = new Set(s.corrections.filter((c) => c.kind === "preference" && c.matchKey.startsWith("merchant_alias_no:")).map((c) => c.matchKey.slice(18)));
  const by = new Map<string, MerchantName>();
  const add = (description: string, n: number) => {
    const key = cleanName(description);
    if (!key || aliased.has(key) || no.has(key)) return;
    const m = by.get(key) ?? { key, sample: description.trim().slice(0, 60), count: 0 };
    m.count += n;
    by.set(key, m);
  };
  for (const t of s.transactions) {
    if (t.date < addDays(today, -365) || t.date > today || t.category === "Transfer" || t.category === "Card payment") continue;
    add(t.description, 1);
  }
  for (const r of s.rules) if (r.active !== false && !r.toAccountId) add(r.name, 3);
  return [...by.values()].sort((a, b) => b.count - a.count || (a.key < b.key ? -1 : 1)).slice(0, limit);
}

/**
 * Smart help's groups, kept only when they name keys it was shown, at least two of them. Each group
 * takes the name used most as the one to use; every other name in it becomes an alias of that.
 */
export function checkGroups(out: Array<{ name: string; keys: string[] }>, names: MerchantName[]): MerchantAlias[] {
  const byKey = new Map(names.map((m) => [m.key, m]));
  const used = new Set<string>();
  const aliases: MerchantAlias[] = [];
  for (const g of out) {
    const list = [...new Set(g.keys.map((k) => k.trim().toLowerCase()))].filter((k) => byKey.has(k) && !used.has(k)).map((k) => byKey.get(k)!);
    if (list.length < 2) continue;
    const main = [...list].sort((a, b) => b.count - a.count || a.key.length - b.key.length || (a.key < b.key ? -1 : 1))[0]!;
    for (const m of list) {
      used.add(m.key);
      if (m.key !== main.key) aliases.push({ from: m.key, as: main.key, name: g.name.trim().slice(0, 60) || main.sample });
    }
  }
  return aliases;
}
