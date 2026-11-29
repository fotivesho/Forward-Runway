import { describe, expect, it } from "vitest";
import { demoSnapshot } from "../data/demo";
import { streak, weekRecap } from "./streak";

const today = "2026-11-25";
const demo = demoSnapshot(today, `${today}T15:00:00Z`);

describe("streak", () => {
  it("counts days under in a row up to yesterday, and a miss doesn't erase the rest", () => {
    const s = streak(demo, today);
    expect(s.run).toBe(8); // the demo went over 9 days ago
    expect(s.recentOf).toBe(10);
    expect(s.recentUnder).toBe(9);
    expect(s.best).toBeGreaterThanOrEqual(8);
    expect(s.results.find((r) => !r.under)!.spentCents).toBeGreaterThan(s.results.find((r) => !r.under)!.limitCents);
  });

  it("a day with no limit written down ends a run quietly", () => {
    const gap = { ...demo, corrections: demo.corrections.filter((c) => c.matchKey !== "limit_log:2026-11-22") };
    expect(streak(gap, today).run).toBe(2);
  });

  it("sums the week from Monday", () => {
    const w = weekRecap(demo, today);
    expect(w.from).toBe("2026-11-23");
    expect(w.days.every((d) => d.date >= "2026-11-23")).toBe(true);
  });
});
