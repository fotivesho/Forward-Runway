"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getUser } from "@/lib/supabase/server";
import { getAppSession } from "@/lib/data/session";
import { addDays } from "@/lib/dates";
import { CATEGORY_LIST } from "@/lib/categories";
import { normalizeTitle } from "@/lib/calendar/estimate";
import { buildDashboard, buildEventViews } from "@/lib/view/dashboard";
import { cleanName } from "@/lib/view/recurring";
import { askFor, aiConfigured, type Image } from "@/lib/ai/claude";
import { aiOnPref } from "@/lib/ai/state";
import { houseRules, monthFacts, moneyFacts, namesToTidy, namesTried } from "@/lib/ai/facts";
import * as S from "@/lib/ai/schemas";
import { checkOneOffs, confirmedOneOffs, dismissedOneOffs, oneOffCandidates, type OneOffGroup } from "@/lib/ai/oneoffs";
import { insightFacts, insightsCacheKey } from "@/lib/ai/insights";
import { noticed } from "@/lib/view/noticed";
import { plansToPrice, plansTried, usualPlaces } from "@/lib/ai/plans";
import type { Snapshot } from "@/lib/data/snapshot";
import { budgetFacts, budgetInputs, budgetNotesKey, guardFacts, guardNoteKey, todayFacts, todayNoteKey, weekFacts, weekNoteKey, type BudgetNotes } from "@/lib/ai/notes";
import { checkFixes, merchantsToCheck, type CategoryFix } from "@/lib/ai/categories";
import { checkGroups, merchantNames } from "@/lib/ai/merchants";
import { askRequest, type AskContext } from "@/lib/ai/ask";
import { TRENDS_SYSTEM, trendFacts, trendsKey, type TrendsRead } from "@/lib/ai/trends";
import { checkMatches, matchCandidates, matchFacts, openMatches, type PlanMatch } from "@/lib/ai/match";

/**
 * Smart help (AI). Every feature reads the app's own numbers and explains, reads or tidies; none of them
 * does money math. Each request takes one from a monthly allowance (enforced in the database), and
 * answers that don't change during the day are saved so a page view never costs a second request.
 */
type Feature = "ask" | "explain" | "plan" | "names" | "events" | "draft" | "trips" | "insights" | "today" | "budget" | "categories" | "guard" | "week" | "match" | "trends" | "statement";
export type AiFail = { ok: false; reason: "setup" | "off" | "limit" | "failed"; message: string };
export type AiOk<T> = { ok: true; data: T };

const FAIL: Record<AiFail["reason"], string> = {
  setup: "Smart help isn't set up yet.",
  off: "Turn on smart help in Settings to use this.",
  limit: "You've used this month's smart help for this. It resets on the 1st.",
  failed: "Smart help couldn't answer just now. Try again in a moment.",
};
const fail = (reason: AiFail["reason"]): AiFail => ({ ok: false, reason, message: FAIL[reason] });

async function ready(feature: Feature | null) {
  if (!aiConfigured()) return fail("setup");
  const { supabase, user } = await getUser();
  if (!user) redirect("/login");
  const { snapshot, today } = await getAppSession();
  if (!aiOnPref(snapshot)) return fail("off");
  if (feature) {
    const { data, error } = await supabase.rpc("ai_take", { p_feature: feature });
    if (error || data !== true) return fail(error ? "failed" : "limit");
  }
  return { supabase, snapshot, today };
}
type Ready = Exclude<Awaited<ReturnType<typeof ready>>, AiFail>;
const isFail = (r: Awaited<ReturnType<typeof ready>>): r is AiFail => "ok" in r;

async function cached<T>(r: Ready, key: string): Promise<T | null> {
  const { data } = await r.supabase.from("ai_cache").select("value").eq("key", key).maybeSingle();
  return (data?.value as T | undefined) ?? null;
}
async function save(r: Ready, key: string, value: unknown) {
  await r.supabase.from("ai_cache").upsert({ key: key.slice(0, 200), value, created_at: new Date().toISOString() }, { onConflict: "user_id,key" });
}

function categories(s: Snapshot): string[] {
  const hidden = new Set(s.hiddenCategories ?? []);
  const own = (s.categorySettings ?? []).map((c) => c.name);
  return [...new Set([...CATEGORY_LIST, ...own])].filter((c) => !hidden.has(c) && !["Income", "Salary", "Card payment", "Transfer", "Savings"].includes(c));
}
const pickCategory = (s: Snapshot, c: string) => categories(s).find((x) => x.toLowerCase() === c.trim().toLowerCase()) ?? null;

/** Turn smart help on or off for this person. */
export async function setSmartHelp(on: boolean): Promise<{ ok: boolean }> {
  const { supabase, user } = await getUser();
  if (!user) redirect("/login");
  const { error } = await supabase.from("corrections").upsert({ kind: "preference", match_key: "ai_on", value: { on, at: new Date().toISOString() } }, { onConflict: "user_id,kind,match_key" });
  revalidatePath("/app", "layout");
  return { ok: !error };
}

