import { describe, expect, it } from "vitest";
import { demoSnapshot } from "../data/demo";
import { planLinks } from "../data/match";
import type { Snapshot } from "../data/snapshot";
import { activityMonth } from "./activity";
import { buildBudget, everydayOnly, groupOf, oneOffsOf, spendingReport } from "./budget";
import { budgetMonth } from "./budget-month";
import { buildDashboard } from "./dashboard";
import { spendModel } from "./patterns";

const today = "2026-11-25";
const demo = demoSnapshot(today, `${today}T15:00:00Z`);

describe("smart budget", () => {
  const b = buildBudget(demo, today, [{ title: "Birthday dinner", date: "2026-11-27", cents: 9_000 }]);

  it("starts from repeating income, takes savings and plans off the top", () => {
    expect(b.incomeSource).toBe("repeating");
    expect(b.incomeCents).toBe(Math.round((250_000 * 26) / 12));
    expect(b.savingsCents).toBe(60_000); // wedding transfers, twice a month
    expect(b.plansCents).toBe(9_000);
    expect(b.basis).toBe("usual");
    expect(b.groups.savings.spentCents).toBe(30_000); // the Nov 15 transfer; Nov 30 is still to come
    expect(b.monthsOfHistory).toBeGreaterThan(0);
  });

  it("keeps rent as a need at its usual amount", () => {
    const rent = b.categories.find((c) => c.category === "Housing")!;
    expect(rent.group).toBe("needs");
    expect(rent.budgetCents).toBe(165_000);
  });

  it("never budgets card payments or transfers as spending", () => {
    expect(b.categories.some((c) => c.category === "Card payment" || c.category === "Transfer")).toBe(false);
  });

  it("uses your own budget and group when you set them", () => {
    const mine: Snapshot = { ...demo, categorySettings: [{ name: "Dining", group: "needs", monthlyBudgetCents: 12_345 }] };
    const d = buildBudget(mine, today).categories.find((c) => c.category === "Dining")!;
    expect(d).toMatchObject({ group: "needs", budgetCents: 12_345, yours: true });
    expect(groupOf("Dining", mine)).toBe("needs");
  });

  it("never trims a category when the usual month doesn't fit: it says so instead", () => {
    const tight: Snapshot = { ...demo, rules: demo.rules.map((r) => (r.kind === "income" ? { ...r, amountCents: 120_000 } : r)) };
    const t = buildBudget(tight, today);
    expect(t.categories.find((c) => c.category === "Housing")!.budgetCents).toBe(165_000);
    for (const c of t.categories.filter((x) => !x.yours)) expect(c.budgetCents).toBeGreaterThanOrEqual(Math.round(c.usualCents / 5 / 100) * 5 * 100 + c.planCents - 500);
    expect(t.notes.join(" ")).toMatch(/Nothing is cut for you/);
  });

  it("falls back to 50/30/20 with income but no history", () => {
    const fresh: Snapshot = { ...demo, transactions: [], rules: demo.rules.filter((r) => r.kind === "income") };
    const f = buildBudget(fresh, today);
    expect(f.basis).toBe("50-30-20");
    expect(f.groups.needs.budgetCents).toBe(Math.round((f.incomeCents * 0.5) / 500) * 500);
  });
});

describe("spending report", () => {
  it("has one row per month with groups adding up to categories", () => {
    const r = spendingReport(demo, today, 6);
    expect(r).toHaveLength(6);
    expect(r[5]!.current).toBe(true);
    for (const m of r) {
      const cats = Object.values(m.categories).reduce((a, b) => a + b, 0);
      expect(m.groups.needs + m.groups.wants + m.groups.savings).toBe(cats);
    }
  });
});

