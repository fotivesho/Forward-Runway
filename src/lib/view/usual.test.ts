import { describe, expect, it } from "vitest";
import { demoSnapshot } from "../data/demo";
import { addDays } from "../dates";
import type { Snapshot } from "../data/snapshot";
import { predict, spendModel } from "./patterns";
import { weekdayShape } from "./insights";
import { historyStart, knownWeeks, usualCap } from "./usual";

const today = "2026-11-26";
const s = demoSnapshot(today, "2026-11-26T15:00:00Z");

describe("one usual", () => {
  it("evens out one unusually big purchase: it can't set the daily rate or a month's forecast", () => {
    const base = spendModel(s, today)!;
    const big: Snapshot = {
      ...s,
      transactions: [...s.transactions, { ...s.transactions.find((t) => t.category === "Shopping" && t.status === "posted" && t.direction === "out")!, id: "big-one", date: addDays(today, -20), amountCents: 150_000, calendarEventId: null }],
    };
    const m = spendModel(big, today)!;
    // $1,500 over 90 days would add about $17 a day; evened out, it adds a couple of dollars at most.
    expect(m.perDayCents - base.perDayCents).toBeLessThan(300);
    expect(m.perDayCents).toBeGreaterThanOrEqual(base.perDayCents);
    const month = (x: typeof m) => predict(x, today, addDays(today, 29)).byCategory.find((c) => c.category === "Shopping")!.cents;
    expect(month(m) - month(base)).toBeLessThan(6_000);
  });

  it("caps by the category's own range, and leaves too few purchases alone", () => {
    expect(usualCap([2_000, 2_200, 2_500, 3_000, 3_100, 150_000])).toBeLessThan(10_000);
    expect(usualCap([2_000, 2_500, 90_000])).toBe(7_500);
    expect(usualCap([2_000, 90_000])).toBe(Infinity);
  });

  it("averages over the weeks there's history for, not a fixed 12", () => {
    const from = addDays(today, -28);
    const recent = s.transactions.filter((t) => t.date >= from);
    expect(historyStart(recent, today)! >= from).toBe(true);
    expect(knownWeeks(recent, today, 12)).toBeLessThanOrEqual(4);
    expect(knownWeeks(s.transactions, today, 12)).toBe(12);
    // Four weeks of history: each weekday is read from its 4 days, so the typical day isn't dragged to $0.
    const shape = weekdayShape(recent, today);
    for (const d of shape) expect(d.of).toBeLessThanOrEqual(4);
    expect(shape.some((d) => d.typical > 0)).toBe(true);
  });
});
