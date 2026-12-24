import { describe, expect, it } from "vitest";
import { demoSnapshot } from "../data/demo";
import { billAtBudgets, cardPill, cardRoom, nudges, type CardGuard } from "./card-room";
import { buildDashboard } from "./dashboard";

describe("room for a card bill", () => {
  it("adds up: every line sums to the room", () => {
    const today = "2026-11-27";
    const s = demoSnapshot(today, `${today}T12:00:00Z`);
    const card = s.accounts.find((a) => a.kind === "credit_card")!;
    const rooms = cardRoom(s, today, card.id);
    expect(rooms.length).toBeGreaterThan(0);
    for (const r of rooms) {
      expect(r.lines.reduce((t, l) => t + l.cents, 0)).toBe(r.maxCents);
      expect(r.billCents).toBeGreaterThan(0);
    }
  });
});

describe("the card bill, as a pill", () => {
  const g = (over: Partial<CardGuard> = {}): CardGuard => ({
    due: "2027-01-12", closes: "2026-12-30", onCardCents: 90_000, comingCents: 60_000, billCents: 150_000, maxCents: 180_000, gapCents: 30_000, daysLeft: 8, perDayCents: 3_750,
    billLines: [{ label: "On the card now", cents: 90_000 }, { label: "Card bills", cents: 10_000 }, { label: "Plans", cents: 10_000 }, { label: "Everyday", cents: 40_000 }],
    maxLines: [], savingsInCents: 0, ...over,
  });
  const days = (cents: number) => Object.fromEntries(["2026-12-23", "2026-12-24", "2026-12-25", "2026-12-26", "2026-12-27", "2026-12-28", "2026-12-29", "2026-12-30"].map((d) => [d, { cents }]));
  const usual = Object.fromEntries(Object.keys(days(0)).map((d) => [d, 5_000]));

  it("nothing when the bill fits, at your usual pace and at your budgets", () => {
    expect(billAtBudgets(g(), "2026-12-23", days(5_000), usual)).toBe(150_000);
    expect(cardPill("Visa", g(), 150_000)).toBeNull();
    expect(cardPill("Visa", g(), null)).toBeNull();
  });
  it("red when the bill is past what cash can pay: a transfer is coming, with the guardrail's own per-day number", () => {
    const over = g({ billCents: 200_000, gapCents: -20_000, perDayCents: 2_500 });
    const pill = cardPill("Visa", over, null)!;
    expect(pill.tone).toBe("red");
    expect(pill.label).toBe("Card bill over · expect a transfer");
    expect(pill.details).toEqual(["Visa bill about $2,000, due 1/12", "Cash can pay $1,800", "$200 more than cash can pay", "Or about $25 less a day until 12/30"]);
  });
  it("never prints impossible numbers: no negative 'can pay', no 'less a day' beyond what everyday spending gives", () => {
    // Short by more than the whole bill: cash itself runs short, said plainly.
    const deep = cardPill("Visa", g({ billCents: 176_100, maxCents: -138_400, gapCents: -314_500, perDayCents: 5_300 }), null)!;
    expect(deep.details).toEqual(["Visa bill about $1,761, due 1/12", "Cash can't cover it", "Cash runs about $1,384 short around then even without this bill"]);
    // Short by more than the everyday spending left on the bill: no per-day advice.
    const big = cardPill("Visa", g({ billCents: 200_000, gapCents: -150_000, maxCents: 50_000, perDayCents: 18_750 }), null)!;
    expect(big.details).toEqual(["Visa bill about $2,000, due 1/12", "Cash can pay $500", "$1,500 more than cash can pay"]);
  });
  it("yellow when it only fits at your usual pace: spending your budgets in full would pass it", () => {
    // Budgets give twice the usual on the days left: the everyday $400 becomes $800.
    const at = billAtBudgets(g(), "2026-12-23", days(10_000), usual)!;
    expect(at).toBe(190_000);
    const pill = cardPill("Visa", g(), at)!;
    expect(pill.tone).toBe("yellow");
    expect(pill.label).toBe("Budgets run past your card bill");
    expect(pill.details[0]).toBe("Spend your budgets in full and the Visa bill is about $1,900, due 1/12");
  });
  it("the demo household's nudges are the same on Plan and Budget (one function)", () => {
    const today = "2026-12-23";
    const snap = demoSnapshot(today, `${today}T15:00:00.000Z`);
    const m = buildDashboard(snap, today, 30, new Date(`${today}T15:00:00.000Z`));
    const pills = nudges(snap, today, m.budgetDays, m.usualByDay);
    for (const p of pills) expect(["red", "yellow"]).toContain(p.tone);
    expect(new Set(pills.map((p) => p.label)).size).toBe(pills.length);
  });
});
