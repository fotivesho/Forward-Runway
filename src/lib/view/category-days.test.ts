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
      // One budget: the days this month and what's set aside add up to exactly what's left of it.
      const left = m.budgetMonth.everyday.categories.reduce((t, c) => t + c.budgetCents - c.spentCents - c.planned.reduce((u, p) => u + p.cents, 0), 0);
      const onDays = Object.entries(b.days).filter(([d]) => d <= m.budgetMonth.end).reduce((t, [, v]) => t + v.cents, 0);
      const aside = b.reserves.filter((r) => r.month === m.budgetMonth.start).reduce((t, r) => t + r.cents, 0);
      expect(onDays + aside).toBe(Math.max(0, left));
      for (const v of Object.values(b.days)) expect(v.parts.reduce((t, p) => t + p.cents, 0)).toBe(v.cents);
      // No day's limit is more than its budget's day (plus that day's plans), and cash never gives more.
      for (const [d, v] of Object.entries(b.days)) if (d > today) expect(paceLimit(m.spendToday, today, d, 1e9, 0)).toBe(v.cents);
    });
  }

  const month = (categories: BudgetMonth["everyday"]["categories"]): BudgetMonth =>
    ({ start: "2026-12-01", end: "2026-12-31", mode: "now", pace: 0, everyday: { cents: 0, spent: 0, planned: 0, categories } } as unknown as BudgetMonth);
  const cat = (category: string, budgetCents: number) => ({ category, budgetCents, spentCents: 0, planned: [] });

  test("groceries land on likely run days at about a usual run; gifts and the surplus are set aside", () => {
    const rhythms = new Map<string, CategoryRhythm>([
      ["Groceries", { category: "Groceries", kind: "runs", seen: 12, everyDays: 7, lastDate: "2026-12-08", runCents: 8_000 }],
      ["Gifts", { category: "Gifts", kind: "lumpy", seen: 2 }],
      ["Transport", { category: "Transport", kind: "weekdays", seen: 30, weekday: [0, 1_000, 1_000, 1_000, 1_000, 1_000, 0] }],
    ]);
    const b = budgetDays([month([cat("Groceries", 60_000), cat("Gifts", 10_000), cat("Transport", 13_000)])], rhythms, "2026-12-10", "2026-12-31");
    // Runs on the 15th, 22nd and 29th: never more than one and a half usual runs, however much is left.
    expect(Object.entries(b.days).filter(([, v]) => v.parts.some((p) => p.category === "Groceries")).map(([d, v]) => [d, v.parts.find((p) => p.category === "Groceries")!.cents])).toEqual([["2026-12-15", 12_000], ["2026-12-22", 12_000], ["2026-12-29", 12_000]]);
    expect(b.reserves).toEqual([{ month: "2026-12-01", category: "Gifts", cents: 10_000, kind: "lumpy" }, { month: "2026-12-01", category: "Groceries", cents: 24_000, kind: "runs" }]);
    // Transport only on weekdays.
    expect(b.days["2026-12-12"]!.parts.some((p) => p.category === "Transport")).toBe(false);
    expect(b.days["2026-12-14"]!.parts.some((p) => p.category === "Transport")).toBe(true);
  });

  test("a category that's over takes from the others; today's spending comes off today whatever it was on", () => {
    const rhythms = new Map<string, CategoryRhythm>();
    const over = { category: "Dining", budgetCents: 10_000, spentCents: 16_000, planned: [] };
    const b = budgetDays([month([over, cat("Shopping", 22_000)])], rhythms, "2026-12-21", "2026-12-31");
    // $220 left in Shopping, Dining $60 over: $160 over 11 days.
    expect(Object.values(b.days).reduce((t, v) => t + v.cents, 0)).toBe(16_000);
    expect(b.over).toEqual([{ month: "2026-12-01", category: "Dining", cents: 6_000 }]);
    const spent = budgetDays([month([{ ...cat("Shopping", 22_000), spentCents: 0 }])], rhythms, "2026-12-21", "2026-12-31", { spentToday: { Uncategorized: 1_500 } });
    expect(spent.todayStartCents).toBe(2_000);
    expect(spent.days["2026-12-21"]!.cents).toBe(500);
  });

  test("three charges aren't a rhythm, and a rhythm that stopped isn't likely", () => {
    const txn = (date: string, category: string, amountCents: number) => ({ id: date + category, date, category, amountCents, status: "posted", direction: "out", description: category }) as never;
    const r = categoryRhythms({ transactions: [txn("2026-10-20", "Gifts", 18_000), txn("2026-11-19", "Gifts", 22_000), txn("2026-12-10", "Gifts", 9_000),
      ...["2026-09-01", "2026-09-08", "2026-09-15", "2026-09-22", "2026-09-29"].map((d) => txn(d, "Laundry", 2_000))] }, "2026-12-23");
    expect(r.get("Gifts")!.kind).toBe("lumpy");
    expect(r.get("Laundry")!.kind).not.toBe("runs");
  });

  test("a category's rhythm comes from its own history", () => {
    const today = "2026-12-23";
    const r = categoryRhythms(demoSnapshot(today, `${today}T15:00:00.000Z`), today);
    expect(new Set([...r.values()].map((x) => x.kind)).size).toBeGreaterThan(1);
  });
});
