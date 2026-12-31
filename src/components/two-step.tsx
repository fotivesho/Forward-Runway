"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

const clean = (s: string) => s.replace(/\D/g, "").slice(0, 6);

function CodeInput({ value, onChange, id = "code" }: { value: string; onChange: (v: string) => void; id?: string }) {
  return (
    <input id={id} className="input text-center font-mono text-xl tracking-[0.4em]" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]*"
      maxLength={6} placeholder="000000" value={value} onChange={(e) => onChange(clean(e.target.value))} aria-label="6-digit code" />
  );
}

/** The second step at sign-in: the 6-digit code from your authenticator app. */
export function VerifyForm({ next }: { next: string }) {
  const router = useRouter();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (code.length !== 6) return setError("Enter the 6-digit code.");
    setBusy(true);
    setError(null);
    const supabase = createClient();
    const { data } = await supabase.auth.mfa.listFactors();
    const factor = data?.totp?.[0];
    if (!factor) {
      router.replace(next);
      return router.refresh();
    }
    const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId: factor.id, code });
    setBusy(false);
    if (error) {
      setCode("");
      return setError("That code didn't match. Codes change every 30 seconds, so try the newest one.");
    }
    router.replace(next);
    router.refresh();
  }

  async function signOut() {
    await createClient().auth.signOut();
    router.replace("/login");
    router.refresh();
  }

  return (
    <div className="card p-5">
      <h1 className="font-display text-3xl leading-tight text-display">Enter your code</h1>
      <p className="mt-1 text-sm text-muted">Open your authenticator app and type the 6-digit code for Runway Tomorrow.</p>
      <form onSubmit={submit} noValidate className="mt-4 flex flex-col gap-3">
        <CodeInput value={code} onChange={setCode} />
        <div aria-live="polite">{error && <p role="alert" className="rounded-lg border border-danger/50 bg-danger/5 px-3 py-2 text-sm text-danger">{error}</p>}</div>
        <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? "Checking…" : "Continue"}</button>
      </form>
      <div className="mt-4 border-t border-line pt-4 text-center text-xs text-faint">
        <p>Lost your phone or the app? Email us from the address on your account and we&apos;ll help you back in.</p>
        <button type="button" className="mt-2 underline hover:text-ink" onClick={signOut}>Sign in as someone else</button>
      </div>
    </div>
  );
}

type Setup = { factorId: string; qr: string; secret: string };

/** Settings: turn two-step sign-in on (scan, then prove it with a code) or off. It has to stay on while a bank is connected. */
export function TwoStepCard({ hasBank }: { hasBank: boolean }) {
  const router = useRouter();
  const [on, setOn] = useState<boolean | null>(null);
  const [factorId, setFactorId] = useState<string | null>(null);
  const [setup, setSetup] = useState<Setup | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);

  async function load() {
    const { data } = await createClient().auth.mfa.listFactors();
    const f = data?.totp?.[0] ?? null;
    setFactorId(f?.id ?? null);
    setOn(!!f);
  }
  useEffect(() => {
    void load();
  }, []);

  async function begin() {
    setBusy(true);
    setNote(null);
    const supabase = createClient();
    // A set-up that was started and never finished would block a new one.
    const { data: all } = await supabase.auth.mfa.listFactors();
    for (const f of all?.all ?? []) if (f.status !== "verified") await supabase.auth.mfa.unenroll({ factorId: f.id });
    const { data, error } = await supabase.auth.mfa.enroll({ factorType: "totp", friendlyName: `Authenticator ${Date.now().toString(36)}` });
    setBusy(false);
    if (error || !data) return setNote({ ok: false, text: "Couldn't start just now. Try again in a moment." });
    setSetup({ factorId: data.id, qr: data.totp.qr_code, secret: data.totp.secret });
  }

  async function confirm(e: React.FormEvent) {
    e.preventDefault();
    if (!setup || code.length !== 6) return setNote({ ok: false, text: "Enter the 6-digit code from the app." });
    setBusy(true);
    const { error } = await createClient().auth.mfa.challengeAndVerify({ factorId: setup.factorId, code });
    setBusy(false);
    if (error) {
      setCode("");
      return setNote({ ok: false, text: "That code didn't match. Try the newest one." });
    }
    setSetup(null);
    setCode("");
    setNote({ ok: true, text: "Two-step sign-in is on. You'll be asked for a code each time you sign in." });
    await load();
    router.refresh();
  }

  async function turnOff() {
    if (!factorId || !window.confirm("Turn off two-step sign-in? Your password alone will open your account.")) return;
    setBusy(true);
    const { error } = await createClient().auth.mfa.unenroll({ factorId });
    setBusy(false);
    if (error) return setNote({ ok: false, text: "Couldn't turn it off just now." });
    setNote({ ok: true, text: "Two-step sign-in is off." });
    await load();
    router.refresh();
  }

  return (
    <div id="two-step" className="flex flex-col gap-3">
      <p className="text-sm text-muted">
        A 6-digit code from an authenticator app (the Passwords app on iPhone, Google Authenticator, 1Password) each time you sign in.
        {" "}You need it on before you connect a bank.
      </p>
      {on === null ? (
        <p className="text-sm text-faint">Checking…</p>
      ) : on ? (
        <div className="flex flex-wrap items-center gap-3">
          <span className="rounded-full bg-brand/10 px-3 py-1 text-sm font-semibold text-brand">On</span>
          {hasBank ? (
            <p className="text-xs text-faint">It stays on while a bank is connected.</p>
          ) : (
            <button type="button" className="btn btn-secondary" disabled={busy} onClick={turnOff}>Turn off</button>
          )}
        </div>
      ) : setup ? (
        <form onSubmit={confirm} className="flex flex-col gap-3">
          <p className="text-sm font-semibold text-ink">1. Scan this with your authenticator app</p>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={setup.qr} alt="QR code for your authenticator app" width={176} height={176} className="rounded-xl bg-white p-2" />
          <p className="text-xs text-faint">Can&apos;t scan? Type this key into the app instead: <span className="select-all break-all font-mono text-ink">{setup.secret}</span></p>
          <label htmlFor="setup-code" className="text-sm font-semibold text-ink">2. Type the 6-digit code it shows</label>
          <CodeInput id="setup-code" value={code} onChange={setCode} />
          <div className="flex gap-2">
            <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? "Checking…" : "Turn on"}</button>
            <button type="button" className="btn btn-secondary" onClick={() => { setSetup(null); setCode(""); }}>Cancel</button>
          </div>
        </form>
      ) : (
        <div><button type="button" className="btn btn-primary" disabled={busy} onClick={begin}>{busy ? "Starting…" : "Set up two-step sign-in"}</button></div>
      )}
      <div aria-live="polite">
        {note && <p role={note.ok ? undefined : "alert"} className={`rounded-lg border px-3 py-2 text-sm ${note.ok ? "border-brand/40 bg-brand/5 text-brand" : "border-danger/50 bg-danger/5 text-danger"}`}>{note.text}</p>}
      </div>
    </div>
  );
}
