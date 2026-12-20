import { cookies } from "next/headers";
import { todayInZone } from "../dates";
import { demoSnapshot } from "./demo";

/** The demo's own switches, kept in a cookie for the visit only (never saved anywhere). */
export const DEMO_STRICT_COOKIE = "demo_strict";

/** Fictional session for the public demo. Never touches the database. */
export async function getDemoSession() {
  const now = new Date();
  const today = todayInZone("America/New_York", now);
  const strict = (await cookies()).get(DEMO_STRICT_COOKIE)?.value === "1";
  const s = variant(demoSnapshot(today, now.toISOString()), today);
  if (strict) s.corrections = [...s.corrections, { id: "00000000-0000-4000-d200-000000000001", kind: "preference", matchKey: "afford_strict", value: { on: true }, updatedAt: now.toISOString() } as (typeof s.corrections)[number]];
  return {
    snapshot: s,
    today,
    nowIso: now.toISOString(),
    user: { id: "demo", email: null },
    demo: true as const,
  };
}

/**
 * Test-only: DEMO_VARIANT shows the demo as a brand-new user would see it. Read only outside
 * Vercel production, so the public demo is never affected.
 *  - "empty": one checking account, nothing else.
 *  - "new": checking + a card, a paycheck and rent, and only the last 10 days of spending.
 */
function variant(s: ReturnType<typeof demoSnapshot>, today: string): ReturnType<typeof demoSnapshot> {
  const v = process.env.VERCEL_ENV === "production" ? "" : (process.env.DEMO_VARIANT ?? "");
  if (!v) return s;
  const checking = s.accounts.filter((a) => a.kind === "checking");
  const base = { ...s, goals: [], statements: [], transfers: [], calendarEvents: [], calendarSources: [], corrections: [], overrides: [], categorySettings: [] };
  if (v === "empty") return { ...base, accounts: checking, rules: [], transactions: [] };
  const keep = new Set([...checking.map((a) => a.id), ...s.accounts.filter((a) => a.kind === "credit_card").map((a) => a.id)]);
  const tenDays = new Date(Date.parse(today) - 10 * 86_400_000).toISOString().slice(0, 10);
  return {
    ...base,
    accounts: s.accounts.filter((a) => keep.has(a.id)),
    rules: s.rules.filter((r) => r.name === "Paycheck" || r.name === "Rent"),
    transactions: s.transactions.filter((t) => keep.has(t.accountId) && t.date >= tenDays),
  };
}