/** How smart help writes (Settings). Notes already written are cleared, so the next ones use the new style. */
export async function setAiVoice(style: string): Promise<{ ok: boolean }> {
  const { supabase, user } = await getUser();
  if (!user) redirect("/login");
  if (!["plain", "friendly", "brief"].includes(style)) return { ok: false };
  const { error } = await supabase.from("corrections").upsert({ kind: "preference", match_key: "ai_voice", value: { style } }, { onConflict: "user_id,kind,match_key" });
  for (const p of ["today:", "guard:", "week:", "budget:", "month:", "trends:"]) await supabase.from("ai_cache").delete().like("key", `${p}%`);
  revalidatePath("/app", "layout");
  return { ok: !error };
}

export type MonthStory = { headline: string; story: string; next: string };

/** "Your month, explained": what's going on, connected, in a few sentences. Saved for the day. */
export async function explainMonth(fresh = false): Promise<AiOk<MonthStory> | AiFail> {
  const pre = await ready(null);
  if (isFail(pre)) return pre;
  const key = `month:${pre.today}`;
  if (!fresh) {
    const hit = await cached<MonthStory>(pre, key);
    if (hit) return { ok: true, data: hit };
  }
  const r = await ready("explain");
  if (isFail(r)) return r;
  const out = await askFor(S.monthStory, {
    system: houseRules(r.snapshot),
    prompt: `${monthFacts(r.snapshot, r.today)}\n\nExplain this person's month so far: connect what's going on (what's up, what's down, and why, if the facts show why) and what it means for the weeks ahead. Lead with what matters most. If things are fine, say so plainly. Keep it to 3 or 4 short sentences. Bills are paid on their due dates, so never call a bill high because of the day of the month.`,
    maxTokens: 3_000,
  });
  if (!out) return fail("failed");
  await save(r, key, out);
  return { ok: true, data: out };
}

export type Answer = { answer: string; followUps: string[] };

/** "Ask your money": a question about their own spending, answered from their numbers. */
export async function askMoney(question: string, context?: AskContext): Promise<AiOk<Answer> | AiFail> {
  if (String(question).trim().length < 3) return { ok: false, reason: "failed", message: "Ask a question about your money." };
  const r = await ready("ask");
  if (isFail(r)) return r;
  const a = askRequest(r.snapshot, r.today, question, context);
  const out = await askFor(S.answer, { system: a.system, prompt: a.prompt, maxTokens: 4_000, effort: "medium" });
  if (!out) return fail("failed");
  return { ok: true, data: { answer: out.answer, followUps: out.followUps.slice(0, 2) } };
}

export type PlanDraft = { title: string; date: string | null; cents: number | null; category: string | null; estimate?: string | null };

const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);

/** "Describe it or snap it": a plan from a sentence or a photo (a bill, a receipt, an invite). The forecast does the rest. */
export async function readPlan(text: string, image?: { mediaType: string; base64: string }): Promise<AiOk<PlanDraft> | AiFail> {
  const t = String(text ?? "").trim().slice(0, 400);
  if (!t && !image) return { ok: false, reason: "failed", message: "Describe it or add a photo." };
  if (image && (!IMAGE_TYPES.has(image.mediaType) || image.base64.length > 6_000_000)) return { ok: false, reason: "failed", message: "Use a JPEG, PNG or WebP photo under 4 MB." };
  const r = await ready("plan");
  if (isFail(r)) return r;
  const out = await askFor(S.planRead, {
    system: `${houseRules(r.snapshot)}\nYou read a planned purchase, bill or event from what the person typed or a photo, and fill in its fields. Today is ${r.today}; turn relative dates ("next Friday", "in March") into the next matching date on or after today. For a bill, use the amount due and the due date. If they didn't say what it costs, give your ballpark for it (the place they named, how many people), and mark it as estimated.`,
    prompt: `Categories: ${categories(r.snapshot).join(", ")}.\n\n${t ? `They wrote: ${t}` : "Read the photo."}`,
    image: image as Image | undefined,
    maxTokens: 2_000,
  });
  if (!out || !out.found) return { ok: false, reason: "failed", message: "Couldn't find a plan in that. Try adding what it is, when and about how much." };
  const date = /^\d{4}-\d{2}-\d{2}$/.test(out.date) && out.date >= r.today && out.date <= addDays(r.today, 730) ? out.date : null;
  const cents = out.amountDollars > 0 && out.amountDollars < 1_000_000 ? Math.round(out.amountDollars * 100) : null;
  const estimate = out.estimated && cents ? out.basis.trim().slice(0, 90) || "Smart estimate" : null;
  return { ok: true, data: { title: out.title.trim().slice(0, 80) || "Plan", date, cents, category: pickCategory(r.snapshot, out.category), estimate } };
}

/** How many bank names could be tidied (for the banner). */
export async function namesWaiting(): Promise<number> {
  if (!aiConfigured()) return 0;
  const { snapshot } = await getAppSession();
  if (!aiOnPref(snapshot)) return 0;
  return namesToTidy(snapshot, namesTried(snapshot), 60).length;
}

