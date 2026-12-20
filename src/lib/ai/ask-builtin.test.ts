import { describe, expect, it } from "vitest";
import { demoSnapshot } from "../data/demo";
import { buildDashboard } from "../view/dashboard";
import { builtinAnswer } from "./ask-builtin";
import { screenFor } from "./ask-chips";

describe("built-in answers", () => {
  const today = "2026-12-19";
  const m = buildDashboard(demoSnapshot(today, "2026-12-19T15:00:00Z"), today, 90);
  it("says today's limit with the same number Today shows", () => {
    const a = builtinAnswer(m, today, "Why is today's limit this number?")!;
    expect(a).toContain(`$${Math.round(m.spendToday.cents / 100)}`);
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
