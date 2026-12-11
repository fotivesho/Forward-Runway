import { describe, expect, it } from "vitest";
import type { OneTimeTransaction } from "@/lib/engine";
import { aliasesFrom, merchantOf, seriesOf, splitByAmount } from "./series";
import { txnHistory } from "./history";
import { findRecurring } from "./recurring";

let n = 0;
const tx = (date: string, cents: number, description: string, accountId = "card"): OneTimeTransaction =>
  ({ id: `t${++n}`, accountId, direction: "out", amountCents: cents, description, date, status: "posted", category: "Subscriptions" }) as OneTimeTransaction;
const today = "2026-12-11";

describe("which charges are the same thing", () => {
  it("splits two subscriptions from one merchant by amount (YouTube Premium and YouTube TV)", () => {
    const list = ["2026-07", "2026-08", "2026-09", "2026-10", "2026-11"].flatMap((m) => [tx(`${m}-28`, 8_299, "YouTube"), tx(`${m}-03`, 1_099, "YOUTUBE PREMIUM*")]);
    const groups = splitByAmount(list);
    expect(groups.map((g) => g.map((t) => t.amountCents)[0]).sort()).toEqual([1_099, 8_299]);
    const tv = list.find((t) => t.amountCents === 8_299)!;
    const h = txnHistory(tv, list, today)!;
    // Its own history: one charge a month at its own amount, so it reads as a monthly bill (not months added up).
    expect(h.unit).toBe("charge");
    expect(h.usualCents).toBe(8_299);
    expect(h.often).toBe("Monthly");
    // And both are suggested as repeating, each at its own amount.
    expect(findRecurring(list, [], today).map((s) => s.amountCents).sort((a, b) => a - b)).toEqual([1_099, 8_299]);
  });

  it("keeps a bill whose amount wanders as one (electricity)", () => {
    const months = ["2026-07", "2026-08", "2026-09", "2026-10", "2026-11"];
    const list = [9_000, 14_500, 12_000, 8_800, 16_000].map((c, i) => tx(`${months[i]}-20`, c, "PSE&G"));
    expect(splitByAmount(list)).toHaveLength(1);
  });

  it("treats a loan paid from two accounts as one", () => {
    const list = [tx("2026-09-29", 16_310, "Department Education", "td"), tx("2026-10-29", 16_310, "DEPARTMENT EDUCATION", "td"), tx("2026-12-01", 16_310, "Department Education", "chase")];
    const s = seriesOf(list[2]!, list, today);
    expect(s.map((t) => t.accountId)).toEqual(["td", "td", "chase"]);
    const found = findRecurring(list, [], today);
    expect(found).toHaveLength(1);
    // Suggested on the account that paid it last.
    expect(found[0]!.accountId).toBe("chase");
  });

  it("uses smart help's merchant matches", () => {
    const aliases = aliasesFrom([{ kind: "preference", matchKey: "merchant_alias:dept education student", value: { as: "department education" } }]);
    expect(merchantOf("DEPT EDUCATION STUDENT LN", aliases)).toBe("department education");
    expect(merchantOf("Department of Education", aliases)).toBe("department education");
    const a = tx("2026-11-01", 16_310, "DEPT EDUCATION STUDENT LN");
    const b = tx("2026-12-01", 16_310, "Department of Education");
    expect(seriesOf(b, [a, b], today, aliases)).toHaveLength(2);
    expect(seriesOf(b, [a, b], today)).toHaveLength(1);
  });
});
