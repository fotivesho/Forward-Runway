"use client";

import { createContext, useContext, useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { checkPlan, unmatchPlan } from "@/app/app/actions";
import { diffDays, formatShort, type ISODate } from "@/lib/dates";
import type { OneTimeTransaction } from "@/lib/engine";
import { Money } from "./privacy";

import type { TxnPlanItem } from "@/lib/view/actuals";
export type { TxnPlanItem };

export const PlansCtx = createContext<TxnPlanItem[]>([]);

/**
 * "Was this for a plan?" right on the charge: pair it with one tap, or unpair it. The plan then uses this
 * charge for "How did it go?" and for how your plan estimates learn.
 */
export function TxnPlan({ txn }: { txn: OneTimeTransaction }) {
  const all = useContext(PlansCtx);
  const router = useRouter();
  const [busy, start] = useTransition();
  const [note, setNote] = useState<string | null>(null);
  // A plan that already has a charge: the first tap asks, the second moves it.
  const [confirm, setConfirm] = useState<string | null>(null);
  // What's paired, as you change it here (the page catches up after it saves).
  const [mine, setMine] = useState<string | null | undefined>(undefined);
  useEffect(() => { setMine(undefined); setNote(null); setConfirm(null); }, [txn.id]);
  const saved = all.find((p) => p.txnId === txn.id);
  const pairedId = mine === undefined ? saved?.eventId ?? null : mine;
  const paired = pairedId ? all.find((p) => p.eventId === pairedId) ?? null : null;
  // A plan's charge as it stands after what you did here: this charge is no longer its charge once unpaired.
  const chargeOf = (p: TxnPlanItem) => (p.txnId === txn.id && pairedId !== p.eventId ? null : p.txnId);
  if (txn.direction !== "out" || all.length === 0) return null;
  // Plans within ten days of the charge, closest first. Only plans still waiting for a charge, unless none
  // are: then the ones already paired elsewhere show (pairing moves it).
  // Plans in the charge's own category first (a Shopping charge isn't offered Movie night ahead of a Shopping plan).
  const sameCat = (p: TxnPlanItem) => (txn.category && p.category === txn.category ? 0 : 1);
  const close = all
    .filter((p) => Math.abs(diffDays(p.date, txn.date)) <= 10 && p.eventId !== pairedId)
    .sort((a, b) => sameCat(a) - sameCat(b) || Math.abs(diffDays(a.date, txn.date)) - Math.abs(diffDays(b.date, txn.date)));
  const waiting = close.filter((p) => !chargeOf(p));
  // With none waiting, a plan that already has a charge is offered only when it's the same kind of spending.
  // and close in amount (a $12 lunch isn't offered a $91 dinner that already has its charge).
  const closeAmount = (p: TxnPlanItem) => p.plannedCents > 0 && txn.amountCents >= p.plannedCents / 2 && txn.amountCents <= p.plannedCents * 2;
  const near = (waiting.length ? waiting : close.filter((p) => sameCat(p) === 0 && closeAmount(p))).slice(0, 4);
  if (!paired && near.length === 0) return null;
  const demo = typeof window !== "undefined" && window.location.pathname.startsWith("/demo");

  const pair = (p: TxnPlanItem) => {
    if (chargeOf(p) && confirm !== p.eventId) {
      setConfirm(p.eventId);
      return setNote(`${p.title} already has a charge. Tap it again to move it to this one.`);
    }
    setConfirm(null);
    start(async () => {
      setMine(p.eventId);
      if (demo) return setNote(`Paired with ${p.title}. Demo: not saved.`);
      const r = await checkPlan(p.eventId, true, txn.id);
      if (!r.ok) { setMine(undefined); return setNote("Couldn't save that. Try again."); }
      setNote(chargeOf(p) ? `Paired with ${p.title}. Its old charge is unpaired.` : `Paired with ${p.title}.`);
      router.refresh();
    });
  };
  const unpair = (p: TxnPlanItem) =>
    start(async () => {
      setMine(null);
      if (demo) return setNote("Unpaired. Demo: not saved.");
      const r = await unmatchPlan(p.eventId, txn.id);
      if (!r.ok) { setMine(undefined); return setNote("Couldn't save that. Try again."); }
      setNote(`Unpaired. ${p.title} will look for another charge.`);
      router.refresh();
    });

  return (
    <section className="rounded-2xl bg-surface-2/60 p-3.5" aria-label="Plan">
      {paired ? (
        <div className="flex items-center justify-between gap-3">
          <p className="min-w-0 text-sm">
            <span className="block text-[11px] font-semibold uppercase tracking-wide text-faint">For a plan</span>
            <span className="block truncate font-semibold text-ink">{paired.title}</span>
            <span className="block text-[12px] text-muted">{formatShort(paired.date)} · planned <Money cents={paired.plannedCents} whole /> · spent <Money cents={txn.amountCents} whole /></span>
          </p>
          <button type="button" disabled={busy} onClick={() => unpair(paired)} className="shrink-0 rounded-full border border-line px-3 py-1.5 text-[13px] font-semibold text-ink transition active:scale-95 disabled:opacity-50">Unpair</button>
        </div>
      ) : (
        <>
          <p className="text-[11px] font-semibold uppercase tracking-wide text-faint">Was this for a plan?</p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {near.map((p) => (
              <button key={p.eventId} type="button" disabled={busy} onClick={() => pair(p)}
                className="min-h-9 rounded-full border border-line bg-surface px-3 text-left text-[13px] font-semibold text-ink transition active:scale-95 disabled:opacity-50">
                {p.title} <span className="font-normal text-faint">· {formatShort(p.date)}{chargeOf(p) ? (confirm === p.eventId ? " · tap to move" : " · has a charge") : ""}</span>
              </button>
            ))}
          </div>
        </>
      )}
      {note && <p className="mt-2 text-[12px] text-muted" aria-live="polite">{note}</p>}
    </section>
  );
}
