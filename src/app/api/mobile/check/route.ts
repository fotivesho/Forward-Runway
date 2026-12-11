import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { DB_SCHEMA, supabaseEnv } from "@/lib/supabase/config";
import type { AppSupabaseClient } from "@/lib/supabase/server";
import { loadSnapshot } from "@/lib/data/load";
import { toEngineInput } from "@/lib/data/snapshot";
import { buildForecast } from "@/lib/engine/forecast";
import { netWorth } from "@/lib/view/accounts";
import { todayInZone } from "@/lib/dates";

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
  return NextResponse.json(
    {
      today,
      input,
      days: forecast.days.slice(0, 31).map((d) => ({ date: d.date, closingCents: d.closingCents })),
      lowAhead: worth.lowAhead,
    },
    { headers: { "cache-control": "no-store" } },
  );
}