/** Tidy bank names ("SQ *BLUE BTL 0423" → "Blue Bottle Coffee") and fill in missing categories. Yours are never changed. */
export async function tidyBankNames(): Promise<AiOk<{ renamed: number; categorized: number }> | AiFail> {
  const r = await ready("names");
  if (isFail(r)) return r;
  const raw = namesToTidy(r.snapshot, namesTried(r.snapshot), 60);
  if (!raw.length) return { ok: true, data: { renamed: 0, categorized: 0 } };
  const out = await askFor(S.tidyNames, {
    system: `${houseRules(r.snapshot)}\nYou turn messy bank transaction text into the clean business name a person would recognize, and pick a category when it's clear. Drop store numbers, card codes, city/state and processor prefixes (SQ *, TST*, POS). Don't guess wildly: keep the original if unsure.`,
    prompt: `Categories: ${categories(r.snapshot).join(", ")}.\n\nNames:\n${raw.map((d) => `- ${d}`).join("\n")}`,
    maxTokens: 8_000,
  });
  if (!out) return fail("failed");
  let renamed = 0;
  let categorized = 0;
  const asked = new Set(raw);
  for (const n of out.names) {
    if (!asked.has(n.raw)) continue;
    const name = n.name.trim().replace(/\s+/g, " ").slice(0, 120);
    const category = pickCategory(r.snapshot, n.category);
    const rows = r.snapshot.transactions.filter((t) => t.description.trim() === n.raw);
    if (name && name !== n.raw) {
      const { error } = await r.supabase.from("transactions").update({ description: name }).in("id", rows.map((t) => t.id));
      if (!error) renamed += rows.length;
      await r.supabase.from("corrections").upsert({ kind: "preference", match_key: `name_for:${n.raw.trim().toLowerCase().slice(0, 190)}`, value: { name, by: "ai" } }, { onConflict: "user_id,kind,match_key" });
    }
    // Only fill a category that's missing or "Other": a category you chose (or your bank's) stays.
    const blank = rows.filter((t) => !t.category || t.category === "Other" || t.category === "Uncategorized");
    if (category && blank.length) {
      const { error } = await r.supabase.from("transactions").update({ category }).in("id", blank.map((t) => t.id));
      if (!error) categorized += blank.length;
      const dir = rows[0]?.direction ?? "out";
      const key = cleanName(name || n.raw) || (name || n.raw).trim().toLowerCase();
      const { data: has } = await r.supabase.from("corrections").select("id").eq("kind", "preference").eq("match_key", `category_for:${dir}:${key}`.slice(0, 200)).maybeSingle();
      if (!has) await r.supabase.from("corrections").insert({ kind: "preference", match_key: `category_for:${dir}:${key}`.slice(0, 200), value: { category, by: "ai" } });
    }
  }
  // Each name is tried once, so the banner doesn't keep asking about ones that are already as clean as they get.
  await r.supabase.from("corrections").upsert(raw.map((d) => ({ kind: "preference", match_key: `name_tried:${d.toLowerCase().slice(0, 180)}`, value: {} })), { onConflict: "user_id,kind,match_key" });
  revalidatePath("/app", "layout");
  return { ok: true, data: { renamed, categorized } };
}

const MERCHANTS_KEY = "merchants:v1";

/**
 * Which of your merchant names are the same company ("NFLX DIGITAL" and "Netflix", two spellings of the
 * Dept. of Education). Saved as merchant aliases, so history, repeating suggestions and "set up twice?"
 * treat them as one. Only names are sent. Runs again after a month, or when several new names show up.
 */
export async function matchMerchants(): Promise<AiOk<{ matched: number; fresh: boolean }> | AiFail> {
  const pre = await ready(null);
  if (isFail(pre)) return pre;
  const names = merchantNames(pre.snapshot, pre.today);
  const saved = await cached<{ at: string; keys: string[] }>(pre, MERCHANTS_KEY);
  const seen = new Set(saved?.keys ?? []);
  const unseen = names.filter((n) => !seen.has(n.key)).length;
  if (names.length < 2 || (saved && saved.at >= addDays(pre.today, -30) && unseen < 5)) return { ok: true, data: { matched: 0, fresh: false } };
  const r = await ready("names");
  if (isFail(r)) return r;
  const out = await askFor(S.merchantGroups, {
    system: `${houseRules(r.snapshot)}
You match bank statement names that are the same company or the same bill: different spellings, abbreviations, processor codes or a payment from another account ("NFLX DIGITAL" and "netflix"; "dept education student" and "department education"). Different products from the same company are fine together. Never group different companies, and never group a store with a payment app or card (Venmo, PayPal, Apple Pay) unless the name says the same store. If unsure, leave it out.`,
    prompt: `Merchant keys (key | how it appears):\n${names.map((n) => `${n.key} | ${n.sample}`).join("\n")}`,
    maxTokens: 4_000,
  });
  if (!out) return fail("failed");
  const aliases = checkGroups(out.groups, names);
  if (aliases.length) {
    await r.supabase.from("corrections").upsert(
      aliases.map((a) => ({ kind: "preference", match_key: `merchant_alias:${a.from}`.slice(0, 200), value: { as: a.as, name: a.name, by: "ai" } })),
      { onConflict: "user_id,kind,match_key" },
    );
  }
  await save(r, MERCHANTS_KEY, { at: r.today, keys: names.map((n) => n.key) });
  if (aliases.length) revalidatePath("/app", "layout");
  return { ok: true, data: { matched: aliases.length, fresh: aliases.length > 0 } };
}

