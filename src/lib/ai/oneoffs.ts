/**
 * Trips and one-off buys. Smart help reads recent charges and suggests groups ("Italy trip, Nov 1–20");
 * you confirm, and from then on those charges are spent but never "usual". Everything here is plain
 * and checkable: what Claude sees, how its answer is checked, and what you've already confirmed.
 */
import { addDays, type ISODate } from "../dates";
import { formatCents, type Cents } from "../money";
import { notSpendingTxn } from "../categories";
import type { Snapshot } from "../data/snapshot";
import { fixedCategories } from "../view/patterns";

export type OneOffKind = "trip" | "one_off";

export interface OneOffGroup {
  key: string;
  kind: OneOffKind;
  label: string;
  why: string;
  ids: string[];
  from: ISODate;
  to: ISODate;
  cents: Cents;
  count: number;
}

/** The smallest single purchase worth calling a one-off, and the fewest charges that make a trip. */
const ONE_OFF_MIN = 10_000;
const TRIP_MIN_CHARGES = 3;
const TRIP_MAX_DAYS = 45;

/** Suggestions you said no to, so they're never offered again. */
export function dismissedOneOffs(s: Pick<Snapshot, "corrections">): Set<string> {
  return new Set(s.corrections.filter((c) => c.kind === "preference" && c.matchKey.startsWith("oneoff_no:")).map((c) => c.matchKey.slice(10)));
}

/** What smart help reads: recent everyday charges (not bills, not transfers), each with a short ref. */
export function oneOffCandidates(s: Snapshot, today: ISODate, days = 180, limit = 700) {
  const fixed = fixedCategories(s, today);
  const no = dismissedOneOffs(s);
  const list = s.transactions
    .filter((t) => t.status === "posted" && t.direction === "out" && !t.oneOff && !notSpendingTxn(t) && t.date >= addDays(today, -days) && t.date <= today && !fixed.has(t.category?.trim() || "Uncategorized") && !no.has(`txn:${t.id}`))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
    .slice(-limit);
  const refs = new Map(list.map((t, i) => [`t${i + 1}`, t]));
  const lines = [...refs].map(([ref, t]) => `${ref} | ${t.date} | ${t.description} | ${t.category ?? "Uncategorized"} | ${formatCents(t.amountCents)}`);
  return { refs, lines };
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);

/**
 * Check Claude's groups against the real charges: refs must exist, a trip needs a few charges within
 * a few weeks, a one-off is a single sizable buy. Anything that doesn't hold is dropped, not fixed.
 */
export function checkOneOffs(
  groups: Array<{ kind: string; label: string; why: string; refs: string[] }>,
  refs: Map<string, Snapshot["transactions"][number]>,
  dismissed: Set<string> = new Set(),
): OneOffGroup[] {
  const used = new Set<string>();
  const out: OneOffGroup[] = [];
  for (const g of groups) {
    const kind: OneOffKind | null = g.kind === "trip" ? "trip" : g.kind === "one_off" ? "one_off" : null;
    const label = g.label.trim().slice(0, 60);
    if (!kind || !label) continue;
    const txns = [...new Set(g.refs)].map((r) => refs.get(r.trim())).filter((t): t is NonNullable<typeof t> => !!t && !used.has(t.id));
    if (kind === "trip" && txns.length < TRIP_MIN_CHARGES) continue;
    if (kind === "one_off" && (txns.length !== 1 || txns[0]!.amountCents < ONE_OFF_MIN)) continue;
    const dates = txns.map((t) => t.date).sort();
    const from = dates[0]!;
    const to = dates.at(-1)!;
    if (kind === "trip" && Number(new Date(to)) - Number(new Date(from)) > TRIP_MAX_DAYS * 86_400_000) continue;
    const cents = txns.reduce((a, t) => a + t.amountCents, 0);
    const key = kind === "one_off" ? `txn:${txns[0]!.id}` : `trip:${from}:${slug(label)}`;
    if (dismissed.has(key)) continue;
    for (const t of txns) used.add(t.id);
    out.push({ key, kind, label, why: g.why.trim().slice(0, 160), ids: txns.map((t) => t.id), from, to, cents, count: txns.length });
  }
  return out.sort((a, b) => b.cents - a.cents);
}

/** Trips and one-offs you've confirmed, newest first (to show them and undo). */
export function confirmedOneOffs(s: Pick<Snapshot, "transactions">): Array<{ label: string; ids: string[]; from: ISODate; to: ISODate; cents: Cents; count: number }> {
  const by = new Map<string, Snapshot["transactions"]>();
  for (const t of s.transactions) if (t.oneOff) by.set(t.oneOff, [...(by.get(t.oneOff) ?? []), t]);
  return [...by]
    .map(([label, txns]) => {
      const dates = txns.map((t) => t.date).sort();
      return { label, ids: txns.map((t) => t.id), from: dates[0]!, to: dates.at(-1)!, cents: txns.reduce((a, t) => a + (t.direction === "out" ? t.amountCents : -t.amountCents), 0), count: txns.length };
    })
    .sort((a, b) => (a.to < b.to ? 1 : -1));
}
