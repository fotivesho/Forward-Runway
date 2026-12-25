"use client";

import { useContext, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, Plus } from "lucide-react";
import { formatShort, type ISODate } from "@/lib/dates";
import { somedayFits, somedaySlows, somedaySorted, somedayWays, type SomedayItem } from "@/lib/view/someday";
import { toEngineInput } from "@/lib/data/snapshot";
import { readTitle } from "@/lib/view/estimate";
import { addSomeday, planSomeday, removeSomeday } from "@/app/app/actions";
import { PlanCtx } from "./calendar-forms";
import { DemoCtx } from "./form";
import { Glyph } from "@/components/icon";
import { Modal } from "./modal";
import { Money } from "./privacy";

export type { SomedayItem };

/**
 * Someday: things you want with a price and no date. Each one shows the first day it fits, checked
 * the same way as a plan; one tap makes it a plan on that day.
 */
export function Someday({ items: initial, paydays }: { items: SomedayItem[]; paydays: ISODate[] }) {
  const ctx = useContext(PlanCtx);
  const demo = useContext(DemoCtx);
  const router = useRouter();
  const [items, setItems] = useState(initial);
  const [open, setOpen] = useState<SomedayItem | null>(null);
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState("");
  const [amount, setAmount] = useState("");
  const [, start] = useTransition();

  // The first day it fits: today, then each payday ahead (checked like a plan, nothing else changes).
  const { fits, ways, slows } = useMemo(() => {
    if (!ctx) return { fits: {} as Record<string, ISODate | null>, ways: {} as Record<string, string | null>, slows: {} as Record<string, string> };
    const c = { input: toEngineInput(ctx.snapshot, ctx.today), events: ctx.events, calendarIncomplete: ctx.calendarIncomplete, nextPayday: ctx.nextPayday, usualByDay: ctx.usualByDay };
    const fits = somedayFits(c, items, paydays, ctx.today);
    return { fits, ways: somedayWays(c, items, fits, ctx.today), slows: somedaySlows(c, items, fits) };
  }, [ctx, items, paydays]);
  // Not as is in the next 3 months: what would make it fit now (savings, usually), as "Can I afford it?" says it.
  const when = (d: ISODate | null | undefined, id?: string) =>
    d == null ? (id && ways[id] ? ways[id]!.replace(/\.$/, "") : "Not in the next 3 months") : d === ctx?.today ? "Fits now" : `Fits ${formatShort(d)}`;
  const sorted = somedaySorted(items, fits);

  const add = () => {
    const cents = Math.round(Number(amount.replace(/[^0-9.]/g, "")) * 100);
    if (!title.trim() || !cents) return;
    const item = { id: `new-${Date.now()}`, title: title.trim().slice(0, 120), cents, category: readTitle(title, null).known ? readTitle(title, null).category : null };
    setItems((x) => [...x, item]);
    setTitle("");
    setAmount("");
    setAdding(false);
    if (demo) return;
    start(async () => {
      await addSomeday(item.title, item.cents, item.category);
      router.refresh();
    });
  };
  const plan = (it: SomedayItem, date: ISODate) => {
    setOpen(null);
    setItems((x) => x.filter((y) => y.id !== it.id));
    if (demo) return;
    start(async () => {
      await planSomeday(it.id, date);
      router.refresh();
    });
  };
  const remove = (it: SomedayItem) => {
    setOpen(null);
    setItems((x) => x.filter((y) => y.id !== it.id));
    if (demo) return;
    start(async () => {
      await removeSomeday(it.id);
      router.refresh();
    });
  };

  return (
    <section aria-label="Someday" className="mt-6">
      <p className="list-label !mx-0">Someday</p>
      <ul className="list-group list-flat">
        {sorted.map((it) => (
          <li key={it.id}>
            <button type="button" onClick={() => setOpen(it)} className="press flex w-full items-center gap-3 px-4 py-3 text-left">
              <Glyph name={it.category ?? "plan"} size="md" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[16px] font-semibold text-ink">{it.title}</span>
                {slows[it.id] ? <span className="block text-[13px] text-warn">{fits[it.id] && fits[it.id] !== ctx?.today ? `${when(fits[it.id], it.id)} · ` : ""}Slows {slows[it.id]}</span> : <span className={`block text-[13px] ${fits[it.id] ? "text-muted" : "text-faint"}`}>{when(fits[it.id], it.id)}</span>}
              </span>
              <Money cents={it.cents} whole className="shrink-0 text-[16px] font-semibold tabular text-ink" />
            </button>
          </li>
        ))}
        <li>
          {adding ? (
            <form onSubmit={(e) => { e.preventDefault(); add(); }} className="flex items-center gap-2 px-4 py-2.5">
              <input autoFocus value={title} onChange={(e) => setTitle(e.target.value)} placeholder="New couch" aria-label="What" maxLength={120} className="input min-w-0 flex-1 !min-h-10 py-2" />
              <input value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="$" aria-label="Price" inputMode="decimal" className="input w-24 !min-h-10 py-2 text-right" />
              <button type="submit" aria-label="Add" className="press flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand text-brand-ink"><Check size={18} strokeWidth={2.6} /></button>
            </form>
          ) : (
            <button type="button" onClick={() => setAdding(true)} className="press flex w-full items-center gap-3 px-4 py-3 text-left">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand/15 text-brand"><Plus size={18} strokeWidth={2.4} aria-hidden /></span>
              <span className="text-[15px] font-semibold text-brand">Something you want</span>
            </button>
          )}
        </li>
      </ul>
      {open && (
        <Modal open onClose={() => setOpen(null)} icon={open.category ?? "plan"} title={open.title} subtitle={when(fits[open.id], open.id)}>
          <p className="text-center font-display text-[56px] leading-none text-display"><Money cents={open.cents} whole /></p>
          {slows[open.id] && <p className="mt-2 text-center text-[13px] text-warn">It fits, but it slows your {slows[open.id]} savings.</p>}
          <div className="mt-5 grid gap-2">
            {fits[open.id] && (
              <button type="button" onClick={() => plan(open, fits[open.id]!)} className="press rounded-full bg-brand py-3 text-[15px] font-semibold text-brand-ink">
                Plan it {fits[open.id] === ctx?.today ? "today" : formatShort(fits[open.id]!)}
              </button>
            )}
            {!fits[open.id] && ways[open.id] && ctx && (
              <>
                <p className="text-center text-[13px] text-muted">It doesn&apos;t fit as is in the next 3 months. {ways[open.id]} Plan it today and move the money first.</p>
                <button type="button" onClick={() => plan(open, ctx.today)} className="press rounded-full bg-surface-2 py-3 text-[15px] font-semibold text-ink">
                  Plan it today
                </button>
              </>
            )}
            <button type="button" onClick={() => remove(open)} className="py-2 text-sm text-muted">Remove</button>
          </div>
          {demo && <p className="mt-2 text-center text-[12px] text-faint">Demo: changes aren&apos;t saved.</p>}
        </Modal>
      )}
    </section>
  );
}