/** "Not the same": undo a merchant match, and never make it again. */
export async function unmatchMerchant(from: string): Promise<{ ok: boolean }> {
  const r = await ready(null);
  if (isFail(r)) return { ok: false };
  const k = String(from).trim().toLowerCase().slice(0, 180);
  if (!k) return { ok: false };
  await r.supabase.from("corrections").delete().eq("kind", "preference").eq("match_key", `merchant_alias:${k}`);
  const { error } = await r.supabase.from("corrections").upsert({ kind: "preference", match_key: `merchant_alias_no:${k}`, value: {} }, { onConflict: "user_id,kind,match_key" });
  revalidatePath("/app", "layout");
  return { ok: !error };
}

/** Plans with no basis for a cost yet ("Sam's thing", "Pottery"): a sensible guess each, labelled as a guess. */
export async function guessPlanCosts(): Promise<AiOk<{ guessed: number }> | AiFail> {
  const r = await ready("events");
  if (isFail(r)) return r;
  const open = plansToPrice(buildEventViews(r.snapshot, r.today, r.today, addDays(r.today, 90)), r.today, plansTried(r.snapshot)).slice(0, 30);
  if (!open.length) return { ok: true, data: { guessed: 0 } };
  const places = usualPlaces(r.snapshot, r.today);
  const out = await askFor(S.eventGuesses, {
    system: `${houseRules(r.snapshot)}
You price someone's upcoming plans from their calendar. When a plan names a place (a restaurant, bar, venue, hotel, show or destination), price that actual place from what you know about it: its price level and what people typically spend there, with tax and tip, for everyone the title mentions ("for 2", "with Sam and Priya" = 3). If you don't know the place, use what the name suggests (a wine bar, a steakhouse) and the city they likely live in, and set specific to false. Work items, reminders and free things cost nothing. A meal cooked at home (named by what's in it, like "chicken, broccoli & rice", or "cook dinner") costs nothing extra: their usual groceries already count it.`,
    prompt: [
      `Their time zone: ${r.snapshot.profile.timezone || "America/New_York"}.`,
      places.length ? `Places they often spend (to tell which city they're in): ${places.join(", ")}.` : "",
      `Categories: ${categories(r.snapshot).join(", ")}.`,
      "",
      "Plans (title | date | location | the app's current estimate):",
      ...open.map((v) => `- ${v.event.title.trim()} | ${v.event.date} | ${v.event.location ?? ""} | ${v.estimate.needsInput ? "none" : `$${Math.round(v.estimate.cents / 100)} (${v.estimate.basis})`}`),
    ].join("\n"),
    maxTokens: 4_000,
  });
  if (!out) return fail("failed");
  // Remember every plan it looked at, priced or not, so the banner doesn't keep offering them.
  await r.supabase.from("corrections").upsert(
    [...new Set(open.map((v) => normalizeTitle(v.event.title).slice(0, 180)))].filter(Boolean).map((k) => ({ kind: "preference", match_key: `plan_priced:${k}`, value: { at: r.today } })),
    { onConflict: "user_id,kind,match_key" },
  );
  const byTitle = new Map(open.map((v) => [v.event.title.trim(), v]));
  let guessed = 0;
  for (const g of out.events) {
    const v = byTitle.get(g.title.trim());
    const key = normalizeTitle(g.title).slice(0, 200);
    if (!v || !key) continue;
    // A generic plan keeps the app's own estimate; smart help only fills gaps and prices real places.
    if (!g.specific && !v.estimate.needsInput) continue;
    const cents = g.spending ? Math.max(0, Math.min(1_000_000, Math.round(g.dollars) * 100)) : 0;
    const value = g.spending && cents > 0
      ? { estimateCents: cents, category: pickCategory(r.snapshot, g.category) ?? v.estimate.category, ai: true, basis: g.basis.trim().slice(0, 90) || null }
      : { estimateCents: 0, notSpending: true, ai: true };
    // Never over something you entered; a smart guess can be refreshed.
    const { data: has } = await r.supabase.from("corrections").select("id, value").eq("kind", "event_estimate").eq("match_key", key).maybeSingle();
    if (has && !(has.value as { ai?: boolean } | null)?.ai) continue;
    const { error } = has
      ? await r.supabase.from("corrections").update({ value }).eq("id", has.id)
      : await r.supabase.from("corrections").insert({ kind: "event_estimate", match_key: key, value });
    if (!error) guessed++;
  }
  revalidatePath("/app", "layout");
  return { ok: true, data: { guessed } };
}

export type Draft = { subject: string; message: string };

