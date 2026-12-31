import "server-only";
import type { AppSupabaseClient } from "@/lib/supabase/server";

export type TwoStep = { on: boolean; verified: boolean };

/**
 * Two-step sign-in for this session: `on` when the account has an authenticator app set up, `verified`
 * when this sign-in has also passed its code. Connecting a bank needs both.
 */
export async function twoStep(supabase: AppSupabaseClient): Promise<TwoStep> {
  const { data } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  return { on: data?.nextLevel === "aal2", verified: data?.currentLevel === "aal2" };
}

/** The same answer from the iPhone app's token (already checked with the auth server by the caller). */
export function tokenVerified(token: string): boolean {
  try {
    const part = token.split(".")[1] ?? "";
    const claims = JSON.parse(Buffer.from(part.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8")) as { aal?: string };
    return claims.aal === "aal2";
  } catch {
    return false;
  }
}

export const TWO_STEP_NEEDED = "Turn on two-step sign-in first: Settings, then Two-step sign-in. It protects your bank connection.";
