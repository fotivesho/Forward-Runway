/** What you're looking at, and questions worth asking there. */
export function screenFor(path: string): { name: string; chips: string[] } {
  const p = path.replace(/^\/(app|demo)/, "") || "/";
  if (p.startsWith("/spend/bills")) return { name: "Bills", chips: ["What's coming out before payday?", "What are all my subscriptions?", "Which bills went up lately?"] };
  if (p.startsWith("/spend/trends") || p.startsWith("/spend/patterns") || p.startsWith("/spend/reports") || p.startsWith("/spend/flow"))
    return { name: "Insights", chips: ["What kind of spender am I?", "Why do my weekends cost more?", "What's one easy thing I could change?"] };
  if (p.startsWith("/spend/transactions") || p.startsWith("/activity")) return { name: "Activity", chips: ["What did I spend most on this week?", "Any charges that look unusual?", "How much do I spend on coffee?"] };
  if (p.startsWith("/spend")) return { name: "Budget", chips: ["Which budget am I furthest over?", "How does this month compare to usual?", "Where is most of my money going?"] };
  if (p.startsWith("/plan") || p.startsWith("/plans") || p.startsWith("/what-if") || p.startsWith("/calendar"))
    return { name: "Plan", chips: ["What if my paycheck is a week late?", "What's my biggest cost coming up?", "When is my lowest balance?", "How much have I set aside for plans?"] };
  if (p.startsWith("/accounts")) return { name: "Accounts", chips: ["How is my net worth changing?", "Which card should I pay down first?", "How long would my savings last?", "How much cash do I have?"] };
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
  "What are all my subscriptions?",
  "How much cash do I have?",
  "What if my paycheck is a week late?",
]);

/** The screen's questions that can be answered without smart help (Today's when none of its own can). */
export function builtinChips(path: string): string[] {
  const own = screenFor(path).chips.filter((c) => BUILTIN_QUESTIONS.has(c));
  return own.length ? own : screenFor("/").chips;
}

/** Words that point at each built-in question, most specific first (the demo's own typed questions). */
const CLOSEST: Array<[RegExp, string]> = [
  [/\b(last|runway|months?|emergency|lose|lost|job)\b/, "How long would my savings last?"],
  [/\b(lowest|low point|dip|tight(est)?|minimum|overdraft|run out|short)\b/, "When is my lowest balance?"],
  [/\b(before payday|until payday|bills?|subscriptions?|coming out|due)\b/, "What's coming out before payday?"],
  [/\b(over budget|furthest over|overspen\w*|over)\b/, "Which budget am I furthest over?"],
  [/\b(set aside|plans?|saved for|trip|wedding|flights?)\b/, "How much have I set aside for plans?"],
  [/\b(biggest|largest|expensive|most)\b/, "What's my biggest cost coming up?"],
  [/\b(on track|this month|budget|doing)\b/, "Am I on track this month?"],
  [/\b(this week|coming up|next few days|week)\b/, "What's coming up this week?"],
  [/\b(today|limit|spend|afford|why)\b/, "Why is today's limit this number?"],
];

/** "Can I afford a $300 jacket?" → 30000: a typed afford question with an amount, or null. */
export function affordAmount(text: string): number | null {
  const t = text.toLowerCase();
  const m = t.match(/\$\s?(\d[\d,]*(?:\.\d{1,2})?)/) ?? (/(afford|buy|spend|get)\b/.test(t) ? t.match(/\b(\d[\d,]*(?:\.\d{1,2})?)\b/) : null);
  if (!m) return null;
  const cents = Math.round(Number(m[1]!.replace(/,/g, "")) * 100);
  return cents >= 100 && cents <= 100_000_000 ? cents : null;
}

/** The day a typed afford question is about: "on payday", "tomorrow", "on Saturday"; today when none. */
export function affordDate(text: string, today: string, payday: string | null): string {
  const t = text.toLowerCase();
  if (/\b(on|at|by|after|until)?\s*pay ?day\b/.test(t) && payday) return payday;
  const add = (n: number) => { const d = new Date(`${today}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  if (/\btomorrow\b/.test(t)) return add(1);
  // A month and day ("jan 25", "january 25", "1/25"), or a month alone ("in february" → its 1st): the next one ahead.
  const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
  const iso = (mo: number, d: number) => {
    const y = Number(today.slice(0, 4));
    const at = (yy: number) => `${yy}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    return at(y) >= today ? at(y) : at(y + 1);
  };
  const named = t.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?(?:\s+(\d{1,2})(?:st|nd|rd|th)?\b)?/);
  if (named && (named[2] || /\b(in|by|during|next)\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/.test(t))) {
    const d = named[2] ? Number(named[2]) : 1;
    if (d >= 1 && d <= 31) return iso(MONTHS.indexOf(named[1]!) + 1, d);
  }
  const md = t.match(/\b(\d{1,2})\/(\d{1,2})\b/);
  if (md && Number(md[1]) >= 1 && Number(md[1]) <= 12 && Number(md[2]) >= 1 && Number(md[2]) <= 31) return iso(Number(md[1]), Number(md[2]));
  const days = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
  const m = t.match(/\b(sun|mon|tue|wed|thu|fri|sat)[a-z]*\b/);
  if (m) {
    const now = new Date(`${today}T12:00:00Z`).getUTCDay();
    const want = days.indexOf(m[1]!);
    return add(((want - now + 7) % 7) || 7);
  }
  return today;
}

/** A typed question about a topic answered from your own numbers: payday, a budget's room, or a goal. */
export function typedTopic(text: string): "payday" | "budget" | "goal" | "spend" | "spent" | "cardbill" | null {
  const t = text.toLowerCase().replace(/[’']/g, "'");
  if (/\b(visa|card|credit|mastercard|amex)\b/.test(t) && /\b(bill|due|payment|owe|statement)\b/.test(t)) return "cardbill";
  if (/\b(how much|what) (have|did|do) (i|we) (spent|spend)\b|\bspent (on|for)\b|\bspending on\b/.test(t)) return "spent";
  if (/\bhow much (can|could|should) (i|we) (spend|use)\b|\bwhat can (i|we) spend\b|\bsafe to spend\b/.test(t)) return "spend";
  if (/\b(when|next)\b.*\b(paid|pay ?day|paycheck|pay check)\b|\bpay ?day\b.*\bwhen\b/.test(t)) return "payday";
  if (/\b(left|remaining|room)\b.*\b(for|on|in)\b\s+\w+/.test(t)) return "budget";
  if (/\b(goal|wedding|saving for|save for|savings goal)\b/.test(t)) return "goal";
  return null;
}

/** The built-in question closest to what you typed, or null when nothing fits. */
export function closestBuiltin(text: string): string | null {
  const t = text.toLowerCase().replace(/[’']/g, "'");
  // A what-if the forecast can run (a late paycheck, skipping a plan, affording something by name): answered as itself.
  if (/\bwhat if\b|\b(skip|cancel|afford)\b|\blate\b/.test(t)) return text.trim();
  // An amount to check: answered as itself ("Can I afford it?" with that amount).
  if (affordAmount(text) != null) return text.trim();
  // Payday, a budget's room, a goal: answered as themselves, from your own numbers.
  if (typedTopic(text)) return text.trim();
  if (/\b(cash|balance|checking|how much (money )?do i have)\b/.test(t)) return "How much cash do I have?";
  const exact = [...BUILTIN_QUESTIONS].find((b) => b.toLowerCase() === t.trim());
  if (exact) return exact;
  return CLOSEST.find(([re]) => re.test(t))?.[1] ?? null;
}
