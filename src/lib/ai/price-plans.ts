import "server-only";
import type { AppSupabaseClient } from "@/lib/supabase/server";
import { addDays, type ISODate } from "../dates";
import { CATEGORY_LIST } from "../categories";
import { normalizeTitle } from "../calendar/estimate";
import type { Snapshot } from "../data/snapshot";
import { buildEventViews } from "../view/dashboard";
import { askFor, lookUp } from "./claude";
import { houseRules } from "./facts";
import { namesSomething, plansToPrice, plansTried, usualAmounts, usualPlaces } from "./plans";
import * as S from "./schemas";

function categories(s: Snapshot): string[] {
  const hidden = new Set(s.hiddenCategories ?? []);
  const own = (s.categorySettings ?? []).map((c) => c.name);
  return [...new Set([...CATEGORY_LIST, ...own])].filter((c) => !hidden.has(c) && !["Income", "Salary", "Card payment", "Transfer", "Savings"].includes(c));
}

/** Plans waiting for a price, soonest first, a handful at a time so each gets a real lookup. */
export function plansWaiting(s: Snapshot, today: ISODate) {
  return plansToPrice(buildEventViews(s, today, today, addDays(today, 90)), today, plansTried(s, today)).slice(0, 8);
}

/**
 * Prices the plans that name a real place or have no estimate: looks each named place up on the web
 * (its menu prices, ticket prices, nightly rate), then gives ONE number each, sized to the people in
 * the title and set against what this person usually pays. Saved as an estimate they can change;
 * never over an amount they entered.
 */
export async function pricePlans(db: AppSupabaseClient, s: Snapshot, today: ISODate): Promise<{ guessed: number } | null> {
  const open = plansWaiting(s, today);
  if (!open.length) return { guessed: 0 };
  const places = usualPlaces(s, today);
  const usual = usualAmounts(s, today);
  const where = [`Their time zone: ${s.profile.timezone || "America/New_York"}.`, places.length ? `Places they often spend (to tell which city they're in): ${places.join(", ")}.` : ""].filter(Boolean);
  const lines = open.map((v) => `- ${v.event.title.trim()} | ${v.event.date} | ${v.event.location ?? ""} | ${v.estimate.needsInput ? "none" : `$${Math.round(v.estimate.cents / 100)} (${v.estimate.basis})`}`);

  // 1. Look the named places up. Plans that name nothing don't need the web.
  const named = open.filter((v) => namesSomething(v.event.title) || !!v.event.location);
  const found = named.length
    ? await lookUp({
        system:
          "You look up what real places charge so a personal budgeting app can price someone's plans. For each plan that names a specific restaurant, bar, venue, show, hotel or destination, search for it in the person's city and report what it actually costs: typical price per person for a meal there (from its menu or price level), ticket prices for that show or game, a nightly rate. Say plainly when you could not find the place. Report facts only: one short line per plan, with the place, the city you matched it in, and the price you found per person or per ticket. Do not estimate totals and do not give ranges wider than the source does.",
        prompt: [...where, "", "Plans (title | date | location):", ...named.map((v) => `- ${v.event.title.trim()} | ${v.event.date} | ${v.event.location ?? ""}`)].join("\n"),
        maxSearches: Math.min(8, named.length + 2),
      })
    : null;

  // 2. One number each, checked against the schema.
  const out = await askFor(S.eventGuesses, {
    system: `${houseRules(s)}
You price someone's upcoming plans from their calendar. Give ONE likely total for each: never a range. When a plan names a place and the lookup below found what it charges, use that: the per-person price times the people the title mentions (assume 2 for a date, the named people plus them otherwise), with tax and tip for a sit-down meal. When the lookup found nothing for a place, price it from what you know of that kind of place in their city, and set specific to false. Set what you find against what they usually pay for that kind of thing: if their own dinners run about $60, a neighbourhood place they haven't been to is nearer that than a tasting menu. Things that usually cost nothing (a call, a reminder, a walk) are not spending.`,
    prompt: [
      ...where,
      usual.length ? `What one of their own outings usually comes to: ${usual.map((u) => `${u.category} about $${Math.round(u.cents / 100)}`).join(", ")}.` : "",
      `Categories: ${categories(s).join(", ")}.`,
      "",
      found ? `What the lookup found:\n${found.slice(0, 6_000)}` : "No lookup was needed or it found nothing.",
      "",
      "Plans (title | date | location | the app's current estimate):",
      ...lines,
    ].join("\n"),
    maxTokens: 4_000,
  });
  if (!out) return null;
  const pick = (c: string) => categories(s).find((x) => x.toLowerCase() === c.trim().toLowerCase()) ?? null;
  const byTitle = new Map(open.map((v) => [v.event.title.trim(), v]));
  let guessed = 0;
  const done = new Set<string>();
  for (const g of out.events) {
    const v = byTitle.get(g.title.trim());
    const key = normalizeTitle(g.title).slice(0, 200);
    if (!v || !key) continue;
    done.add(key.slice(0, 180));
    // A generic plan keeps the app's own estimate; smart help only fills gaps and prices real places.
    if (!g.specific && !v.estimate.needsInput) continue;
    const cents = g.spending ? Math.max(0, Math.min(1_000_000, Math.round(g.dollars) * 100)) : 0;
    const value = g.spending && cents > 0
      ? { estimateCents: cents, category: pick(g.category) ?? v.estimate.category, ai: true, basis: g.basis.trim().slice(0, 90) || null, lookedUp: !!found && g.specific }
      : { estimateCents: 0, notSpending: true, ai: true };
    // Never over something you entered; a smart guess can be refreshed.
    const { data: has } = await db.from("corrections").select("id, value").eq("kind", "event_estimate").eq("match_key", key).maybeSingle();
    if (has && !(has.value as { ai?: boolean } | null)?.ai) continue;
    const { error } = has ? await db.from("corrections").update({ value }).eq("id", has.id) : await db.from("corrections").insert({ kind: "event_estimate", match_key: key, value });
    if (!error) guessed++;
  }
  // Remember the ones it answered for a month, so they aren't looked up on every visit.
  if (done.size) {
    await db.from("corrections").upsert([...done].map((k) => ({ kind: "preference", match_key: `plan_priced:${k}`, value: { at: today } })), { onConflict: "user_id,kind,match_key" });
  }
  return { guessed };
}
