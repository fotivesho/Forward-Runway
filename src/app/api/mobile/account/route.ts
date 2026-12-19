import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { DB_SCHEMA, supabaseEnv } from "@/lib/supabase/config";
import type { AppSupabaseClient } from "@/lib/supabase/server";
import { disconnectAllBanks } from "@/lib/plaid/sync";

export const dynamic = "force-dynamic";

/**
 * "Delete my account" in the iPhone app (the App Store asks for it in the app): the same steps as the
 * website's Settings. Banks are disconnected at Plaid, your data is wiped under your own session, then
 * the login itself is removed. Signed in with the app's own session (a bearer token).
 */
export async function DELETE(req: Request) {
  const env = supabaseEnv();
  if (!env) return NextResponse.json({ error: "Sign-in isn't set up on this site yet." }, { status: 503 });
  const token = req.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const body = (await req.json().catch(() => null)) as { confirm?: string } | null;
  if (body?.confirm !== "DELETE MY ACCOUNT") return NextResponse.json({ error: "Type DELETE MY ACCOUNT to confirm." }, { status: 400 });
  const db = createClient(env.url, env.anonKey, {
    db: { schema: DB_SCHEMA },
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  const { data, error } = await db.auth.getUser(token);
  if (error || !data.user) return NextResponse.json({ error: "Sign in again." }, { status: 401 });

  await disconnectAllBanks(db as unknown as AppSupabaseClient, data.user.id).catch(() => {});
  const wiped = await db.rpc("delete_my_data");
  if (wiped.error) return NextResponse.json({ error: "Couldn't delete your data. Please try again." }, { status: 500 });
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceKey) return NextResponse.json({ ok: true, loginKept: true, message: "Your financial data was deleted. Removing the login itself isn't enabled on this server; contact support to finish." });
  // The service role is used for exactly one call: deleting this user's own login (cascades to all rows).
  const admin = createClient(env.url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const del = await admin.auth.admin.deleteUser(data.user.id);
  if (del.error) return NextResponse.json({ error: "Your financial data was deleted, but the login couldn't be removed. Please try again." }, { status: 500 });
  return NextResponse.json({ ok: true });
}
