import { cardRoomFor } from "../engine";
import { describe, expect, it } from "vitest";
import { addDays, formatShort } from "../dates";
import { buildLanding } from "./landing";

describe("landing page data", () => {
  it("every number adds up, on any day of the year", () => {
    for (let i = 0; i < 365; i += 5) {
      const today = addDays("2026-01-01", i);
      const d = buildLanding(today, `${today}T15:00:00Z`);
      // The running balance in "what your bank isn't telling you" reconciles exactly.
      let running = d.spokenFor.startCents;
      for (const s of d.spokenFor.steps) {
        running += s.amountCents;
        expect(s.balanceAfterCents).toBe(running);
      }
      expect(d.hero.points).toHaveLength(30);
      expect(d.hero.safeTodayCents).toBeGreaterThanOrEqual(0);
      expect(d.hero.lowest.cents).toBe(Math.min(...d.hero.points.map((p) => p.cents)));
      expect(d.weekCaps.length).toBeGreaterThan(0);
      // Duplicates are counted once and never shown as their own plan.
      expect(d.events.some((e) => e.recommendation === "duplicate")).toBe(false);
    }
  }, 30_000);

  it("uses only the fictional demo data", () => {
    const d = buildLanding("2026-05-05", "2026-05-05T15:00:00Z");
    expect(d.snapshot.profile.displayName).toMatch(/demo/i);
    expect(d.snapshot.calendarSources.every((c) => c.urlHint === "calendar.example.com")).toBe(true);
  });
});

import { checkAffordability } from "../engine/afford";
import { toEngineInput } from "../data/snapshot";

