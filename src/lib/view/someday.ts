import { addDays, type ISODate } from "@/lib/dates";
import { buildForecast, checkAffordability, goalSlowdown, type AffordContext } from "@/lib/engine";
import { goalLines } from "./accounts";
import { doableTitle, shownVerdict } from "./afford-text";

/** Something you want, with a price and no date yet. */
export type SomedayItem = { id: string; title: string; cents: number; category: string | null };

/** The demo's wish list (fictional). */
export const DEMO_SOMEDAY: SomedayItem[] = [
  { id: "demo-1", title: "AirPods", cents: 17_900, category: "Shopping" },
  { id: "demo-2", title: "New couch", cents: 120_000, category: "Home" },
  { id: "demo-3", title: "Ski weekend", cents: 80_000, category: "Travel" },
];

/**
 * The first day each one fits: today, then each payday in the next ~3 months, checked like a plan
 * (nothing else changes), and a clean fit as the pop-up shows it. Null when it doesn't fit in that time.
 */
export function somedayFits(ctx: AffordContext, items: SomedayItem[], paydays: ISODate[], today: ISODate): Record<string, ISODate | null> {
  const days = [today, ...paydays.filter((d) => d > today && d <= addDays(today, 85))];
  const out: Record<string, ISODate | null> = {};
  for (const it of items) out[it.id] = days.find((d) => shownVerdict(checkAffordability(ctx, { amountCents: it.cents, date: d })) === "yes") ?? null;
  return out;
}

/**
 * For one that doesn't fit as is in that time: what would make it fit today, as "Can I afford it?" says it
 * ("Needs $876 from Emergency fund."). Null when nothing does yet.
 */
export function somedayWays(ctx: AffordContext, items: SomedayItem[], fits: Record<string, ISODate | null>, today: ISODate): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  for (const it of items) {
    if (fits[it.id]) continue;
    const c = checkAffordability(ctx, { amountCents: it.cents, date: today });
    out[it.id] = shownVerdict(c) === "yes_with_plan" ? doableTitle(c.action) : null;
  }
  return out;
}

/** Soonest to fit first, then cheapest; ones that don't fit yet last. */
export function somedaySorted(items: SomedayItem[], fits: Record<string, ISODate | null>): SomedayItem[] {
  const at = (it: SomedayItem) => fits[it.id] ?? "9";
  return [...items].sort((a, b) => (at(a) < at(b) ? -1 : at(a) > at(b) ? 1 : a.cents - b.cents));
}

/**
 * For one that fits: the goal that's behind which buying it on that day slows ("Fits now · slows Wedding").
 * Missing when none. The same in the app (Someday.slows).
 */
export function somedaySlows(ctx: AffordContext, items: SomedayItem[], fits: Record<string, ISODate | null>): Record<string, string> {
  const out: Record<string, string> = {};
  if (!ctx.input.goals.some((g) => g.targetDate && g.accountId)) return out;
  const lines = goalLines({ goals: ctx.input.goals, rules: ctx.input.rules, overrides: ctx.input.overrides }, ctx.input.today, buildForecast(ctx.input, 90));
  for (const it of items) {
    const d = fits[it.id];
    if (!d) continue;
    const g = goalSlowdown(ctx.input, lines, { amountCents: it.cents, date: d }, ctx.usualByDay);
    if (g) out[it.id] = g.name;
  }
  return out;
}
