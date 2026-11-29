import { describe, expect, it } from "vitest";
import { demoSnapshot } from "../data/demo";
import { toEngineInput } from "../data/snapshot";
import { checkAffordability } from "./afford";
import { addDays } from "../dates";

/**
 * What if's "wait until the statement closes" relies on the check knowing which statement a card
 * purchase lands on: bought on or before the close, it's on that bill; the day after, the next one.
 */
describe("a card purchase and its statement", () => {
  const today = "2026-11-28";
  const s = demoSnapshot(today, `${today}T12:00:00Z`);
  const card = s.accounts.find((a) => a.kind === "credit_card")!;
  const ctx = { input: toEngineInput(s, today), events: [], calendarIncomplete: false, nextPayday: null };

  it("bought before the close: lands on that statement", () => {
    const c = checkAffordability(ctx, { amountCents: 50_000, date: "2026-12-18", paymentAccountId: card.id });
    expect(c.card?.closes).toBe("2026-12-20");
    expect(c.card!.due > c.card!.closes).toBe(true);
  });

  it("bought the day after the close: lands on the next bill, about a month later", () => {
    const before = checkAffordability(ctx, { amountCents: 50_000, date: "2026-12-18", paymentAccountId: card.id });
    const after = checkAffordability(ctx, { amountCents: 50_000, date: addDays(before.card!.closes, 1), paymentAccountId: card.id });
    expect(after.card!.closes > before.card!.closes).toBe(true);
    expect(after.card!.due > before.card!.due).toBe(true);
    expect(after.cash.date > before.cash.date).toBe(true);
  });
});
