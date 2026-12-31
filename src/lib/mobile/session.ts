import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { DB_SCHEMA, supabaseEnv } from "@/lib/supabase/config";
import type { AppSupabaseClient } from "@/lib/supabase/server";
import { loadSnapshot } from "@/lib/data/load";
import { todayInZone, type ISODate } from "@/lib/dates";
import type { Snapshot } from "@/lib/data/snapshot";
import { tokenVerified } from "@/lib/auth/two-step";

export type MobileSession = { db: AppSupabaseClient; snapshot: Snapshot; today: ISODate; userId: string; twoStepVerified: boolean };

/**
 * The iPhone app's session: its own bearer token, so every query runs under row-level security as
 * that person. A response instead when sign-in isn't set up or the token is missing or stale.
 */
export async function mobileSession(req: Request): Promise<MobileSession | NextResponse> {
  const env = supabaseEnv();
  if (!env) return NextResponse.json({ error: "Sign-in isn't set up on this site yet." }, { status: 503 });
  const token = req.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const client = createClient(env.url, env.anonKey, {
    db: { schema: DB_SCHEMA },
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  const { data, error } = await client.auth.getUser(token);
  if (error || !data.user) return NextResponse.json({ error: "Sign in again." }, { status: 401 });
  const db = client as unknown as AppSupabaseClient;
  const snapshot = await loadSnapshot(db);
  return { db, snapshot, today: todayInZone(snapshot.profile.timezone || "America/New_York"), userId: data.user.id, twoStepVerified: tokenVerified(token) };
}
