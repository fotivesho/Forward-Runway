import { NextResponse } from "next/server";
import { mobileSession } from "@/lib/mobile/session";
import { aiConfigured, askFor } from "@/lib/ai/claude";
import { aiOnPref } from "@/lib/ai/state";
import { houseRules } from "@/lib/ai/facts";
import * as S from "@/lib/ai/schemas";
import { TRENDS_SYSTEM, applyTrends, trendFacts, trendsKey, type TrendsRead } from "@/lib/ai/trends";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

type Saved = { smart: TrendsRead; source: string };

/**
 * Insights in the iPhone app: the same smart read the website shows (profile name, paragraph, best
 * move, patterns), from the same saved answer. GET only reads; POST writes one when there isn't one
 * yet, counted against the same monthly smart help limit. Every number is checked against the facts.
 */
async function handle(req: Request, make: boolean) {
  const m = await mobileSession(req);
  if (m instanceof NextResponse) return m;
  if (!aiConfigured() || !aiOnPref(m.snapshot)) return NextResponse.json({ on: false, read: null });
  const source = trendFacts(m.snapshot, m.today);
  if (!source) return NextResponse.json({ on: true, read: null, reason: "history" });
  const key = trendsKey(source, m.today);
  const { data } = await m.db.from("ai_cache").select("value").eq("key", key).maybeSingle();
  const saved = (data?.value as Saved | undefined) ?? null;
  if (saved) return NextResponse.json({ on: true, read: applyTrends(saved.smart, saved.source) });
  if (!make) return NextResponse.json({ on: true, read: null, reason: "none" });
  const { data: ok, error } = await m.db.rpc("ai_take", { p_feature: "trends" });
  if (error || ok !== true) return NextResponse.json({ on: true, read: null, reason: error ? "failed" : "limit" });
  const out = await askFor(S.trendsRead, { system: `${houseRules(m.snapshot)}\n${TRENDS_SYSTEM}`, prompt: source, maxTokens: 2_500 });
  if (!out) return NextResponse.json({ on: true, read: null, reason: "failed" });
  await m.db.from("ai_cache").upsert({ key: key.slice(0, 200), value: { smart: out, source } satisfies Saved, created_at: new Date().toISOString() }, { onConflict: "user_id,key" });
  return NextResponse.json({ on: true, read: applyTrends(out, source) });
}

export const GET = (req: Request) => handle(req, false);
export const POST = (req: Request) => handle(req, true);