describe("category items", () => {
  it("add up to the report's monthly totals", async () => {
    const { categoryItems } = await import("./budget");
    const report = spendingReport(demo, today, 3);
    const items = categoryItems(demo, today, report[0]!.month);
    for (const m of report) {
      const end = m.month.slice(0, 7);
      for (const [cat, cents] of Object.entries(m.categories)) {
        const sum = (items[cat] ?? []).filter((i) => i.date.slice(0, 7) === end).reduce((t, i) => t + i.cents, 0);
        expect(sum, `${cat} ${end}`).toBe(cents);
      }
    }
  });
});

describe("usual month", () => {
  const base: Snapshot = { ...demoSnapshot(today, `${today}T15:00:00Z`) };
  const rent = (date: string, cents: number) => ({ id: `h${date}`, accountId: base.accounts[0]!.id, direction: "out" as const, amountCents: cents, description: "Northvale", date, status: "posted" as const, category: "Home rent", flexible: false });

  it("doesn't count months before the category first showed up as zeros", () => {
    const s = { ...base, rules: base.rules.filter((r) => r.category !== "Home rent"), transactions: [...base.transactions, rent("2026-10-02", 207_600)] };
    const c = buildBudget(s, today).categories.find((x) => x.category === "Home rent")!;
    expect(c.usualCents).toBe(207_600);
  });

  it("a repeating bill sets its category's month", () => {
    const rule = { id: "nv", name: "Northvale", kind: "bill" as const, amountCents: 204_300, accountId: base.accounts[0]!.id, category: "Home rent", schedule: { frequency: "monthly" as const, startDate: "2026-12-02", dayOfMonth: 2 } };
    const s = { ...base, rules: [...base.rules, rule], transactions: [...base.transactions, rent("2026-10-02", 199_000)] };
    const c = buildBudget(s, today).categories.find((x) => x.category === "Home rent")!;
    expect(c.usualCents).toBe(204_300);
  });
});

describe("a month's suggested budgets are set on its 1st", () => {
  const suggested = (snap: Snapshot, today: string) => new Map(buildBudget(snap, today).categories.filter((c) => !c.yours).map((c) => [c.category, c.budgetCents - c.planCents]));
  it("this month's own spending can't move its target", () => {
    const today = "2026-12-23";
    const base = demoSnapshot(today, `${today}T15:00:00.000Z`);
    const dining = base.transactions.find((t) => t.direction === "out" && t.category === "Dining" && t.date >= "2026-12-01")!;
    const splurge: Snapshot = { ...base, transactions: [...base.transactions, ...[5, 12, 19].map((d, k) => ({ ...dining, id: `lock-${k}`, date: `2026-12-${String(d).padStart(2, "0")}`, amountCents: 42_000 }))] };
    expect(suggested(splurge, today)).toEqual(suggested(base, today));
    // What was spent does move.
    const spent = (snap: Snapshot) => buildBudget(snap, today).categories.find((c) => c.category === "Dining")!.spentCents;
    expect(spent(splurge)).toBe(spent(base) + 3 * 42_000);
  });
  it("is the same on the 2nd and on the 23rd", () => {
    const snap = demoSnapshot("2026-12-23", "2026-12-23T15:00:00.000Z");
    const early: Snapshot = { ...snap, transactions: snap.transactions.filter((t) => t.date <= "2026-12-02") };
    const late = suggested(snap, "2026-12-23");
    // (A category first seen later in the month appears with nothing suggested.)
    for (const [c, v] of suggested(early, "2026-12-02")) expect([c, late.get(c)]).toEqual([c, v]);
    for (const [c, v] of late) if (!suggested(early, "2026-12-02").has(c)) expect([c, v]).toEqual([c, 0]);
  });
});