/** A ready-to-send message: cancel a subscription, or ask for the old price back. */
export async function draftMessage(kind: "cancel" | "price", name: string, cents: number, oldCents?: number): Promise<AiOk<Draft> | AiFail> {
  const n = String(name).trim().slice(0, 80);
  if (!n || !Number.isFinite(cents)) return fail("failed");
  const r = await ready("draft");
  if (isFail(r)) return r;
  const money = (c: number) => `$${(c / 100).toFixed(2)}`;
  const ask =
    kind === "cancel"
      ? `Write a message to ${n} cancelling the subscription (${money(cents)} a month), effective at the end of the current billing period, asking for written confirmation.`
      : `Write a message to ${n}: the price went from ${money(oldCents ?? cents)} to ${money(cents)} a month. Ask politely to keep the old price or for a loyalty offer, and say they'll cancel otherwise.`;
  const out = await askFor(S.draft, { system: houseRules(r.snapshot), prompt: `${ask} Keep it under 120 words. Use [Your name] and [Account email] for details they fill in.`, maxTokens: 2_000 });
  if (!out) return fail("failed");
  return { ok: true, data: out };
}

export type OneOffSuggestions = { at: string; groups: OneOffGroup[] };
const ONEOFF_KEY = "oneoffs:v1";

/** Saved suggestions (no request). Null when there are none yet or they're over a week old. */
export async function oneOffSuggestions(): Promise<OneOffSuggestions | null> {
  const r = await ready(null);
  if (isFail(r)) return null;
  const saved = await cached<OneOffSuggestions>(r, ONEOFF_KEY);
  if (!saved || saved.at < addDays(r.today, -7)) return null;
  // Drop what's been confirmed or dismissed since.
  const known = new Set(r.snapshot.transactions.filter((t) => !t.oneOff).map((t) => t.id));
  const no = dismissedOneOffs(r.snapshot);
  return { at: saved.at, groups: saved.groups.filter((g) => !no.has(g.key) && g.ids.every((id) => known.has(id))) };
}

/** Look through recent charges for trips and one-off buys to keep out of what's usual. Saved for a week. */
export async function spotOneOffs(): Promise<AiOk<OneOffSuggestions> | AiFail> {
  const r = await ready("trips");
  if (isFail(r)) return r;
  const { refs, lines } = oneOffCandidates(r.snapshot, r.today);
  if (lines.length < 5) {
    const empty = { at: r.today, groups: [] };
    await save(r, ONEOFF_KEY, empty);
    return { ok: true, data: empty };
  }
  const out = await askFor(S.oneOffs, {
    system: `${houseRules(r.snapshot)}
You find spending that isn't part of someone's normal life, so it doesn't skew their usual numbers:
- Trips: several charges while away from home (hotels, flights, car rental, and meals or shops in another city or country), within a few weeks.
- One-offs: a single big purchase that won't repeat soon (a laptop, furniture, a big online order, a repair).
Don't group everyday habits (groceries, coffee, local restaurants, gas, rideshare at home), bills or subscriptions. Only include what you're fairly sure of; an empty list is fine.`,
    prompt: `Charges from the last 6 months (ref | date | description | category | amount):\n${lines.join("\n")}`,
    maxTokens: 4_000,
  });
  if (!out) return fail("failed");
  const data = { at: r.today, groups: checkOneOffs(out.groups, refs, dismissedOneOffs(r.snapshot)).slice(0, 8) };
  await save(r, ONEOFF_KEY, data);
  return { ok: true, data };
}

export type SavedInsights = { smart: { items: Array<{ id: string; title: string; detail: string }>; drop: string[] }; source: string };

/** The day's insight list, keyed by what's in it (a new finding means a fresh read). */
export async function insightsKey(): Promise<string | null> {
  const r = await ready(null);
  if (isFail(r)) return null;
  return insightsCacheKey(r.today, noticed(r.snapshot, r.today));
}

/** Smart insights: read the engine's findings together and say them better. Saved for the day. */
export async function smartenInsights(): Promise<AiOk<{ key: string }> | AiFail> {
  const pre = await ready(null);
  if (isFail(pre)) return pre;
  const items = noticed(pre.snapshot, pre.today);
  const key = insightsCacheKey(pre.today, items);
  if (!items.length || (await cached<SavedInsights>(pre, key))) return { ok: true, data: { key } };
  const r = await ready("insights");
  if (isFail(r)) return r;
  const pending = (await oneOffSuggestions())?.groups ?? [];
  const source = insightFacts(items, confirmedOneOffs(r.snapshot), pending);
  const out = await askFor(S.smartInsights, {
    system: `${houseRules(r.snapshot)}
You turn what a money app found into the few insights a person actually wants: clear, specific, in order of what matters to them.
- Keep the app's numbers exactly; never compute new ones.
- If a finding is really about a trip or one-off (theirs, or one waiting to be confirmed), say so, or drop it if it's misleading.
- Merge findings that tell one story. Drop repeats. Keep good news when it's real.
- No advice to cut a budget as if decided, no shaming.`,
    prompt: source,
    maxTokens: 3_000,
  });
  if (!out) return fail("failed");
  await save(r, key, { smart: out, source } satisfies SavedInsights);
  return { ok: true, data: { key } };
}

