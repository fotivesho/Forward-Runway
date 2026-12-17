import { NextResponse } from "next/server";
import { mobileSession } from "@/lib/mobile/session";
import { AI_VOICES, aiVoicePref } from "@/lib/ai/voice";
import { saveAiVoice } from "@/lib/ai/prompts";

export const dynamic = "force-dynamic";

/** How smart help writes, from the iPhone app: the same setting as the website's Settings. */
export async function GET(req: Request) {
  const m = await mobileSession(req);
  if (m instanceof NextResponse) return m;
  return NextResponse.json({ style: aiVoicePref(m.snapshot), voices: AI_VOICES });
}

export async function POST(req: Request) {
  const m = await mobileSession(req);
  if (m instanceof NextResponse) return m;
  const body = (await req.json().catch(() => null)) as { style?: unknown } | null;
  const ok = await saveAiVoice(m.db, String(body?.style ?? ""));
  return NextResponse.json({ ok }, { status: ok ? 200 : 400 });
}
