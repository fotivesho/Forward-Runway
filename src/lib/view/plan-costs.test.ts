import { describe, expect, it } from "vitest";
import { demoSnapshot } from "../data/demo";
import { toEngineInput } from "../data/snapshot";
import { buildDashboard } from "./dashboard";

describe("plan costs", () => {
  const today = "2026-12-24";
  const s = demoSnapshot(today, `${today}T15:00:00.000Z`);

  it("every plan Today shows with a cost is in the numbers behind Can I afford it", () => {
    const plans = toEngineInput(s, today).plans ?? [];
    const shown = buildDashboard(s, today, 90).planned.filter((p) => !p.duplicateOf && p.decision !== "skip" && p.decision !== "postpone" && (p.userCapCents ?? p.estimateCents) > 0);
    expect(shown.length).toBeGreaterThan(1);
    for (const p of shown) expect(plans.find((x) => x.id === p.id)?.cents, p.title).toBe(p.userCapCents ?? p.estimateCents);
  });
});
