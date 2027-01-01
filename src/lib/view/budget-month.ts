/**
 * One month of Budget, as the Budget tab shows it: what's coming in, every bill and savings move
 * (done or still due), every everyday category with what's spent, what's already planned inside it
 * and what's truly free, and the month's totals (gone, still planned, free).
 *
 * Pure and deterministic. The iPhone app ports this line for line (ios/RunwayKit Budget.swift) and is
 * checked against fixtures written from it (src/lib/engine/ios-golden.test.ts).
 */
import { endOfMonth, startOfMonth, type ISODate } from "../dates";
import type { Cents } from "../money";
import type { RecurringRule } from "../engine";
import type { Snapshot } from "../data/snapshot";
import { looksLike } from "../data/match";
import { buildBudget } from "./budget";
import { flowItems, type FlowItem } from "./spend";

/** A paycheck, bill or savings move this month: one line per repeating item (all its dates together), or a one-off. */
export interface MonthLine {
  key: string;
  label: string;
  cents: Cents;
  /** The next date still due (null once it's all done). */
  date: ISODate | null;
  done: boolean;
  /** What's already gone out of it. */
  doneCents: Cents;
  category: string | null;
  /** Set for a repeating item. */
  ruleId?: string;
}

/** An everyday category this month. */
export interface MonthCategory {
  category: string;
  budgetCents: Cents;
  spentCents: Cents;
  /**
   * One-offs spent in this category, on top of spentCents (budget.ts): they sit in the month's "One-offs"
   * row, so the category is measured the way its budget was built, on every screen.
   */
  oneOffCents?: Cents;
  /** The month's one-offs, as a row of their own: budget and spent are both what they cost. */
  oneOffRow?: boolean;
  /** The part of oneOffCents bought today. */
  oneOffTodayCents?: Cents;
  /** Plans still ahead inside it (calendar plans, planned one-offs, repeating everyday buys). */
  planned: Array<{ key: string; label: string; cents: Cents; date: ISODate }>;
  /** Repeating bills in this category this month: they're in Fixed costs, not in this budget. */
  fixed?: { label: string; cents: Cents };
}

/** The repeating bills of a category among a month's fixed costs, named for its pop-up. */
export function fixedIn(lines: MonthLine[], category: string): { label: string; cents: Cents } | undefined {
  const mine = lines.filter((l) => !!l.ruleId && l.category === category && l.cents > 0);
  if (!mine.length) return undefined;
  const label = mine.length === 1 ? mine[0]!.label : mine.length === 2 ? `${mine[0]!.label} and ${mine[1]!.label}` : `${mine.length} repeating bills`;
  return { label, cents: mine.reduce((t, l) => t + l.cents, 0) };
}

/** The name of the row that holds a month's one-offs. */
export const ONE_OFFS = "One-offs";

export interface BudgetMonth {
  start: ISODate;
  end: ISODate;
  /** The month you're in, one that's over, or one ahead. */
  mode: "now" | "past" | "plan";
  /** How far through the month today is (0–1): 1 for a past month, 0 for one ahead. */
  pace: number;
  /** What comes in: one line per paycheck (all its dates together), or a one-off deposit. */
  income: { cents: Cents; done: Cents; lines: MonthLine[] };
  bills: { cents: Cents; done: Cents; lines: MonthLine[] };
  save: { cents: Cents; done: Cents; lines: MonthLine[] };
  everyday: { cents: Cents; spent: Cents; planned: Cents; categories: MonthCategory[] };
  /** Bills + savings + everyday. */
  plannedCents: Cents;
  /** What's already gone out: bills paid, savings moved, everyday spent (0 for a month ahead). */
  goneCents: Cents;
  /** Income minus everything planned (negative: more planned than coming in). */
  freeCents: Cents;
}

const PLAN_BILL = new Set(["Housing", "Utilities", "Insurance", "Subscriptions", "Fees"]);
const PLAN_SAVE = new Set(["Savings", "Debt"]);
const BILL_KINDS: RecurringRule["kind"][] = ["bill", "subscription"];
const SAVE_KINDS: RecurringRule["kind"][] = ["loan_payment", "savings_transfer"];

