import { describe, expect, it } from "vitest";
import { demoSnapshot } from "../data/demo";
import { plansTried, usualAmounts } from "./plans";

const today = "2026-11-26";
const s = demoSnapshot(today, "2026-11-26T15:00:00Z");

describe("pricing plans", () => {
  it("a lookup is remembered for 30 days, then the plan can be looked up again", () => {
    const corrections = [
      { id: "a", kind: "preference", matchKey: "plan_priced:dinner lucia", value: { at: "2026-11-20" } },
      { id: "b", kind: "preference", matchKey: "plan_priced:pottery", value: { at: "2026-09-01" } },
      { id: "c", kind: "preference", matchKey: "plan_priced:old one", value: {} },
    ] as never;
    const tried = plansTried({ corrections }, today);
    expect(tried.has("dinner lucia")).toBe(true);
    expect(tried.has("pottery")).toBe(false);
    expect(tried.has("old one")).toBe(true);
  });

  it("tells the pricing what this person usually pays: the middle amount, by category", () => {
    const u = usualAmounts(s, today);
    const dining = u.find((x) => x.category === "Dining")!;
    expect(dining.n).toBeGreaterThanOrEqual(4);
    expect(dining.cents).toBeGreaterThan(1_500);
    expect(dining.cents).toBeLessThan(7_000);
  });
});
