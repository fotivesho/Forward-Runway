import { describe, expect, it } from "vitest";
import { demoSnapshot } from "../data/demo";
import type { CalendarEvent, Snapshot } from "../data/snapshot";
import type { OneTimeTransaction } from "../engine";
import { addDays } from "../dates";
import { checkMatches, matchCandidates, matchFacts, openMatches } from "./match";

const today = "2026-12-10";
const base = demoSnapshot(today, `${today}T15:00:00Z`);
const acct = base.accounts.find((a) => a.kind === "credit_card")!.id;
const ev = (id: string, date: string, title: string, cents: number, category: string): CalendarEvent => ({
  id, sourceId: null, externalUid: null, date, title, location: null, cancelled: false, estimateCents: cents, estimateSource: "user", estimateConfirmed: true,
  category, capCents: null, decision: null, essential: false, paymentAccountId: null, duplicateOf: null, duplicateConfirmed: false, notDuplicateOf: [], missingFromFeed: false, userCorrected: false,
});
const tx = (id: string, date: string, cents: number, description: string, category: string): OneTimeTransaction => ({
  id, date, amountCents: cents, direction: "out", accountId: acct, description, category, status: "posted", cleared: true,
});
const s: Snapshot = {
  ...base,
  calendarEvents: [...base.calendarEvents, ev("w1", addDays(today, -6), "Mia's wedding", 60_000, "Gifts"), ev("b1", addDays(today, -4), "Sam's birthday", 12_000, "Dining")],
  transactions: [...base.transactions, tx("t-reg", addDays(today, -7), 55_000, "WILLIAMS SONOMA 0042", "Shopping"), tx("t-tst", addDays(today, -4), 13_400, "TST* LA PIAZZA", "Restaurants")],
};

describe("smart plan matching", () => {
  it("offers the charges around plans the app couldn't match by name", () => {
    const plans = matchCandidates(s, today);
    const wedding = plans.find((p) => p.title === "Mia's wedding");
    expect(wedding?.candidates.map((c) => c.txnId)).toContain("t-reg");
    expect(matchFacts(plans)).toContain("WILLIAMS SONOMA");
  });

  it("keeps only picks from a plan's own list, one per plan and per charge", () => {
    const plans = matchCandidates(s, today);
    const w = plans.find((p) => p.title === "Mia's wedding")!;
    const reg = w.candidates.find((c) => c.txnId === "t-reg")!;
    const got = checkMatches([
      { plan: w.ref, charge: reg.ref, why: "Registry gift, the week of the wedding" },
      { plan: w.ref, charge: reg.ref, why: "again" },
      { plan: "p999", charge: reg.ref, why: "made up" },
      { plan: w.ref, charge: "c999", why: "made up" },
    ], plans);
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ eventId: "w1", txnId: "t-reg", cents: 55_000 });
  });

  it("drops a suggestion once you've said it wasn't that charge", () => {
    const plans = matchCandidates(s, today);
    const w = plans.find((p) => p.title === "Mia's wedding")!;
    const got = checkMatches([{ plan: w.ref, charge: w.candidates.find((c) => c.txnId === "t-reg")!.ref, why: "" }], plans);
    const said: Snapshot = { ...s, corrections: [...s.corrections, { id: "x", kind: "preference", matchKey: "plan_check:w1", value: { ok: false, txnId: "t-reg", not: ["t-reg"] }, updatedAt: today } as Snapshot["corrections"][number]] };
    expect(openMatches(got, s, today)).toHaveLength(1);
    expect(openMatches(got, said, today)).toHaveLength(0);
  });
});