describe("spending is measured the way the budget was built", () => {
  const today = "2026-12-23";
  const base = demoSnapshot(today, `${today}T15:00:00.000Z`);
  const dining = base.transactions.find((t) => t.direction === "out" && t.category === "Dining" && t.date >= "2026-12-01" && !t.calendarEventId)!;
  const big: Snapshot = { ...base, transactions: [...base.transactions, { ...dining, id: "one-big", date: "2026-12-20", amountCents: 90_000 }] };
  const row = (snap: Snapshot) => buildBudget(snap, today).categories.find((c) => c.category === "Dining")!;

  it("one purchase far above the category's range counts at its cap; the rest is a one-off", () => {
    const cap = spendModel(big, "2026-12-01")!.caps.Dining!;
    expect(cap).toBeGreaterThan(0);
    expect(cap).toBeLessThan(90_000);
    // Everything spent is still there in full; the one-off is the part past the cap.
    expect(row(big).spentCents).toBe(row(base).spentCents + 90_000);
    expect(row(big).oneOffCents - row(base).oneOffCents).toBe(90_000 - cap);
  });
  it("the days ahead lose only the capped amount, not the whole purchase", () => {
    const left = (snap: Snapshot) => {
      const m = buildDashboard(snap, today, 30, new Date(`${today}T15:00:00.000Z`));
      return Object.entries(m.budgetDays!.days).filter(([d]) => d <= "2026-12-31").reduce((t, [, v]) => t + v.cents, 0) + m.budgetDays!.reserves.filter((r) => r.month === "2026-12-01").reduce((t, r) => t + r.cents, 0);
    };
    const cap = spendModel(big, "2026-12-01")!.caps.Dining!;
    expect(left(base) - left(big)).toBeLessThanOrEqual(cap);
    expect(left(base) - left(big)).toBeGreaterThan(0);
  });
  it("a budget you set yourself is measured in full", () => {
    const own: Snapshot = { ...big, categorySettings: [...(big.categorySettings ?? []).filter((c) => c.name !== "Dining"), { ...(big.categorySettings ?? []).find((c) => c.name === "Dining"), name: "Dining", monthlyBudgetCents: 40_000 } as NonNullable<Snapshot["categorySettings"]>[number]] };
    expect(row(own).yours).toBe(true);
    expect(row(own).oneOffCents).toBe(0);
  });
});

describe("what the review found", () => {
  const today = "2026-12-23";
  const base = demoSnapshot(today, `${today}T15:00:00.000Z`);
  const sample = base.transactions.find((t) => t.direction === "out" && t.category === "Dining" && !t.calendarEventId)!;

  it("a big gift in a category with no history of its own is still a one-off", () => {
    const gift: Snapshot = { ...base, transactions: [...base.transactions, { ...sample, id: "gift-1", date: "2026-12-20", amountCents: 120_000, category: "Gifts", description: "Jewellery" }] };
    const row = buildBudget(gift, today).categories.find((c) => c.category === "Gifts")!;
    expect(row.spentCents).toBe(120_000);
    expect(row.oneOffCents).toBeGreaterThan(90_000);
    // The month isn't "over" for it, and the days ahead barely move.
    const days = (snap: Snapshot) => buildDashboard(snap, today, 30, new Date(`${today}T15:00:00.000Z`)).budgetDays!;
    expect(days(gift).monthOver).toEqual(days(base).monthOver);
  });
  it("a one-off bought today doesn't zero today", () => {
    const gift: Snapshot = { ...base, transactions: [...base.transactions, { ...sample, id: "gift-2", date: today, amountCents: 120_000, category: "Gifts", description: "Jewellery" }] };
    const at = (snap: Snapshot) => buildDashboard(snap, today, 30, new Date(`${today}T15:00:00.000Z`)).budgetDays!.days[today]!.cents;
    expect(at(base)).toBeGreaterThan(0);
    expect(at(gift)).toBeGreaterThan(0);
  });
  it("a finished plan keeps its money: its charge isn't everyday overspending", () => {
    const ev = { ...base.calendarEvents[0]!, id: "done-plan", title: "Dinner with Sam", date: "2026-12-18", capCents: 15_000, estimateCents: 15_000 };
    const done: Snapshot = { ...base, calendarEvents: [...base.calendarEvents, ev], transactions: [...base.transactions, { ...sample, id: "done-charge", date: "2026-12-18", amountCents: 15_000, calendarEventId: "done-plan" }] };
    const left = (snap: Snapshot) => { const r = buildBudget(snap, today).categories.find((c) => c.category === "Dining")!; return r.budgetCents - r.spentCents; };
    expect(left(done)).toBe(left(base));
  });
});

