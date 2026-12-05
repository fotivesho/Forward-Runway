import { describe, expect, it } from "vitest";
import type { Noticed } from "../view/noticed";
import { amountsIn, applySmartInsights, insightFacts } from "./insights";

const n = (id: string, title: string, detail: string): Noticed => ({ id, kind: "hot", icon: "spend", tone: "warn", title, stat: "+$2,704/mo", detail, impactCents: 1, actions: [] });
const items = [
  n("hot-travel", "Travel & Vacation has run high for 3 months", "$3,089 in September, $3,687 in October and $2,673 in November. Before that it was about $446 a month."),
  n("big-amazon", "Big one: Amazon", "$1,065 at Amazon on Nov 30."),
  n("groceries", "Groceries down last month", "−$249 against usual."),
];
const source = insightFacts(items, [{ label: "Italy trip", from: "2026-11-01", to: "2026-11-20", cents: 267_319 }], []);

describe("smart insights", () => {
  it("reads amounts the way people write them", () => {
    expect(amountsIn("$1,065.18 and +152% and $1.7k")).toEqual(["$1065", "$1700", "152%"]);
  });

  it("uses smart help's order and words, drops what it hides, keeps the rest", () => {
    const out = applySmartInsights(items, {
      items: [
        { id: "groceries", title: "Groceries came in under usual", detail: "You spent $249 less on groceries than usual in November." },
        { id: "big-amazon", title: "One big Amazon order", detail: "The $1,065 order on Nov 30 was a one-time buy." },
      ],
      drop: ["hot-travel"],
    }, source);
    expect(out.map((x) => x.id)).toEqual(["groceries", "big-amazon"]);
    expect(out[0]!.title).toBe("Groceries came in under usual");
  });

  it("keeps the engine's words when an amount doesn't check out", () => {
    const out = applySmartInsights(items, { items: [{ id: "big-amazon", title: "Amazon", detail: "That order was $1,200." }], drop: [] }, source);
    expect(out[0]!.detail).toBe("$1,065 at Amazon on Nov 30.");
    expect(out).toHaveLength(3);
  });
});
