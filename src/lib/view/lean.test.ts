import { describe, expect, it } from "vitest";
import { demoSnapshot } from "../data/demo";
import { buildDashboard } from "./dashboard";
import { leanDays } from "./day-shape";
import { addDays } from "../dates";

describe("lean mode", () => {
  const today = "2026-11-27";
  const base = demoSnapshot(today, `${today}T12:00:00Z`);

  it("stays off when there's room", () => {
    expect(buildDashboard(base, today, 30, new Date(`${today}T12:00:00Z`)).lean).toBeNull();
  });

  it("when the pay period is short, limits become needs-only and follow the day, not $0", () => {
    // A big bill tomorrow empties this pay period.
    const chk = base.accounts.find((a) => a.kind === "checking")!;
    const s = { ...base, rules: [...base.rules, { id: "big", name: "Big bill", kind: "bill" as const, amountCents: 900_000, accountId: chk.id, schedule: { frequency: "once" as const, startDate: "2026-11-28" } }] };
    const m = buildDashboard(s, today, 30, new Date(`${today}T12:00:00Z`));
    expect(m.lean).not.toBeNull();
    expect(m.plan.days.every((d) => d.lean)).toBe(true);
    const caps = m.plan.days.map((d) => d.baseCents);
    expect(caps.some((c) => c > 0)).toBe(true);
    expect(m.plan.days[0]!.reasons?.[0]).toMatch(/Lean: needs only/);
  });

  describe("needs by one standard rule", () => {
    const chk = base.accounts.find((a) => a.kind === "checking")!;
    const lean = (extra: typeof base.transactions) => {
      const s = {
        ...base,
        transactions: [...base.transactions, ...extra],
        rules: [...base.rules, { id: "big", name: "Big bill", kind: "bill" as const, amountCents: 900_000, accountId: chk.id, schedule: { frequency: "once" as const, startDate: "2026-11-28" } }],
      };
      return leanDays(s, today, addDays(today, 13));
    };
    const total = (r: ReturnType<typeof leanDays>) => Object.values(r).reduce((a, d) => a + d.cents, 0);
    const txn = (i: number, date: string, cents: number, description: string, category: string) => ({
      id: `00000000-0000-4000-e000-${String(i).padStart(12, "0")}`, date, amountCents: cents, direction: "out" as const, accountId: chk.id, description, category, status: "posted" as const,
    });

    it("gas every 8 days, under a category named your own way, counts a little on most days", () => {
      const gas = Array.from({ length: 10 }, (_, i) => txn(i, addDays(today, -4 - 8 * i), 4_000, "SHELL OIL 5730", "Gas"));
      const without = lean([]);
      const withGas = lean(gas);
      // About $40 every 8 days: roughly $70 over two weeks, spread by weekday.
      expect(total(withGas) - total(without)).toBeGreaterThanOrEqual(4_000);
      const daysUp = Object.keys(withGas).filter((d) => withGas[d]!.cents > without[d]!.cents).length;
      expect(daysUp).toBeGreaterThanOrEqual(10);
    });

    it("is recognised by the merchant even under an unhelpful category", () => {
      const fill = Array.from({ length: 10 }, (_, i) => txn(20 + i, addDays(today, -4 - 8 * i), 4_000, "EXXON MOBIL 99", "Misc"));
      expect(total(lean(fill))).toBeGreaterThan(total(lean([])));
    });

    it("a one-off car repair isn't a routine", () => {
      const repair = [txn(40, addDays(today, -10), 90_000, "Joe's Auto Body", "Car repair")];
      expect(total(lean(repair))).toBe(total(lean([])));
    });

    it("dining out never counts as a need", () => {
      const dinners = Array.from({ length: 10 }, (_, i) => txn(60 + i, addDays(today, -3 - 7 * i), 6_000, "Osteria Nove", "Casual Food"));
      expect(total(lean(dinners))).toBe(total(lean([])));
    });
  });
});