describe("every screen measures a one-off the same way", () => {
  const today = "2026-12-23";
  const base = demoSnapshot(today, `${today}T15:00:00.000Z`);
  const sample = base.transactions.find((t) => t.direction === "out" && t.category === "Dining" && !t.calendarEventId)!;
  const gift: Snapshot = { ...base, transactions: [...base.transactions, { ...sample, id: "gift-1", date: "2026-12-20", amountCents: 120_000, category: "Gifts", description: "Jewellery" }] };

  it("Budget: the category isn't over; the one-off sits in its own row and the totals still add up", () => {
    const m = budgetMonth(gift, today, today, []);
    // The gift's category has no budget and nothing counted against it (so it isn't over; it may not even show).
    const row = m.everyday.categories.find((c) => c.category === "Gifts");
    const aside = m.everyday.categories.find((c) => c.oneOffRow)!;
    expect(row?.spentCents ?? 0).toBeLessThanOrEqual((row?.budgetCents ?? 0) + 50);
    expect(aside.spentCents).toBeGreaterThanOrEqual(120_000);
    expect(aside.budgetCents).toBe(aside.spentCents);
    // Every dollar spent is still on the page.
    expect(m.everyday.spent).toBe(budgetMonth(base, today, today, []).everyday.spent + 120_000);
  });
  it("Activity: the gift is counted as spent, but not as over usual", () => {
    const one = oneOffsOf(buildBudget(gift, today));
    const a = activityMonth(gift.transactions, today, gift.rules, one);
    const b = activityMonth(base.transactions, today, base.rules, oneOffsOf(buildBudget(base, today)));
    expect(a.spentCents).toBe(b.spentCents + 120_000);
    expect(a.oneOffCents - b.oneOffCents).toBe(one.Gifts);
    expect(Math.abs(a.vsUsualCents - b.vsUsualCents)).toBeLessThan(30_000);
    expect(a.moved.find((x) => x.category === "Gifts")?.nowCents ?? 0).toBeLessThan(30_000);
  });
});