describe("can I afford it: pay-period free money", () => {
  const today = "2026-11-25";
  const d = buildLanding(today, `${today}T15:00:00Z`);
  const ctx = { input: toEngineInput(d.snapshot, today), events: d.afford.events, calendarIncomplete: d.afford.calendarIncomplete, nextPayday: d.hero.nextPayday };
  const visa = d.snapshot.accounts.find((a) => a.kind === "credit_card")!.id;
  const check = (amountCents: number, date: string, card = false, reservedCents = 0) =>
    checkAffordability(ctx, { amountCents, date, paymentAccountId: card ? visa : null, reservedCents });

  it("a purchase that fits its pay period's free money is a plain yes, and the numbers add up", () => {
    const r = check(10_000, "2026-11-29");
    expect(r.verdict).toBe("yes");
    expect(r.room.start <= "2026-11-29" && r.room.end >= "2026-11-29").toBe(true);
    expect(r.room.after).toBe(r.room.before - 10_000);
    expect(r.room.shortfall).toBe(0);
  });

  it("only calls it a yes when it fits, or costs at most a little everyday money later", () => {
    for (const cents of [5_000, 18_000, 65_000, 120_000, 240_000]) {
      for (const date of ["2026-11-25", "2026-11-28", "2026-11-29"]) {
        const r = check(cents, date);
        if (r.verdict === "yes") expect(r.room.shortfall === 0 || /a day less until/.test(r.action.detail)).toBe(true);
        // Not a yes: short of money, under the minimum, or leaving less than half your usual everyday spending.
        else expect(r.room.shortfall + Math.max(0, ctx.input.settings.cashFloorCents - r.lowest.after.cents) + (r.room.usualAhead != null && r.room.after * 2 < r.room.usualAhead ? 1 : 0)).toBeGreaterThan(0);
        if (r.verdict === "yes" && !r.room.cushion && r.room.usualAhead != null && r.headline !== "Yes, it's already planned.") expect(r.room.after * 2).toBeGreaterThanOrEqual(r.room.usualAhead);
      }
    }
  });

  it("a savings move covers the shortfall to the dollar (with $100 of room), and never uses the wedding fund", () => {
    const r = check(170_000, "2026-11-25");
    const move = [r.action, ...r.alternatives].find((a) => a.kind === "move")!;
    expect(move).toBeTruthy();
    expect(move.title).not.toMatch(/Wedding/);
    const moved = Number(move.title.match(/\$([\d,]+(?:\.\d\d)?)/)![1]!.replace(/,/g, "")) * 100;
    expect(moved % 100).toBe(0);
    if (r.room.cushion) {
      // The cushion already in checking covers the rest: savings keeps your minimum plus $100 of room, to the dollar.
      expect(moved + r.room.cushion).toBeGreaterThanOrEqual(r.room.shortfall);
      const low = r.lowestUsual!.after.cents;
      expect(low + moved).toBeGreaterThanOrEqual(r.floorCents + 10_000);
      expect(low + moved - 100).toBeLessThan(r.floorCents + 10_000);
    } else {
      expect(moved).toBeGreaterThanOrEqual(r.room.shortfall);
      // The shortfall to the dollar, plus what keeps half your usual everyday spending until payday.
      expect(moved - r.room.shortfall - (r.room.keep ?? 0)).toBeLessThan(100);
      expect(moved - (r.room.keep ?? 0)).toBe(Math.ceil(r.room.shortfall / 100) * 100);
    }
  });

  it("by card: cash leaves on the due date, measured against that pay period, with the payment shown", () => {
    const r = check(90_000, "2026-11-25", true);
    expect(r.cash.viaCard).toBeTruthy();
    expect(r.card).not.toBeNull();
    expect(r.cash.date).toBe(r.card!.due);
    expect(r.room.start <= r.card!.due && r.room.end >= r.card!.due).toBe(true);
    expect(r.card!.withCents).toBe(r.card!.usualCents + 90_000);
    expect(r.card!.usualCents).toBeGreaterThanOrEqual(r.card!.typicalCents);
    for (const a of [r.action, ...r.alternatives].filter((x) => x.kind === "move")) expect(a.title).toContain(formatShort(r.card!.due));
  });

  it("a plan already on the calendar isn't counted twice", () => {
    const planned = check(6_000, "2026-11-30", false, 6_000);
    expect(planned.verdict).toBe("yes");
    expect(planned.room.after).toBe(planned.room.before);
    expect(planned.action.detail).toMatch(/already set aside/);
    // Over its cap: only the extra is tested.
    expect(check(9_000, "2026-11-30", false, 6_000).room.after).toBe(check(3_000, "2026-11-30").room.after);
  });

  it("every 'cut it to' and 'skip a plan' suggestion really makes room", () => {
    for (const [cents, date] of [[65_000, "2026-11-29"], [120_000, "2026-11-28"], [240_000, "2026-11-29"]] as const) {
      const r = check(cents, date);
      for (const a of [r.action, ...r.alternatives]) {
        if (a.kind === "cheaper") {
          const amount = Math.round(Number(a.title.replace(/[^0-9.]/g, "")) * 100);
          expect(check(amount, date).verdict).toBe("yes");
        }
        if (a.kind === "skip_plan") {
          const amount = (text: string) => Number(text.match(/\$([\d,]+(?:\.\d\d)?)/)![1]!.replace(/,/g, "")) * 100;
          const freed = amount(a.detail);
          // "Skip X and move $Y": the skipped plan plus the smaller savings move cover it together.
          const moved = / and move \$/.test(a.title) ? amount(a.title.slice(a.title.indexOf(" and move "))) : 0;
          expect(freed + moved).toBeGreaterThanOrEqual(r.room.shortfall);
        }
      }
    }
  });

  it("flags a card statement that falls beyond the 90-day window", () => {
    expect(check(50_000, addDays(today, 80), true).cash.beyondHorizon).toBe(true);
  });

  it("a purchase far too big is 'not yet', still offering the most that fits", () => {
    const r = check(1_000_000, "2026-11-28");
    expect(r.verdict).toBe("not_yet");
    expect([r.action, ...r.alternatives].some((a) => a.kind === "cheaper")).toBe(true);
  });
});