/* ------------------------------------------------------------------ Smart notes */

export type SavedNote = { note: string; source: string };
export type SavedBudgetNotes = { smart: BudgetNotes; source: string };

/** This morning's note on Today: the one thing worth knowing, said like a friend. Saved until the facts change. */
export async function morningNote(): Promise<AiOk<{ key: string; fresh: boolean }> | AiFail> {
  const pre = await ready(null);
  if (isFail(pre)) return pre;
  const m = buildDashboard(pre.snapshot, pre.today, 30, new Date());
  const key = todayNoteKey(m);
  if (await cached<SavedNote>(pre, key)) return { ok: true, data: { key, fresh: false } };
  const r = await ready("today");
  if (isFail(r)) return r;
  const source = todayFacts(m);
  const out = await askFor(S.todayNote, {
    system: `${houseRules(r.snapshot)}
You write the short note at the top of their Today screen each morning: at most 2 sentences, about 25 words. Pick the single thing worth knowing: a payday close by, a big bill or plan this week, a tight stretch, or simply that it's an easy week. Don't restate today's limit as a number; the screen already shows it big. If nothing stands out, say it's a calm week in a fresh way.`,
    prompt: source,
    maxTokens: 600,
  });
  if (!out) return fail("failed");
  await save(r, key, { note: out.note, source } satisfies SavedNote);
  return { ok: true, data: { key, fresh: true } };
}

/** "In plain words": why money's tight right now (lean days, a cash dip, a card bill), and the one fix. Saved until the facts change. */
export async function guardrailNote(): Promise<AiOk<{ key: string; fresh: boolean }> | AiFail> {
  const pre = await ready(null);
  if (isFail(pre)) return pre;
  const m = buildDashboard(pre.snapshot, pre.today, 30, new Date());
  const source = guardFacts(pre.snapshot, m);
  if (!source) return { ok: true, data: { key: "", fresh: false } };
  const key = guardNoteKey(source);
  if (await cached<SavedNote>(pre, key)) return { ok: true, data: { key, fresh: false } };
  const r = await ready("guard");
  if (isFail(r)) return r;
  const out = await askFor(S.guardNote, {
    system: `${houseRules(r.snapshot)}
The app's guardrails say money is tight. You explain why in one or two calm sentences a person gets at a glance, then the one thing that fixes it (move money in by a date, or spend a little less a day on a card until it closes). Connect cause and effect ("you're lean because…"). Never alarming, never shaming, no jargon like "allowance" or "horizon". Don't restate today's limit.`,
    prompt: source,
    maxTokens: 800,
  });
  if (!out) return fail("failed");
  await save(r, key, { note: out.note, source } satisfies SavedNote);
  return { ok: true, data: { key, fresh: true } };
}

export type SavedWeek = { headline: string; note: string; source: string };

/** The Sunday check-in: the week behind and the week ahead, kindly. Saved until the facts change. */
export async function weekNote(): Promise<AiOk<{ key: string; fresh: boolean }> | AiFail> {
  const pre = await ready(null);
  if (isFail(pre)) return pre;
  const m = buildDashboard(pre.snapshot, pre.today, 30, new Date());
  const source = weekFacts(pre.snapshot, m);
  const key = weekNoteKey(source, pre.today);
  if (await cached<SavedWeek>(pre, key)) return { ok: true, data: { key, fresh: false } };
  const r = await ready("week");
  if (isFail(r)) return r;
  const out = await askFor(S.weekNote, {
    system: `${houseRules(r.snapshot)}
You write their weekly check-in, like a friend who's good with money: what went well first (if anything did), what stood out (a category well above usual, a plan that ran over or under), then what next week holds (a payday, a big bill, plans). Calm and encouraging, never scolding. If the week was quiet, say so warmly.`,
    prompt: source,
    maxTokens: 1_000,
  });
  if (!out) return fail("failed");
  await save(r, key, { headline: out.headline, note: out.note, source } satisfies SavedWeek);
  return { ok: true, data: { key, fresh: true } };
}

