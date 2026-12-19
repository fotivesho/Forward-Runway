import { NextResponse } from "next/server";

export const dynamic = "force-static";

/**
 * Tells iPhones that runwaytomorrow.com/plaid belongs to the app, so a bank that signs in on its own
 * site comes back into the app after (Plaid's OAuth redirect). APPLE_APP_ID is "TEAMID.com.runwaytomorrow.app";
 * the team id is public (it's in every app on the store), so it's fine as a plain setting.
 */
export function GET() {
  const appID = process.env.APPLE_APP_ID;
  if (!appID) return new NextResponse("Not set up yet.", { status: 404 });
  return NextResponse.json({ applinks: { details: [{ appIDs: [appID], components: [{ "/": "/plaid*" }] }] } });
}
