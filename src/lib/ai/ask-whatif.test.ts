import { describe, expect, test } from "vitest";
import { demoSnapshot } from "../data/demo";
import { askWhatIf } from "./ask-whatif";

const today = "2026-12-23";
const now = new Date(`${today}T15:00:00.000Z`);
const s = demoSnapshot(today, now.toISOString());
const ask = (q: string) => askWhatIf(s, today, q, now);

describe("Ask runs a real what-if", () => {
  test("ordinary questions aren't what-ifs", () => {
    expect(ask("How much cash do I have?")).toBeNull();
    expect(ask("Why is today's limit this number?")).toBeNull();
  });
  test("an amount on a day: the lines differ by exactly that amount from the day the cash leaves", () => {
    const r = ask("Can I afford a $600 couch on Friday?")!;
    expect(r.kind).toBe("spend");
    const i = r.chart.dates.indexOf(r.chart.mark);
    expect(r.chart.now[i]! - r.chart.then[i]!).toBe(60_000);
    if (i > 0) expect(r.chart.now[i - 1]).toBe(r.chart.then[i - 1]);
    expect(r.answer).toMatch(/\$/);
  });
  test("one of your plans, by name: its own check, and the line with it is the forecast you already see", () => {
    const r = ask("Can I afford dinner with Sam?")!;
    expect(r.title).toMatch(/Dinner with Sam/);
    const i = r.chart.dates.indexOf(r.chart.mark);
    expect(r.chart.now[i]! - r.chart.then[i]!).toBe(7_000);
    expect(r.answer).toMatch(/already planned/);
  });
  test("skipping a plan frees its money from then on", () => {
    const r = ask("What if I skip the concert?")!;
    expect(r.kind).toBe("skip");
    const last = r.chart.dates.length - 1;
    expect(r.chart.then[last]!).toBeGreaterThan(r.chart.now[last]!);
    expect(r.chart.then[0]).toBe(r.chart.now[0]);
  });
  test("a late paycheck: lower until it lands, the same after", () => {
    const r = ask("What if my paycheck is a week late?")!;
    expect(r.kind).toBe("late");
    const i = r.chart.dates.indexOf(r.chart.mark);
    expect(r.chart.then[i]!).toBeLessThan(r.chart.now[i]!);
    // Once it lands the lines meet again (give or take what the later limits moved).
    expect(Math.abs(r.chart.then[i + 7]! - r.chart.now[i + 7]!)).toBeLessThan(10_000);
  });
  test("no amount and no plan: priced like a new plan", () => {
    const r = ask("Can I afford a concert on Saturday?")!;
    expect(r.answer).toMatch(/Priced at about \$80/);
  });
});
