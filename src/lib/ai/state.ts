import "server-only";
import type { Snapshot } from "../data/snapshot";
import { getUser } from "../supabase/server";
import { aiConfigured } from "./claude";

/**
 * Smart help is opt-in: it sends spending summaries to Anthropic (the company that makes Claude), so
 * each person turns it on. During the beta everyone gets every feature; later some become Plus.
 */
export interface AiState {
  /** The server has a key. */
  configured: boolean;
  /** This person turned it on. */
  on: boolean;
}

export const aiOnPref = (s: Pick<Snapshot, "corrections">) =>
  (s.corrections.find((c) => c.kind === "preference" && c.matchKey === "ai_on")?.value as { on?: boolean } | undefined)?.on === true;

export function aiState(s: Snapshot, demo = false): AiState {
  if (demo) return { configured: false, on: false };
  return { configured: aiConfigured(), on: aiConfigured() && aiOnPref(s) };
}

/** Today's saved "month, explained" (if it was written already), so it shows with the page. */
export async function savedMonthStory(today: string): Promise<{ headline: string; story: string; next: string } | null> {
  const { supabase, user } = await getUser();
  if (!user) return null;
  const { data } = await supabase.from("ai_cache").select("value").eq("key", `month:${today}`).maybeSingle();
  return (data?.value as { headline: string; story: string; next: string } | undefined) ?? null;
}

/** Any saved smart help answer by key (no request). */
export async function savedAnswer<T>(key: string): Promise<T | null> {
  const { supabase, user } = await getUser();
  if (!user) return null;
  const { data } = await supabase.from("ai_cache").select("value").eq("key", key).maybeSingle();
  return (data?.value as T | undefined) ?? null;
}