export function budgetMonth(
  s: Snapshot,
  today: ISODate,
  month: ISODate,
  plans: Array<{ id: string; title: string; date: ISODate; cents: Cents; category?: string | null }> = [],
): BudgetMonth {
  const start = startOfMonth(month);
  const end = endOfMonth(start);
  const now = startOfMonth(today);
  const mode: BudgetMonth["mode"] = start > now ? "plan" : start === now ? "now" : "past";
  const flow = flowItems(s, today, { label: "", start, end, current: mode === "now" }, plans);
  // Another month's budget is built as of that month (a month ahead: from your habits and what's scheduled).
  const plan = buildBudget(s, mode === "now" ? today : mode === "plan" ? start : end, plans, today);

  // Calendar plans for bills or savings belong with them, not with everyday spending.
  const planIn = (set: Set<string>) => (i: FlowItem) => i.kind === "plan" && !!i.category && set.has(i.category) && (i.key.startsWith("p-") || i.key.startsWith("plan"));
  const billPlans = flow.out.filter(planIn(PLAN_BILL));
  const savePlans = flow.out.filter(planIn(PLAN_SAVE));
  const billFlow = [...flow.out.filter((i) => i.kind === "bill"), ...billPlans];
  const saveFlow = [...flow.out.filter((i) => i.kind === "savings"), ...savePlans];

  // A repeating item's dates this month, and real charges that look like it.
  const byRule = (r: RecurringRule, list: FlowItem[]) =>
    list.filter((i) => i.key.startsWith(`r-${r.id}-`) || (!!i.txnId && looksLike(r, s.transactions.find((t) => t.id === i.txnId)!)));
  const linesOf = (kinds: RecurringRule["kind"][], list: FlowItem[]): MonthLine[] => {
    const claimed = new Set<string>();
    const lines: MonthLine[] = [];
    for (const r of s.rules) {
      if (!kinds.includes(r.kind)) continue;
      const mine = byRule(r, list);
      if (!mine.length) continue;
      for (const i of mine) claimed.add(i.key);
      const coming = mine.filter((i) => i.when === "coming").map((i) => i.date).sort();
      lines.push({
        key: r.id, ruleId: r.id, label: r.name, category: r.category ?? null,
        cents: mine.reduce((t, i) => t + i.cents, 0),
        doneCents: mine.filter((i) => i.when === "done").reduce((t, i) => t + i.cents, 0),
        date: coming[0] ?? null, done: coming.length === 0,
      });
    }
    for (const i of list) {
      if (claimed.has(i.key) || s.rules.some((r) => byRule(r, [i]).length > 0)) continue;
      lines.push({ key: i.key, label: i.label.replace(/ \(planned\)$/, ""), category: i.category, cents: i.cents, doneCents: i.when === "done" ? i.cents : 0, date: i.when === "done" ? null : i.date, done: i.when === "done" });
    }
    // Still due first, by date; then what's done.
    return lines.sort((x, y) => Number(x.done) - Number(y.done) || (x.date ?? "").localeCompare(y.date ?? "") || x.label.localeCompare(y.label));
  };

  // Everyday: each category with its budget, what's spent, and the plans still ahead inside it.
  // Plans with no category (or one with no budget row) sit in Other.
  const ahead = mode === "past" ? [] : flow.out.filter((i) => i.kind === "plan" && i.when === "coming" && !billPlans.includes(i) && !savePlans.includes(i));
  const cats = plan.categories.filter((c) => !c.bill && c.group !== "savings");
  const known = new Set(cats.map((c) => c.category));
  const plannedIn = (cat: string) =>
    ahead.filter((i) => (i.category && known.has(i.category) ? i.category : "Other") === cat).map((i) => ({ key: i.key, label: i.label.replace(/ \(planned\)$/, ""), cents: i.cents, date: i.date }));
  const rows: MonthCategory[] = cats.map((c) => ({ category: c.category, budgetCents: c.budgetCents, spentCents: c.spentCents - c.oneOffCents, oneOffCents: c.oneOffCents, oneOffTodayCents: c.oneOffTodayCents, planned: plannedIn(c.category) }));
  // A category a repeating bill pays can still hold a purchase that isn't the bill (a guest pass at
  // the gym). That part is everyday: fixed costs and everyday together are everything you spent.
  for (const c of plan.categories) {
    if (!c.bill || c.group === "savings") continue;
    const rest = flow.out.filter((i) => i.kind === "spending" && i.when === "done" && (i.category?.trim() || "Uncategorized") === c.category).reduce((t, i) => t + i.cents, 0);
    if (rest > 0) rows.push({ category: c.category, budgetCents: 0, spentCents: rest, oneOffCents: 0, planned: [] });
  }
  if (!known.has("Other") && plannedIn("Other").length) {
    const pl = plannedIn("Other");
    rows.push({ category: "Other", budgetCents: pl.reduce((t, x) => t + x.cents, 0), spentCents: 0, oneOffCents: 0, planned: pl });
  }
  rows.sort((x, y) => y.budgetCents - x.budgetCents);
  // One-offs get a row of their own, last: the money is real and comes out of your pay, but no budget is "over" for it.
  const oneOffs = cats.reduce((t, c) => t + c.oneOffCents, 0);
  if (oneOffs > 0) rows.push({ category: ONE_OFFS, budgetCents: oneOffs, spentCents: oneOffs, oneOffRow: true, planned: [] });
  // (A category that only holds a one-off stays, so every screen can see the one-off is aside.)
  const categories = rows.filter((r) => r.budgetCents > 0 || r.spentCents > 0 || r.planned.length > 0 || (r.oneOffCents ?? 0) > 0);
  const plannedOf = (r: MonthCategory) => r.planned.reduce((t, x) => t + x.cents, 0);

  const sum = (list: FlowItem[]) => list.reduce((t, i) => t + i.cents, 0);
  const doneOf = (list: FlowItem[]) => sum(list.filter((i) => i.when === "done"));
  const everydayCents = categories.reduce((t, r) => t + Math.max(r.budgetCents, r.spentCents + plannedOf(r)), 0);
  const spent = categories.reduce((t, r) => t + r.spentCents, 0);
  const income = { cents: sum(flow.in), done: doneOf(flow.in), lines: linesOf(["income"], flow.in) };
  const bills = { cents: sum(billFlow), done: doneOf(billFlow), lines: linesOf(BILL_KINDS, billFlow) };
  const save = { cents: sum(saveFlow), done: doneOf(saveFlow), lines: linesOf(SAVE_KINDS, saveFlow) };
  const plannedCents = bills.cents + save.cents + everydayCents;
  for (const r of categories) {
    const f = fixedIn(bills.lines, r.category);
    if (f) r.fixed = f;
  }
  return {
    start,
    end,
    mode,
    pace: mode === "now" ? Number(today.slice(8)) / Number(end.slice(8)) : mode === "past" ? 1 : 0,
    income,
    bills,
    save,
    everyday: { cents: everydayCents, spent, planned: categories.reduce((t, r) => t + plannedOf(r), 0), categories },
    plannedCents,
    goneCents: mode === "plan" ? 0 : bills.done + save.done + spent,
    freeCents: income.cents - plannedCents,
  };
}

