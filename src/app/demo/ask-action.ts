"use server";

import { affordAmount, typedTopic } from "@/lib/ai/ask-chips";
import { getDemoSession } from "@/lib/data/demo-session";
import { askFor, aiConfigured } from "@/lib/ai/claude";
import { askRequest } from "@/lib/ai/ask";
import { screenFor } from "@/lib/ai/ask-chips";
import * as S from "@/lib/ai/schemas";
import { builtinAnswer } from "@/lib/ai/ask-builtin";
import { buildDashboard } from "@/lib/view/dashboard";
import { askWhatIf, whatIfFollowUps, type AskWhatIf } from "@/lib/ai/ask-whatif";

type Result = { ok: true; data: { answer: string; followUps: string[]; whatIf?: AskWhatIf } } | { ok: false; reason: "setup" | "failed"; message: string };

const SCREENS = ["/", "/spend", "/spend/bills", "/spend/trends", "/spend/transactions", "/plan", "/accounts", "/forecast", "/settings"];
const STARTERS = new Set(SCREENS.flatMap((p) => screenFor(p).chips));

/** Answers for the public demo, saved for the day: the same fictional numbers give the same answer. */
const saved = new Map<string, string>();

/**
 * Ask, in the public demo: only the starter questions, about the demo's fictional money. Nobody's real
 * data is read, and each question is answered at most once a day per server.
 */
export async function askDemo(question: string, context?: { screen?: string }): Promise<Result> {
  const q = String(question).trim().slice(0, 300);
  // A what-if is run by the forecast itself, on the demo's fictional money.
  {
    const { snapshot, today } = await getDemoSession();
    const w = askWhatIf(snapshot, today, q);
    if (w) return { ok: true, data: { answer: w.answer, followUps: whatIfFollowUps(w), whatIf: w } };
  }
  if (!STARTERS.has(q) && affordAmount(q) == null && !typedTopic(q) && q !== "How much cash do I have?") return { ok: false, reason: "failed", message: "The demo answers the suggested questions. In your own account you can ask anything." };
  if (!aiConfigured()) {
    // Without smart help, the questions the app can answer from its own numbers still get an answer.
    const { snapshot, today } = await getDemoSession();
    const built = builtinAnswer(buildDashboard(snapshot, today, 90), today, q, snapshot);
    if (built) return { ok: true, data: { answer: built, followUps: [] } };
    return { ok: false, reason: "setup", message: "That one needs smart help, which is switched off on this server right now. Try another question." };
  }
  const { snapshot, today } = await getDemoSession();
  const screen = String(context?.screen ?? "").replace(/[^A-Za-z ]/g, "").slice(0, 20);
  const key = `${today}|${screen}|${q}`;
  const hit = saved.get(key);
  if (hit) return { ok: true, data: { answer: hit, followUps: [] } };
  const a = askRequest(snapshot, today, q, { screen });
  const out = await askFor(S.answer, { system: a.system, prompt: a.prompt, maxTokens: 4_000, effort: "medium" });
  if (!out) return { ok: false, reason: "failed", message: "Smart help couldn't answer just now. Try again in a moment." };
  if (saved.size > 200) saved.clear();
  saved.set(key, out.answer);
  return { ok: true, data: { answer: out.answer, followUps: [] } };
}
