import "server-only";
import webpush from "web-push";
import { createClient as createSupabase } from "@supabase/supabase-js";
import { DB_SCHEMA, SUPABASE_URL } from "../supabase/config";
import { loadSnapshot } from "../data/load";
import { buildDashboard } from "../view/dashboard";
import { formatCents } from "../money";
import { todayInZone } from "../dates";
import type { AppSupabaseClient } from "../supabase/server";
import { addDays, dayOfWeek } from "../dates";
import { spentOn } from "../engine/spending";
import { toEngineInput, type Snapshot } from "../data/snapshot";
import { streak, weekRecap } from "../view/streak";
import { askFor } from "../ai/claude";
import { aiOnPref } from "../ai/state";
import { houseRules, monthFacts } from "../ai/facts";
import * as z from "zod/v4";

const recapLine = z.object({ body: z.string().describe("One or two short sentences, under 160 characters.") });

/** Sundays, with smart help on: the week in a sentence, written from the same numbers. Falls back to the plain recap. */
async function smartRecap(s: Snapshot, today: string, plain: { title: string; body: string }): Promise<{ title: string; body: string }> {
  if (dayOfWeek(today) !== 0 || !aiOnPref(s) || !plain.title.startsWith("Your week")) return plain;
  const w = weekRecap(s, today);
  const out = await askFor(recapLine, {
    system: houseRules(s),
    prompt: `${monthFacts(s, today)}\n\nThis week: ${w.under} of ${w.days.length} days under the daily limit; spent ${usd(w.spentCents)} against ${usd(w.limitCents)}.\n\nWrite the body of a Sunday-evening notification: how the week went and the one thing worth knowing for next week. No greeting.`,
    maxTokens: 1_500,
  });
  return out?.body ? { title: plain.title, body: out.body.slice(0, 180) } : plain;
}

/**
 * The morning number: once a day, to each device that turned it on, "Today's limit: $56" and the
 * one thing worth knowing about the day. Needs VAPID keys (NEXT_PUBLIC_VAPID_PUBLIC_KEY,
 * VAPID_PRIVATE_KEY) and the service key on the server; off until they're set.
 */
export function pushReady(): boolean {
  return !!(process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY && process.env.SUPABASE_SERVICE_ROLE_KEY && SUPABASE_URL);
}

/** The words of one user's morning note. */
export function morningMessage(m: ReturnType<typeof buildDashboard>, today: string): { title: string; body: string } {
  const cap = m.plan.todayCap;
  const reason = cap.reasons?.[0];
  const plan = m.allEvents.find((v) => v.event.date === today);
  const extra = plan ? `${plan.event.title} today` : reason ?? (m.nextPayday ? `Payday ${m.nextPayday.slice(5).replace("-", "/")}` : "");
  return { title: `Today's limit: ${formatCents(Math.max(0, m.spendToday.cents)).replace(/\.00$/, "")}`, body: extra || "Tap to see your day." };
}

export async function sendMorningNotes(): Promise<{ users: number; sent: number; removed: number }> {
  if (!pushReady()) return { users: 0, sent: 0, removed: 0 };
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || "mailto:hello@runwaytomorrow.com", process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY!, process.env.VAPID_PRIVATE_KEY!);
  const db = createSupabase(SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { db: { schema: DB_SCHEMA }, auth: { persistSession: false, autoRefreshToken: false } });
  const { data: subs } = await db.from("push_subscriptions").select("id, user_id, endpoint, p256dh, auth, last_sent_on");
  const byUser = new Map<string, NonNullable<typeof subs>>();
  for (const s of subs ?? []) byUser.set(String(s.user_id), [...(byUser.get(String(s.user_id)) ?? []), s]);
  let sent = 0;
  let removed = 0;
  for (const [userId, list] of byUser) {
    try {
      const snapshot = await loadSnapshot(db as unknown as AppSupabaseClient, userId);
      const today = todayInZone(snapshot.profile.timezone || "America/New_York");
      const due = list.filter((s) => s.last_sent_on !== today);
      if (!due.length) continue;
      const m = buildDashboard(snapshot, today, 30, new Date());
      const msg = morningMessage(m, today);
      // The morning's limit is the one the day is measured against.
      const cap = m.plan.todayCap;
      const key = `limit_log:${today}`;
      const { data: has } = await db.from("corrections").select("id").eq("user_id", userId).eq("kind", "preference").eq("match_key", key).maybeSingle();
      if (!has) await db.from("corrections").insert({ user_id: userId, kind: "preference", match_key: key, value: { cents: Math.max(0, m.spendToday.cents + cap.spentCents), lean: !!cap.lean } });
      for (const s of due) {
        try {
          await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify({ ...msg, url: "/app" }), { TTL: 6 * 3600 });
          await db.from("push_subscriptions").update({ last_sent_on: today }).eq("id", s.id);
          sent++;
        } catch (e) {
          // The device turned notifications off or the subscription expired: forget it.
          const code = (e as { statusCode?: number }).statusCode;
          if (code === 404 || code === 410) {
            await db.from("push_subscriptions").delete().eq("id", s.id);
            removed++;
          }
        }
      }
    } catch {
      // One person's data failing never stops the others.
    }
  }
  return { users: byUser.size, sent, removed };
}

