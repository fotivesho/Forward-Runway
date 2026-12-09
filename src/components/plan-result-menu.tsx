"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { checkPlan, unmatchPlan } from "@/app/app/actions";

/**
 * A finished plan's match, put right: that's it, not this charge (it keeps looking, so the real one can
 * match once it posts), or you didn't spend on it at all.
 */
export function PlanResultMenu({ eventId, txnId, title, confirmed }: { eventId: string; txnId: string; title: string; confirmed: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);
  const act = (what: "yes" | "not" | "none") => {
    setOpen(false);
    start(async () => {
      if (window.location.pathname.startsWith("/demo")) return setNote("Demo: not saved.");
      const r = what === "yes" ? await checkPlan(eventId, true, txnId) : await unmatchPlan(eventId, what === "not" ? txnId : null);
      if (!r.ok) return setNote("Couldn't save that. Try again.");
      setNote(what === "yes" ? "Thanks: it learns from this one." : what === "not" ? "Got it. It'll look for the real charge." : "Got it: left out of how your plans went.");
      router.refresh();
    });
  };
  const item = "flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-sm transition hover:bg-surface-2 disabled:opacity-50";
  return (
    <div ref={box} className="relative shrink-0">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-haspopup="menu" aria-expanded={open} aria-label={`Is this the charge for ${title}?`}
        className="flex h-8 w-8 items-center justify-center rounded-full text-lg leading-none text-muted transition hover:bg-surface-3 hover:text-ink">⋯</button>
      {open && (
        <div role="menu" className="pop-in absolute right-0 top-full z-30 mt-1 w-60 overflow-hidden rounded-2xl border border-line bg-surface shadow-[0_18px_40px_-12px_rgba(0,0,0,0.55)]">
          {!confirmed && <button type="button" role="menuitem" disabled={busy} className={item} onClick={() => act("yes")}>✓ That&apos;s the charge</button>}
          <button type="button" role="menuitem" disabled={busy} className={item} onClick={() => act("not")}>↺ Not this charge <span className="ml-auto text-[11px] text-faint">keeps looking</span></button>
          <button type="button" role="menuitem" disabled={busy} className={`${item} border-t border-line`} onClick={() => act("none")}>⊘ I didn&apos;t spend on it</button>
        </div>
      )}
      {note && <p className="absolute right-0 top-full z-20 mt-1 w-52 rounded-xl bg-surface-2 px-2.5 py-1.5 text-[11px] text-muted shadow" aria-live="polite" onClick={() => setNote(null)}>{note}</p>}
    </div>
  );
}