describe("card statement cap", () => {
  const today = "2026-11-25";
  const d = buildLanding(today, `${today}T15:00:00Z`);
  const ctx = { input: toEngineInput(d.snapshot, today), events: d.afford.events, calendarIncomplete: d.afford.calendarIncomplete, nextPayday: d.hero.nextPayday };
  const visa = d.snapshot.accounts.find((a) => a.kind === "credit_card")!.id;

  it("max is the same number Accounts and Forecast show for that bill", () => {
    const r = checkAffordability(ctx, { amountCents: 100, date: "2026-11-29", paymentAccountId: visa });
    const same = cardRoomFor(ctx.input, visa).find((x) => x.due === r.card!.due)!;
    expect(r.card!.capCents).toBe(same.maxCents);
    // The verdict follows max: under it fits as is; over it, the overage is what's short.
    expect(r.verdict === "yes").toBe(r.card!.withCents <= r.card!.capCents);
  });

  it("going over max is short by exactly the overage", () => {
    const big = checkAffordability(ctx, { amountCents: 280_000, date: "2026-11-29", paymentAccountId: visa });
    expect(big.card!.withCents - big.card!.capCents).toBe(big.room.shortfall);
    expect(big.verdict).not.toBe("yes");
  });
});

describe("skip a plan and save up", () => {
  const today = "2026-11-25";
  const d = buildLanding(today, `${today}T15:00:00Z`);
  const ctx = { input: toEngineInput(d.snapshot, today), events: d.afford.events, calendarIncomplete: d.afford.calendarIncomplete, nextPayday: d.hero.nextPayday };
  const visa = d.snapshot.accounts.find((a) => a.kind === "credit_card")!.id;

  it("never offers skipping a plan plus a bigger move than savings alone", () => {
    // $2,800 on the card: savings alone needs $1,660, so "skip the getaway and move $1,829" isn't offered.
    const r = checkAffordability(ctx, { amountCents: 280_000, date: "2026-11-28", paymentAccountId: visa });
    const all = [r.action, ...r.alternatives];
    const move = all.find((a) => a.kind === "move");
    const moved = (a: (typeof all)[number]) => (a.apply?.moves ?? []).reduce((t, m) => t + m.cents, 0);
    expect(move).toBeTruthy();
    for (const a of all.filter((x) => x.kind === "skip_plan" && moved(x) > 0)) expect(moved(a)).toBeLessThan(moved(move!));
  });

  it("offers to save up when even savings can't cover it, at a pace that fits", () => {
    const r = checkAffordability(ctx, { amountCents: 1_500_000, date: "2026-11-28" });
    expect(r.verdict).toBe("not_yet");
    expect(r.action.kind).toBe("goal");
    expect(r.headline).toBe("Not yet.");
    expect(r.action.detail).toMatch(/have it by [A-Z][a-z]+ \d{4}/);
  });

  it("never offers saving up when savings could cover it today", () => {
    const r = checkAffordability(ctx, { amountCents: 90_000, date: "2026-11-25" });
    expect([r.action, ...r.alternatives].some((a) => a.kind === "goal")).toBe(false);
  });
});

describe("plan options can be done in one tap", () => {
  it("each option carries what it changes", async () => {
    const { buildDashboard } = await import("./dashboard");
    const { demoSnapshot } = await import("../data/demo");
    const t = "2026-11-25";
    const m = buildDashboard(demoSnapshot(t, `${t}T15:00:00Z`), t, 30, new Date(`${t}T15:00:00Z`));
    const mia = m.allEvents.find((v) => v.event.title.startsWith("Flights"))!;
    // The cushion already in checking can cover it; when it can't, the move carries the amount and date.
    expect(["yes", "yes_with_plan"]).toContain(mia.check!.verdict);
    const opts = [mia.check!.action, ...mia.check!.alternatives];
    const move = opts.find((o) => o.kind === "move");
    if (mia.check!.verdict === "yes_with_plan") {
      expect(move!.apply!.moves!.reduce((a, x) => a + x.cents, 0)).toBeGreaterThanOrEqual(mia.check!.room.shortfall);
      expect(move!.apply!.date).toBe(mia.event.date);
    }
    const skip = opts.find((o) => o.kind === "skip_plan");
    if (skip) expect(skip.apply!.skipEventIds!.length).toBeGreaterThan(0);
    // Never moves money out of the protected wedding fund.
    const wedding = "00000000-0000-4000-8000-000000000003";
    for (const o of opts) expect((o.apply?.moves ?? []).some((x) => x.fromAccountId === wedding)).toBe(false);
  });
});
