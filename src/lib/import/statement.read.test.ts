import { describe, expect, it } from "vitest";
import { rowsFromRead } from "./statement";

describe("statement lines read from a PDF or photo", () => {
  const items = [
    { date: "2026-11-03", description: "TRADER JOE'S #552", amountDollars: 84.12, direction: "out" as const, type: "purchase" as const, category: "Groceries" },
    { date: "2026-11-03", description: "TRADER JOE'S #552", amountDollars: 84.12, direction: "out" as const, type: "purchase" as const, category: "Groceries" },
    { date: "2026-11-10", description: "PAYMENT THANK YOU", amountDollars: 1200, direction: "in" as const, type: "payment" as const, category: "" },
    { date: "2026-11-12", description: "REI REFUND", amountDollars: 45, direction: "in" as const, type: "refund" as const, category: "Shopping" },
    { date: "Nov 14", description: "Unreadable", amountDollars: 10, direction: "out" as const, type: "purchase" as const, category: "" },
    { date: "2026-11-15", description: "Zero", amountDollars: 0, direction: "out" as const, type: "purchase" as const, category: "" },
  ];

  it("turns lines into rows like a CSV import, and skips what can't be read", () => {
    const r = rowsFromRead(items, true, "abcd1234");
    expect(r.skipped).toBe(2);
    expect(r.rows.map((x) => [x.direction, x.category, x.amountCents])).toEqual([
      ["out", "Groceries", 8412],
      ["out", "Groceries", 8412],
      ["in", "Card payment", 120000],
      ["in", "Shopping", 4500],
    ]);
    // The same purchase twice on one day stays two purchases, each with its own stable id.
    expect(r.rows[0]!.externalId).not.toBe(r.rows[1]!.externalId);
    expect(rowsFromRead(items, true, "abcd1234").rows[0]!.externalId).toBe(r.rows[0]!.externalId);
  });

  it("files a bank statement's card payment as money out, not spending", () => {
    const r = rowsFromRead([{ date: "2026-11-10", description: "AMEX EPAYMENT", amountDollars: 1200, direction: "out", type: "payment", category: "" }], false);
    expect(r.rows[0]).toMatchObject({ direction: "out", category: "Card payment", kind: "card_payment" });
  });
});
