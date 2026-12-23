import { NextResponse } from "next/server";
import { mobileSession } from "@/lib/mobile/session";
import { aiConfigured, askFor } from "@/lib/ai/claude";
import { aiOnPref } from "@/lib/ai/state";
import { askRequest } from "@/lib/ai/ask";
import * as S from "@/lib/ai/schemas";
import { builtinAnswer } from "@/lib/ai/ask-builtin";
import { buildDashboard } from "@/lib/view/dashboard";
import { askWhatIf, whatIfFollowUps } from "@/lib/ai/ask-whatif";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Ask from the iPhone app: the same question, facts and limits as the website's Ask. Body:
 * { question, screen?, before?: { q, a } }. Counted against the monthly smart help limit.
 */
export async function POST(req: Request) {
  const m = await mobileSession(req);
  if (m instanceof NextResponse) return m;
  const body = (await req.json().catch(() => null)) as { question?: unknown; screen?: unknown; before?: { q?: unknown; a?: unknown } } | null;
  const question = typeof body?.question === "string" ? body.question : "";
  if (question.trim().length < 3) return NextResponse.json({ ok: false, message: "Ask a question about your money." });
  // A what-if is run by the forecast itself: its own numbers and words, a chart to draw, and no smart help used.
  const w = askWhatIf(m.snapshot, m.today, question.trim().slice(0, 300));
  if (w) return NextResponse.json({ ok: true, answer: w.answer, followUps: whatIfFollowUps(w), whatIf: w });
  // Smart help off or used up: the questions the app can answer from its own numbers still get one.
  const builtin = (message: string) => {
    const a = builtinAnswer(buildDashboard(m.snapshot, m.today, 90), m.today, question.trim(), m.snapshot);
    return NextResponse.json(a ? { ok: true, answer: a, followUps: [] } : { ok: false, message });
  };
  if (!aiConfigured() || !aiOnPref(m.snapshot)) return builtin("Turn on smart help on the website to ask.");
  const before = typeof body?.before?.q === "string" && typeof body.before.a === "string" ? { q: body.before.q, a: body.before.a } : undefined;
  const { data: ok, error } = await m.db.rpc("ai_take", { p_feature: "ask" });
  if (error) return NextResponse.json({ ok: false, message: "Smart help couldn't answer just now." });
  if (ok !== true) return builtin("You've used this month's smart help for this. It resets on the 1st.");
  const a = askRequest(m.snapshot, m.today, question, { screen: typeof body?.screen === "string" ? body.screen : undefined, before });
  const out = await askFor(S.answer, { system: a.system, prompt: a.prompt, maxTokens: 4_000, effort: "medium" });
  if (!out) return NextResponse.json({ ok: false, message: "Smart help couldn't answer just now." });
  return NextResponse.json({ ok: true, answer: out.answer, followUps: out.followUps.slice(0, 2) });
}
