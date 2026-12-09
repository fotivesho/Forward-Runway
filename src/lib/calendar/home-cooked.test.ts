import { describe, expect, it } from "vitest";
import { estimateEventCost, homeCooked } from "./estimate";

describe("home-cooked plans", () => {
  it("spots cooking at home", () => {
    expect(homeCooked("Dinner for two: chicken, broccoli & rice")).toBe(true);
    expect(homeCooked("Chicken fried rice: Foti dinner + Jordyn portion")).toBe(true);
    expect(homeCooked("Cook dinner")).toBe(true);
    expect(homeCooked("Meal prep Sunday")).toBe(true);
  });
  it("leaves eating out alone", () => {
    expect(homeCooked("Casa Mono dinner")).toBe(false);
    expect(homeCooked("Dinner at Carbone")).toBe(false);
    expect(homeCooked("Steak dinner at Keens")).toBe(false);
    expect(homeCooked("Sushi delivery")).toBe(false);
    expect(homeCooked("Jordyn Italiano")).toBe(false);
  });
  it("costs nothing extra, over a smart guess but not over your own number", () => {
    const t = "Dinner for two: chicken, broccoli & rice";
    expect(estimateEventCost(t, [{ matchKey: "dinner two chicken broccoli rice", estimateCents: 1000, ai: true }]).cents).toBe(0);
    expect(estimateEventCost(t, [{ matchKey: "dinner two chicken broccoli rice", estimateCents: 2500 }]).cents).toBe(2500);
  });
});
