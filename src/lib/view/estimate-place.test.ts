import { describe, expect, test } from "vitest";
import { estimatePlan, readTitle } from "./estimate";
import type { ExploreData } from "./explore";

const data = (txns: Array<[string, number, string, string]>): ExploreData => ({ today: "2026-12-23", txns: txns.map(([d, c, cat, desc]) => ({ d, c, cat, desc })), paydays: [] }) as unknown as ExploreData;

describe("a plan at a place", () => {
  test("your past bills there are the whole bill, not multiplied by the people", () => {
    const x = data([["2026-09-01", 17_600, "Dining", "SORELLINA BOSTON"], ["2026-10-03", 18_200, "Dining", "SORELLINA BOSTON"], ["2026-11-07", 19_000, "Dining", "SORELLINA BOSTON"]]);
    const e = estimatePlan(readTitle("Dinner at Sorellina with Sam"), x);
    expect(e.cents).toBeGreaterThanOrEqual(17_500);
    expect(e.cents).toBeLessThanOrEqual(19_000);
  });
  test("other merchants that share a word don't count as the place", () => {
    const x = data([["2026-09-01", 24_000, "Home", "THE HOME DEPOT"], ["2026-10-03", 49_000, "Debt", "CAPITAL ONE AUTOPAY"], ["2026-11-03", 49_000, "Debt", "CAPITAL ONE AUTOPAY"]]);
    const e = estimatePlan(readTitle("Dinner at The Capital Grille"), x);
    expect(e.confidence).toBe("starter");
  });
  test("a concert isn't priced from streaming charges", () => {
    const x = data(["09", "10", "11", "12"].map((m) => [`2026-${m}-05`, 1_600, "Entertainment", "NETFLIX"] as [string, number, string, string]));
    expect(estimatePlan(readTitle("Concert"), x).cents).toBe(8_000);
  });
});
