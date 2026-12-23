import { describe, expect, it } from "vitest";
import { demoSnapshot } from "../data/demo";
import { buildDashboard } from "../view/dashboard";
import { BUILTIN_QUESTIONS, builtinAnswer } from "./ask-builtin";
import { builtinChips, closestBuiltin, screenFor } from "./ask-chips";

describe("built-in answers", () => {
  const today = "2026-12-19";
  const snap = demoSnapshot(today, "2026-12-19T15:00:00Z");
  const m = buildDashboard(snap, today, 90);
  it("answers every question it offers", () => {
    for (const q of BUILTIN_QUESTIONS) {
      const a = builtinAnswer(m, today, q, snap);
      if (process.env.SHOW_ASK) console.log(q, "\n  ", a);
      expect(a, q).toBeTruthy();
    }
  });
  it("offers only answerable questions on every screen when smart help is off", () => {
    for (const p of ["/", "/spend", "/spend/bills", "/spend/trends", "/spend/transactions", "/plan", "/accounts", "/forecast", "/settings"]) {
      const chips = builtinChips(p);
      expect(chips.length, p).toBeGreaterThan(0);
      for (const q of chips) expect(builtinAnswer(m, today, q, snap), `${p}: ${q}`).toBeTruthy();
    }
  });
  it("names the biggest cost across the whole forecast", () => {
    expect(builtinAnswer(m, today, "What's my biggest cost coming up?")).toContain("Flights");
  });
  it("says today's limit with the same number Today shows", () => {
    const a = builtinAnswer(m, today, "Why is today's limit this number?")!;
    // Today's amount as the hero says it: cents when there are any.
    expect(a).toContain(m.spendToday.cents % 100 === 0 ? `$${m.spendToday.cents / 100}` : `$${(m.spendToday.cents / 100).toFixed(2)}`);
  });
  it("answers every Today starter question", () => {
    for (const q of screenFor("/").chips) expect(builtinAnswer(m, today, q)).toBeTruthy();
  });
  it("lists plans and pay in the week ahead", () => {
    const a = builtinAnswer(m, today, "What's coming up this week?")!;
    expect(a).toContain("Paycheck");
    expect(a).toContain("Bridal shower");
  });
  it("leaves other questions to smart help", () => {
    expect(builtinAnswer(m, today, "Why do my weekends cost more?")).toBeNull();
  });
});

describe("the demo's typed questions", () => {
  it("go to the closest built-in question, and each one is a demo starter", async () => {
    const { closestBuiltin, screenFor, BUILTIN_QUESTIONS } = await import("./ask-chips");
    expect(closestBuiltin("how long could I survive if I lost my job?")).toBe("How long would my savings last?");
    expect(closestBuiltin("when am I tightest")).toBe("When is my lowest balance?");
    expect(closestBuiltin("what bills are due soon")).toBe("What's coming out before payday?");
    // A what-if the forecast can run is answered as itself.
    expect(closestBuiltin("can I afford dinner today?")).toBe("can I afford dinner today?");
    expect(closestBuiltin("hello there")).toBeNull();
    const starters = new Set(["/", "/spend", "/plan", "/forecast", "/insights", "/accounts", "/spend/bills", "/spend/budget"].flatMap((p) => screenFor(p).chips));
    for (const q of BUILTIN_QUESTIONS) expect(starters.has(q), q).toBe(true);
  });
});

describe("typed afford and cash questions", () => {
  const today = "2026-12-19";
  const snap = demoSnapshot(today, "2026-12-19T15:00:00Z");
  const m = buildDashboard(snap, today, 90);
  it("checks an amount the way Can I afford it? does, and says the cash", async () => {
    const { closestBuiltin, affordAmount } = await import("./ask-chips");
    expect(affordAmount("Can I afford a $300 jacket?")).toBe(30_000);
    expect(affordAmount("can i buy shoes for 85")).toBe(8_500);
    expect(affordAmount("when is payday")).toBeNull();
    expect(closestBuiltin("Can I afford a $300 jacket?")).toBe("Can I afford a $300 jacket?");
    expect(closestBuiltin("how much cash do i have")).toBe("How much cash do I have?");
    const a = builtinAnswer(m, today, "Can I afford a $300 jacket?", snap)!;
    expect(a).toMatch(/^\$300 today: /);
    expect(builtinAnswer(m, today, "How much cash do I have?", snap)).toMatch(/in checking right now/);
  });

  it("typed questions about a day, payday, a budget or a goal get their own answers", () => {
    const today = "2026-12-19";
    const snap = demoSnapshot(today, "2026-12-19T15:00:00Z");
    const m = buildDashboard(snap, today, 90);
    const ask = (q: string) => { const c = closestBuiltin(q); return c ? builtinAnswer(m, today, c, snap) : null; };
    expect(ask("can I afford $1,700 on payday?")).toMatch(/^\$1,700 on payday, Wed Dec 23:/);
    expect(ask("$400 tv on friday")).toMatch(/^\$400 on Fri Dec 25:/);
    expect(ask("can I afford $200 on jan 25?")).toMatch(/^\$200 on Mon Jan 25:/);
    expect(ask("can I afford $200 on 1/25?")).toMatch(/^\$200 on Mon Jan 25:/);
    expect(ask("$200 in february")).toMatch(/^\$200 on Mon Feb 1:/);
    expect(ask("$600 phone on the visa")).toMatch(/^\$600 today on Visa/);
    expect(ask("how much have I spent on groceries this month")).toMatch(/^Groceries: \$[\d,]+ spent this month/);
    expect(ask("when is my next visa bill")).toMatch(/^Visa[^:]*: next bill/);
    expect(ask("how is my wedding goal doing")).toMatch(/Wedding/);
    expect(ask("when do I get paid?")).toMatch(/^Next payday is Wed Dec 23/);
    expect(ask("how much can I spend this week?")).toMatch(/^\$\d+ today\. It comes from your \$[\d,]+ spare cash until payday/);
    expect(ask("how much is left for dining?")).toMatch(/^Dining: \$\d+ left of your \$\d+ budget/);
    expect(ask("are we on track for the wedding?")).toMatch(/^Wedding: \$[\d,]+ saved of/);
    expect(ask("How much cash do I have?")).not.toContain("..");
  });
});
