import { describe, expect, it } from "vitest";
import { demoSnapshot } from "../data/demo";
import { accuracy, biasByCategory, planResults, likeLastTime } from "./actuals";

const today = "2026-11-26";
const s = demoSnapshot(today, `${today}T15:00:00Z`);

describe("how plans went", () => {
  it("matches finished plans to real charges and learns the error", () => {
    const r = planResults(s, today);
    const osteria = r.find((x) => x.title.includes("Osteria"))!;
    expect(osteria.actual?.description).toBe("Osteria Nove");
    expect(osteria.diffCents).toBe(620);
    expect(r.find((x) => x.title === "Haircut")!.diffCents).toBe(0);
    const dining = accuracy(r).find((a) => a.category === "Dining")!;
    expect(dining.plans).toBe(4);
    // Two plans with Sam, one well over: the next Sam plan says what they really came to.
    const like = likeLastTime(planResults(s, today, 180), "Dinner with Sam", null, 7_000);
    expect(like).toMatchObject({ word: "sam", count: 2, avgActualCents: 8_420, suggestCents: 8_500 });
    expect(dining.bias).toBeGreaterThan(1.05);
    expect(biasByCategory(s, today).Dining).toBeGreaterThan(1.05);
  });

  it("a plan priced automatically still counts: its title's plain estimate stands in for the amount", () => {
    const osteria = s.calendarEvents.find((e) => e.title.includes("Osteria") && e.date < today)!;
    const auto = { ...s, calendarEvents: s.calendarEvents.map((e) => (e.id === osteria.id ? { ...e, capCents: null, estimateCents: null } : e)) };
    const r = planResults(auto, today).find((x) => x.eventId === osteria.id)!;
    expect(r.plannedCents).toBeGreaterThan(0);
    expect(r.actual?.description).toBe("Osteria Nove");
  });
});
