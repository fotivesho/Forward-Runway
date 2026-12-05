/**
 * Smart insights: the engine finds and measures; smart help reads its findings together (with your
 * trips and one-offs) and says them better: in order of what matters, merged where they're one story,
 * dropped where they'd mislead ("travel ran high" when it was a vacation). It never adds a number:
 * every amount it writes must already be in what it was given, or that insight stays as the engine wrote it.
 */
import type { Noticed } from "../view/noticed";

export interface SmartInsight { id: string; title: string; detail: string }
export interface SmartInsights { items: SmartInsight[]; drop: string[] }

/** Money amounts and percentages in a text, normalized ("$1,065.18" → "$1065", "+152%" → "152%"). */
export function amountsIn(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/\$\s?([\d,]+(?:\.\d+)?)\s?(k)?/gi)) {
    const n = Number(m[1]!.replace(/,/g, "")) * (m[2] ? 1000 : 1);
    if (Number.isFinite(n)) out.push(`$${Math.round(n)}`);
  }
  for (const m of text.matchAll(/([\d.]+)\s?%/g)) out.push(`${Math.round(Number(m[1]))}%`);
  return out;
}

/** What smart help reads: each finding with its own numbers, and what you've said about trips. */
export function insightFacts(items: Noticed[], kept: Array<{ label: string; from: string; to: string; cents: number }>, pending: Array<{ label: string; from: string; to: string; cents: number }>): string {
  const usd = (c: number) => `$${Math.round(c / 100).toLocaleString("en-US")}`;
  return [
    "What the app found (id | title | number | detail), most dollars at stake first:",
    ...items.map((n) => `${n.id} | ${n.title} | ${n.stat} | ${n.detail}`),
    "",
    kept.length ? `Trips and one-offs they've already kept out of their usual: ${kept.map((k) => `${k.label} (${k.from} to ${k.to}, ${usd(k.cents)})`).join("; ")}.` : "They haven't marked any trips or one-offs.",
    pending.length ? `Charges that look like a trip or one-off, waiting for them to confirm: ${pending.map((k) => `${k.label} (${k.from} to ${k.to}, ${usd(k.cents)})`).join("; ")}.` : "",
  ].filter((l, i, a) => !(l === "" && a[i - 1] === "")).join("\n");
}

/**
 * Put smart help's version over the engine's: its order first, its words where every amount checks out,
 * the engine's own words where they don't. Anything it didn't mention keeps its place after.
 */
export function applySmartInsights(items: Noticed[], smart: SmartInsights | null, source: string): Noticed[] {
  if (!smart) return items;
  const byId = new Map(items.map((n) => [n.id, n]));
  const allowed = new Set(amountsIn(source));
  const ok = (t: string) => amountsIn(t).every((a) => allowed.has(a));
  const drop = new Set(smart.drop.filter((id) => byId.has(id)));
  const seen = new Set<string>();
  const out: Noticed[] = [];
  for (const s of smart.items) {
    const n = byId.get(s.id);
    if (!n || seen.has(s.id) || drop.has(s.id)) continue;
    seen.add(s.id);
    const title = s.title.trim().slice(0, 80);
    const detail = s.detail.trim().slice(0, 400);
    out.push(title && detail && ok(title) && ok(detail) ? { ...n, title, detail } : n);
  }
  for (const n of items) if (!seen.has(n.id) && !drop.has(n.id)) out.push(n);
  return out;
}

/** The cache key for a day's list: changes when the findings change. */
export function insightsCacheKey(today: string, items: Noticed[]): string {
  let h = 0;
  for (const ch of items.map((n) => n.id).sort().join("|")) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return `insights:${today}:${(h >>> 0).toString(36)}`;
}
