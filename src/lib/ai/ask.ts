/**
 * "Ask about your money": the question as smart help gets it, from the website or the iPhone (through
 * the website). Answers come from the person's own numbers; nothing in the budget changes.
 */
import type { ISODate } from "../dates";
import type { Snapshot } from "../data/snapshot";
import { houseRules, moneyFacts } from "./facts";
import { budgetFacts, budgetInputs } from "./notes";
import { cardBills } from "../view/card-room";
import { formatShort } from "../dates";
import { affordFacts } from "./ask-afford";

const usd = (c: number) => `$${Math.round(c / 100).toLocaleString("en-US")}`;

/** This month's budget by category (what's left in each), and each card's next bills against what cash covers. */
function planFacts(s: Snapshot, today: ISODate): string {
  const out: string[] = [];
  try {
    const { plan, history, merchants } = budgetInputs(s, today, new Date());
    if (plan.categories.length) out.push(`THIS MONTH'S BUDGET:\n${budgetFacts(plan, history, merchants, today)}`);
  } catch {
    // No budget yet.
  }
  const cards = s.accounts.filter((a) => a.kind === "credit_card" && !a.archived);
  const lines = cards.flatMap((a) =>
    cardBills(s, today, a.id).map((b) =>
      `- ${a.name}: bill due ${formatShort(b.due)}${b.closes ? `, statement closes ${formatShort(b.closes)} (what they buy on it until then lands on this bill)` : " (already closed)"}: about ${usd(b.billCents)}; the most cash covers then is ${usd(b.maxCents)} (${b.maxCents >= b.billCents ? `${usd(b.maxCents - b.billCents)} to spare` : `${usd(b.billCents - b.maxCents)} over`})`),
  );
  if (lines.length) out.push(`CARD BILLS (paying by card moves the cost to that bill's due date):\n${lines.join("\n")}`);
  return out.join("\n\n");
}

export type AskContext = { screen?: string; before?: { q: string; a: string } };

export function askRequest(s: Snapshot, today: ISODate, question: string, context?: AskContext) {
  const q = String(question).trim().slice(0, 300);
  const screen = String(context?.screen ?? "").replace(/[^A-Za-z ]/g, "").slice(0, 20);
  const before = context?.before ? `Just before, they asked: ${String(context.before.q).slice(0, 300)}\nYou answered: ${String(context.before.a).slice(0, 1200)}\n\n` : "";
  let afford: string | null = null;
  try {
    afford = affordFacts(s, today, q);
  } catch {
    // Not a check we can run: answer from the facts.
  }
  return {
    q,
    system: `${houseRules(s)}\nAnswer exactly the question asked, first: one lead sentence with the key number in **bold**, then at most three short lines. Never swap in a different question's answer. Answer questions about the person's own money from the facts. When adding up a few transactions is needed, list them so they can check. For "can I afford" questions, when a CAN I AFFORD IT? check is in the facts, lead with its verdict and numbers exactly; without one (no amount given), ask for the amount or point them to Can I afford it?. For "how much will this cost" questions, lead with your ballpark (a range and a likely total), then compare it with what they've planned for it, if anything.
Answer the question they asked, not a general warning. Read what they mean:
- "Rebalance", "make room", "cover it", "spend more on X" is about the BUDGET: say where X stands, then name the categories with room left this month (with amounts) that could cover it, biggest room first. They decide; you only offer options. Never suggest taking from savings goals or protected money.
- If they say they'll pay by card, use that card's next bill: which bill it lands on, and whether that bill still fits what cash covers. Don't repeat today's cash dip unless the card bill is what causes it.
- Mention cash timing only when the question is about cash, or the move truly can't fit.`,
    prompt: `${moneyFacts(s, today)}\n\n${planFacts(s, today)}\n\n${afford ? `${afford}\n\n` : ""}${screen ? `They're asking from the ${screen} screen.\n` : ""}${before}Question: ${q}`,
  };
}