const pref = (s: Snapshot, key: string) => (s.corrections.find((c) => c.kind === "preference" && c.matchKey === key)?.value as { on?: boolean } | undefined)?.on !== false;
const usd = (c: number) => formatCents(Math.max(0, c)).replace(/\.00$/, "");

/** The evening words: how today went against its limit, and tomorrow's. Sundays: the week. */
export function eveningMessage(s: Snapshot, today: string): { title: string; body: string } | null {
  const m = buildDashboard(s, today, 30, new Date());
  if (dayOfWeek(today) === 0 && pref(s, "notify_recap")) {
    const w = weekRecap(s, today);
    if (w.days.length >= 3) {
      const kept = w.limitCents - w.spentCents;
      return { title: `Your week: ${w.under} of ${w.days.length} days under`, body: kept > 0 ? `${usd(kept)} kept. Tap for next week's tightest day.` : "Tap for next week's tightest day." };
    }
  }
  if (!pref(s, "notify_evening")) return null;
  const log = s.corrections.find((c) => c.kind === "preference" && c.matchKey === `limit_log:${today}`)?.value as { cents?: number } | undefined;
  const limit = log?.cents ?? m.spendToday.cents + m.plan.todayCap.spentCents;
  const spent = spentOn(toEngineInput(s, today), today);
  const tomorrow = m.plan.days.find((d) => d.date === addDays(today, 1))?.capCents;
  const run = streak(s, today).run + (spent <= limit + 100 ? 1 : 0);
  if (spent <= limit + 100) {
    return { title: `✓ ${usd(spent)} of ${usd(limit)} today`, body: `${tomorrow != null ? `Tomorrow is ${usd(tomorrow)}.` : ""}${run >= 2 ? ` ${run} days under.` : ""}`.trim() || "Nice." };
  }
  return { title: `${usd(spent)} of ${usd(limit)} today`, body: `No stress: the extra ${usd(spent - limit)} is spread out.${tomorrow != null ? ` Tomorrow is ${usd(tomorrow)}.` : ""}` };
}

/** Each evening, to devices with notifications on: how today went (Sundays: the week). Once per day. */
export async function sendEveningNotes(): Promise<{ users: number; sent: number }> {
  if (!pushReady()) return { users: 0, sent: 0 };
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || "mailto:hello@runwaytomorrow.com", process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY!, process.env.VAPID_PRIVATE_KEY!);
  const db = createSupabase(SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { db: { schema: DB_SCHEMA }, auth: { persistSession: false, autoRefreshToken: false } });
  const { data: subs } = await db.from("push_subscriptions").select("id, user_id, endpoint, p256dh, auth");
  const byUser = new Map<string, NonNullable<typeof subs>>();
  for (const s of subs ?? []) byUser.set(String(s.user_id), [...(byUser.get(String(s.user_id)) ?? []), s]);
  let sent = 0;
  for (const [userId, list] of byUser) {
    try {
      const snapshot = await loadSnapshot(db as unknown as AppSupabaseClient, userId);
      const today = todayInZone(snapshot.profile.timezone || "America/New_York");
      const key = `evening_sent:${today}`;
      const { data: done } = await db.from("corrections").select("id").eq("user_id", userId).eq("kind", "preference").eq("match_key", key).maybeSingle();
      if (done) continue;
      const plain = eveningMessage(snapshot, today);
      if (!plain) continue;
      const msg = await smartRecap(snapshot, today, plain);
      for (const s of list) {
        try {
          await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify({ ...msg, url: "/app" }), { TTL: 3 * 3600 });
          sent++;
        } catch {}
      }
      await db.from("corrections").insert({ user_id: userId, kind: "preference", match_key: key, value: { at: new Date().toISOString() } });
    } catch {}
  }
  return { users: byUser.size, sent };
}
