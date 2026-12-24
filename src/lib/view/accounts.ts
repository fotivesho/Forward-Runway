/**
 * Accounts at a glance: what you have and what you owe, the lowest your cash gets in the next month,
 * and one short line per account and goal (a card's next bill against what fits, a loan's next payment,
 * a goal's pace). Pure, shared by the website and the iPhone.
 */
import { usualDays } from "./card-room";
import { addDays, diffDays, type ISODate } from "../dates";
import type { Cents } from "../money";
import type { Account, SavingsGoal as Goal } from "../engine/types";
import type { Forecast } from "../engine/types";
import { everydayCash } from "../engine/everyday-cash";
import { ruleOccurrences } from "../engine/schedule";
import { cardRoomFor, type CardRoomResult } from "../engine";
import { toEngineInput, type Snapshot } from "../data/snapshot";
import { monthlyEquivalent } from "./dashboard";
import { predict, spendModel } from "./patterns";

const fam = (k: string) => (k === "credit_card" ? "card" : k === "loan" ? "loan" : "cash");

export interface NetWorth {
  /** Spendable cash. */
  cash: Cents;
  /** Cash set aside (savings). */
  saved: Cents;
  cardsOwed: Cents;
  loans: Cents;
  assets: Cents;
  owed: Cents;
  /** The lowest your cash gets in the next 30 days, with your usual everyday spending (as Plan leads with). */
  lowAhead: { cents: Cents; date: ISODate } | null;
}

export function netWorth(s: Snapshot, today: ISODate, forecast: Forecast): NetWorth {
  const active = s.accounts.filter((a) => !a.archived);
  const sum = (f: (a: Account) => boolean) => active.filter(f).reduce((t, a) => t + (a.balanceCents ?? 0), 0);
  const cash = sum((a) => a.isSpendable && fam(a.kind) === "cash");
  const saved = sum((a) => !a.isSpendable && fam(a.kind) === "cash");
  const cardsOwed = sum((a) => a.kind === "credit_card");
  const loans = sum((a) => a.kind === "loan");
  let lowAhead: NetWorth["lowAhead"] = null;
  // Over the same range Plan opens on (your setting), so its "Lowest" and this one agree.
  const span = s.settings.defaultHorizonDays + 1;
  const days = forecast.days.slice(0, Math.max(61, span));
  if (days.length >= 2 && active.some((a) => a.isSpendable)) {
    const model = spendModel(s, today);
    const p = model ? predict(model, today, days[days.length - 1]!.date) : null;
    const spent = p ? everydayCash(toEngineInput(s, today), forecast, (d) => p.byDay[d] ?? 0) : null;
    const line = (spent ? days.map((d, i) => d.closingCents - spent.cumulative[i]!) : days.map((d) => d.closingCents)).slice(0, span);
    const k = line.reduce((b, v, idx) => (v < line[b]! ? idx : b), 0);
    lowAhead = { cents: line[k]!, date: days[k]!.date };
  }
  return { cash, saved, cardsOwed, loans, assets: cash + saved, owed: cardsOwed + loans, lowAhead };
}

/** A balance you entered that's old enough to update (cards weekly, savings and loans monthly). */
export function isStaleAccount(a: Account, today: ISODate, staleAfterDays: number): boolean {
  const age = a.balanceAsOf ? diffDays(a.balanceAsOf, today) : null;
  return age == null || age > (a.kind === "credit_card" ? Math.max(7, staleAfterDays) : a.isSpendable ? staleAfterDays : 30);
}

export interface AccountLine {
  id: string;
  /** Owed shows as negative. */
  cents: Cents | null;
  stale: boolean;
  /** How much of a card's limit is used, 0–100+. */
  usedPct: number | null;
  /** A card's next bill against the most you can pay from cash on its due date. */
  room: CardRoomResult | null;
  /** A card's latest statement still to pay. */
  unpaid: { cents: Cents; due: ISODate } | null;
  /** A loan's next payment. */
  loanNext: { cents: Cents; date: ISODate } | null;
}

