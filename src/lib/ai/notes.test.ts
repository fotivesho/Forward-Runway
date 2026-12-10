import { describe, expect, it } from "vitest";
import { demoSnapshot } from "../data/demo";
import { buildDashboard } from "../view/dashboard";
import { applyBudgetNotes, budgetFacts, budgetInputs, budgetNotesKey, checks, guardFacts, guardNoteKey, todayFacts, todayNoteKey, weekFacts, weekNoteKey } from "./notes";
import { checkFixes, merchantsToCheck } from "./categories";

const today = "2026-12-05";
const now = new Date(`${today}T15:00:00Z`);
const s = demoSnapshot(today, now.toISOString());

describe("smart notes", () => {
  it("only lets through amounts that are in the facts", () => {
    expect(checks("Payday's Friday, and rent's already paid: $1,850.", "Rent $1,850 on Dec 1.")).toBe(true);
    expect(checks("You'll have $2,000 left.", "Rent $1,850 on Dec 1.")).toBe(false);
    expect(checks("An easy week.", "")).toBe(true);
  });

  it("gives the morning note today's facts, and a key that changes with them", () => {
    const m = buildDashboard(s, today, 30, now);
    const f = todayFacts(m);
    expect(f).toContain("Today's limit");
    expect(f).toContain("Lowest bank balance");
    expect(todayNoteKey(m)).toMatch(/^today:2026-12-05:/);
    const later = buildDashboard(s, "2026-12-06", 30, now);
    expect(todayNoteKey(later)).not.toBe(todayNoteKey(m));
  });

  it("keeps budget notes that check out, for real categories", () => {
    const { plan, history } = budgetInputs(s, today, now);
    const source = budgetFacts(plan, history);
    const dining = plan.categories.find((c) => c.category === "Dining")!;
    const amt = "$" + Math.round(dining.budgetCents / 100).toLocaleString("en-US");
    expect(source).toContain("Dining | " + amt);
    const out = applyBudgetNotes(
      {
        headline: "A busy December: two dinners and a shower are already in here.",
        notes: [
          { category: "Dining", note: amt + ", with your dinners inside." },
          { category: "Dining", note: "ignored, first one wins" },
          { category: "Groceries", note: "Set at $9,999 for no reason." },
          { category: "Made up", note: "Nope." },
        ],
      },
      source,
      plan,
    );
    expect(out.headline).toMatch(/busy December/);
    expect(out.notes.Dining).toContain(amt);
    expect(out.notes.Groceries).toBeUndefined();
    expect(out.notes["Made up"]).toBeUndefined();
    expect(budgetNotesKey(plan)).toMatch(/^budget:v2:2026-12-01:/);
  });
});

describe("smart categories", () => {
  it("never questions a merchant you categorized yourself", () => {
    const all = merchantsToCheck(s, today, 400);
    expect(all.length).toBeGreaterThan(3);
    const first = all[0]!;
    const key = "category_for:out:" + first.key;
    const yours = { ...s, corrections: [...s.corrections, { id: "x", kind: "preference" as const, matchKey: key, value: { category: "Dining" }, updatedAt: now.toISOString() }] };
    expect(merchantsToCheck(yours, today, 400).some((m) => m.key === first.key)).toBe(false);
    const byAi = { ...s, corrections: [...s.corrections, { id: "y", kind: "preference" as const, matchKey: key, value: { category: "Dining", by: "ai" }, updatedAt: now.toISOString() }] };
    expect(merchantsToCheck(byAi, today, 400).some((m) => m.key === first.key)).toBe(true);
  });

  it("keeps only real, different categories for merchants it was shown", () => {
    const merchants = [{ key: "trader joe", category: "Shopping", ids: ["a", "b"], cents: 9_000, sample: "TRADER JOE'S #552" }];
    const out = checkFixes(
      [
        { merchant: "Trader Joe", name: "Trader Joe's", category: "groceries", why: "It's a grocery store" },
        { merchant: "trader joe", name: "again", category: "Dining", why: "" },
        { merchant: "nowhere", name: "Nowhere", category: "Dining", why: "" },
      ],
      merchants,
      ["Groceries", "Dining", "Shopping"],
    );
    expect(out).toEqual([{ key: "trader joe", name: "Trader Joe's", from: "Shopping", to: "Groceries", why: "It's a grocery store", ids: ["a", "b"], cents: 9_000 }]);
    expect(checkFixes([{ merchant: "trader joe", name: "x", category: "Shopping", why: "" }], merchants, ["Shopping"])).toEqual([]);
  });

  it("explains a guardrail only when one is on, with the numbers behind it", () => {
    const m = buildDashboard(s, today, 30, now);
    const f = guardFacts(s, m);
    const on = !!m.lean || !!m.plan.allowance.shortfallDate;
    if (on) expect(f).toMatch(/LEAN|CASH DIP/);
    if (f) expect(guardNoteKey(f)).toMatch(/^guard:/);
    // A household with plenty of cash and no card trouble has nothing to explain.
    const rich = { ...s, accounts: s.accounts.map((a) => (a.kind === "checking" ? { ...a, balanceCents: 5_000_000 } : a)) };
    const mr = buildDashboard(rich, today, 30, now);
    const fr = guardFacts(rich, mr);
    if (fr) expect(fr).toMatch(/CARD (OVER|TIGHT)/);
    else expect(fr).toBeNull();
  });

  it("gives the Sunday check-in the week behind and the week ahead", () => {
    const sunday = "2026-12-06";
    const m = buildDashboard(s, sunday, 30, now);
    const f = weekFacts(s, m);
    expect(f).toContain("This week:");
    expect(f).toContain("Lowest bank balance");
    expect(weekNoteKey(f, sunday)).toMatch(/^week:2026-12-06:/);
  });
});

