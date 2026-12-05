import { describe, expect, it } from "vitest";
import type { EventView } from "../view/dashboard";
import { namesSomething, plansToPrice } from "./plans";

const today = "2026-12-05";
const v = (title: string, estimate: Partial<EventView["estimate"]>, event: Partial<EventView["event"]> = {}): EventView =>
  ({
    event: { id: title, title, date: "2026-12-10", capCents: null, estimateConfirmed: false, ...event },
    estimate: { cents: 6_000, source: "your_history", category: "Dining", basis: "Your average dining spend", needsInput: false, ...estimate },
    plannedCents: 6_000, duplicate: null, advice: null, check: null, sourceName: "Calendar",
  }) as unknown as EventView;

describe("plans smart help can price", () => {
  it("prices places you named and plans with no estimate, nothing you priced or know", () => {
    const list = plansToPrice([
      v("Dinner at Grand Vin for 2", {}),
      v("Grand Vin for 2", {}),
      v("Knicks game", { source: "typical" }),
      v("Mystery thing", { source: "unknown", needsInput: true, cents: 0 }),
      v("Dinner", {}),
      v("Lunch at Lucia's", { fromPlace: true }),
      v("Dinner at Carbone", {}, { capCents: 20_000 }),
      v("Drinks at Bar Goto", { source: "your_correction" }),
      v("Brunch at Buvette", {}, { date: "2026-11-30" }),
    ], today);
    expect(list.map((x) => x.event.title)).toEqual(["Dinner at Grand Vin for 2", "Grand Vin for 2", "Knicks game", "Mystery thing"]);
    expect(plansToPrice([v("Knicks game", { source: "typical" })], today, new Set(["knicks game"]))).toEqual([]);
  });

  it("tells a named thing from a kind of plan", () => {
    expect(namesSomething("Grand Vin for 2")).toBe(true);
    expect(namesSomething("Knicks game")).toBe(true);
    expect(namesSomething("Dinner with friends")).toBe(false);
    expect(namesSomething("Birthday party")).toBe(false);
  });
});