/** The budget in words: why each category is set where it is this month. Saved until the budget changes. */
export async function explainBudget(): Promise<AiOk<{ key: string; fresh: boolean }> | AiFail> {
  const pre = await ready(null);
  if (isFail(pre)) return pre;
  const { plan, history, merchants } = budgetInputs(pre.snapshot, pre.today, new Date());
  const key = budgetNotesKey(plan);
  if (!plan.categories.length || (await cached<SavedBudgetNotes>(pre, key))) return { ok: true, data: { key, fresh: false } };
  const r = await ready("budget");
  if (isFail(r)) return r;
  const source = budgetFacts(plan, history, merchants, pre.today);
  const out = await askFor(S.budgetNotes, {
    system: `${houseRules(r.snapshot)}
You write the one-glance read of their month on the Budget screen. They can already see every budget and total; your job is the meaning they'd miss.
Headline: at most 2 short sentences, about 30 words. Say where the month stands and why, then what's ahead or the one choice that matters. Pick the single most useful thing:
- a category running ahead of pace or over, and what's driving it (name the place or plan);
- plans still coming that will use up what looks like room ("Saturday's Mitsuru dinner is still to come, so Dining's $120 left is mostly spoken for");
- a seasonal month read against the same month last year, never against the month before ("Gifts at $700 is about what last December took");
- or, when everything's on pace, say so plainly in one sentence and name what's left to come.
Notes per category: only where there's something they'd want to know (pace, a plan inside, a place driving it, a season). At most 14 words. Skip the rest.
Never describe where a budget came from ("your own numbers", "set by you", "predicted"), never say "line", "sitting alongside", "budget is mostly", and never compare December with November or any holiday month with the month before it. Never second-guess an amount or tell them to cut it; you may name the choice ("if you want room for X, Dining's where it is"). Don't mention money left unassigned.`,
    prompt: source,
    maxTokens: 2_000,
  });
  if (!out) return fail("failed");
  await save(r, key, { smart: out, source } satisfies SavedBudgetNotes);
  return { ok: true, data: { key, fresh: true } };
}

export type CategorySuggestions = { at: string; fixes: CategoryFix[] };
const CATFIX_KEY = "catfix:v1";

/** Saved category suggestions (no request), minus any you've answered since. */
export async function categorySuggestions(): Promise<CategorySuggestions | null> {
  const r = await ready(null);
  if (isFail(r)) return null;
  const saved = await cached<CategorySuggestions>(r, CATFIX_KEY);
  if (!saved || saved.at < addDays(r.today, -14)) return null;
  const open = new Set(merchantsToCheck(r.snapshot, r.today, 400).map((m) => `${m.key}|${m.category}`));
  return { at: saved.at, fixes: saved.fixes.filter((f) => open.has(`${f.key}|${f.from}`)) };
}

/** Read your merchants and suggest better categories where your bank filed them oddly. Saved for two weeks. */
export async function checkCategories(): Promise<AiOk<CategorySuggestions> | AiFail> {
  const r = await ready("categories");
  if (isFail(r)) return r;
  const merchants = merchantsToCheck(r.snapshot, r.today);
  const cats = categories(r.snapshot);
  if (merchants.length < 3) {
    const empty = { at: r.today, fixes: [] };
    await save(r, CATFIX_KEY, empty);
    return { ok: true, data: empty };
  }
  const out = await askFor(S.categoryFixes, {
    system: `${houseRules(r.snapshot)}
You check how someone's bank filed their spending. Flag only merchants that are clearly in the wrong category (a grocery store under Shopping, a gym under Entertainment, a pharmacy under Dining). If a merchant could fairly be either, leave it. Never move anything into or out of bills, transfers or savings.`,
    prompt: `Categories: ${cats.join(", ")}.\n\nMerchants (merchant key | how it appears on the statement | current category):\n${merchants.map((m) => `${m.key} | ${m.sample} | ${m.category}`).join("\n")}`,
    maxTokens: 3_000,
  });
  if (!out) return fail("failed");
  const data = { at: r.today, fixes: checkFixes(out.fixes, merchants, cats).slice(0, 12) };
  await save(r, CATFIX_KEY, data);
  return { ok: true, data };
}

/** Yes to a suggestion: move that merchant's spending and remember it for new charges. No: never suggest it again. */
export async function answerCategoryFix(key: string, to: string | null): Promise<{ ok: boolean; count?: number }> {
  const r = await ready(null);
  if (isFail(r)) return { ok: false };
  const k = String(key).trim().toLowerCase().slice(0, 150);
  if (!k) return { ok: false };
  if (to == null) {
    const { error } = await r.supabase.from("corrections").upsert({ kind: "preference", match_key: `catfix_no:${k}`, value: {} }, { onConflict: "user_id,kind,match_key" });
    return { ok: !error };
  }
  const category = pickCategory(r.snapshot, to);
  if (!category) return { ok: false };
  const ids = r.snapshot.transactions.filter((t) => t.direction === "out" && cleanName(t.description) === k).map((t) => t.id);
  for (let i = 0; i < ids.length; i += 200) {
    const { error } = await r.supabase.from("transactions").update({ category }).in("id", ids.slice(i, i + 200));
    if (error) return { ok: false };
  }
  // Saying yes makes it yours: new charges from this merchant land here too.
  await r.supabase.from("corrections").upsert({ kind: "preference", match_key: `category_for:out:${k}`.slice(0, 200), value: { category } }, { onConflict: "user_id,kind,match_key" });
  revalidatePath("/app", "layout");
  return { ok: true, count: ids.length };
}

/* ------------------------------------------------------------------ Smart plan matching */

export type MatchSuggestions = { at: string; matches: PlanMatch[] };
const MATCH_KEY = "planmatch:v1";

