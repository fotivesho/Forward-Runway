import { describe, expect, it } from "vitest";
import { demoSnapshot } from "../data/demo";
import { houseRules, messyName, monthFacts, moneyFacts, namesToTidy, protectedAccounts } from "./facts";
import { estimateEventCost } from "../calendar/estimate";

const today = "2026-12-05";
const s = demoSnapshot(today, `${today}T15:00:00Z`);

describe("smart help facts", () => {
  it("never lets a protected savings account be suggested", () => {
    expect(protectedAccounts(s)).toEqual(["Wedding Fund"]);
    expect(houseRules(s)).toContain("Never suggest using, moving or borrowing from these protected savings: Wedding Fund.");
    expect(houseRules(s)).toContain("Never invent");
  });

  it("explains the month from the app's own numbers", () => {
    const f = monthFacts(s, today);
    expect(f).toContain("Today is 2026-12-05, day 5 of 31 in December 2026.");
    expect(f).toContain("What the app noticed");
    expect(f).toMatch(/Lowest cash in the next 45 days: \$[\d,.]+ on 2026-/);
    expect(f).not.toMatch(/\n\n\n/);
    expect(f).not.toMatch(/\$[\d,]+\.\d\d/); // whole dollars only
  });

  it("keeps bills out of the by-day comparison (rent isn't 'running high' on the 5th)", () => {
    const f = monthFacts(s, today);
    const [everyday = "", bills = ""] = f.split("Bills and fixed payments");
    const fixedLine = /^- (Rent|Housing|Mortgage)[^\n]*/m;
    expect(everyday.split("Ahead:")[0]).not.toMatch(/^- (Rent|Housing|Mortgage):[^\n]*usually/m);
    if (fixedLine.test(f)) expect(bills).toMatch(fixedLine);
  });

  it("answers questions from balances, months, plans and transactions, without account numbers", () => {
    const f = moneyFacts(s, today);
    expect(f).toContain("Everyday Checking (checking): $2,840");
    expect(f).toContain("Osteria Nove | Dining");
    expect(f).toContain("Wedding: target $25,000");
    expect(f).not.toMatch(/\d{8,}/);
  });

  it("finds bank names worth tidying, and leaves clean ones alone", () => {
    expect(messyName("SQ *BLUE BTL 0423")).toBe(true);
    expect(messyName("AMZN Mktp US*2K4")).toBe(true);
    expect(messyName("TRADER JOES")).toBe(true);
    expect(messyName("Osteria Nove")).toBe(false);
    expect(messyName("Lunch")).toBe(false);
    const mixed = { ...s, transactions: [...s.transactions, { ...s.transactions[0]!, id: "x1", description: "SQ *BLUE BTL 0423" }, { ...s.transactions[0]!, id: "x2", description: "SQ *BLUE BTL 0423" }, { ...s.transactions[0]!, id: "x3", description: "TST* PIZZA 12" }] };
    expect(namesToTidy(mixed, new Set())).toEqual(["SQ *BLUE BTL 0423", "TST* PIZZA 12"]);
    expect(namesToTidy(mixed, new Set(["sq *blue btl 0423"]))).toEqual(["TST* PIZZA 12"]);
  });

  it("labels smart help's cost guesses as guesses, and yours as yours", () => {
    const ai = estimateEventCost("Pottery class", [{ matchKey: "pottery class", estimateCents: 4_500, category: "Entertainment", ai: true }]);
    expect(ai).toMatchObject({ cents: 4_500, source: "smart_guess", basis: "Smart guess from the title (estimate)", needsInput: false });
    const venue = estimateEventCost("Grand Vin for 2", [{ matchKey: "grand vin", estimateCents: 14_000, category: "Dining", ai: true, basis: "Wine bar, about $70 a person, 2 people" }]);
    expect(venue.basis).toBe("Wine bar, about $70 a person, 2 people (smart guess)");
    const mine = estimateEventCost("Pottery class", [{ matchKey: "pottery class", estimateCents: 6_000 }]);
    expect(mine.source).toBe("your_correction");
  });
});
