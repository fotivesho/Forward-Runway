import { describe, expect, test } from "vitest";
import { autopilot, needsLook } from "./autopilot";
import type { BudgetMonth, MonthLine } from "./budget-month";
import type { OneTimeTransaction, RecurringRule } from "@/lib/engine";

const line = (key: string, label: string, cents: number, doneCents: number, category: string | null = null): MonthLine =>
  ({ key, ruleId: key, label, cents, doneCents, category, date: doneCents === cents ? null : "2026-12-20", done: doneCents === cents });
const rule = (id: string, name: string, kind: RecurringRule["kind"], cents: number, category: string | null = null): RecurringRule =>
  ({ id, name, kind, amountCents: cents, accountId: "a", category, active: true, schedule: { frequency: "monthly", startDate: "2026-01-01", dayOfMonth: 1 } }) as unknown as RecurringRule;

describe("autopilot", () => {
  test("groups the month's bills and savings, with what's gone and what's yours", () => {
    const bm = {
      income: { cents: 940_000, done: 470_000, lines: [line("pay", "Pay", 940_000, 470_000)] },
      bills: { cents: 360_000, done: 270_000, lines: [line("rent", "Rent", 245_000, 245_000, "Housing"), line("yt", "YouTube TV", 8_299, 0, "Subscriptions"), line("el", "Electric", 12_000, 0, "Utilities"), line("car", "Car", 94_701, 25_000)] },
      save: { cents: 76_000, done: 0, lines: [line("ally", "Ally", 76_000, 0)] },
      everyday: { cents: 300_000, spent: 124_000, planned: 0, categories: [] },
    } as unknown as BudgetMonth;
    const a = autopilot(bm, [rule("yt", "YouTube TV", "bill", 8_299)]);
    expect(a.groups.map((g) => [g.key, g.cents, g.items.map((i) => i.label)])).toEqual([
      ["home", 245_000, ["Rent"]],
      ["bills", 106_701, ["Car", "Electric"]],
      ["subs", 8_299, ["YouTube TV"]],
      ["save", 76_000, ["Ally"]],
    ]);
    expect(a.outCents).toBe(436_000);
    expect(a.doneCents).toBe(270_000);
    expect(a.yoursCents).toBe(504_000);
    expect(a.leftCents).toBe(380_000);
    expect(a.count).toBe(6);
  });
});

describe("needs a look", () => {
  const t = (id: string, date: string, cents: number, description: string): OneTimeTransaction =>
    ({ id, date, amountCents: cents, direction: "out", accountId: "a", description, status: "posted" }) as OneTimeTransaction;
  const subs = (id: string, name: string, cents: number) => rule(id, name, "subscription", cents, "Subscriptions");

  test("a steady price that jumps, and one that stopped", () => {
    const txns = [
      t("1", "2026-09-05", 6_799, "YouTube"), t("2", "2026-10-05", 6_799, "YouTube"), t("3", "2026-11-05", 8_299, "YouTube"),
      t("4", "2026-08-03", 4_400, "Peloton"), t("5", "2026-09-03", 4_400, "Peloton"),
      t("6", "2026-10-09", 9_000, "PSE&G"), t("7", "2026-11-09", 14_000, "PSE&G"), t("8", "2026-12-09", 16_000, "PSE&G"),
    ];
    const looks = needsLook([subs("yt", "YouTube", 8_299), subs("pel", "Peloton", 4_400), rule("pse", "PSE&G", "bill", 12_000)], txns, "2026-12-11");
    expect(looks).toEqual([
      { kind: "price_up", ruleId: "yt", label: "YouTube", fromCents: 6_799, toCents: 8_299, date: "2026-11-05" },
      { kind: "stopped", ruleId: "pel", label: "Peloton", lastDate: "2026-09-03" },
    ]);
  });

  test("a small change or an old one isn't flagged", () => {
    const txns = [t("1", "2026-07-05", 1_000, "Music"), t("2", "2026-08-05", 1_000, "Music"), t("3", "2026-09-05", 1_050, "Music")];
    expect(needsLook([subs("m", "Music", 1_000)], txns, "2026-09-20")).toEqual([]);
    const later = [...txns.slice(0, 2), t("3", "2026-09-05", 1_999, "Music"), t("4", "2026-10-05", 1_999, "Music"), t("5", "2026-11-05", 1_999, "Music")];
    expect(needsLook([subs("m", "Music", 1_999)], later, "2026-11-20")).toEqual([]);
  });
});
