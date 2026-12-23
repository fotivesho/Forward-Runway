/**
 * Insights' money profile: the numbers behind "who you are with money". When you spend (your top
 * categories by weekday), a few traits, one best move with real dollars, every $100 of pay, and your
 * runway. Smart help writes the profile's name and paragraph from these; every number comes from here.
 */
import { knownWeeks } from "./usual";
import { addDays, dayOfWeek, type ISODate } from "../dates";
import type { Account, OneTimeTransaction, RecurringRule } from "../engine";
import { notSpendingTxn } from "../categories";
import type { Snapshot } from "../data/snapshot";
import { budgetMonth, type BudgetMonth } from "./budget-month";
import { autopilot, type Autopilot } from "./autopilot";
import { isBillLike } from "./insights";

export type ProfileTrait =
  | { kind: "pay"; frequency: string }
  | { kind: "saves"; pct: number }
  | { kind: "autopilot"; count: number }
  | { kind: "card"; pct: number; account: string }
  | { kind: "weekend"; pct: number };

export type Every100Key = "home" | "bills" | "subs" | "save" | "everyday" | "left";

export interface MoneyProfile {
  /** The name when smart help hasn't written one: two plain halves. */
  title: string;
  /** Your top categories (up to 4) by weekday, Monday first: a usual week's spending, last 13 weeks. */
  week: Array<{ category: string; cells: number[] }>;
  traits: ProfileTrait[];
  /** One idea with real dollars: two fewer of your most common treat a month. */
  move: { category: string; perMonthCents: number; perYearCents: number; weekendMonthCents: number; weekdayMonthCents: number; count: number } | null;
  /** Of every $100 of this month's pay, sums to 100. */
  every100: Array<{ key: Every100Key; share: number }> | null;
  /** Savings over what has to be paid each month (home, bills, subscriptions). */
  runway: { months: number; savingsCents: number; monthlyCents: number } | null;
}

const TREATS = ["Dining", "Coffee", "Entertainment", "Shopping", "Celebrations", "Personal care", "Gifts"];
const WEEKS = 13;
const FREQ: Record<string, string> = { weekly: "weekly", biweekly: "every two weeks", semimonthly: "twice a month", monthly: "monthly" };

/** Spread 100 over the parts by size: floors first, then the biggest remainders (ties keep order). */
export function shares(cents: number[]): number[] {
  const total = cents.reduce((t, c) => t + Math.max(0, c), 0);
  if (total <= 0) return cents.map(() => 0);
  const raw = cents.map((c) => (Math.max(0, c) * 100) / total);
  const out = raw.map((r) => Math.floor(r));
  let left = 100 - out.reduce((t, x) => t + x, 0);
  const order = raw.map((r, i) => ({ i, rem: r - Math.floor(r) })).sort((a, b) => (b.rem !== a.rem ? b.rem - a.rem : a.i - b.i));
  for (const o of order) {
    if (left <= 0) break;
    out[o.i] = out[o.i]! + 1;
    left -= 1;
  }
  return out;
}

