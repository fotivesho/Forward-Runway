import { redirect } from "next/navigation";
import { Dashboard } from "@/components/dashboard";
import { SmartNoteLoader } from "@/components/smart-help";
import { getAppSession } from "@/lib/data/session";
import { aiState, savedAnswer } from "@/lib/ai/state";
import { buildDashboard } from "@/lib/view/dashboard";
import { checks, guardFacts, guardNoteKey, todayFacts, todayNoteKey, weekFacts, weekNoteKey } from "@/lib/ai/notes";
import type { SavedNote, SavedWeek } from "@/app/app/ai-actions";
import { dayOfWeek } from "@/lib/dates";

export default async function TodayPage() {
  const { snapshot, today, nowIso } = await getAppSession();
  if (!snapshot.profile.onboardedAt && snapshot.accounts.length === 0) redirect("/app/onboarding");
  const name = snapshot.profile.displayName;
  // This morning's note from smart help, if it's on: shown only when its numbers match today's facts.
  let note: string | null = null;
  let load = false;
  // Guardrails in plain words (only when one is on), and the Sunday check-in.
  let guard: string | null = null;
  let loadGuard = false;
  let week: { headline: string; note: string } | null = null;
  let loadWeek = false;
  if (aiState(snapshot).on && snapshot.accounts.length > 0) {
    const m = buildDashboard(snapshot, today, 30, new Date(nowIso));
    const saved = await savedAnswer<SavedNote>(todayNoteKey(m));
    if (saved && checks(saved.note, todayFacts(m))) note = saved.note.trim();
    load = !saved;
    const gf = guardFacts(snapshot, m);
    if (gf) {
      const g = await savedAnswer<SavedNote>(guardNoteKey(gf));
      if (g && checks(g.note, gf)) guard = g.note.trim();
      loadGuard = !g;
    }
    if (dayOfWeek(today) === 0) {
      const wf = weekFacts(snapshot, m);
      const w = await savedAnswer<SavedWeek>(weekNoteKey(wf, today));
      if (w && checks(`${w.headline} ${w.note}`, wf)) week = { headline: w.headline.trim(), note: w.note.trim() };
      loadWeek = !w;
    }
  }
  return (
    <>
      <h1 className="mx-auto mb-4 w-full max-w-2xl xl:max-w-6xl font-display text-3xl leading-tight text-display">
        Today{name ? <span className="text-muted">, {name}</span> : null}
      </h1>
      <Dashboard snapshot={snapshot} today={today} nowIso={nowIso} note={note} guardNote={guard} weekNote={week} />
      {load && <SmartNoteLoader kind="today" />}
      {loadGuard && <SmartNoteLoader kind="guard" />}
      {loadWeek && <SmartNoteLoader kind="week" />}
    </>
  );
}
