"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { checkPlan, unmatchPlan } from "@/app/app/actions";
import { formatShort } from "@/lib/dates";
import type { PairOption } from "@/lib/view/actuals";
import { Money } from "./privacy";

/**
 * A finished plan's charge, put right: confirm it, unpair it (it keeps looking, so the real one can match
 * once it posts), pick the right charge yourself, or say you didn't spend on it at all.
 * With no charge yet (`txnId` null), it opens straight on the list of charges to pick from.
 */
export function PlanResultMenu({ eventId, txnId, title, confirmed, options = [], label }: { eventId: string; txnId: string | null; title: string; confirmed: boolean; options?: PairOption[]; label?: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [picking, setPicking] = useState(!txnId);
  const [note, setNote] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);
  const done = (msg: string) => { setNote(msg); router.refresh(); };
  const act = (what: "yes" | "not" | "none") => {
    setOpen(false);
    start(async () => {
      if (window.location.pathname.startsWith("/demo")) return setNote("Demo: not saved.");
      const r = what === "yes" ? await checkPlan(eventId, true, txnId) : await unmatchPlan(eventId, what === "not" ? txnId : null);
      if (!r.ok) return setNote("Couldn't save that. Try again.");
      done(what === "yes" ? "Thanks: it learns from this one." : what === "not" ? "Unpaired. It'll look for the real charge." : "Got it: left out of how your plans went.");
    });
  };
  const pick = (o: PairOption) => {
    setOpen(false);
    start(async () => {
      if (window.location.pathname.startsWith("/demo")) return setNote(`Paired with ${o.description}. Demo: not saved.`);
      const r = await checkPlan(eventId, true, o.id);
      if (!r.ok) return setNote("Couldn't save that. Try again.");
      done(`Paired with ${o.description}.`);
    });
  };
  const item = "flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-sm transition hover:bg-surface-2 disabled:opacity-50";
  const choices = options.filter((o) => o.id !== txnId);
  return (
    <div ref={box} className="relative shrink-0">
      {label ? (
        <button type="button" onClick={() => { setPicking(!txnId); setOpen((o) => !o); }} aria-haspopup="menu" aria-expanded={open}
          className="min-h-8 tap rounded-full border border-line px-3 text-[13px] font-semibold text-ink transition active:scale-95">{label}</button>
      ) : (
        <button type="button" onClick={() => { setPicking(!txnId); setOpen((o) => !o); }} aria-haspopup="menu" aria-expanded={open} aria-label={`The charge for ${title}`}
          className="flex h-8 w-8 items-center justify-center rounded-full text-lg leading-none text-muted transition hover:bg-surface-3 hover:text-ink">⋯</button>
      )}
      {open && (
        <div role="menu" className="pop-in absolute right-0 top-full z-30 mt-1 w-72 overflow-hidden rounded-2xl border border-line bg-surface shadow-[0_18px_40px_-12px_rgba(0,0,0,0.55)]">
          {picking ? (
            <>
              <p className="px-3.5 pb-1 pt-2.5 text-[11px] font-semibold uppercase tracking-wide text-faint">Which charge was {title}?</p>
              {choices.length === 0 && <p className="px-3.5 pb-2.5 text-sm text-muted">No charges within 10 days of it yet.</p>}
              {choices.map((o) => (
                <button key={o.id} type="button" role="menuitem" disabled={busy} className={item} onClick={() => pick(o)}>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold text-ink">{o.description}</span>
                    <span className="block text-[11px] text-faint">{formatShort(o.date)}</span>
                  </span>
                  <Money cents={o.cents} whole className="shrink-0 font-semibold tabular text-ink" />
                </button>
              ))}
              <button type="button" role="menuitem" disabled={busy} className={`${item} border-t border-line`} onClick={() => act("none")}>⊘ I didn&apos;t spend on it</button>
            </>
          ) : (
            <>
              {!confirmed && <button type="button" role="menuitem" disabled={busy} className={item} onClick={() => act("yes")}>✓ That&apos;s the charge</button>}
              <button type="button" role="menuitem" disabled={busy} className={item} onClick={() => setPicking(true)}>⇄ Pick a different charge</button>
              <button type="button" role="menuitem" disabled={busy} className={item} onClick={() => act("not")}>↺ Unpair <span className="ml-auto text-[11px] text-faint">keeps looking</span></button>
              <button type="button" role="menuitem" disabled={busy} className={`${item} border-t border-line`} onClick={() => act("none")}>⊘ I didn&apos;t spend on it</button>
            </>
          )}
        </div>
      )}
      {note && <p className="absolute right-0 top-full z-20 mt-1 w-52 rounded-xl bg-surface-2 px-2.5 py-1.5 text-[11px] text-muted shadow" aria-live="polite" onClick={() => setNote(null)}>{note}</p>}
    </div>
  );
}
