import { describe, expect, test } from "vitest";
import { moneyProfile, shares } from "./profile";
import { demoSnapshot } from "../data/demo";
import { budgetMonth } from "./budget-month";
import { autopilot } from "./autopilot";

describe("money profile", () => {
  test("shares always add up to 100", () => {
    expect(shares([1, 1, 1])).toEqual([34, 33, 33]);
    expect(shares([0, 0])).toEqual([0, 0]);
    expect(shares([250, 750]).reduce((a, b) => a + b, 0)).toBe(100);
  });
  test("the demo household has a profile", () => {
    const today = "2026-12-12";
    const snap = demoSnapshot(today, `${today}T15:00:00.000Z`);
    const bm = budgetMonth(snap, today, today, []);
    const p = moneyProfile(snap.transactions, snap.rules, snap.accounts, today, bm, autopilot(bm, snap.rules));
    expect(p.week.length).toBeGreaterThan(0);
    expect(p.every100?.reduce((a, x) => a + x.share, 0)).toBe(100);
  });
});
