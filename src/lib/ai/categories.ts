/**
 * Smart categories: banks often file things oddly (Trader Joe's under "Shopping", a gym under
 * "Entertainment"). Smart help reads your merchants and suggests better categories; nothing changes
 * until you say yes, and a category you chose yourself is never questioned.
 */
import { addDays, type ISODate } from "../dates";
import type { Snapshot } from "../data/snapshot";
import { cleanName } from "../view/recurring";

export interface Merchant { key: string; category: string; ids: string[]; cents: number; sample: string }
export interface CategoryFix { key: string; name: string; from: string; to: string; why: string; ids: string[]; cents: number }

/** Merchants you've set a category for yourself (lowercased keys). */
function yourCategories(s: Pick<Snapshot, "corrections">): Set<string> {
  const out = new Set<string>();
  for (const c of s.corrections) {
    if (c.kind !== "preference" || !c.matchKey.startsWith("category_for:out:")) continue;
    if ((c.value as { by?: string } | null)?.by === "ai") continue;
    out.add(c.matchKey.slice(17));
  }
  return out;
}

export function dismissedFixes(s: Pick<Snapshot, "corrections">): Set<string> {
  return new Set(s.corrections.filter((c) => c.kind === "preference" && c.matchKey.startsWith("catfix_no:")).map((c) => c.matchKey.slice(10)));
}

/** Your merchants over the last six months with their current category, biggest first. */
export function merchantsToCheck(s: Snapshot, today: ISODate, limit = 120): Merchant[] {
  const mine = yourCategories(s);
  const no = dismissedFixes(s);
  const by = new Map<string, { cats: Map<string, number>; ids: string[]; cents: number; sample: string }>();
  for (const t of s.transactions) {
    if (t.direction !== "out" || t.date < addDays(today, -180) || t.date > today) continue;
    const key = cleanName(t.description);
    if (!key || mine.has(key) || no.has(key)) continue;
    const m = by.get(key) ?? { cats: new Map<string, number>(), ids: [] as string[], cents: 0, sample: t.description.trim() };
    const cat = t.category ?? "Uncategorized";
    m.cats.set(cat, (m.cats.get(cat) ?? 0) + 1);
    m.ids.push(t.id);
    m.cents += t.amountCents;
    by.set(key, m);
  }
  return [...by]
    .map(([key, m]) => ({ key, category: [...m.cats].sort((a, b) => b[1] - a[1])[0]![0], ids: m.ids, cents: m.cents, sample: m.sample }))
    .filter((m) => !["Transfer", "Card payment", "Savings", "Income", "Salary"].includes(m.category))
    .sort((a, b) => b.cents - a.cents)
    .slice(0, limit);
}

/** Smart help's suggestions, kept only when they name a merchant it was shown and a real, different category. */
export function checkFixes(
  out: Array<{ merchant: string; name: string; category: string; why: string }>,
  merchants: Merchant[],
  categories: string[],
): CategoryFix[] {
  const byKey = new Map(merchants.map((m) => [m.key, m]));
  const seen = new Set<string>();
  const fixes: CategoryFix[] = [];
  for (const o of out) {
    const m = byKey.get(o.merchant.trim().toLowerCase());
    const to = categories.find((c) => c.toLowerCase() === o.category.trim().toLowerCase());
    if (!m || !to || to === m.category || seen.has(m.key)) continue;
    seen.add(m.key);
    fixes.push({ key: m.key, name: o.name.trim().slice(0, 60) || m.sample, from: m.category, to, why: o.why.trim().slice(0, 120), ids: m.ids, cents: m.cents });
  }
  return fixes;
}