/** A plan that tips its everyday category over budget this month: which category, and by how much (Today's plan rows). */
export function planPutsOver(bm: BudgetMonth, planId: string): { category: string; cents: Cents } | null {
  const key = `p-${planId}`;
  const row = bm.everyday.categories.find((c) => c.planned.some((p) => p.key === key));
  if (!row || row.budgetCents <= 0) return null;
  const over = row.spentCents + row.planned.reduce((t, p) => t + p.cents, 0) - row.budgetCents;
  return over > 50 ? { category: row.category, cents: over } : null;
}

/** A plan's everyday budget this month, when it still fits: what's left of it with the plan counted (the plan's sheet). */
export function planBudgetRoom(bm: BudgetMonth, planId: string): { category: string; budgetCents: Cents; leftCents: Cents } | null {
  const key = `p-${planId}`;
  const row = bm.everyday.categories.find((c) => c.planned.some((p) => p.key === key));
  if (!row || row.budgetCents <= 0) return null;
  const left = row.budgetCents - row.spentCents - row.planned.reduce((t, p) => t + p.cents, 0);
  return left >= -50 ? { category: row.category, budgetCents: row.budgetCents, leftCents: Math.max(0, left) } : null;
}

const usd = (c: number) => (c < 0 ? "−$" : "$") + Math.abs(Math.round(c / 100)).toLocaleString("en-US");
/** The plan sheet's budget notes, the same wherever a plan opens (Today, Calendar, Someday). */
export function planNotes(bm: BudgetMonth | null | undefined, planId: string): { overNote?: string; roomNote?: string } {
  if (!bm) return {};
  const o = planPutsOver(bm, planId);
  const r = planBudgetRoom(bm, planId);
  return {
    overNote: o ? `puts ${o.category} ${usd(o.cents)} over` : undefined,
    roomNote: r ? `${r.category}: ${usd(r.leftCents)} of your ${usd(r.budgetCents)} budget left this month, with this counted.` : undefined,
  };
}
