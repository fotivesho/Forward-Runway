import { describe, expect, it } from "vitest";
import { demoSnapshot } from "../data/demo";
import { exploreData } from "./explore";
import { estimatePlan, readTitle } from "./estimate";

const today = "2026-11-26";
const x = exploreData(demoSnapshot(today, `${today}T15:00:00Z`), today);

describe("smart estimates", () => {
  it("reads people, kind and place from a title", () => {
    expect(readTitle("Dinner with Sam at Lucia's")).toMatchObject({ category: "Dining", people: 2, place: "lucia s" });
    expect(readTitle("Brunch with Sam and Priya")).toMatchObject({ category: "Dining", people: 3 });
    expect(readTitle("Concert tickets for 4")).toMatchObject({ category: "Entertainment", people: 4 });
    expect(readTitle("Weekend away with friends")).toMatchObject({ category: "Travel", people: 4, nights: 2 });
    expect(readTitle("Haircut", null).category).toBe("Personal care");
  });

  it("uses your history, scales by people, and says why", () => {
    const one = estimatePlan({ category: "Dining", people: 1 }, x);
    const two = estimatePlan({ category: "Dining", people: 2 }, x);
    expect(one.confidence).toBe("high");
    expect(two.cents).toBeGreaterThan(one.cents * 1.6);
    expect(two.reasons.join(" ")).toMatch(/2 people/);
    expect(two.low).toBeLessThanOrEqual(two.cents);
    expect(two.high).toBeGreaterThanOrEqual(two.cents);
  });

  it("starts from typical amounts with no history, tax and tip included for dining out", () => {
    const e = estimatePlan({ category: "Dining", people: 2 }, null);
    expect(e.confidence).toBe("starter");
    expect(e.reasons.join(" ")).toMatch(/Tax and tip included/);
    expect(estimatePlan({ category: "Car", people: 3 }, null).people).toBe(3);
    expect(estimatePlan({ category: "Car", people: 3 }, null).cents).toBe(estimatePlan({ category: "Car", people: 1 }, null).cents);
  });
});

describe("plan titles from a real calendar", () => {
  // Lunches, takeout and coffees sit next to dinners in Dining; a dinner shouldn't average them in.
  const txns = [
    ...[9, 11, 12, 13, 14, 15, 16, 18].map((c, i) => ({ d: `2026-11-${String(i + 1).padStart(2, "0")}`, c: c * 100, cat: "Dining", desc: "Lunch spot" })),
    ...[55, 70, 85, 95, 120].map((c, i) => ({ d: `2026-10-${String(i + 1).padStart(2, "0")}`, c: c * 100, cat: "Dining", desc: "Restaurant" })),
    ...[5, 6, 7].map((c, i) => ({ d: `2026-09-${String(i + 1).padStart(2, "0")}`, c: c * 100, cat: "Coffee", desc: "Cafe" })),
    ...[40, 900, 1500].map((c, i) => ({ d: `2026-08-${String(i + 1).padStart(2, "0")}`, c: c * 100, cat: "Other", desc: "Misc" })),
  ];
  const x = { today: "2026-12-02", txns } as unknown as Parameters<typeof estimatePlan>[1];
  const est = (title: string, cat: string | null = null) => estimatePlan(readTitle(title, cat), x);

  it("a dinner is estimated from dinners, not lunches", () => {
    const e = est("Casa Mono dinner 🍷");
    expect(e.cents).toBeGreaterThanOrEqual(5_000);
    expect(e.high / e.low).toBeLessThanOrEqual(3.1);
  });

  it("coffee is coffee, even when the calendar guessed Dining", () => {
    const e = est("Coffee with Bobby", "Dining");
    expect(readTitle("Coffee with Bobby", "Dining").category).toBe("Coffee");
    expect(e.cents).toBeLessThanOrEqual(2_000);
  });

  it("restaurant and wine-bar names read as dining, with the party size", () => {
    expect(readTitle("🍷 Grand Vin (confirmed, 2)").meal).toBe("drinks");
    expect(readTitle("🍷 Grand Vin (confirmed, 2)").people).toBe(2);
    expect(readTitle("Jordyn Italiano").category).toBe("Dining");
    expect(readTitle("Dessert Night 🎄 The Waiting Room (confirmed)").meal).toBe("dessert");
    expect(readTitle("Hang w Sam and Brian and little miss t").people).toBe(4);
  });

  it("a title with no clue isn't guessed from a catch-all bucket", () => {
    expect(readTitle("Pottery workshop").known).toBe(false);
  });
});
