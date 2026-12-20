import { describe, expect, it } from "vitest";
import { demoSnapshot } from "../data/demo";
import { addDays } from "../dates";
import { cashFlow, categoryHistory, flowItems, monthBuckets, payPeriodBuckets, weekBuckets } from "./spend";

const today = "2026-11-25";
// Paychecks as set up (no per-date amounts), so a month's income is two or three $2,500 paychecks.
const s = { ...demoSnapshot(today, `${today}T15:00:00Z`), overrides: [] };

describe("spend insights", () => {
  it("builds six months ending with the current one", () => {
    const b = monthBuckets(today);
    expect(b).toHaveLength(6);
    expect(b[5]).toMatchObject({ start: "2026-11-01", end: "2026-11-30", current: true, label: "Nov" });
    expect(b[0]!.start).toBe("2026-06-01");
  });

  it("builds pay periods from the main paycheck, payday to the day before the next", () => {
    const b = payPeriodBuckets(s, today)!;
    expect(b.length).toBeGreaterThan(3);
    const last = b[b.length - 1]!;
    expect(last.current).toBe(true);
    for (let i = 1; i < b.length; i++) expect(b[i]!.start).toBe(addDays(b[i - 1]!.end, 1));
  });

  it("counts income and bills by month, without card payments or transfers", () => {
    const flow = cashFlow(s, today, monthBuckets(today));
    const oct = flow.find((f) => f.start === "2026-10-01")!;
    // Two or three biweekly paychecks of $2,500.
    expect([500_000, 750_000]).toContain(oct.inCents);
    // Rent alone is in October's money out; wedding savings are counted as set aside.
    expect(oct.outCents).toBeGreaterThan(165_000);
    expect(oct.savingsCents).toBe(60_000);
  });

  it("sums a category exactly like the transactions do", () => {
    const weeks = weekBuckets(today);
    const hist = categoryHistory(s, "Dining", weeks, today);
    const direct = s.transactions
      .filter((t) => t.category === "Dining" && t.direction === "out" && t.status === "posted" && t.date >= weeks[0]!.start && t.date <= today)
      .reduce((a, t) => a + t.amountCents, 0);
    expect(hist.reduce((a, b) => a + b.cents, 0)).toBe(direct);
  });
});

describe("month breakdown", () => {
  it("adds up to exactly the month's income and money out", () => {
    const b = monthBuckets(today);
    const [flow] = cashFlow(s, today, [b[b.length - 1]!]);
    const items = flowItems(s, today, b[b.length - 1]!);
    expect(items.in.reduce((t, i) => t + i.cents, 0)).toBe(flow!.inCents);
    expect(items.out.reduce((t, i) => t + i.cents, 0)).toBe(flow!.outCents);
    expect(items.in.some((i) => i.when === "coming")).toBe(true);
  });
});

describe("refunds", () => {
  it("money back under a spending category lowers spending instead of counting as income", () => {
    const b = monthBuckets(today);
    const m = b[b.length - 1]!;
    const refund = { id: "rf", accountId: s.accounts[0]!.id, direction: "in" as const, amountCents: 1_500, description: "DD DOORDASH", date: today, status: "posted" as const, category: "Dining" };
    const before = cashFlow(s, today, [m])[0]!;
    const after = cashFlow({ ...s, transactions: [...s.transactions, refund] }, today, [m])[0]!;
    expect(after.inCents).toBe(before.inCents);
    expect(after.outCents).toBe(before.outCents - 1_500);
    const items = flowItems({ ...s, transactions: [...s.transactions, refund] }, today, m);
    expect(items.out.find((i) => i.txnId === "rf")!.cents).toBe(-1_500);
  });
});

describe("fixed vs everyday", () => {
  it("a paid bill from the bank counts as fixed, not everyday spending", () => {
    const b = monthBuckets(today);
    const rent = { id: "nv", accountId: s.accounts[0]!.id, direction: "out" as const, amountCents: 201_000, description: "NORTHVALE", date: "2026-11-02", status: "posted" as const, category: "Housing" };
    const items = flowItems({ ...s, transactions: [...s.transactions, rent] }, today, b[b.length - 1]!);
    expect(items.out.find((i) => i.txnId === "nv")!.kind).toBe("bill");
  });
});
