import { describe, expect, test } from "vitest";
import { affordAsk, affordFacts } from "./ask-afford";
import { demoSnapshot } from "../data/demo";

describe("Ask runs a What if", () => {
  const today = "2026-12-19";
  test("reads the amount and day", () => {
    expect(affordAsk("Can I afford a $600 couch?", today)).toEqual({ amountCents: 60_000, date: today });
    expect(affordAsk("can i afford $1,250.50 tomorrow", today)).toEqual({ amountCents: 125_050, date: "2026-12-20" });
    expect(affordAsk("Could I afford 80 bucks on Friday?", today)).toEqual({ amountCents: 8_000, date: "2026-12-25" });
    expect(affordAsk("can I afford $300 on Jan 5", today)).toEqual({ amountCents: 30_000, date: "2027-01-05" });
    expect(affordAsk("What did I spend on dining?", today)).toBeNull();
    expect(affordAsk("Can I afford a vacation?", today)).toBeNull();
  });
  test("gives smart help the app's own verdict", () => {
    const s = demoSnapshot(today, "2026-12-19T15:00:00.000Z");
    const facts = affordFacts(s, today, "Can I afford $600 on Friday?", new Date("2026-12-19T15:00:00.000Z"))!;
    expect(facts).toContain("CAN I AFFORD IT?");
    expect(facts).toContain("$600 on 2026-12-25");
    expect(facts).toMatch(/Verdict: (yes|not_yet|yes_with_plan|no)/);
    expect(affordFacts(s, today, "How much did I spend?")).toBeNull();
  });
});
