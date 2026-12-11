import { NextResponse } from "next/server";
import { DB_SCHEMA, supabaseEnv } from "@/lib/supabase/config";

export const dynamic = "force-dynamic";

/**
 * What the iPhone app needs to sign in: the Supabase address and its public key (the same two the
 * website's pages already carry), so nothing has to be typed into or built into the app.
 * Never anything secret: no service key, no AI key.
 */
export function GET() {
  const env = supabaseEnv();
  if (!env) return NextResponse.json({ error: "Sign-in isn't set up on this site yet." }, { status: 503 });
  return NextResponse.json(
    { supabaseUrl: env.url, anonKey: env.anonKey, schema: DB_SCHEMA, site: process.env.NEXT_PUBLIC_SITE_URL ?? null },
    { headers: { "cache-control": "public, max-age=300" } },
  );
}
