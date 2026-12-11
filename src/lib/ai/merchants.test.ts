import { describe, expect, it } from "vitest";
import { checkGroups, merchantNames } from "./merchants";

const tx = (description: string, date = "2026-11-01", category = "Subscriptions") => ({ id: description + date, description, date, category, amountCents: 1_000, direction: "out", accountId: "a", status: "posted" });

describe("smart merchant matching", () => {
  const s = {
    transactions: [tx("NETFLIX.COM"), tx("NETFLIX.COM", "2026-10-01"), tx("NFLX DIGITAL NTFLX"), tx("DEPT EDUCATION STUDENT LN"), tx("Department of Education"), tx("AMEX EPAYMENT", "2026-11-02", "Card payment"), tx("Old thing", "2025-01-01")],
    rules: [],
    corrections: [],
  } as never;

  it("lists names from the last year, not card payments, most used first", () => {
    const names = merchantNames(s, "2026-12-11");
    expect(names[0]!.count).toBe(2);
    expect(names.map((n) => n.sample)).not.toContain("AMEX EPAYMENT");
    expect(names.map((n) => n.sample)).not.toContain("Old thing");
  });

  it("keeps only groups of names it was shown, and aliases to the most used one", () => {
    const names = merchantNames(s, "2026-12-11");
    const key = (sample: string) => names.find((n) => n.sample === sample)!.key;
    const out = checkGroups(
      [
        { name: "Netflix", keys: [key("NETFLIX.COM"), key("NFLX DIGITAL NTFLX")] },
        { name: "Dept of Education", keys: [key("DEPT EDUCATION STUDENT LN"), key("Department of Education"), "made up"] },
        { name: "Alone", keys: [key("NFLX DIGITAL NTFLX")] },
      ],
      names,
    );
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ from: key("NFLX DIGITAL NTFLX"), as: key("NETFLIX.COM"), name: "Netflix" });
  });
});
