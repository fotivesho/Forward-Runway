import { redirect } from "next/navigation";
import { Dashboard } from "@/components/dashboard";
import { SmartNoteLoader } from "@/components/smart-help";
import { getAppSession } from "@/lib/data/session";
import { aiState, savedAnswer } from "@/lib/ai/state";
import { buildDashboard } from "@/lib/view/dashboard";
import { checks, todayFacts, todayNoteKey } from "@/lib/ai/notes";
import type { SavedNote } from "@/app/app/ai-actions";

export default async function TodayPage() {
  const { snapshot, today, nowIso } = await getAppSession();
  if (!snapshot.profile.onboardedAt && snapshot.accounts.length === 0) redirect("/app/onboarding");
  const name = snapshot.profile.displayName;
  // This morning's note from smart help, if it's on: shown only when its numbers match today's facts.
  let note: string | null = null;
  let load = false;
  if (aiState(snapshot).on && snapshot.accounts.length > 0) {
    const m = buildDashboard(snapshot, today, 30, new Date(nowIso));
    const saved = await savedAnswer<SavedNote>(todayNoteKey(m));
    if (saved && checks(saved.note, todayFacts(m))) note = saved.note.trim();
    load = !saved;
  }
  return (
    <>
      <h1 className="mb-4 font-display text-3xl leading-tight text-display">
        Today{name ? <span className="text-muted">, {name}</span> : null}
      </h1>
      <Dashboard snapshot={snapshot} today={today} nowIso={nowIso} note={note} />
      {load && <SmartNoteLoader kind="today" />}
    </>
  );
}
