import { describe, expect, it } from "vitest";
import { demoSnapshot } from "../data/demo";
import type { OneTimeTransaction } from "../engine";
import { checkOneOffs, confirmedOneOffs, oneOffCandidates } from "./oneoffs";

const today = "2026-12-05";
const base = demoSnapshot(today, `${today}T15:00:00Z`);
const acct = base.accounts.find((a) => a.kind === "checking")!.id;
const tx = (id: string, date: string, cents: number, description: string, category = "Travel"): OneTimeTransaction => ({
  id, date, amountCents: cents, direction: "out", accountId: acct, description, category, status: "posted", cleared: true,
});
const refs = new Map([
  ["t1", tx("a", "2026-11-01", 21_871, "Rimessa Roscioli")],
  ["t2", tx("b", "2026-11-07", 29_101, "Borgo")],
  ["t3", tx("c", "2026-11-19", 32_047, "National Car Rental")],
  ["t4", tx("d", "2026-11-30", 106_518, "Amazon", "Shopping")],
  ["t5", tx("e", "2026-11-12", 4_500, "Trader Joe's", "Groceries")],
]);

describe("trips and one-offs", () => {
  it("keeps groups that hold up and drops the ones that don't", () => {
    const out = checkOneOffs(
      [
        { kind: "trip", label: "Italy trip", why: "Rome, Nov 1–19", refs: ["t1", "t2", "t3"] },
        { kind: "one_off", label: "Big Amazon order", why: "One large order", refs: ["t4"] },
        { kind: "one_off", label: "Groceries", why: "too small", refs: ["t5"] },
        { kind: "trip", label: "Tiny trip", why: "", refs: ["t5", "t99"] },
      ],
      refs,
    );
    expect(out.map((g) => g.label)).toEqual(["Big Amazon order", "Italy trip"]);
    const trip = out.find((g) => g.kind === "trip")!;
    expect(trip).toMatchObject({ from: "2026-11-01", to: "2026-11-19", cents: 83_019, count: 3, key: "trip:2026-11-01:italy-trip" });
    expect(checkOneOffs([{ kind: "one_off", label: "Big Amazon order", why: "", refs: ["t4"] }], refs, new Set(["txn:d"]))).toEqual([]);
  });

  it("lists what you confirmed, and never offers it again", () => {
    const s = { ...base, transactions: [...base.transactions, ...[...refs.values()].slice(0, 3).map((t) => ({ ...t, oneOff: "Italy trip", flexible: false }))] };
    expect(confirmedOneOffs(s)).toEqual([{ label: "Italy trip", ids: ["a", "b", "c"], from: "2026-11-01", to: "2026-11-19", cents: 83_019, count: 3 }]);
    expect(oneOffCandidates(s, today).lines.some((l) => l.includes("Borgo"))).toBe(false);
  });
});
