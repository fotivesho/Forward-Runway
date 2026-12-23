/**
 * Two of the Trends cards' numbers, kept out of the components so the iPhone app can share them:
 * your week (a typical day of each weekday) and where fixed money goes (bills as a share of income,
 * and what they came to each month).
 */
import { historyStart } from "./usual";
import { addDays, addMonths, dayOfWeek, endOfMonth, startOfMonth, type ISODate } from "../dates";
import type { Cents } from "../money";
import type { OneTimeTransaction } from "../engine";
import type { Snapshot } from "../data/snapshot";
import { notSpendingTxn } from "../categories";
import { isNeedTxn } from "./day-shape";
import { monthlyEquivalent } from "./dashboard";
import type { HistBar } from "./history";
import { flowItems, monthBuckets, type FlowItem } from "./spend";

const ORDER = [1, 2, 3, 4, 5, 6, 0];

/** Bills, not everyday spending: which day they land says nothing about your habits. Your own "Rent" counts too. */
const BILL_LIKE = new Set(["Housing", "Rent", "Mortgage", "Utilities", "Insurance", "Subscriptions", "Debt"]);
export const isBillLike = (category: string | null | undefined) => !!category && (BILL_LIKE.has(category) || /\b(rent|mortgage)\b/i.test(category));
const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export interface WeekdayShape {
  /** 0 = Sunday. */
  wd: number;
  /** The middle of your last 12 of this weekday. */
  typical: Cents;
  /** Part of it that went on needs (0–1). */
  needShare: number;
  /** Days you spent something, of `of`. */
  active: number;
  of: number;
  /** What it usually goes on: per day of this weekday. */
  top: Array<{ c: string; per: Cents }>;
}

/**
 * Your week: what a typical day of each weekday comes to (the median of the last 12, so one big day
 * doesn't set it), split into needs and extras, Monday first.
 */
export function weekdayShape(txns: OneTimeTransaction[], today: ISODate): WeekdayShape[] {
  const counts = (t: OneTimeTransaction) => t.status === "posted" && t.direction === "out" && t.flexible !== false && !t.calendarEventId && !t.excluded && !notSpendingTxn(t) && !isBillLike(t.category);
  // Only the weeks there's history for: a month of data isn't read as 12 weeks with 8 empty ones.
  const first = historyStart(txns, today);
  const back = addDays(today, -84);
  const from = first && first > back ? first : back;
  const recent = txns.filter((t) => t.date >= from && t.date < today && counts(t));
  return ORDER.map((wd) => {
    const dates: ISODate[] = [];
    for (let d = addDays(today, -1); d >= from; d = addDays(d, -1)) if (dayOfWeek(d) === wd) dates.push(d);
    const on = recent.filter((t) => dayOfWeek(t.date) === wd);
    const totals = dates.map((d) => on.filter((t) => t.date === d).reduce((a, t) => a + t.amountCents, 0)).sort((a, b) => a - b);
    const mid = totals.length ? (totals.length % 2 ? totals[(totals.length - 1) / 2]! : Math.round((totals[totals.length / 2 - 1]! + totals[totals.length / 2]!) / 2)) : 0;
    const all = on.reduce((a, t) => a + t.amountCents, 0);
    const needs = on.filter((t) => isNeedTxn(t)).reduce((a, t) => a + t.amountCents, 0);
    const byCat = new Map<string, number>();
    for (const t of on) byCat.set(t.category ?? "Other", (byCat.get(t.category ?? "Other") ?? 0) + t.amountCents);
    const top = [...byCat.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([c, v]) => ({ c, per: Math.round(v / Math.max(1, dates.length)) }));
    return { wd, typical: mid, needShare: all ? needs / all : 0, active: totals.filter((x) => x > 0).length, of: dates.length, top };
  });
}

export interface BillShare {
  name: string;
  category: string | null;
  monthlyCents: number;
  kind: "bill" | "savings" | "debt" | "card";
  /** Charged to a card: already inside that card's bill, so not added again. */
  onCard?: boolean;
  note?: string;
}

/** Where fixed money goes: every repeating cost as a monthly amount, and what they came to each month (six back, two ahead). */
export function fixedCosts(s: Snapshot, today: ISODate): { incomeCents: Cents; bills: BillShare[]; bars: HistBar[]; byMonth: Record<string, FlowItem[]> } | null {
  const accounts = s.accounts;
  const live = s.rules.filter((r) => r.active !== false && r.kind !== "card_payment" && r.kind !== "transfer");
  const incomeCents = live.filter((r) => r.kind === "income").reduce((t, r) => t + monthlyEquivalent(r), 0);
  const bills: BillShare[] = live
    .filter((r) => r.kind !== "income" && r.kind !== "expense")
    .map((r) => ({ name: r.name, category: r.category ?? null, monthlyCents: monthlyEquivalent(r), kind: r.kind === "savings_transfer" ? "savings" : r.kind === "loan_payment" ? "debt" : "bill", note: accounts.find((a) => a.id === r.accountId)?.kind === "credit_card" && !r.toAccountId ? "on card" : undefined }));
  if (!bills.length) return null;
  const months = monthBuckets(today);
  const next = [1, 2].map((k) => {
    const m = addMonths(startOfMonth(today), k);
    return { label: MONTH_NAMES[Number(m.slice(5, 7)) - 1]!.slice(0, 3), start: m, end: endOfMonth(m), current: false };
  });
  const byMonth: Record<string, FlowItem[]> = {};
  const bars: HistBar[] = [...months, ...next].map((b) => {
    const list = flowItems(s, today, b).out.filter((i) => i.kind === "bill" || i.kind === "savings");
    byMonth[b.start] = list;
    const total = list.reduce((t, i) => t + i.cents, 0);
    const done = list.filter((i) => i.when === "done").reduce((t, i) => t + i.cents, 0);
    const kind = b.current ? "now" : b.start > today ? "ahead" : "past";
    return { key: b.start, label: b.label, title: `${MONTH_NAMES[Number(b.start.slice(5, 7)) - 1]} ${b.start.slice(0, 4)}`, cents: total, kind, doneCents: kind === "now" ? done : undefined };
  });
  return { incomeCents, bills, bars, byMonth };
}
