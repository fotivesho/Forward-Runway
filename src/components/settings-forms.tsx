"use client";

import { useContext, useEffect, useState } from "react";
import { deleteAllData, deleteMyAccount, importData, saveProfile, saveSettings } from "@/app/app/actions";
import type { Snapshot } from "@/lib/data/snapshot";
import { centsToInput } from "@/lib/money";
import { createClient } from "@/lib/supabase/client";
import { ActionForm, CheckboxField, DemoCtx, Field, FileField, MoneyField, SelectField, Submit } from "./form";
import { APP_NAME } from "@/lib/brand";

function zones(current: string): string[] {
  let list: string[] = [];
  try {
    list = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.("timeZone") ?? [];
  } catch {
    /* older browsers */
  }
  if (!list.includes(current)) list = [current, ...list];
  return list.length ? list : [current];
}

export function ProfileForm({ snapshot, detectTimezone = false }: { snapshot: Snapshot; detectTimezone?: boolean }) {
  const [tz, setTz] = useState(snapshot.profile.timezone);
  useEffect(() => {
    // Suggest the device's time zone during first-time setup (client-only, avoids SSR mismatch).
    if (detectTimezone && !snapshot.profile.onboardedAt) {
      try {
        setTz(Intl.DateTimeFormat().resolvedOptions().timeZone || snapshot.profile.timezone);
      } catch {
        /* keep saved zone */
      }
    }
  }, [detectTimezone, snapshot.profile.onboardedAt, snapshot.profile.timezone]);
  return (
    <ActionForm action={saveProfile} className="grid gap-3 sm:grid-cols-2" aria-label="Profile">
      <Field name="displayName" label="Your first name (optional)" defaultValue={snapshot.profile.displayName ?? ""} maxLength={80} autoComplete="given-name" />
      <SelectField name="timezone" label="Time zone" value={tz} onChange={(e) => setTz(e.target.value)} options={zones(tz).map((z) => ({ value: z, label: zoneLabel(z) }))} hint="Sets when your day starts and ends, so “today” in the app matches your real day." />
      <div className="sm:col-span-2"><Submit>Save profile</Submit></div>
    </ActionForm>
  );
}

export function SettingsForm({ snapshot }: { snapshot: Snapshot }) {
  const s = snapshot.settings;
  return (
    <ActionForm action={saveSettings} className="grid gap-3 sm:grid-cols-2" aria-label="Forecast settings">
      <MoneyField name="cashFloor" label="Minimum balance" defaultValue={centsToInput(s.cashFloorCents)} hint="The least you ever want in checking. Daily spending limits are set so your balance never drops below it, even on the tightest day." required />
      <SelectField name="defaultHorizonDays" label="How far ahead Plan looks" defaultValue={String(s.defaultHorizonDays)} options={[{ value: "30", label: "30 days" }, { value: "60", label: "60 days" }, { value: "90", label: "90 days" }]} />
      {/* The rest rarely needs changing: tucked away so the page reads simply. */}
      <details className="group sm:col-span-2">
        <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1.5 text-sm font-semibold text-ink [&::-webkit-details-marker]:hidden">
          Advanced <span aria-hidden className="text-faint transition group-open:rotate-180">⌄</span>
        </summary>
        <div className="mt-2 grid gap-3 sm:grid-cols-2">
          <Field name="staleAfterDays" type="number" min={1} max={60} label="Ask me to update a balance after (days)" defaultValue={s.staleAfterDays} hint="For accounts you update by hand. Bank-linked accounts update themselves." required />
          <Field name="unseenPlansBufferPct" type="number" min={0} max={50} label="Set aside for plans not in your calendar (%)" defaultValue={s.unseenPlansBufferPct} hint="If a calendar isn’t connected or stops syncing, there may be plans we can’t see. This keeps a small share of your spare cash aside, just in case." required />
          <div className="sm:col-span-2">
            <CheckboxField name="autoPayStatements" label="Assume I pay each card bill in full" defaultChecked={s.autoPayStatements} hint="Each card bill is counted on its due date unless you’ve planned a payment yourself. Turn off only if you plan every card payment by hand." />
          </div>
        </div>
      </details>
      <div className="sm:col-span-2"><Submit>Save settings</Submit></div>
    </ActionForm>
  );
}

export function ImportForm() {
  return (
    <ActionForm action={importData} className="grid gap-3" encType="multipart/form-data" aria-label="Import data">
      <FileField name="file" label={`${APP_NAME} export (.json)`} accept="application/json,.json" />
      <Field name="confirm" label='Type REPLACE to confirm' hint="Importing replaces all of your current data." autoComplete="off" />
      <Submit variant="danger" pendingLabel="Importing…">Import and replace</Submit>
    </ActionForm>
  );
}

export function DeleteDataForm() {
  return (
    <ActionForm action={deleteAllData} className="grid gap-3" aria-label="Delete all data">
      <Field name="confirm" label="Type DELETE to erase everything" autoComplete="off" />
      <Submit variant="danger" pendingLabel="Deleting…">Delete all my data</Submit>
    </ActionForm>
  );
}

export function DeleteAccountForm() {
  return (
    <ActionForm action={deleteMyAccount} className="grid gap-3" aria-label="Delete account">
      <Field name="confirm" label="Type DELETE MY ACCOUNT" autoComplete="off" />
      <Submit variant="danger" pendingLabel="Deleting…">Delete my account</Submit>
    </ActionForm>
  );
}

export function PasswordForm() {
  const [pw, setPw] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const demo = useContext(DemoCtx);
  return (
    <form
      id="password"
      noValidate
      className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end"
      onSubmit={async (e) => {
        e.preventDefault();
        if (pw.length < 10) return setMsg({ ok: false, text: "Use at least 10 characters." });
        setBusy(true);
        const { error } = await createClient().auth.updateUser({ password: pw });
        setBusy(false);
        setPw("");
        setMsg(error ? { ok: false, text: "Couldn't change your password. Sign in again and retry." } : { ok: true, text: "Password changed." });
      }}
    >
      <div className="flex flex-col gap-1">
        <label htmlFor="new-password" className="text-sm font-medium">New password</label>
        <input id="new-password" type="password" autoComplete="new-password" className="input" value={pw} onChange={(e) => setPw(e.target.value)} aria-invalid={msg && !msg.ok ? true : undefined} aria-describedby="pw-msg" />
      </div>
      <button className="btn btn-secondary" disabled={busy || demo}>{busy ? "Saving…" : "Change password"}</button>
      <p id="pw-msg" aria-live="polite" className={`text-xs sm:col-span-2 ${msg?.ok ? "text-brand" : "text-danger"}`}>{msg?.text}</p>
    </form>
  );
}

/** "New York · Eastern Standard Time" instead of the raw "America/New_York". */
function zoneLabel(z: string): string {
  const city = (z.split("/").pop() ?? z).replace(/_/g, " ");
  try {
    const name = new Intl.DateTimeFormat("en-US", { timeZone: z, timeZoneName: "long" }).formatToParts(new Date()).find((p) => p.type === "timeZoneName")?.value;
    return name && name !== z ? `${city} · ${name}` : city;
  } catch {
    return city;
  }
}
