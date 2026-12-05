import { describe, expect, it } from "vitest";
import { demoSnapshot } from "../data/demo";
import type { Snapshot } from "../data/snapshot";
import type { OneTimeTransaction } from "../engine";
import { noticed } from "./noticed";
import { addDays } from "../dates";

const today = "2026-11-25";
const base = demoSnapshot(today, `${today}T15:00:00Z`);
const acct = base.accounts.find((a) => a.kind === "checking")!.id;
let n = 0;
const tx = (date: string, cents: number, description: string, category: string): OneTimeTransaction => ({
  id: `n${n++}`, date, amountCents: cents, direction: "out", accountId: acct, description, category, status: "posted", cleared: true,
});
const withTx = (extra: OneTimeTransaction[], more: Partial<Snapshot> = {}): Snapshot => ({ ...base, transactions: [...base.transactions, ...extra], ...more });

describe("noticed", () => {
  it("ranks things and gives every one a number and a reason", () => {
    const list = noticed(base, today);
    expect(list.length).toBeGreaterThan(0);
    for (const i of list) {
      expect(i.title.length).toBeGreaterThan(3);
      expect(i.stat).toBeTruthy();
      expect(i.impactCents).toBeGreaterThan(0);
    }
  });

  const monthsBack = (k: number, day: number) => {
    const m = 11 - k;
    const y = m <= 0 ? 2025 : 2026;
    return `${y}-${String(m <= 0 ? m + 12 : m).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  };

  it("calls a category hot only when it has run high for months, in dollars", () => {
    // Pets: about $80 a month for four months, then about $200 in September and October, a few charges each.
    const usual = [6, 5, 4, 3].flatMap((k) => [tx(monthsBack(k, 4), 4_000, "Pet store", "Pets"), tx(monthsBack(k, 18), 4_000, "Pet store", "Pets")]);
    const high = [2, 1].flatMap((k) => [tx(monthsBack(k, 3), 9_000, "Pet store", "Pets"), tx(monthsBack(k, 12), 6_000, "Vet", "Pets"), tx(monthsBack(k, 22), 5_000, "Pet store", "Pets")]);
    const hot = noticed(withTx([...usual, ...high]), today, 30).find((i) => i.kind === "hot" && i.category === "Pets");
    expect(hot).toBeTruthy();
    expect(hot!.title).toBe("Pets has run high for 2 months");
    expect(hot!.stat).toBe("+$120/mo");
    expect(hot!.bars!.at(-1)!.kind).toBe("now");
  });

  it("leaves a trip you confirmed out of what's usual", () => {
    const usual = [6, 5, 4, 3].flatMap((k) => [tx(monthsBack(k, 4), 4_000, "Pet store", "Pets"), tx(monthsBack(k, 18), 4_000, "Pet store", "Pets")]);
    const trip = [2, 1].flatMap((k) => [tx(monthsBack(k, 3), 9_000, "Pet hotel Rome", "Pets"), tx(monthsBack(k, 12), 6_000, "Vet Rome", "Pets"), tx(monthsBack(k, 22), 5_000, "Pet store Rome", "Pets")]);
    const hot = (list: OneTimeTransaction[]) => noticed(withTx([...usual, ...list]), today, 30).find((i) => i.kind === "hot" && i.category === "Pets");
    expect(hot(trip)).toBeTruthy();
    expect(hot(trip.map((t) => ({ ...t, oneOff: "Rome trip", flexible: false })))).toBeFalsy();
  });

  it("never projects one early shop to the end of the month", () => {
    // Groceries-like: a few trips a month, then one big run on the 5th.
    const past = [6, 5, 4, 3, 2, 1].flatMap((k) => [3, 10, 17, 24].map((d) => tx(monthsBack(k, d), 12_000, "Market", "Pantry")));
    const s = withTx([...past, tx("2026-12-05", 20_500, "Market", "Pantry")]);
    const list = noticed(s, "2026-12-05", 30);
    expect(list.some((i) => i.category === "Pantry" && i.kind !== "unusual")).toBe(false);
  });

  it("leaves fixed payments alone, however early in the month they land", () => {
    const loan = [6, 5, 4, 3, 2, 1].map((k) => tx(monthsBack(k, 2), 16_310, "Loan servicer", "Loans"));
    const list = noticed(withTx([...loan, tx("2026-12-02", 16_310, "Loan servicer", "Loans")]), "2026-12-05", 30);
    expect(list.some((i) => i.category === "Loans")).toBe(false);
  });

  it("doesn't call a tiny start 'creeping up' with a giant percentage", () => {
    const bars = [tx(monthsBack(3, 5), 300, "Bar", "Bars & Nightlife"), tx(monthsBack(3, 6), 200, "Bar", "Bars & Nightlife"), tx(monthsBack(2, 5), 9_000, "Bar", "Bars & Nightlife"), tx(monthsBack(2, 9), 9_000, "Bar", "Bars & Nightlife"), tx(monthsBack(1, 5), 23_000, "Bar", "Bars & Nightlife"), tx(monthsBack(1, 8), 23_000, "Bar", "Bars & Nightlife")];
    const list = noticed(withTx(bars), today, 30);
    expect(list.some((i) => i.kind === "creep" && i.category === "Bars & Nightlife")).toBe(false);
    for (const i of list) expect(i.stat).not.toMatch(/\d{4,}%/);
  });

  it("says a frequent habit is ahead of usual by comparing like for like", () => {
    // Coffee: about 10 a month, $5 each; this month 14 by the 12th, $8 each.
    const past = [6, 5, 4, 3, 2, 1].flatMap((k) => [1, 4, 7, 9, 12, 15, 18, 21, 24, 27].map((d) => tx(monthsBack(k, d), 500, "Cafe", "Cafe stops")));
    const now = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 12, 12].map((d) => tx(`2026-12-${String(d).padStart(2, "0")}`, 800, "Cafe", "Cafe stops"));
    const pace = noticed(withTx([...past, ...now]), "2026-12-12", 30).find((i) => i.category === "Cafe stops" && i.kind === "pace");
    expect(pace).toBeTruthy();
    expect(pace!.title).toBe("Cafe stops is ahead of usual");
    expect(pace!.detail).toContain("By now you'd usually be near $25");
  });

  it("past the middle of the month, says where a real break is heading", () => {
    const past = [6, 5, 4, 3, 2, 1].flatMap((k) => [1, 4, 7, 9, 12, 15, 18, 21, 24, 27].map((d) => tx(monthsBack(k, d), 500, "Cafe", "Cafe stops")));
    const now = Array.from({ length: 16 }, (_, i) => tx(`2026-12-${String(i + 1).padStart(2, "0")}`, 700, "Cafe", "Cafe stops"));
    const pace = noticed(withTx([...past, ...now]), "2026-12-18", 30).find((i) => i.category === "Cafe stops" && i.kind === "pace");
    expect(pace!.title).toBe("Cafe stops is heading for a big month");
    // $112 so far plus a normal rest of the month (3 more at $5), not today's pace stretched out ($217).
    expect(pace!.stat).toBe("~$127");
    expect(pace!.bars!.at(-1)!.title).toBe("December, likely");
  });

  it("stays quiet mid-month when it's within the usual range", () => {
    const past = [6, 5, 4, 3, 2, 1].flatMap((k) => [1, 4, 7, 9, 12, 15, 18, 21, 24, 27].map((d) => tx(monthsBack(k, d), k === 3 ? 900 : 500, "Cafe", "Cafe stops")));
    const now = [1, 4, 7, 9, 12, 15, 17].map((d) => tx(`2026-12-${String(d).padStart(2, "0")}`, 800, "Cafe", "Cafe stops"));
    expect(noticed(withTx([...past, ...now]), "2026-12-18", 30).some((i) => i.category === "Cafe stops" && i.kind === "pace")).toBe(false);
  });

  it("notices habits: more often, more each time, and a new regular", () => {
    const old = [120, 110, 100, 90, 80, 70, 60, 50, 40].map((d) => tx(addDays("2026-11-25", -d), 2_000, "Noodle bar", "Takeaway"));
    const often = Array.from({ length: 9 }, (_, i) => tx(addDays("2026-11-25", -i * 3), 2_000, "Noodle bar", "Takeaway"));
    const pantry = [...[170, 150, 130, 110, 100, 90, 70, 60, 50, 40].map((d) => tx(addDays("2026-11-25", -d), 6_000, "Market", "Pantry")), ...[25, 18, 11, 4].map((d) => tx(addDays("2026-11-25", -d), 9_500, "Market", "Pantry"))];
    const regular = [50, 40, 30, 20, 10].map((d) => tx(addDays("2026-11-25", -d), 1_400, "Banh Mi Corner", "Lunch spots"));
    const list = noticed(withTx([...old, ...often, ...pantry, ...regular]), today, 40);
    expect(list.find((i) => i.kind === "often" && i.category === "Takeaway")?.stat).toBe("9×");
    expect(list.find((i) => i.kind === "basket" && i.category === "Pantry")?.stat).toBe("+$35");
    expect(list.find((i) => i.kind === "regular")?.title).toBe("New regular: Banh Mi Corner");
  });

  it("flags the same charge twice within two days", () => {
    const dbl = noticed(withTx([tx("2026-11-20", 4_599, "GYMCO MEMBERSHIP", "Fitness"), tx("2026-11-21", 4_599, "GymCo Membership", "Fitness")]), today, 30);
    expect(dbl.some((i) => i.kind === "double")).toBe(true);
  });

  it("keeps a snoozed one away until its time is up", () => {
    const pair = [tx("2026-11-20", 4_599, "GYMCO MEMBERSHIP", "Fitness"), tx("2026-11-21", 4_599, "GymCo Membership", "Fitness")];
    const dbl = noticed(withTx(pair), today, 30).find((i) => i.kind === "double")!;
    expect(dbl).toBeTruthy();
    const s = withTx(pair, {
      corrections: [...base.corrections, { id: "c", kind: "preference", matchKey: `insight_snooze:${dbl.id}`, value: { until: "2026-12-25" }, updatedAt: "2026-11-25T00:00:00Z" } as unknown as Snapshot["corrections"][number]],
    });
    expect(noticed(s, today, 30).some((i) => i.id === dbl.id)).toBe(false);
  });
});
