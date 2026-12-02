import { NextResponse } from "next/server";
import { verifyPlaidWebhook } from "@/lib/plaid/webhook";
import { markBankChanged } from "@/lib/plaid/sync";

export const dynamic = "force-dynamic";

/**
 * Plaid tells us a bank has new activity. Only Plaid can call this (its signature is checked), and
 * all it does is flag the connection so the app syncs it the next time it opens.
 */
export async function POST(req: Request) {
  const body = await req.text();
  if (!(await verifyPlaidWebhook(req.headers.get("plaid-verification"), body))) return NextResponse.json({ error: "Not verified" }, { status: 401 });
  let msg: { webhook_type?: string; webhook_code?: string; item_id?: string } = {};
  try {
    msg = JSON.parse(body);
  } catch {
    return NextResponse.json({ ok: true });
  }
  const code = `${msg.webhook_type}:${msg.webhook_code}`;
  if (msg.item_id && /^TRANSACTIONS:(SYNC_UPDATES_AVAILABLE|DEFAULT_UPDATE|INITIAL_UPDATE|HISTORICAL_UPDATE)$|^ITEM:/.test(code)) {
    await markBankChanged(msg.item_id);
  }
  return NextResponse.json({ ok: true });
}
