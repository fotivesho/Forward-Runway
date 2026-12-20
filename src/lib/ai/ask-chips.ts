/** What you're looking at, and questions worth asking there. */
export function screenFor(path: string): { name: string; chips: string[] } {
  const p = path.replace(/^\/(app|demo)/, "") || "/";
  if (p.startsWith("/spend/bills")) return { name: "Bills", chips: ["What are all my subscriptions?", "Which bills went up lately?", "How much goes out on autopilot each month?"] };
  if (p.startsWith("/spend/trends") || p.startsWith("/spend/patterns") || p.startsWith("/spend/reports") || p.startsWith("/spend/flow"))
    return { name: "Insights", chips: ["What kind of spender am I?", "Why do my weekends cost more?", "What's one easy thing I could change?"] };
  if (p.startsWith("/spend/transactions") || p.startsWith("/activity")) return { name: "Activity", chips: ["What did I spend most on this week?", "Any charges that look unusual?", "How much do I spend on coffee?"] };
  if (p.startsWith("/spend")) return { name: "Budget", chips: ["Which budget am I furthest over?", "How does this month compare to usual?", "Where is most of my money going?"] };
  if (p.startsWith("/plan") || p.startsWith("/plans") || p.startsWith("/what-if") || p.startsWith("/calendar"))
    return { name: "Plan", chips: ["What's my biggest cost coming up?", "When is my lowest balance?", "How much have I set aside for plans?"] };
  if (p.startsWith("/accounts")) return { name: "Accounts", chips: ["How is my net worth changing?", "Which card should I pay down first?", "How long would my savings last?"] };
  if (p.startsWith("/forecast")) return { name: "Forecast", chips: ["When is my lowest balance?", "Why does my balance dip?", "What's coming out before payday?"] };
  if (p.startsWith("/settings")) return { name: "Settings", chips: ["What can smart help do?", "What are all my subscriptions?"] };
  return { name: "Today", chips: ["Why is today's limit this number?", "What's coming up this week?", "Am I on track this month?"] };
}

/** The questions ask-builtin.ts answers from the app's own numbers, so Ask offers only these when smart help is off. */
export const BUILTIN_QUESTIONS = new Set([
  "Why is today's limit this number?",
  "What's coming up this week?",
  "Am I on track this month?",
  "What's my biggest cost coming up?",
  "How much have I set aside for plans?",
  "Which budget am I furthest over?",
  "How long would my savings last?",
  "When is my lowest balance?",
  "What's coming out before payday?",
]);

/** The screen's questions that can be answered without smart help (Today's when none of its own can). */
export function builtinChips(path: string): string[] {
  const own = screenFor(path).chips.filter((c) => BUILTIN_QUESTIONS.has(c));
  return own.length ? own : screenFor("/").chips;
}
