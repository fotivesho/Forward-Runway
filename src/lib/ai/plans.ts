/**
 * Plans smart help can price better than the app alone: ones with no estimate yet, and ones that name
 * something specific (a restaurant, a venue, a team, a destination) where the app could only use your
 * category average or a typical amount. Never ones you priced, places you've been, or ones it checked.
 */
import { addDays, type ISODate } from "../dates";
import type { Snapshot } from "../data/snapshot";
import type { EventView } from "../view/dashboard";
import { homeCooked, normalizeTitle } from "../calendar/estimate";
import { cleanName } from "../view/recurring";

/** Words that only say what kind of plan it is; anything else in a title is something to price. */
const GENERIC = new Set(
  ("dinner lunch brunch breakfast drinks drink coffee dessert date night out party birthday bday trip weekend away getaway " +
    "with for and at the a an to of in on my our me us friends family people person team work meeting call sync class " +
    "movie movies show game concert tickets ticket gift gifts shopping groceries haircut dentist doctor gym flight flights hotel " +
    "vacation travel visit celebration anniversary wedding shower plans plan catch up hangout happy hour").split(" "),
);

export function namesSomething(title: string): boolean {
  return normalizeTitle(title).split(" ").some((w) => w.length > 2 && !GENERIC.has(w));
}

/** Titles smart help already looked at (lowercased), so they aren't offered again. */
export function plansTried(s: Pick<Snapshot, "corrections">): Set<string> {
  return new Set(s.corrections.filter((c) => c.kind === "preference" && c.matchKey.startsWith("plan_priced:")).map((c) => c.matchKey.slice(12)));
}

export function plansToPrice(views: EventView[], today: ISODate, tried: Set<string> = new Set()): EventView[] {
  const seen = new Set<string>();
  return views.filter((v) => {
    const t = v.event.title.trim();
    const key = normalizeTitle(t);
    if (v.duplicate || homeCooked(t) || v.event.date < today || v.event.capCents != null || v.event.estimateConfirmed || seen.has(key) || tried.has(key)) return false;
    const s = v.estimate.source;
    const open = v.estimate.needsInput || ((s === "typical" || s === "your_history") && !v.estimate.fromPlace && namesSomething(t));
    if (open) seen.add(key);
    return open;
  });
}

/** Where they usually spend (to place an ambiguous name in the right city), most visited first. */
export function usualPlaces(s: Snapshot, today: ISODate, limit = 30): string[] {
  const n = new Map<string, number>();
  for (const t of s.transactions) {
    if (t.direction !== "out" || t.oneOff || t.date < addDays(today, -120)) continue;
    const name = cleanName(t.description);
    if (name) n.set(name, (n.get(name) ?? 0) + 1);
  }
  return [...n].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([k]) => k);
}
