/**
 * "Ask about your money": the question as smart help gets it, from the website or the iPhone (through
 * the website). Answers come from the person's own numbers; nothing in the budget changes.
 */
import type { ISODate } from "../dates";
import type { Snapshot } from "../data/snapshot";
import { houseRules, moneyFacts } from "./facts";

export type AskContext = { screen?: string; before?: { q: string; a: string } };

export function askRequest(s: Snapshot, today: ISODate, question: string, context?: AskContext) {
  const q = String(question).trim().slice(0, 300);
  const screen = String(context?.screen ?? "").replace(/[^A-Za-z ]/g, "").slice(0, 20);
  const before = context?.before ? `Just before, they asked: ${String(context.before.q).slice(0, 300)}\nYou answered: ${String(context.before.a).slice(0, 1200)}\n\n` : "";
  return {
    q,
    system: `${houseRules(s)}\nAnswer questions about the person's own money from the facts. When adding up a few transactions is needed, list them so they can check. For "can I afford" questions, point them to the app's "Can I afford it?" check, which runs the full forecast. For "how much will this cost" questions, lead with your ballpark (a range and a likely total), then compare it with what they've planned for it, if anything.`,
    prompt: `${moneyFacts(s, today)}\n\n${screen ? `They're asking from the ${screen} screen.\n` : ""}${before}Question: ${q}`,
  };
}
