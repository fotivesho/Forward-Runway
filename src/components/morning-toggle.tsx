"use client";

import { useEffect, useState, useTransition } from "react";
import { Bell, BellOff } from "lucide-react";
import { removePush, savePush } from "@/app/app/push-actions";

const KEY = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? "";

function toBytes(base64: string) {
  const pad = "=".repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}

/** "Morning note": a notification each morning with today's limit. One switch per device. */
export function MorningToggle({ demo = false }: { demo?: boolean }) {
  const [state, setState] = useState<"loading" | "on" | "off" | "unsupported" | "blocked" | "ios">("loading");
  const [note, setNote] = useState<string | null>(null);
  const [busy, start] = useTransition();

  useEffect(() => {
    const ios = /iPhone|iPad/.test(navigator.userAgent) && !(window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone);
    if (ios) return setState("ios");
    if (!("serviceWorker" in navigator) || !("PushManager" in window) || !KEY) return setState("unsupported");
    if (Notification.permission === "denied") return setState("blocked");
    navigator.serviceWorker.ready.then((r) => r.pushManager.getSubscription()).then((s) => setState(s ? "on" : "off"));
  }, []);

  const turnOn = () =>
    start(async () => {
      setNote(null);
      if (demo) return setNote("Demo: create your own account to get the morning note.");
      const perm = await Notification.requestPermission();
      if (perm !== "granted") return setState(perm === "denied" ? "blocked" : "off");
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: toBytes(KEY) });
      const r = await savePush(sub.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } });
      if (!r.ok) {
        await sub.unsubscribe();
        return setNote(r.message ?? "Couldn't turn it on.");
      }
      setState("on");
      setNote("On. You'll get today's limit each morning around 7am.");
    });
  const turnOff = () =>
    start(async () => {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (sub) {
        await removePush(sub.endpoint);
        await sub.unsubscribe();
      }
      setState("off");
      setNote("Off for this device.");
    });

  return (
    <div className="space-y-2">
      {state === "ios" ? (
        <p className="text-sm text-muted">On iPhone, first add Runway to your Home Screen (Share → Add to Home Screen), open it from there, then turn this on.</p>
      ) : state === "unsupported" ? (
        <p className="text-sm text-muted">This browser can&apos;t show notifications from websites.</p>
      ) : state === "blocked" ? (
        <p className="text-sm text-muted">Notifications are blocked for this site. Allow them in your browser&apos;s settings, then come back.</p>
      ) : (
        <button type="button" disabled={busy || state === "loading"} onClick={state === "on" ? turnOff : turnOn} className={`btn btn-sm ${state === "on" ? "btn-secondary" : "btn-primary"}`}>
          {state === "on" ? <><BellOff size={14} aria-hidden /> Turn off on this device</> : <><Bell size={14} aria-hidden /> Turn on morning note</>}
        </button>
      )}
      {note && <p className="text-xs text-muted" aria-live="polite">{note}</p>}
    </div>
  );
}

/** On Today: a quiet one-time card to turn on the morning note. Gone once it's on or dismissed. */
export function MorningPrompt({ demo = false }: { demo?: boolean }) {
  const [show, setShow] = useState(false);
  const [busy, start] = useTransition();
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => {
    let dismissed = false;
    try {
      dismissed = localStorage.getItem("rt-morning-prompt") === "no";
    } catch {}
    if (dismissed || demo) return;
    const ios = /iPhone|iPad/.test(navigator.userAgent) && !(window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone);
    if (ios || !("serviceWorker" in navigator) || !("PushManager" in window) || !KEY || Notification.permission === "denied") return;
    navigator.serviceWorker.ready.then((r) => r.pushManager.getSubscription()).then((sub) => setShow(!sub));
  }, [demo]);
  const dismiss = () => {
    try {
      localStorage.setItem("rt-morning-prompt", "no");
    } catch {}
    setShow(false);
  };
  const turnOn = () =>
    start(async () => {
      const perm = await Notification.requestPermission();
      if (perm !== "granted") return dismiss();
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: toBytes(KEY) });
      const r = await savePush(sub.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } });
      if (!r.ok) {
        await sub.unsubscribe();
        return setNote(r.message ?? "Couldn't turn it on.");
      }
      setNote("On. Today's limit arrives each morning.");
      window.setTimeout(() => setShow(false), 2500);
    });
  if (!show) return null;
  return (
    <div className="flex items-center gap-3 rounded-2xl border border-dashed border-line px-3.5 py-3">
      <Bell size={18} className="shrink-0 text-brand" aria-hidden />
      <div className="min-w-0 flex-1 text-sm">
        <p className="font-semibold text-ink">Get today&apos;s limit each morning</p>
        <p className="text-xs text-muted">{note ?? "One quiet notification, around 7am."}</p>
      </div>
      <button type="button" disabled={busy} onClick={turnOn} className="btn btn-secondary btn-sm">Turn on</button>
      <button type="button" onClick={dismiss} aria-label="Not now" className="text-faint transition hover:text-ink">✕</button>
    </div>
  );
}
