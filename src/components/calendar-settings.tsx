import Link from "next/link";
import { AddCalendarForm, SyncButton, UploadIcsForm } from "@/components/calendar-forms";
import { QuickAction } from "@/components/form";
import { Badge, Disclosure } from "@/components/ui";
import { deleteCalendarSource, toggleCalendarSource } from "@/app/app/actions";
import type { Snapshot } from "@/lib/data/snapshot";

const STATUS = {
  ok: { tone: "good", label: "Synced" },
  never: { tone: "warn", label: "Not synced yet" },
  error: { tone: "bad", label: "Sync failed" },
  empty_suspicious: { tone: "warn", label: "Came back empty" },
} as const;

/** Settings → Calendars: what's connected (sync, turn off, remove), connect a link, upload a file. */
export function CalendarSettings({ snapshot }: { snapshot: Snapshot }) {
  return (
    <>
      {snapshot.calendarSources.length === 0 ? (
        <p className="text-sm text-muted">None yet.</p>
      ) : (
        <ul className="space-y-3">
          {snapshot.calendarSources.map((s) => {
            const st = STATUS[s.lastStatus];
            return (
              <li key={s.id} className="rounded-xl border border-line p-3 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-medium">{s.name}</p>
                  {s.enabled ? <Badge tone={st.tone}>{st.label}</Badge> : <Badge>Off</Badge>}
                </div>
                <p className="text-xs text-muted">
                  {s.kind === "ics_upload" ? "Uploaded file" : s.urlHint ?? "iCal link"} · {s.eventCount} events
                  {s.lastSyncedAt && ` · last synced ${new Date(s.lastSyncedAt).toLocaleString("en-US", { timeZone: snapshot.profile.timezone, dateStyle: "medium", timeStyle: "short" })}`}
                </p>
                {s.lastError && <p className={`mt-1 text-xs ${s.lastStatus === "ok" ? "text-faint" : "text-warn"}`}>{s.lastError}</p>}
                <div className="mt-2 flex flex-wrap gap-1">
                  {s.kind === "ics_url" && s.enabled && <SyncButton id={s.id} />}
                  <QuickAction action={toggleCalendarSource} fields={{ id: s.id, enabled: s.enabled ? "false" : "true" }} variant="secondary">{s.enabled ? "Turn off" : "Turn on"}</QuickAction>
                  <QuickAction action={deleteCalendarSource} fields={{ id: s.id }} variant="danger" confirm={`Disconnect ${s.name} and remove its events? Your corrections for similar events are kept.`}>Remove</QuickAction>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <details className="group mt-4 rounded-2xl border border-line p-3" open={snapshot.calendarSources.length === 0}>
      <summary className="cursor-pointer list-none text-sm font-semibold text-brand [&::-webkit-details-marker]:hidden">+ Connect a calendar</summary>
      <div className="mt-3">
      <AddCalendarForm />
      <div className="mt-3">
        <Disclosure summary="Where do I find the secret iCal address?">
          <ul className="list-disc space-y-1 pl-5 text-xs text-muted">
            <li><strong className="text-ink">Google Calendar:</strong> not in the phone app — open calendar.google.com in a browser (on a phone, choose “Desktop site”). ⚙ Settings → under “Settings for my calendars” tap the calendar → “Integrate calendar” → copy “Secret address in iCal format”. Missing? A work or school account may have it turned off by the admin.</li>
            <li><strong className="text-ink">Apple (iCloud):</strong> iPhone Calendar app → “Calendars” at the bottom → ⓘ next to the calendar → turn on “Public Calendar” → “Share Link…” → Copy. On a Mac: right-click the calendar → “Share Calendar…” → tick “Public Calendar”. Only iCloud calendars have this; “On My iPhone” or Google calendars shown in Apple’s app don’t.</li>
            <li><strong className="text-ink">Outlook.com / Microsoft 365:</strong> Settings → Calendar → Shared calendars → “Publish a calendar” → copy the ICS link.</li>
            <li>Add each calendar you want included — your own and shared ones. Only calendars you add here are read.</li>
          </ul>
        </Disclosure>
      </div>
      <p className="mb-2 mt-5 text-sm font-semibold text-ink">Or upload a calendar file</p>
      <UploadIcsForm />
      </div>
      </details>
    </>
  );
}

/** On the Calendar screen: one quiet line in place of the setup cards. */
export function CalendarsLine({ snapshot, base }: { snapshot: Snapshot; base: string }) {
  const on = snapshot.calendarSources.filter((s) => s.enabled);
  const failing = on.filter((s) => s.lastStatus === "error" || s.lastStatus === "empty_suspicious").length;
  return (
    <Link href={`${base}/settings#calendars`} className="panel flex items-center justify-between gap-3 px-4 py-3 text-sm hover:bg-surface-2">
      <span className="text-muted">
        {on.length === 0 ? "Connect a calendar" : `${on.length} calendar${on.length === 1 ? "" : "s"} connected`}
        {failing > 0 && <span className="text-warn"> · {failing} need{failing === 1 ? "s" : ""} a look</span>}
      </span>
      <span className="text-faint">Settings ›</span>
    </Link>
  );
}