/** One line per active account that doesn't hold a goal (those show once, as the goal). */
export function accountLines(s: Snapshot, today: ISODate): AccountLine[] {
  const input = toEngineInput(s, today);
  const usual = usualDays(s, today);
  const goalAccounts = new Set(s.goals.map((g) => g.accountId).filter(Boolean));
  return s.accounts
    .filter((a) => !a.archived && !goalAccounts.has(a.id))
    .map((a) => {
      const owedSide = a.kind === "credit_card" || a.kind === "loan";
      const latest = s.statements.filter((st) => st.accountId === a.id).sort((x, y) => (x.closingDate < y.closingDate ? 1 : x.closingDate > y.closingDate ? -1 : 0))[0];
      const room = a.kind === "credit_card" ? cardRoomFor(input, a.id, undefined, usual)[0] ?? null : null;
      // A loan's next payment: the repeating payment that goes to it (or is named for it).
      const loanRule = a.kind === "loan" ? s.rules.find((r) => r.active !== false && r.kind === "loan_payment" && (r.toAccountId === a.id || r.accountId === a.id)) ?? s.rules.find((r) => r.active !== false && r.kind === "loan_payment") : undefined;
      const loanOcc = loanRule ? ruleOccurrences(loanRule, s.overrides, today, addDays(today, 62)).find((o) => o.date >= today) : undefined;
      return {
        id: a.id,
        cents: a.balanceCents == null ? null : owedSide ? -a.balanceCents : a.balanceCents,
        stale: isStaleAccount(a, today, s.settings.staleAfterDays),
        usedPct: a.kind === "credit_card" && a.creditLimitCents ? ((a.balanceCents ?? 0) / a.creditLimitCents) * 100 : null,
        room,
        unpaid: a.kind === "credit_card" && latest && latest.status !== "paid" ? { cents: latest.statementBalanceCents - latest.paidCents, due: latest.dueDate } : null,
        loanNext: loanOcc ? { cents: loanOcc.amountCents, date: loanOcc.date } : null,
      };
    });
}

export interface GoalLine {
  id: string;
  balance: Cents;
  pct: number;
  /** Where the regular moves get it by the target date (null without both). */
  reach: Cents | null;
  /** The next move into it. */
  next: { cents: Cents; date: ISODate } | null;
}

/**
 * Each goal's progress and pace: the next move into it, and whether the moves get there by the target date.
 * With no repeating transfer into it, the goal's planned monthly amount is the pace (the forecast sets it
 * aside on the 1st).
 */
export function goalLines(s: Pick<Snapshot, "goals" | "rules" | "overrides">, today: ISODate, forecast: Forecast): GoalLine[] {
  return s.goals.map((g: Goal) => {
    const balance = g.accountId ? (forecast.openingByAccount[g.accountId] ?? 0) : 0;
    const move = g.accountId ? s.rules.find((r) => r.active !== false && r.kind === "savings_transfer" && r.toAccountId === g.accountId) : undefined;
    const occ = move ? ruleOccurrences(move, s.overrides, today, addDays(today, 62)).find((o) => o.date >= today) : undefined;
    const planned = move ? 0 : (g.monthlyContributionCents ?? 0);
    const months = g.targetDate ? Math.max(0, diffDays(today, g.targetDate) / 30.4) : null;
    const perMonth = move ? monthlyEquivalent(move) : planned > 0 ? planned : null;
    // The next 1st, as the forecast's set-aside.
    let first = addDays(today, 1);
    while (first.slice(8) !== "01") first = addDays(first, 1);
    return {
      id: g.id,
      balance,
      pct: g.targetCents ? (balance / g.targetCents) * 100 : 0,
      reach: perMonth != null && months != null ? balance + perMonth * months : null,
      next: occ ? { cents: occ.amountCents, date: occ.date } : planned > 0 ? { cents: planned, date: first } : null,
    };
  });
}

/**
 * What a purchase is worth in goal time: for each goal still short of its target with a regular pace (a
 * repeating transfer into it, or its planned monthly amount), about how many days of saving the amount is.
 * "That $600 is about 3 weeks of your Wedding fund." The same in the app (GoalDelay.of).
 */
export function goalDelays(s: Pick<Snapshot, "goals" | "rules">, balances: Record<string, Cents>, amountCents: Cents): Array<{ id: string; name: string; days: number }> {
  if (amountCents <= 0) return [];
  return s.goals
    .map((g) => {
      const move = g.accountId ? s.rules.find((r) => r.active !== false && r.kind === "savings_transfer" && r.toAccountId === g.accountId) : undefined;
      const perMonth = move ? monthlyEquivalent(move) : (g.monthlyContributionCents ?? 0);
      const balance = g.accountId ? (balances[g.accountId] ?? 0) : 0;
      if (perMonth <= 0 || balance >= g.targetCents) return null;
      return { id: g.id, name: g.name, days: Math.max(1, Math.round((amountCents / perMonth) * 30.4)) };
    })
    .filter((x): x is { id: string; name: string; days: number } => x != null)
    .sort((a, b) => b.days - a.days);
}

/** "12 days", "about 3 weeks", "about 2 months". */
export function goalTime(days: number): string {
  if (days < 14) return `${days} ${days === 1 ? "day" : "days"}`;
  if (days < 60) return `about ${Math.round(days / 7)} weeks`;
  return `about ${Math.round(days / 30.4)} months`;
}