export function moneyProfile(txns: OneTimeTransaction[], rules: RecurringRule[], accounts: Account[], today: ISODate, bm: BudgetMonth, auto: Autopilot, protectedIds: Set<string> = new Set()): MoneyProfile {
  const from = addDays(today, -(WEEKS * 7 - 1));
  // Averages use the weeks there's history for, up to 13.
  const weeks = knownWeeks(txns, today, WEEKS);
  const recent = txns.filter((t) => t.direction === "out" && t.status === "posted" && !notSpendingTxn(t) && !t.oneOff && t.date >= from && t.date <= today);

  // When you spend: top 4 categories, Monday to Sunday.
  const byCat = new Map<string, number[]>();
  const order: string[] = [];
  for (const t of recent) {
    // Bills (your rent) aren't habits: which day they land says nothing.
    if (isBillLike(t.category)) continue;
    const c = t.category ?? "Other";
    if (!byCat.has(c)) { byCat.set(c, [0, 0, 0, 0, 0, 0, 0]); order.push(c); }
    const wd = (dayOfWeek(t.date) + 6) % 7;
    byCat.get(c)![wd]! += t.amountCents;
  }
  const sum = (c: string) => byCat.get(c)!.reduce((a, x) => a + x, 0);
  const top = order.map((c, i) => ({ c, i, s: sum(c) })).sort((a, b) => (b.s !== a.s ? b.s - a.s : a.i - b.i)).slice(0, 4);
  const week = top.map(({ c }) => ({ category: c, cells: byCat.get(c)!.map((x) => Math.round(x / weeks)) }));

  // Traits.
  const traits: ProfileTrait[] = [];
  const pay = rules.filter((r) => r.kind === "income" && r.active !== false).sort((a, b) => b.amountCents - a.amountCents)[0];
  const freq = pay ? FREQ[pay.schedule.frequency] : undefined;
  if (freq) traits.push({ kind: "pay", frequency: freq });
  const save = auto.groups.find((g) => g.key === "save")?.cents ?? 0;
  const savePct = auto.payCents > 0 ? Math.round((save * 100) / auto.payCents) : 0;
  if (savePct > 0) traits.push({ kind: "saves", pct: savePct });
  const autoCount = auto.groups.reduce((t, g) => t + g.items.length, 0);
  if (autoCount > 0) traits.push({ kind: "autopilot", count: autoCount });
  const total = recent.reduce((t, x) => t + x.amountCents, 0);
  const byAcct = new Map<string, number>();
  const acctOrder: string[] = [];
  for (const t of recent) {
    if (!byAcct.has(t.accountId)) acctOrder.push(t.accountId);
    byAcct.set(t.accountId, (byAcct.get(t.accountId) ?? 0) + t.amountCents);
  }
  const topAcct = acctOrder.map((id, i) => ({ id, i, s: byAcct.get(id)! })).sort((a, b) => (b.s !== a.s ? b.s - a.s : a.i - b.i))[0];
  const acctPct = topAcct && total > 0 ? Math.round((topAcct.s * 100) / total) : 0;
  const acctName = topAcct ? accounts.find((a) => a.id === topAcct.id)?.name : undefined;
  if (acctPct >= 50 && acctPct < 100 && acctName) traits.push({ kind: "card", pct: acctPct, account: acctName });
  const weekendCents = recent.filter((t) => [0, 5, 6].includes(dayOfWeek(t.date))).reduce((a, t) => a + t.amountCents, 0);
  const weekendPct = total > 0 ? Math.round((weekendCents * 100) / total) : 0;
  if (weekendPct >= 55) traits.push({ kind: "weekend", pct: weekendPct });

  // One best move: two fewer of your biggest treat a month.
  let move: MoneyProfile["move"] = null;
  const treats = TREATS.map((c, i) => ({ c, i, list: recent.filter((t) => t.category === c) })).filter((x) => x.list.length >= 6);
  const best = treats.map((x) => ({ ...x, s: x.list.reduce((a, t) => a + t.amountCents, 0) })).sort((a, b) => (b.s !== a.s ? b.s - a.s : a.i - b.i))[0];
  if (best) {
    const avg = Math.round(best.s / best.list.length);
    const wkend = best.list.filter((t) => [0, 5, 6].includes(dayOfWeek(t.date))).reduce((a, t) => a + t.amountCents, 0);
    move = {
      category: best.c,
      perMonthCents: avg * 2,
      perYearCents: avg * 24,
      weekendMonthCents: Math.round((wkend * 30.4375) / (weeks * 7)),
      weekdayMonthCents: Math.round(((best.s - wkend) * 30.4375) / (weeks * 7)),
      count: best.list.length,
    };
  }

  // Every $100 of this month's pay.
  let every100: MoneyProfile["every100"] = null;
  if (auto.payCents > 0) {
    const g = (k: string) => auto.groups.find((x) => x.key === k)?.cents ?? 0;
    const parts: Array<[Every100Key, number]> = [["home", g("home")], ["bills", g("bills")], ["subs", g("subs")], ["save", g("save")], ["everyday", bm.everyday.cents]];
    const used = parts.reduce((t, [, c]) => t + c, 0);
    parts.push(["left", Math.max(0, auto.payCents - used)]);
    const sh = shares(parts.map(([, c]) => c));
    every100 = parts.map(([key], i) => ({ key, share: sh[i]! }));
  }

  // Runway: savings over what has to be paid each month.
  // Rent, bills and subscriptions, plus loan payments (they don't stop) and your groceries budget (you still eat).
  const loans = new Set(rules.filter((r) => r.kind === "loan_payment").map((r) => r.id));
  const loanCents = (auto.groups.find((x) => x.key === "save")?.items ?? []).filter((l) => l.ruleId && loans.has(l.ruleId)).reduce((t, l) => t + l.cents, 0);
  const groceries = bm.everyday.categories.find((c) => c.category === "Groceries")?.budgetCents ?? 0;
  const monthly = auto.groups.filter((x) => x.key !== "save").reduce((t, x) => t + x.cents, 0) + loanCents + groceries;
  const savingsAccts = accounts.filter((a) => a.kind === "savings" && !a.archived && a.balanceCents != null && !protectedIds.has(a.id));
  const savingsCents = savingsAccts.reduce((t, a) => t + (a.balanceCents ?? 0), 0);
  const runway = monthly > 0 && savingsAccts.length > 0 ? { months: Math.round((savingsCents * 10) / monthly) / 10, savingsCents, monthlyCents: monthly } : null;

  const first = savePct >= 10 ? "Steady saver" : freq ? "Steady earner" : "Finding your rhythm";
  const second = weekendPct >= 55 ? "weekend spender" : autoCount >= 6 ? "bills on autopilot" : "everyday planner";
  return { title: `${first}, ${second}`, week, traits, move, every100, runway };
}

