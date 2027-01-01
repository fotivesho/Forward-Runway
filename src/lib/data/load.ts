import { niceName } from "../names";
import "server-only";
import type { AppSupabaseClient as SupabaseClient } from "../supabase/server";
import {
  mapAccount,
  mapCalendarEvent,
  mapCalendarSource,
  mapCorrection,
  mapDecision,
  mapGoal,
  mapOverride,
  mapProfile,
  mapRule,
  mapScenario,
  mapSettings,
  mapStatement,
  mapTransaction,
  mapTransfer,
} from "./mappers";
import { DEFAULT_SETTINGS, type Snapshot } from "./snapshot";
import { autoPosted, planLinks } from "./match";
import { todayInZone } from "../dates";
import { cleanName } from "../view/recurring";

/** Confirmed trips and one-offs, by transaction id → label. */
/** "txn_date:<id>" → the day you moved it to. */
export function txnDates(list: Array<{ kind: string; matchKey: string; value: unknown }>): Map<string, string> {
  return new Map(
    list
      .filter((c) => c.kind === "preference" && c.matchKey.startsWith("txn_date:"))
      .map((c) => [c.matchKey.slice(9), String((c.value as { date?: string })?.date ?? "")] as [string, string])
      .filter(([, d]) => /^\d{4}-\d{2}-\d{2}$/.test(d)),
  );
}

export function oneOffLabels(list: Array<{ kind: string; matchKey: string; value: unknown }>): Map<string, string> {
  return new Map(
    list
      .filter((c) => c.kind === "preference" && c.matchKey.startsWith("oneoff_txn:"))
      .map((c) => [c.matchKey.slice(11), String((c.value as { label?: string })?.label ?? "One-off").slice(0, 60)] as [string, string]),
  );
}

export class LoadError extends Error {}

/** The database hands out at most 1,000 rows per request: read page by page, up to `cap` rows. */
const PAGE = 1000;
type Page = PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>;
export async function paged(page: (from: number, to: number) => Page, cap = 50_000): Promise<{ data: Record<string, unknown>[]; error: { message: string } | null }> {
  const out: Record<string, unknown>[] = [];
  // The first page says how many rows the database really hands out at a time.
  const first = await page(0, Math.min(PAGE, cap) - 1);
  if (first.error) return { data: out, error: first.error };
  out.push(...((first.data ?? []) as Record<string, unknown>[]));
  const size = out.length;
  // The rest a few pages at once (not one after another: two years of history was five round trips
  // before a page could show). Stop at an empty page, not a short one, as before.
  const AT_ONCE = 4;
  while (size > 0 && out.length < cap) {
    const starts = Array.from({ length: AT_ONCE }, (_, i) => out.length + i * size).filter((from) => from < cap);
    const pages = await Promise.all(starts.map((from) => page(from, Math.min(from + size, cap) - 1)));
    let ended = false;
    for (const { data, error } of pages) {
      if (error) return { data: out, error };
      const rows = (data ?? []) as Record<string, unknown>[];
      if (rows.length === 0) { ended = true; break; }
      out.push(...rows);
    }
    if (ended) break;
  }
  return { data: out.slice(0, cap), error: null };
}

/**
 * Load the signed-in user's whole snapshot. Every query runs under RLS with
 * the user's session, so it can only ever return their own rows.
 */