describe("the second review's cases", () => {
  const today = "2026-12-16";
  const now = new Date(`${today}T15:00:00.000Z`);
  const base = demoSnapshot(today, `${today}T15:00:00.000Z`);
  const like = (cat: string) => base.transactions.find((t) => t.direction === "out" && t.status === "posted" && t.category === cat && !t.calendarEventId)!;
  const plus = (extra: Array<Partial<Snapshot["transactions"][number]> & { id: string }>, cat: string): Snapshot => ({ ...base, transactions: [...base.transactions, ...extra.map((x) => ({ ...like(cat), ...x }))] });
  const dayOf = (s: Snapshot, d: string, at = today) => buildDashboard(s, at, 30, new Date(`${at}T15:00:00.000Z`)).budgetDays!.days[d]!.cents;

  it("spending more on a need never raises a later day", () => {
    const d0 = dayOf(base, "2026-12-17");
    for (const cents of [5_000, 10_000, 20_000]) expect(dayOf(plus([{ id: "g", date: "2026-12-10", amountCents: cents }], "Groceries"), "2026-12-17")).toBeLessThanOrEqual(d0);
    expect(dayOf(plus([{ id: "t", date: "2026-12-10", amountCents: 3_000 }], "Transport"), today)).toBeLessThanOrEqual(dayOf(base, today));
  });
  it("a category's kind doesn't flip from one day to the next inside a month", () => {
    const kinds = (at: string) => { const d = buildDashboard(demoSnapshot(today, `${today}T15:00:00.000Z`), at, 30, new Date(`${at}T15:00:00.000Z`)).budgetDays!; return JSON.stringify(Object.entries(Object.fromEntries(Object.values(d.days).flatMap((x) => x.parts.filter((p) => !p.needOnly).map((p) => [p.category, p.kind])))).sort()); };
    expect(kinds("2026-12-16")).toBe(kinds("2026-12-15"));
    expect(kinds("2026-12-17")).toBe(kinds("2026-12-15"));
  });
  it("a gift bought today in a category with no budget doesn't come off today", () => {
    const gift = plus([{ id: "gift", date: today, amountCents: 40_000, category: "Gifts", description: "Jewellery" }], "Dining");
    expect(dayOf(gift, today)).toBe(dayOf(base, today));
    expect(buildDashboard(gift, today, 30, now).spendToday?.cents).toBe(buildDashboard(base, today, 30, now).spendToday?.cents);
  });
  it("a budget you set by hand still sets aside a purchase you marked a one-off", () => {
    const set: Snapshot = { ...plus([{ id: "big", date: "2026-12-10", amountCents: 40_000, oneOff: "Birthday dinner" }], "Dining"), categorySettings: [...(base.categorySettings ?? []), { name: "Dining", monthlyBudgetCents: 80_000 } as NonNullable<Snapshot["categorySettings"]>[number]] };
    const row = buildBudget(set, today).categories.find((c) => c.category === "Dining")!;
    expect(row.yours).toBe(true);
    expect(row.oneOffCents).toBe(40_000);
  });
  it("a one-off that was refunded isn't a one-off any more", () => {
    const card = base.accounts.find((a) => a.kind === "credit_card")!;
    const both = plus([{ id: "buy", date: "2026-12-08", amountCents: 40_000, accountId: card.id }, { id: "back", date: "2026-12-12", amountCents: 40_000, direction: "in", accountId: card.id }], "Dining");
    const a = buildBudget(both, today).categories.find((c) => c.category === "Dining")!;
    const b = buildBudget(base, today).categories.find((c) => c.category === "Dining")!;
    expect(a.spentCents - a.oneOffCents).toBe(b.spentCents - b.oneOffCents);
  });
});

describe("plans and their charges", () => {
  const today = "2026-12-18";
  const base = demoSnapshot(today, `${today}T15:00:00.000Z`);
  const sample = base.transactions.find((t) => t.direction === "out" && t.status === "posted" && t.category === "Dining" && !t.calendarEventId)!;
  const left = (snap: Snapshot, cat = "Dining", plans: Parameters<typeof buildBudget>[2] = []) => { const r = buildBudget(snap, today, plans).categories.find((c) => c.category === cat)!; return r.budgetCents - (r.spentCents - r.oneOffCents); };

  it("a charge you paired with a plan by hand is the plan's money, not everyday spending", () => {
    const ev = { ...base.calendarEvents[0]!, id: "11111111-1111-4111-8111-111111111111", title: "Dinner with Sam", date: "2026-12-16", capCents: 15_000, estimateCents: 15_000 };
    const charge = { ...sample, id: "22222222-2222-4222-8222-222222222222", date: "2026-12-16", amountCents: 15_000 };
    const corrections = [...base.corrections, { id: "c", kind: "preference" as const, matchKey: `plan_check:${ev.id}`, value: { ok: true, txnId: charge.id }, updatedAt: "" }];
    const txns = planLinks([...base.transactions, charge], corrections);
    expect(txns.find((t) => t.id === charge.id)?.calendarEventId).toBe(ev.id);
    expect(left({ ...base, calendarEvents: [...base.calendarEvents, ev], corrections, transactions: txns })).toBe(left(base));
  });
  it("a plan you already paid for isn't counted twice", () => {
    const plan = { id: "33333333-3333-4333-8333-333333333333", title: "Concert", date: "2026-12-24", cents: 8_000, category: "Entertainment" };
    const paid: Snapshot = { ...base, transactions: [...base.transactions, { ...sample, id: "tix", date: "2026-12-17", amountCents: 20_000, category: "Entertainment", description: "Tickets", calendarEventId: plan.id }] };
    expect(left(paid, "Entertainment", [plan])).toBe(left(base, "Entertainment"));
    const row = budgetMonth(paid, today, today, [plan]).everyday.categories.find((c) => c.category === "Entertainment")!;
    expect(row.planned.some((p) => p.key === `p-${plan.id}`)).toBe(false);
  });
  it("five weekly shops in a month aren't over budget on the 1st", () => {
    const first = "2027-01-01";
    const snap = demoSnapshot(first, `${first}T15:00:00.000Z`);
    for (const c of budgetMonth(snap, first, first, []).everyday.categories) {
      expect(c.spentCents + c.planned.reduce((t, p) => t + p.cents, 0), c.category).toBeLessThanOrEqual(c.budgetCents + 50);
    }
  });
});

