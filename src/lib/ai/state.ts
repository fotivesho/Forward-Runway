import "server-only";
import type { Snapshot } from "../data/snapshot";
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
