import { NextResponse, after } from "next/server";
import { pricePlans, plansWaiting } from "@/lib/ai/price-plans";
import { mobileSession, type MobileSession } from "@/lib/mobile/session";
import { aiConfigured, askFor } from "@/lib/ai/claude";
import { aiOnPref } from "@/lib/ai/state";
import { houseRules } from "@/lib/ai/facts";
import * as S from "@/lib/ai/schemas";
import { BUDGET_SYSTEM, GUARD_SYSTEM, TODAY_SYSTEM } from "@/lib/ai/prompts";
import { applyBudgetNotes, budgetFacts, budgetInputs, budgetNotesKey, checks, guardFacts, guardNoteKey, todayFacts, todayNoteKey, type BudgetNotes } from "@/lib/ai/notes";
import { buildDashboard } from "@/lib/view/dashboard";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

type SavedNote = { note: string; source: string };
type SavedBudget = { smart: BudgetNotes; source: string };
type Kind = "today" | "guard" | "budget";

/**
 * The smart notes in the iPhone app: this morning's note and "why it's tight" on Today, and the
 * month's read on Budget. The same facts, instructions and saved answers as the website, so both
 * show the same words. GET only reads what's saved and lists what's missing; POST { kind } writes
 * one missing note, counted against the same monthly smart help limit. Every number is checked.
 */
async function read(m: MobileSession) {
  const get = async <T,>(key: string) => ((await m.db.from("ai_cache").select("value").eq("key", key).maybeSingle()).data?.value as T | undefined) ?? null;
  const dash = buildDashboard(m.snapshot, m.today, 30, new Date());
  const missing: Kind[] = [];
  const tf = todayFacts(dash);
  const t = await get<SavedNote>(todayNoteKey(dash));
  if (!t) missing.push("today");
  const gf = guardFacts(m.snapshot, dash);
  const g = gf ? await get<SavedNote>(guardNoteKey(gf)) : null;
  if (gf && !g) missing.push("guard");
  const { plan, history, merchants } = budgetInputs(m.snapshot, m.today, new Date());
  const b = plan.categories.length ? await get<SavedBudget>(budgetNotesKey(plan)) : null;
  if (plan.categories.length && !b) missing.push("budget");
  const budget = b ? applyBudgetNotes(b.smart, b.source, plan) : null;
  return {
    dash, gf, plan, history, merchants, missing,
    out: {
      on: true,
      today: t && checks(t.note, tf) ? t.note.trim() : null,
      // Shown in the hero only when the day is lean or a shortfall is coming (as on the website).
      guard: g && gf && checks(g.note, gf) && (dash.lean || !!dash.plan.allowance.shortfallDate) ? g.note.trim() : null,
      budget: budget ? { headline: budget.headline, notes: budget.notes } : null,
      missing,
    },
  };
}

async function handle(req: Request, make: boolean) {
  const m = await mobileSession(req);
  if (m instanceof NextResponse) return m;
  if (!aiConfigured() || !aiOnPref(m.snapshot)) return NextResponse.json({ on: false, today: null, guard: null, budget: null, missing: [] });
  const r = await read(m);
  // The app's regular check also prices new plans that name a place, after the reply is sent. The
  // prices reach the app with its next sync. One run at a time.
  if (!make && plansWaiting(m.snapshot, m.today).length) {
    after(async () => {
      const lock = "plans_pricing";
      const { data: held } = await m.db.from("ai_cache").select("created_at").eq("key", lock).maybeSingle();
      if (held && Date.now() - new Date(held.created_at as string).getTime() < 3 * 60_000) return;
      await m.db.from("ai_cache").upsert({ key: lock, value: {}, created_at: new Date().toISOString() }, { onConflict: "user_id,key" });
      const { data: ok, error } = await m.db.rpc("ai_take", { p_feature: "events" });
      if (error || ok !== true) return;
      await pricePlans(m.db, m.snapshot, m.today);
    });
  }
  if (!make) return NextResponse.json(r.out);
  const body = (await req.json().catch(() => null)) as { kind?: string } | null;
  const kind = body?.kind as Kind | undefined;
  if (!kind || !r.missing.includes(kind)) return NextResponse.json(r.out);
  const { data: ok, error } = await m.db.rpc("ai_take", { p_feature: kind });
  if (error || ok !== true) return NextResponse.json({ ...r.out, reason: error ? "failed" : "limit" });
  const system = (s: string) => `${houseRules(m.snapshot)}\n${s}`;
  const save = (key: string, value: unknown) =>
    m.db.from("ai_cache").upsert({ key: key.slice(0, 200), value, created_at: new Date().toISOString() }, { onConflict: "user_id,key" });
  if (kind === "today") {
    const source = todayFacts(r.dash);
    const out = await askFor(S.todayNote, { system: system(TODAY_SYSTEM), prompt: source, maxTokens: 600 });
    if (!out) return NextResponse.json({ ...r.out, reason: "failed" });
    await save(todayNoteKey(r.dash), { note: out.note, source } satisfies SavedNote);
  } else if (kind === "guard" && r.gf) {
    const out = await askFor(S.guardNote, { system: system(GUARD_SYSTEM), prompt: r.gf, maxTokens: 800 });
    if (!out) return NextResponse.json({ ...r.out, reason: "failed" });
    await save(guardNoteKey(r.gf), { note: out.note, source: r.gf } satisfies SavedNote);
  } else if (kind === "budget") {
    const source = budgetFacts(r.plan, r.history, r.merchants, m.today);
    const out = await askFor(S.budgetNotes, { system: system(BUDGET_SYSTEM), prompt: source, maxTokens: 2_000 });
    if (!out) return NextResponse.json({ ...r.out, reason: "failed" });
    await save(budgetNotesKey(r.plan), { smart: out, source } satisfies SavedBudget);
  }
  return NextResponse.json((await read(m)).out);
}

export const GET = (req: Request) => handle(req, false);
export const POST = (req: Request) => handle(req, true);
