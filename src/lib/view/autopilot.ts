import { addDays, diffDays, type ISODate } from "@/lib/dates";
import type { OneTimeTransaction, RecurringRule } from "@/lib/engine";
import { looksLike } from "@/lib/data/match";
import type { BudgetMonth, MonthLine } from "./budget-month";

/**
 * Autopilot: the money that leaves on its own each month, grouped the way people think of it
 * (home, bills, subscriptions, savings and debt), how much of it has gone already, and what's
 * left for you. Built on top of the month budget so the numbers always agree with Budget.
 */
export type AutoGroupKey = "home" | "bills" | "subs" | "save";

export interface AutoGroup {
  key: AutoGroupKey;
  name: string;
  cents: number;
  doneCents: number;
  /** Biggest first. */
  items: MonthLine[];
}

export interface Autopilot {
  /** Money coming in this month. */
  payCents: number;
  /** Everything that leaves on its own (all groups). */
  outCents: number;
  /** The part of that already gone. */
  doneCents: number;
  /** Pay minus what leaves on its own. */
  yoursCents: number;
  /** Everyday spending so far, and what's still left of yours. */
  spentCents: number;
  leftCents: number;
  groups: AutoGroup[];
  /** How many repeating things there are (money in included). */
  count: number;
}

const NAMES: Record<AutoGroupKey, string> = { home: "Housing", bills: "Utilities", subs: "Subscriptions", save: "Savings & debt" };
const ORDER: AutoGroupKey[] = ["home", "bills", "subs", "save"];

export function autopilot(bm: BudgetMonth, rules: RecurringRule[]): Autopilot {
  const byId = new Map(rules.map((r) => [r.id, r]));
  const lists: Record<AutoGroupKey, MonthLine[]> = { home: [], bills: [], subs: [], save: [] };
  for (const l of bm.bills.lines) {
    const r = l.ruleId ? byId.get(l.ruleId) : undefined;
    const cat = l.category ?? r?.category ?? null;
    const key: AutoGroupKey = r?.kind === "subscription" || cat === "Subscriptions" ? "subs" : cat === "Housing" ? "home" : "bills";
    lists[key].push(l);
  }
  lists.save.push(...bm.save.lines);
  const groups: AutoGroup[] = ORDER.filter((k) => lists[k].length > 0).map((k) => {
    const items = [...lists[k]].sort((a, b) => b.cents - a.cents || (a.label < b.label ? -1 : a.label > b.label ? 1 : 0));
    return { key: k, name: NAMES[k], cents: items.reduce((t, i) => t + i.cents, 0), doneCents: items.reduce((t, i) => t + i.doneCents, 0), items };
  });
  const outCents = groups.reduce((t, g) => t + g.cents, 0);
  const yoursCents = bm.income.cents - outCents;
  const spentCents = bm.everyday.spent;
  return {
    payCents: bm.income.cents,
    outCents,
    doneCents: groups.reduce((t, g) => t + g.doneCents, 0),
    yoursCents,
    spentCents,
    leftCents: yoursCents - spentCents,
    groups,
    count: bm.income.lines.length + groups.reduce((t, g) => t + g.items.length, 0),
  };
}

/** Something about a repeating item worth a quick look. */
export type Look =
  | { kind: "price_up"; ruleId: string; label: string; fromCents: number; toCents: number; date: ISODate }
  | { kind: "stopped"; ruleId: string; label: string; lastDate: ISODate };

const GAP: Record<string, number> = { weekly: 7, biweekly: 14, semimonthly: 15, monthly: 30 };
const SKIP_KINDS: RecurringRule["kind"][] = ["income", "card_payment", "transfer"];

/**
 * Price went up: it was steady (the two charges before matched), then the latest one is at least
 * 5% and $1 more, within the last 45 days. May have stopped: no charge for a cycle and a half plus a week.
 */
export function needsLook(rules: RecurringRule[], txns: OneTimeTransaction[], today: ISODate): Look[] {
  const out: Look[] = [];
  for (const r of rules) {
    if (r.active === false || SKIP_KINDS.includes(r.kind)) continue;
    const gap = GAP[r.schedule.frequency];
    if (!gap) continue;
    const real = txns
      .filter((t) => t.status === "posted" && t.date <= today && t.date > addDays(today, -400) && looksLike(r, t))
      .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    if (real.length < 2) continue;
    const last = real[real.length - 1]!;
    if (diffDays(last.date, today) > Math.round(gap * 1.5) + 7) {
      out.push({ kind: "stopped", ruleId: r.id, label: r.name, lastDate: last.date });
      continue;
    }
    if (real.length < 3) continue;
    const prev = real[real.length - 2]!;
    const before = real[real.length - 3]!;
    const steady = Math.abs(prev.amountCents - before.amountCents) <= Math.max(1, Math.round(prev.amountCents / 100));
    const up = last.amountCents - prev.amountCents;
    if (steady && diffDays(last.date, today) <= 45 && up >= 100 && up * 20 >= prev.amountCents) {
      out.push({ kind: "price_up", ruleId: r.id, label: r.name, fromCents: prev.amountCents, toCents: last.amountCents, date: last.date });
    }
  }
  // Price changes first (they cost you), then ones that may have stopped; each by name.
  return out.sort((a, b) => (a.kind === b.kind ? (a.label < b.label ? -1 : a.label > b.label ? 1 : 0) : a.kind === "price_up" ? -1 : 1));
}