/** The profile from a snapshot, with this month's budget and Autopilot as Budget builds them (no plans). */
export function profileFor(s: Snapshot, today: ISODate, month?: BudgetMonth): MoneyProfile {
  // Pass the dashboard's month (with your plans) so Every $100 matches Budget.
  const bm = month ?? budgetMonth(s, today, today, []);
  return moneyProfile(s.transactions, s.rules, s.accounts, today, bm, autopilot(bm, s.rules), protectedGoalAccounts(s.goals));
}

const usd = (c: number) => `$${Math.round(Math.abs(c) / 100).toLocaleString("en-US")}`;
const E100: Record<Every100Key, string> = { home: "home", bills: "bills", subs: "subscriptions", save: "savings", everyday: "everyday budgets", left: "not given a job" };

/** One plain line per trait, the same words the page shows. */
export function traitText(t: ProfileTrait): string {
  switch (t.kind) {
    case "pay": return `Paid ${t.frequency}`;
    case "saves": return `${t.pct}% of pay to savings & debt`;
    case "autopilot": return `${t.count} bills on autopilot`;
    case "card": return `${t.pct}% on ${t.account}`;
    case "weekend": return `${t.pct}% spent Fri to Sun`;
  }
}

/** The profile as facts for smart help: every number it may use. */
export function profileFacts(p: MoneyProfile): string[] {
  const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const lines = ["Who they are with money (the app's read):", ...p.traits.map((t) => `- ${traitText(t)}`)];
  if (p.week.length) {
    lines.push("A usual week of their top categories, last 13 weeks (category | Mon..Sun):");
    for (const w of p.week) lines.push(`- ${w.category} | ${w.cells.map((c, i) => `${DAYS[i]} ${usd(c)}`).join(" | ")}`);
  }
  if (p.move) {
    lines.push(
      `Best move: ${p.move.category}, ${p.move.count} times in 13 weeks. Two fewer a month keeps ${usd(p.move.perMonthCents)} a month, ${usd(p.move.perYearCents)} a year. ` +
        `${p.move.category} runs ${usd(p.move.weekendMonthCents)} a month Fri to Sun and ${usd(p.move.weekdayMonthCents)} on weekdays.`,
    );
  }
  if (p.every100) lines.push(`Of every $100 of pay this month: ${p.every100.map((e) => `${E100[e.key]} $${e.share}`).join(", ")}.`);
  if (p.runway) lines.push(`Savings of ${usd(p.runway.savingsCents)} cover ${p.runway.months} months of home, bills and subscriptions (${usd(p.runway.monthlyCents)} a month).`);
  return lines;
}

/** Accounts that back protected goals: never counted as emergency runway. */
export function protectedGoalAccounts(goals: { protected?: boolean; accountId?: string | null }[]): Set<string> {
  return new Set(goals.filter((g) => g.protected && g.accountId).map((g) => g.accountId as string));
}
