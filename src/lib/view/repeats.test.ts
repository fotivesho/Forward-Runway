import { describe, expect, it } from "vitest";
import type { OneTimeTransaction, RecurringRule } from "@/lib/engine";
import { duplicateRules, repeatsOf, ruleFor } from "./repeats";

let n = 0;
const tx = (date: string, cents: number, description: string, accountId = "card", category = "Subscriptions"): OneTimeTransaction =>
  ({ id: `t${++n}`, accountId, direction: "out", amountCents: cents, description, date, status: "posted", category }) as OneTimeTransaction;
const rule = (name: string, cents: number, accountId: string): RecurringRule =>
  ({ id: `r-${name}-${cents}`, name, kind: "bill", amountCents: cents, accountId, active: true, schedule: { frequency: "monthly", startDate: "2026-01-01", dayOfMonth: 1 } }) as unknown as RecurringRule;
const today = "2026-12-11";

describe("does this transaction repeat", () => {
  it("offers a monthly subscription, prefilled", () => {
    const list = ["2026-08", "2026-09", "2026-10", "2026-11"].map((m) => tx(`${m}-28`, 8_299, "YouTube"));
    const r = repeatsOf(list[3]!, list, [], today);
    expect(r).toMatchObject({ kind: "suggest", frequency: "monthly", cents: 8_299, next: "2026-12-28", accountId: "card" });
  });

  it("links a charge to its repeating item even when another account paid it", () => {
    const list = [tx("2026-11-03", 16_310, "Department Education", "td"), tx("2026-12-01", 16_310, "Department Education", "chase")];
    const r = repeatsOf(list[0]!, list, [rule("U.S. Department of Education", 16_310, "chase")], today);
    expect(r).toEqual({ kind: "linked", ruleId: "r-U.S. Department of Education-16310" });
  });

  it("doesn't link a different subscription from the same merchant", () => {
    const tv = tx("2026-11-28", 8_299, "YouTube");
    expect(ruleFor(tv, [rule("YouTube", 1_099, "card")])).toBeUndefined();
  });

  it("never offers card payments; anything else can be made repeating", () => {
    expect(repeatsOf(tx("2026-12-01", 50_000, "Amex payment", "chk", "Card payment"), [], [], today)).toEqual({ kind: "none" });
    const one = tx("2026-12-05", 4_500, "Gym signup", "chk", "Health");
    expect(repeatsOf(one, [one], [], today)).toMatchObject({ kind: "manual", frequency: "monthly", cents: 4_500, next: "2027-01-05" });
  });
});

describe("the same bill set up twice", () => {
  it("finds a loan paid from two accounts and keeps the one that paid last", () => {
    const rules = [rule("U.S. Department of Education", 16_310, "td"), { ...rule("U.S. Department of Education", 16_310, "chase"), id: "r-ed-chase" }];
    const txns = [tx("2026-11-03", 16_310, "Department Education", "td"), tx("2026-12-01", 16_310, "Department Education", "chase")];
    const d = duplicateRules(rules, txns, today);
    expect(d).toHaveLength(1);
    expect(d[0]!.keep.accountId).toBe("chase");
    expect(d[0]!.drop.map((r) => r.accountId)).toEqual(["td"]);
    expect(duplicateRules(rules, txns, today, new Set([d[0]!.key]))).toEqual([]);
  });

  it("keeps two subscriptions from one merchant apart", () => {
    expect(duplicateRules([rule("YouTube", 1_099, "card"), rule("YouTube", 8_299, "card")], [], today)).toEqual([]);
  });
});
