/**
 * Money in and out that changed: a paycheck that came in smaller (or larger) than the one you set up,
 * one that hasn't shown up, and a new charge that's started repeating every month. These are things
 * your forecast can't know on its own, so the app asks rather than assumes: nothing changes until you
 * update the repeating item. Pure and deterministic.
 */
import { addDays, diffDays, formatShort, type ISODate } from "../dates";
import type { Cents } from "../money";
import type { OneTimeTransaction } from "../engine";
import { rawOccurrences } from "../engine/schedule";
import { INCOME_CATEGORIES, notSpendingTxn } from "../categories";
import type { Snapshot } from "../data/snapshot";
import { looksLike } from "../data/match";
import { cleanName } from "./recurring";

export interface MoneyChange {
  id: string;
  kind: "pay" | "newcharge";
  tone: "good" | "warn" | "info";
  title: string;
  stat: string;
  detail: string;
  impactCents: Cents;
  merchant?: string;
  category?: string;
  txnIds: string[];
}

const usd = (c: Cents) => `$${Math.round(Math.abs(c) / 100).toLocaleString("en-US")}`;

/** Paychecks against what you set up, and new monthly charges, newest concerns first. */
export function moneyChanges(s: Snapshot, today: ISODate): MoneyChange[] {
  const out: MoneyChange[] = [];
  const posted = s.transactions.filter((t) => t.status === "posted" && !t.pending);

  // Paychecks: the last one each repeating income expected (at least 4 days ago, so it's had time to land).
  for (const rule of s.rules) {
    if (rule.active === false || rule.kind !== "income" || rule.toAccountId || rule.amountCents < 10_000) continue;
    const due = rawOccurrences(rule.schedule, addDays(today, -40), addDays(today, -4)).at(-1);
    if (!due) continue;
    const handled = s.overrides.some((o) => o.ruleId === rule.id && o.originalDate === due && (o.action === "skip" || o.action === "modify"));
    if (handled) continue;
    const near = (t: OneTimeTransaction) => t.accountId === rule.accountId && t.direction === "in" && diffDays(due, t.date) >= -6 && diffDays(due, t.date) <= 4;
    // The paycheck: one that looks like it, or else the biggest income into that account around then.
    const hit =
      posted.filter((t) => near(t) && looksLike(rule, t)).sort((a, b) => Math.abs(diffDays(due, a.date)) - Math.abs(diffDays(due, b.date)))[0] ??
      posted
        .filter((t) => near(t) && !notSpendingTxn(t) && (!t.category || INCOME_CATEGORIES.has(t.category)) && t.amountCents >= rule.amountCents * 0.5 && t.amountCents <= rule.amountCents * 1.5)
        .sort((a, b) => b.amountCents - a.amountCents)[0];
    if (hit) {
      const diff = hit.amountCents - rule.amountCents;
      if (Math.abs(diff) < Math.max(5_000, rule.amountCents * 0.1)) continue;
      const less = diff < 0;
      out.push({
        id: `pay-${rule.id}-${due}`, kind: "pay", tone: less ? "warn" : "good",
        title: less ? `${rule.name} came in ${usd(diff)} less` : `${rule.name} came in ${usd(diff)} more`,
        stat: `${less ? "−" : "+"}${usd(diff)}`,
        detail: `${usd(hit.amountCents)} on ${formatShort(hit.date)}, where you usually get ${usd(rule.amountCents)}. Your forecast still counts on ${usd(rule.amountCents)} each time: update it if this is the new normal.`,
        impactCents: Math.abs(diff), txnIds: [hit.id],
      });
      continue;
    }
    // Missing: only when earlier ones did show up (so it's not a paycheck nobody logs), and the bank has
    // shown newer activity on that account (so it isn't just slow to sync).
    const seenBefore = posted.some((t) => looksLike(rule, t) && t.date < addDays(due, -6) && t.date >= addDays(due, -100));
    const fresh = posted.some((t) => t.accountId === rule.accountId && t.date > addDays(due, 3));
    if (!seenBefore || !fresh) continue;
    out.push({
      id: `pay-${rule.id}-${due}`, kind: "pay", tone: "warn",
      title: `${rule.name} hasn't shown up`,
      stat: usd(rule.amountCents),
      detail: `It was due ${formatShort(due)}, about ${usd(rule.amountCents)}. If it moved or stopped, update it so your forecast stays right.`,
      impactCents: rule.amountCents, txnIds: [],
    });
  }

  // A new monthly charge: started in the last 75 days, the same amount about a month apart, and not set up yet.
  const known = s.rules.filter((r) => r.active !== false && r.kind !== "income").map((r) => cleanName(r.name)).filter(Boolean);
  const firstSeen = new Map<string, ISODate>();
  const recent = new Map<string, OneTimeTransaction[]>();
  for (const t of posted) {
    if (t.direction !== "out" || notSpendingTxn(t)) continue;
    const key = cleanName(t.description);
    if (!key) continue;
    if (!firstSeen.has(key) || t.date < firstSeen.get(key)!) firstSeen.set(key, t.date);
    if (t.date >= addDays(today, -100) && t.date <= today) recent.set(key, [...(recent.get(key) ?? []), t]);
  }
  for (const [key, list] of recent) {
    if (firstSeen.get(key)! < addDays(today, -75) || known.some((k) => k.includes(key) || key.includes(k))) continue;
    const xs = [...list].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    if (xs.length < 2 || xs.length > 3) continue;
    const gapsOk = xs.slice(1).every((t, i) => {
      const g = diffDays(xs[i]!.date, t.date);
      return g >= 26 && g <= 35;
    });
    const lo = Math.min(...xs.map((t) => t.amountCents));
    const hi = Math.max(...xs.map((t) => t.amountCents));
    if (!gapsOk || hi > lo * 1.1 || lo < 300) continue;
    const last = xs.at(-1)!;
    out.push({
      id: `newcharge-${key}`, kind: "newcharge", tone: "info", merchant: last.description, category: last.category?.trim() || "Uncategorized",
      title: `New monthly charge: ${last.description}`,
      stat: `${usd(last.amountCents)}/mo`,
      detail: `It started ${formatShort(xs[0]!.date)} and has charged ${usd(last.amountCents)} ${xs.length === 2 ? "twice" : "3 times"}, about a month apart. Add it as a bill so your forecast expects it, or cancel it if you didn't mean to keep it.`,
      impactCents: last.amountCents, txnIds: xs.map((t) => t.id),
    });
  }
  return out;
}
