import { NextResponse } from "next/server";
import { mobileSession } from "@/lib/mobile/session";
import { plaidMode, plaidEnv } from "@/lib/plaid/config";
import { connectBank, linkToken, syncBank } from "@/lib/plaid/sync";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const uuid = /^[0-9a-f-]{36}$/i;

/**
 * Connecting a bank from the iPhone app: the same steps as the website's bank actions, signed in with
 * the app's own session. POST { action: "start", connectionId? } gives Plaid Link's token (with the
 * app's way back for banks that sign in on their own site); { action: "finish", publicToken, institution }
 * saves the connection and pulls everything in; { action: "sync", connectionId } asks for what's new.
 */
export async function POST(req: Request) {
  if (plaidMode() === "off") return NextResponse.json({ ok: false, message: "Bank connections aren't available yet." }, { status: 503 });
  const m = await mobileSession(req);
  if (m instanceof NextResponse) return m;
  const body = (await req.json().catch(() => ({}))) as { action?: string; connectionId?: string; publicToken?: string; institution?: string };
  const connectionId = typeof body.connectionId === "string" && uuid.test(body.connectionId) ? body.connectionId : undefined;
  // A new connection needs two-step sign-in, as on the website.
  if ((body.action === "start" || body.action === "finish") && !m.twoStepVerified) {
    return NextResponse.json({ ok: false, message: "Turn on two-step sign-in first: on the website, Settings, then Two-step sign-in. Then sign in here again." }, { status: 403 });
  }
  try {
    if (body.action === "start") {
      const token = await linkToken(m.userId, connectionId, plaidEnv("PLAID_IOS_REDIRECT_URI") || undefined);
      return NextResponse.json({ ok: true, token });
    }
    if (body.action === "finish") {
      const pt = body.publicToken;
      if (typeof pt !== "string" || pt.length > 300 || !/^public-/.test(pt)) return NextResponse.json({ ok: false, message: "That didn't come from Plaid." }, { status: 400 });
      const name = typeof body.institution === "string" ? body.institution.replace(/[^\p{L}\p{N} &'.,()-]/gu, "").slice(0, 100) || null : null;
      const r = await connectBank(m.db, m.userId, pt, name, m.today);
      return NextResponse.json({ ok: r.ok, message: r.ok ? `Connected. ${r.message}` : r.message });
    }
    if (body.action === "sync" && connectionId) {
      const r = await syncBank(m.db, m.userId, connectionId, m.today, { refresh: true });
      return NextResponse.json({ ok: r.ok, message: r.message, refreshed: r.refreshed ?? false });
    }
    return NextResponse.json({ ok: false, message: "Unknown request." }, { status: 400 });
  } catch (e) {
    return NextResponse.json({ ok: false, message: e instanceof Error ? e.message : "Couldn't reach your bank just now." }, { status: 500 });
  }
}
