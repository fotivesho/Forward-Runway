import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { DB_SCHEMA, supabaseEnv } from "@/lib/supabase/config";
import type { AppSupabaseClient } from "@/lib/supabase/server";
import { loadSnapshot } from "@/lib/data/load";
import { toEngineInput } from "@/lib/data/snapshot";
import { buildForecast } from "@/lib/engine/forecast";
import { netWorth } from "@/lib/view/accounts";
import { todayInZone } from "@/lib/dates";
import { buildDashboard } from "@/lib/view/dashboard";
import { planCategory } from "@/lib/view/estimate";
import { budgetMonth } from "@/lib/view/budget-month";

export const dynamic = "force-dynamic";

/**
 * "Compare with website" in the iPhone app: what the website reads from your account and works out
 * from it, so the app can show exactly where its numbers part ways. Signed in with the app's own
 * session (a bearer token); every query runs under row-level security, so it's only ever your data.
 */
export async function GET(req: Request) {
  const env = supabaseEnv();
  if (!env) return NextResponse.json({ error: "Sign-in isn't set up on this site yet." }, { status: 503 });
  const token = req.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const db = createClient(env.url, env.anonKey, {
    db: { schema: DB_SCHEMA },
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  const { data, error } = await db.auth.getUser(token);
  if (error || !data.user) return NextResponse.json({ error: "Sign in again." }, { status: 401 });

  const snapshot = await loadSnapshot(db as unknown as AppSupabaseClient);
  const today = todayInZone(snapshot.profile.timezone || "America/New_York");
  const input = toEngineInput(snapshot, today);
  const forecast = buildForecast(input, 90);
  const worth = netWorth(snapshot, today, forecast);
  // This month's Budget, as the Money page builds it, and the category setup it read.
  const dash = buildDashboard(snapshot, today, 30, new Date());
  const plans = dash.allEvents.map((v) => ({ id: v.event.id, title: v.event.title, date: v.event.date, cents: v.advice?.capCents ?? 0, category: planCategory(v) }));
  const settings = snapshot.categorySettings ?? [];
  const prefs = {
    groups: Object.fromEntries(settings.map((c) => [c.name, c.group])),
    named: settings.filter((c) => c.icon).map((c) => c.name),
    excluded: snapshot.excludedCategories ?? [],
    monthly: snapshot.corrections.flatMap((c) => {
      const m = c.kind === "preference" ? c.matchKey.match(/^budget_(for|from):([^:]+):(.+)$/) : null;
      const cents = Number((c.value as { cents?: number })?.cents);
      return m && Number.isFinite(cents) ? [{ kind: m[1], month: m[2], category: m[3], cents }] : [];
    }),
  };
  const own = Object.fromEntries(settings.filter((c) => c.monthlyBudgetCents != null).map((c) => [c.name, c.monthlyBudgetCents]));
  return NextResponse.json(
    {
      today,
      input,
      days: forecast.days.slice(0, 31).map((d) => ({ date: d.date, closingCents: d.closingCents })),
      lowAhead: worth.lowAhead,
      budget: { own, prefs, plans, month: budgetMonth(snapshot, today, today, plans) },
    },
    { headers: { "cache-control": "no-store" } },
  );
}
