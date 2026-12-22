"use client";

import { createContext, useContext, useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { checkPlan, unmatchPlan } from "@/app/app/actions";
import { diffDays, formatShort, type ISODate } from "@/lib/dates";
import type { OneTimeTransaction } from "@/lib/engine";
import { ChevronDown, Link2, Search } from "lucide-react";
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
  // The plan picker: closed until you tap, with a search.
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  useEffect(() => { setMine(undefined); setNote(null); setConfirm(null); setOpen(false); setQuery(""); }, [txn.id]);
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
  // Every plan you could pick, newest first, for the dropdown (the near ones lead).
  const q = query.trim().toLowerCase();
  const nearIds = new Set(near.map((p) => p.eventId));
  const rest = all.filter((p) => p.eventId !== pairedId && !nearIds.has(p.eventId)).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  const match = (p: TxnPlanItem) => !q || p.title.toLowerCase().includes(q) || formatShort(p.date).toLowerCase().includes(q);
  const listNear = near.filter(match);
  const listRest = rest.filter(match);
  if (!paired && all.filter((p) => p.eventId !== pairedId).length === 0) return null;
  const demo = typeof window !== "undefined" && window.location.pathname.startsWith("/demo");

  const pair = (p: TxnPlanItem) => {
    if (chargeOf(p) && confirm !== p.eventId) {
      setConfirm(p.eventId);
      return setNote(`${p.title} already has a charge. Tap it again to move it to this one.`);
    }
    setConfirm(null);
    setOpen(false);
    setQuery("");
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

  const top = near[0];
  const option = (p: TxnPlanItem) => (
    <li key={p.eventId}>
      <button type="button" disabled={busy} onClick={() => pair(p)}
        className="flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-left transition hover:bg-surface-2 active:scale-[0.99] disabled:opacity-50">
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[15px] font-semibold text-ink">{p.title}</span>
          {chargeOf(p) && <span className="block text-[13px] text-faint">{confirm === p.eventId ? "Tap again to move its charge here" : "Already has a charge"}</span>}
        </span>
        <span className="shrink-0 text-[13px] tabular-nums text-muted">{formatShort(p.date)}</span>
      </button>
    </li>
  );

  return (
    <section className="px-1" aria-label="Plan">
      {paired ? (
        <div className="flex items-center justify-between gap-3">
          <p className="min-w-0 text-[13px]">
            <span className="flex items-center gap-1.5 truncate font-semibold text-ink"><Link2 className="h-3.5 w-3.5 shrink-0 text-brand" aria-hidden />{paired.title}</span>
            <span className="block text-[13px] text-muted">{formatShort(paired.date)} · planned <Money cents={paired.plannedCents} whole /> · spent <Money cents={txn.amountCents} whole /></span>
          </p>
          <button type="button" disabled={busy} onClick={() => unpair(paired)} className="shrink-0 rounded-full px-3 py-1.5 text-[13px] font-semibold text-muted transition hover:text-ink active:scale-95 disabled:opacity-50">Unpair</button>
        </div>
      ) : (
        <div className="flex items-center gap-2">
          <span className="flex shrink-0 items-center gap-1.5 text-[13px] text-muted"><Link2 className="h-3.5 w-3.5" aria-hidden />For a plan?</span>
          <div className="ml-auto flex min-w-0 items-center gap-1.5">
            {top && !open && (
              <button type="button" disabled={busy} onClick={() => pair(top)} title={`Pair with ${top.title} (${formatShort(top.date)})`}
                className="min-h-9 tap min-w-0 max-w-[12rem] truncate rounded-full bg-surface-2 px-3 text-[13px] font-semibold text-ink transition active:scale-95 disabled:opacity-50">
                {top.title}
              </button>
            )}
            <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open}
              className="inline-flex min-h-9 tap shrink-0 items-center gap-1 rounded-full px-2.5 text-[13px] font-semibold text-brand transition active:scale-95">
              {top ? "Other" : "Choose"}<ChevronDown className={`h-3.5 w-3.5 transition ${open ? "rotate-180" : ""}`} aria-hidden />
            </button>
          </div>
        </div>
      )}
      {open && !paired && (
        <div className="mt-2 rounded-2xl border border-line bg-surface p-1.5 shadow-lg">
          <label className="flex items-center gap-2 rounded-xl bg-surface-2 px-3 ring-brand/50 focus-within:ring-2">
            <Search className="h-4 w-4 shrink-0 text-faint" aria-hidden />
            <input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search plans" aria-label="Search plans"
              style={{ outline: "none" }} className="min-h-10 w-full bg-transparent text-base text-ink outline-none placeholder:text-faint sm:text-sm" />
          </label>
          <ul className="mt-1 max-h-64 overflow-y-auto">
            {listNear.length > 0 && <li className="px-3 pb-0.5 pt-2 text-[11px] font-semibold uppercase tracking-wide text-faint">Near this charge</li>}
            {listNear.map(option)}
            {listRest.length > 0 && <li className="px-3 pb-0.5 pt-2 text-[11px] font-semibold uppercase tracking-wide text-faint">{listNear.length ? "All plans" : "Plans, newest first"}</li>}
            {listRest.map(option)}
            {listNear.length + listRest.length === 0 && <li className="px-3 py-3 text-[13px] text-muted">No plan matches "{query}".</li>}
          </ul>
        </div>
      )}
      {note && <p className="mt-2 text-[13px] text-muted" aria-live="polite">{note}</p>}
    </section>
  );
}