/** Saved match suggestions (no request), minus the ones answered or matched since. */
export async function matchSuggestions(): Promise<MatchSuggestions | null> {
  const r = await ready(null);
  if (isFail(r)) return null;
  const saved = await cached<MatchSuggestions>(r, MATCH_KEY);
  if (!saved || saved.at < addDays(r.today, -3)) return null;
  return { at: saved.at, matches: openMatches(saved.matches, r.snapshot, r.today) };
}

/** For finished plans the app couldn't match: which nearby charge it most likely was. Saved for a few days. */
export async function matchPlans(): Promise<AiOk<MatchSuggestions> | AiFail> {
  const pre = await ready(null);
  if (isFail(pre)) return pre;
  const plans = matchCandidates(pre.snapshot, pre.today);
  if (!plans.length) {
    const empty = { at: pre.today, matches: [] };
    await save(pre, MATCH_KEY, empty);
    return { ok: true, data: empty };
  }
  const r = await ready("match");
  if (isFail(r)) return r;
  const out = await askFor(S.planMatches, {
    system: `${houseRules(r.snapshot)}
You match someone's finished plans to the card or bank charge that paid for them. Bank text rarely looks like the plan: a restaurant's legal name, a payment processor prefix (SQ *, TST*), an airline for a trip, a ticket site for a show. Pick a charge only when it clearly fits the plan (the kind of place, the date, an amount close to what was planned). If none clearly fits, leave the plan out.`,
    prompt: `Plans (ref | title @ place | date | planned | category), each followed by charges around it (ref | date | description | category | amount):\n${matchFacts(plans)}`,
    maxTokens: 2_000,
  });
  if (!out) return fail("failed");
  const data = { at: r.today, matches: checkMatches(out.matches, plans) };
  await save(r, MATCH_KEY, data);
  return { ok: true, data };
}

/* ------------------------------------------------------------------ Your trends, read */

export type SavedTrends = { smart: TrendsRead; source: string };

/** Six months of trends and patterns, read together: a summary, what stands out, a few ideas. Saved for the month. */
export async function readTrends(): Promise<AiOk<{ key: string; fresh: boolean }> | AiFail> {
  const pre = await ready(null);
  if (isFail(pre)) return pre;
  const source = trendFacts(pre.snapshot, pre.today);
  if (!source) return { ok: true, data: { key: "", fresh: false } };
  const key = trendsKey(source, pre.today);
  if (await cached<SavedTrends>(pre, key)) return { ok: true, data: { key, fresh: false } };
  const r = await ready("trends");
  if (isFail(r)) return r;
  const out = await askFor(S.trendsRead, {
    system: `${houseRules(r.snapshot)}
${TRENDS_SYSTEM}`,
    prompt: source,
    maxTokens: 2_500,
  });
  if (!out) return fail("failed");
  await save(r, key, { smart: out, source } satisfies SavedTrends);
  return { ok: true, data: { key, fresh: true } };
}

/* ------------------------------------------------------------------ Reading a statement */

/**
 * A statement as a PDF or photo (when there's no CSV to export): smart help reads the activity lines,
 * then they're saved exactly like a CSV import (your category rules apply, anything already here is
 * skipped). Every amount comes from the statement itself.
 */
export async function readStatementFile(accountId: string, file: { mediaType: string; base64: string }): Promise<{ ok: boolean; message: string; added?: number }> {
  if (!/^[0-9a-f-]{36}$/i.test(String(accountId))) return { ok: false, message: "That account wasn't found." };
  const pdf = file?.mediaType === "application/pdf";
  if (!file || (!pdf && !IMAGE_TYPES.has(file.mediaType)) || typeof file.base64 !== "string" || file.base64.length > 6_000_000) {
    return { ok: false, message: "Use a PDF, or a JPEG or PNG photo, under 4 MB." };
  }
  const r = await ready("statement");
  if (isFail(r)) return { ok: false, message: r.message };
  const acct = r.snapshot.accounts.find((a) => a.id === accountId);
  if (!acct) return { ok: false, message: "That account wasn't found." };
  const card = acct.kind === "credit_card";
  const out = await askFor(S.statementRead, {
    system: `You read a ${card ? "credit card" : "bank account"} statement and list its transactions exactly as printed. Never invent or round a line; if a line can't be read, leave it out. Today is ${r.today}.`,
    prompt: `List every transaction on this ${card ? "card" : "bank"} statement.`,
    ...(pdf ? { pdf: file.base64 } : { image: file as Image }),
    maxTokens: 16_000,
  });
  if (!out) return { ok: false, message: FAIL.failed };
  if (!out.found || !out.transactions.length) return { ok: false, message: "Couldn't find transactions in that. Try the statement's activity pages, or a clearer photo." };
  const { rowsFromRead } = await import("@/lib/import/statement");
  const rows = rowsFromRead(out.transactions.filter((t) => t.date <= addDays(r.today, 1)), card, accountId.slice(0, 8));
  if (!rows.rows.length) return { ok: false, message: "Couldn't read dates and amounts in that. Try a clearer copy." };
  const { saveImported } = await import("@/lib/import/save");
  return saveImported(r.supabase, (await getUser()).user!.id, accountId, acct.balanceAsOf ?? null, rows);
}
