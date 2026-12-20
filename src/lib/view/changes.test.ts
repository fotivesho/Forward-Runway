import { describe, expect, it } from "vitest";
import { demoSnapshot } from "../data/demo";
import type { Snapshot } from "../data/snapshot";
import type { OneTimeTransaction } from "../engine";
import { rawOccurrences } from "../engine/schedule";
import { addDays } from "../dates";
import { moneyChanges } from "./changes";

const today = "2026-12-21";
// Paychecks as set up (no per-date amounts), so the bank's paychecks here are compared with $2,500.
const base = { ...demoSnapshot(today, `${today}T15:00:00Z`), overrides: [] };
const acct = base.accounts.find((a) => a.kind === "checking")!.id;
const pay = base.rules.find((r) => r.kind === "income")!;
const dates = rawOccurrences(pay.schedule, addDays(today, -100), addDays(today, -4));
const txn = (id: string, date: string, cents: number, direction: "in" | "out", description: string, category: string): OneTimeTransaction => ({
  id, date, amountCents: cents, direction, accountId: acct, description, category, status: "posted", cleared: true,
});
const paychecks = (last: number | null) =>
  dates.flatMap((d, i) => (i === dates.length - 1 ? (last == null ? [] : [txn(`p${i}`, d, last, "in", "ACME PAYROLL", "Salary")]) : [txn(`p${i}`, d, 250_000, "in", "ACME PAYROLL", "Salary")]));
const withTx = (extra: OneTimeTransaction[]): Snapshot => ({ ...base, transactions: [...base.transactions, ...extra] });

describe("money changes", () => {
  it("flags a paycheck that came in smaller than the one set up", () => {
    const c = moneyChanges(withTx(paychecks(210_000)), today).find((x) => x.kind === "pay");
    expect(c?.title).toBe("Paycheck came in $400 less");
    expect(c?.tone).toBe("warn");
  });

  it("says nothing when the paycheck is about right", () => {
    expect(moneyChanges(withTx(paychecks(248_000)), today).some((x) => x.kind === "pay")).toBe(false);
  });

  it("flags a missing paycheck only when earlier ones showed up and the bank has newer activity", () => {
    const later = txn("late", addDays(today, -1), 4_200, "out", "Corner Market", "Groceries");
    expect(moneyChanges(withTx([...paychecks(null), later]), today).find((x) => x.kind === "pay")?.title).toBe("Paycheck hasn't shown up");
    // Nobody logs their paychecks by hand: that's not a missing one.
    expect(moneyChanges(withTx([later]), today).some((x) => x.kind === "pay")).toBe(false);
  });

  it("spots a new monthly charge, and not a shop you visit now and then", () => {
    const list = moneyChanges(withTx([
      txn("c1", addDays(today, -58), 999, "out", "Cloud Storage Plus", "Subscriptions"),
      txn("c2", addDays(today, -28), 999, "out", "Cloud Storage Plus", "Subscriptions"),
      txn("g1", addDays(today, -60), 2_000, "out", "Gift Shop", "Shopping"),
      txn("g2", addDays(today, -15), 2_000, "out", "Gift Shop", "Shopping"),
    ]), today);
    expect(list.filter((x) => x.kind === "newcharge").map((x) => x.title)).toEqual(["New monthly charge: Cloud Storage Plus"]);
  });
});
