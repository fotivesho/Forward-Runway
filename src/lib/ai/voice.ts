import type { Snapshot } from "../data/snapshot";

/** How smart help writes, chosen in Settings: "plain" (default), "friendly" or "brief". */
export type AiVoice = "plain" | "friendly" | "brief";
export const AI_VOICES: Array<{ id: AiVoice; label: string; sample: string }> = [
  { id: "plain", label: "Clear", sample: "Tight until payday. This weekend's plans and Earnest on the 23rd take you to $590." },
  { id: "friendly", label: "Friendly", sample: "Heads up, it's a tight stretch. This weekend's plans and Earnest on the 23rd take you down to $590." },
  { id: "brief", label: "Just the facts", sample: "Tight until payday. Low point $590 on the 28th." },
];
export const aiVoicePref = (s: Pick<Snapshot, "corrections">): AiVoice => {
  const v = (s.corrections.find((c) => c.kind === "preference" && c.matchKey === "ai_voice")?.value as { style?: string } | undefined)?.style;
  return v === "friendly" || v === "brief" ? v : "plain";
};

