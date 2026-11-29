import { NextResponse } from "next/server";
import { sendEveningNotes } from "@/lib/push/send";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Vercel Cron, each evening: how today went (Sundays: the week). Needs the CRON_SECRET. */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) return NextResponse.json({ error: "Not allowed" }, { status: 401 });
  return NextResponse.json(await sendEveningNotes());
}
