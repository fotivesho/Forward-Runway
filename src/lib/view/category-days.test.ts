import { describe, expect, test } from "vitest";
import { demoSnapshot } from "../data/demo";
import { buildDashboard } from "./dashboard";
import { paceLimit } from "./spend-today";
import { budgetDays, categoryRhythms, type CategoryRhythm } from "./category-days";
import type { BudgetMonth } from "./budget-month";

describe("your budgets, day by day", () => {
  for (const today of ["2026-12-05", "2026-12-23", "2027-02-26"]) {
    test(`${today}: each category's days and set-aside add up to what it has left`, () => {
      const m = buildDashboard(demoSnapshot(today, `${today}T15:00:00.000Z`), today, 30, new Date(`${today}T15:00:00.000Z`));
      const b = m.budgetDays!;
      expect(b).not.toBeNull();
      for (const c of m.budgetMonth.everyday.categories) {
        const left = c.budgetCents - c.spentCents - c.planned.reduce((t, p) => t + p.cents, 0);
        const onDays = Object.entries(b.days).filter(([d]) => d <= m.budgetMonth.end).reduce((t, [, v]) => t + v.parts.filter((p) => p.category === c.category).reduce((u, p) => u + p.cents, 0), 0);
        const aside = b.reserves.filter((r) => r.month === m.budgetMonth.start && r.category === c.category).reduce((t, r) => t + r.cents, 0);
        expect(onDays + aside, c.category).toBe(Math.max(0, left));
      }
      // No day's limit is more than its budget's day (plus that day's plans), and cash never gives more.
      for (const [d, v] of Object.entries(b.days)) if (d > today) expect(paceLimit(m.spendToday, today, d, 1e9, 0)).toBe(v.cents);
    });
  }

  const month = (categories: BudgetMonth["everyday"]["categories"]): BudgetMonth =>
    ({ start: "2026-12-01", end: "2026-12-31", mode: "now", pace: 0, everyday: { cents: 0, spent: 0, planned: 0, categories } } as unknown as BudgetMonth);
  const cat = (category: string, budgetCents: number) => ({ category, budgetCents, spentCents: 0, planned: [] });

  test("groceries land on the days a run is likely; gifts are set aside, not spread", () => {
    const rhythms = new Map<string, CategoryRhythm>([
      ["Groceries", { category: "Groceries", kind: "runs", seen: 12, everyDays: 7, lastDate: "2026-12-08", runCents: 8_000 }],
      ["Gifts", { category: "Gifts", kind: "lumpy", seen: 2 }],
      ["Transport", { category: "Transport", kind: "weekdays", seen: 30, weekday: [0, 1_000, 1_000, 1_000, 1_000, 1_000, 0] }],
    ]);
    const b = budgetDays([month([cat("Groceries", 30_000), cat("Gifts", 10_000), cat("Transport", 13_000)])], rhythms, "2026-12-10", "2026-12-31");
    // Runs on the 15th, 22nd and 29th: $100 each, nothing on the days between.
    expect(Object.entries(b.days).filter(([, v]) => v.parts.some((p) => p.category === "Groceries")).map(([d, v]) => [d, v.parts.find((p) => p.category === "Groceries")!.cents])).toEqual([["2026-12-15", 10_000], ["2026-12-22", 10_000], ["2026-12-29", 10_000]]);
    expect(b.reserves).toEqual([{ month: "2026-12-01", category: "Gifts", cents: 10_000, kind: "lumpy" }]);
    // Transport only on weekdays.
    expect(b.days["2026-12-12"]!.parts.some((p) => p.category === "Transport")).toBe(false);
    expect(b.days["2026-12-14"]!.parts.some((p) => p.category === "Transport")).toBe(true);
  });

  test("a category's rhythm comes from its own history", () => {
    const today = "2026-12-23";
    const r = categoryRhythms(demoSnapshot(today, `${today}T15:00:00.000Z`), today);
    expect(new Set([...r.values()].map((x) => x.kind)).size).toBeGreaterThan(1);
  });
});