describe("a repeating bill in an everyday category", () => {
  const today = "2026-12-31";
  const months = ["2026-09", "2026-10", "2026-11", "2026-12"];
  const gym = months.flatMap((m, k) => ["03", "17"].map((d, j) => ({
    id: `gym-${k}-${j}`, accountId: "card", date: `${m}-${d}`, description: "City Fitness", amountCents: 10_609,
    direction: "out" as const, status: "posted" as const, category: "Health & Wellness",
  })));
  const base = {
    ...demo,
    accounts: [...demo.accounts, { ...demo.accounts[0]!, id: "card", name: "Card", balanceSource: "bank" as const }],
    transactions: gym,
    rules: [{ id: "r-gym", accountId: "card", name: "City Fitness", amountCents: 10_609, kind: "bill" as const, schedule: { frequency: "biweekly" as const, startDate: "2026-09-03" }, category: "Health & Wellness", active: true }],
    calendarEvents: [], overrides: [], categorySettings: [],
  } as unknown as typeof demo;

  it("counts the gym once, with bills", () => {
    const bm = budgetMonth(base, today, "2026-12-01");
    expect(bm.bills.lines.find((l) => l.label === "City Fitness")?.cents).toBe(21_218);
    expect(bm.everyday.categories.find((c) => c.category === "Health & Wellness")).toBeUndefined();
    expect(bm.plannedCents).toBe(bm.bills.cents + bm.save.cents + bm.everyday.cents);
  });

  it("a purchase at the gym that isn't the membership is everyday: the two add up to everything spent", () => {
    const pass = { ...gym[0]!, id: "pass", date: "2026-12-20", description: "City Fitness", amountCents: 4_000 };
    const bm = budgetMonth({ ...base, transactions: [...gym, pass] } as typeof demo, today, "2026-12-01");
    expect(bm.everyday.categories.find((c) => c.category === "Health & Wellness")?.spentCents).toBe(4_000);
    expect(bm.bills.done + bm.everyday.spent).toBe(21_218 + 4_000);
  });

  it("keeps other purchases in the category as everyday, without the gym", () => {
    const other = months.flatMap((m, k) => ["05", "12", "19"].map((d, j) => ({
      id: `rx-${k}-${j}`, accountId: "card", date: `${m}-${d}`, description: `Pharmacy ${j}`, amountCents: 2_000,
      direction: "out" as const, status: "posted" as const, category: "Health & Wellness",
    })));
    const mixed = { ...base, transactions: [...gym, ...other] } as typeof demo;
    const row = budgetMonth(mixed, today, "2026-12-01").everyday.categories.find((c) => c.category === "Health & Wellness")!;
    expect(row.spentCents).toBe(6_000);
    expect(row.fixed).toEqual({ label: "City Fitness", cents: 21_218 });
    // The pop-up's history is everyday only: the gym isn't in it.
    const dec = spendingReport(everydayOnly(mixed), today, 2).at(-1)!;
    expect(dec.categories["Health & Wellness"]).toBe(6_000);
    expect(row.budgetCents).toBeLessThan(10_000);
  });
});