export async function loadSnapshot(supabase: SupabaseClient, userId?: string): Promise<Snapshot> {
  // Signed in: row-level security already limits every query to you. A server job (the morning
  // notification) passes the user explicitly, and every query is filtered to them.
  const from = (table: string) => ({
    select: <Q extends string>(cols: Q) => (userId ? supabase.from(table).select(cols).eq("user_id", userId) : supabase.from(table).select(cols)),
  });
  const historyFrom = new Date(Date.now() - 760 * 86_400_000).toISOString().slice(0, 10);
  const [profile, settings, accounts, rules, overrides, txns, transfers, statements, goals, sources, events, corrections, decisions, scenarios] =
    await Promise.all([
      from("profiles").select("*").maybeSingle(),
      from("forecast_settings").select("*").maybeSingle(),
      from("accounts").select("*").order("sort_order").order("created_at"),
      from("recurring_rules").select("*").order("created_at"),
      paged((a, b) => from("occurrence_overrides").select("*").order("id").range(a, b)),
      paged((a, b) => from("transactions").select("*").gte("date", historyFrom).order("date", { ascending: false }).order("id").range(a, b), 20_000),
      paged((a, b) => from("transfers").select("*").gte("date", historyFrom).order("date", { ascending: false }).order("id").range(a, b), 2000),
      from("card_statements").select("*").order("closing_date", { ascending: false }).limit(500),
      from("savings_goals").select("*").order("created_at"),
      // ics_url is read only to derive a host hint; the full address never leaves the server.
      from("calendar_sources").select("id,name,kind,enabled,last_status,last_synced_at,last_attempt_at,last_error,event_count,ics_url").order("created_at"),
      paged((a, b) => from("calendar_events").select("*").gte("date", historyFrom).order("date").order("id").range(a, b), 5000),
      paged((a, b) => from("corrections").select("*").order("updated_at", { ascending: false }).order("id").range(a, b)),
      from("decisions").select("*").order("created_at", { ascending: false }).limit(200),
      from("scenarios").select("*").order("created_at"),
    ]);

  const firstError = [profile, settings, accounts, rules, overrides, txns, transfers, statements, goals, sources, events, corrections, decisions, scenarios].find(
    (r) => r.error,
  )?.error;
  if (firstError) throw new LoadError(`Couldn't load your data: ${firstError.message}`);

  // Category settings arrived in a later update: if its table isn't there yet, carry on without it.
  // Symbol and color arrived in a later update: read without them until it's applied.
  let cats = await from("category_settings").select("name, grp, monthly_budget_cents, icon, color");
  if (cats.error) cats = (await from("category_settings").select("name, grp, monthly_budget_cents")) as typeof cats;
  const categorySettings = cats.error
    ? []
    : (cats.data ?? []).map((r) => ({
        name: String(r.name),
        group: (["needs", "wants", "savings"].includes(String(r.grp)) ? r.grp : "wants") as "needs" | "wants" | "savings",
        monthlyBudgetCents: r.monthly_budget_cents == null ? null : Number(r.monthly_budget_cents),
        icon: (r as { icon?: string | null }).icon ?? null,
        color: (r as { color?: string | null }).color ?? null,
      }));

  const prof = mapProfile(profile.data);
  const ruleList = (rules.data ?? []).map(mapRule);
  const overrideList = (overrides.data ?? []).map(mapOverride);
  const correctionList = (corrections.data ?? []).map(mapCorrection);
  // Categories you've set as not counted (work expenses and their reimbursements, a sinking fund).
  const excludedCategories = correctionList.filter((c) => c.kind === "preference" && c.matchKey.startsWith("exclude_category:") && (c.value as { on?: boolean })?.on !== false).map((c) => c.matchKey.slice(17));
  const excludedSet = new Set(excludedCategories);
  // Single transactions you excluded (work, reimbursed, paid from savings).
  const excludedTxns = new Set(correctionList.filter((c) => c.kind === "preference" && c.matchKey.startsWith("exclude_txn:")).map((c) => c.matchKey.slice(12)));
  // Your own next-month estimates, by name ("estimate_for:<clean name>").
  const monthEstimates = new Map(correctionList.filter((c) => c.kind === "preference" && c.matchKey.startsWith("estimate_for:")).map((c) => [c.matchKey.slice(13), Number((c.value as { cents?: number })?.cents ?? 0)]));
  // Your notes on transactions (kept beside them, so a bank sync never overwrites them).
  const txnNotes = new Map(correctionList.filter((c) => c.kind === "preference" && c.matchKey.startsWith("txn_note:")).map((c) => [c.matchKey.slice(9), String((c.value as { text?: string })?.text ?? "")]));
  // Trips and one-off buys you confirmed ("oneoff_txn:<id>" → its label): spent, but not "usual".
  const oneOffs = oneOffLabels(correctionList);
  // Charges you moved to the day they really happened ("txn_date:<id>"): kept apart, so a bank sync never undoes it.
  const movedTo = txnDates(correctionList);
  const txnList = (txns.data ?? [])
    .map(mapTransaction)
    .map((t) => (oneOffs.has(t.id) ? { ...t, oneOff: oneOffs.get(t.id)!, flexible: false } : t))
    .map((t) => ((t.category && excludedSet.has(t.category)) || excludedTxns.has(t.id) ? { ...t, excluded: true } : t))
    .map((t) => (txnNotes.get(t.id) ? { ...t, note: txnNotes.get(t.id) } : t))
    .map((t) => {
      const d = movedTo.get(t.id);
      return d && d !== t.date ? { ...t, date: d, postedOn: t.date } : t;
    })
    .map((t) => {
      const own = monthEstimates.get(cleanName(t.description));
      return own != null ? { ...t, monthEstimateCents: own } : t;
    });
  // A repeating item's real charge (any amount close enough) marks that date as done, so it's never counted twice.
  const auto = autoPosted(ruleList, txnList, overrideList, todayInZone(prof.timezone || "America/New_York"));
  return {
    categorySettings,
    excludedCategories,
    hiddenCategories: correctionList.filter((c) => c.kind === "preference" && c.matchKey.startsWith("hide_category:")).map((c) => c.matchKey.slice(14)),
    profile: prof,
    settings: mapSettings(settings.data, DEFAULT_SETTINGS),
    accounts: (accounts.data ?? []).map(mapAccount).map((a) => ({ ...a, name: niceName(a.name) })),
    rules: ruleList,
    overrides: [...overrideList, ...auto],
    transactions: planLinks(txnList, correctionList),
    transfers: (transfers.data ?? []).map(mapTransfer),
    statements: (statements.data ?? []).map(mapStatement),
    goals: (goals.data ?? []).map(mapGoal),
    calendarSources: (sources.data ?? []).map(mapCalendarSource),
    calendarEvents: (events.data ?? []).map(mapCalendarEvent),
    corrections: correctionList,
    decisions: (decisions.data ?? []).map(mapDecision),
    scenarios: (scenarios.data ?? []).map(mapScenario),
  };
}
