import { describe, expect, it } from "vitest";
import { demoSnapshot } from "../data/demo";
import { applyTrends, trendFacts, trendsKey } from "./trends";

const today = "2026-12-10";
const s = demoSnapshot(today, `${today}T15:00:00Z`);

describe("your trends, read", () => {
  it("gives smart help six months by category, money in vs out and the weekly rhythm", () => {
    const f = trendFacts(s, today);
    expect(f).toBeTruthy();
    expect(f).toContain("Spending by month");
    expect(f).toContain("Money in vs out");
    expect(trendsKey(f!, today)).toMatch(/^trends:2026-12-01:/);
    expect(trendsKey(f!, "2026-12-28")).toBe(trendsKey(f!, today));
  });

  it("needs a few months of history", () => {
    expect(trendFacts({ ...s, transactions: [] }, today)).toBeNull();
  });

  it("keeps only lines whose numbers are in the facts", () => {
    const source = "Groceries | $400 | $450 | $520";
    const read = applyTrends({
      summary: "Groceries crept up from $400 to $520.",
      observations: [
        { kind: "up", title: "Groceries rising", detail: "From $400 to $520 in three months.", category: "Groceries" },
        { kind: "down", title: "Dining down", detail: "Down $90 a month.", category: "Dining" },
      ],
      suggestions: [{ title: "Plan the big shop", detail: "Most of the $520 came in two trips." }, { title: "Save $75", detail: "Every month." }],
    }, source);
    expect(read?.observations.map((o) => o.title)).toEqual(["Groceries rising"]);
    expect(read?.suggestions.map((x) => x.title)).toEqual(["Plan the big shop"]);
    expect(applyTrends({ summary: "You spent $9,999.", observations: [], suggestions: [] }, source)).toBeNull();
  });
});
