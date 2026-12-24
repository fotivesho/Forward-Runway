"use client";

import { addCalendarSource, addManualEvent, correctEvent, syncCalendar, uploadIcs } from "@/app/app/actions";
import Link from "next/link";
import { createContext, useContext, useDeferredValue, useEffect, useMemo, useState } from "react";
import { addDays, isISODate, type ISODate } from "@/lib/dates";
import { centsToInput, parseDollars } from "@/lib/money";
import type { EventView } from "@/lib/view/dashboard";
import { Money } from "./privacy";
import { checkAffordability, type PlannedEvent } from "@/lib/engine";
import { toEngineInput, type Snapshot } from "@/lib/data/snapshot";
import { PlanImpact } from "./afford-result";
import { Modal } from "./modal";
import { PlanCategoryIcon } from "./plan-category-icon";
import { EventCard } from "./advisor";
import { formatShort } from "@/lib/dates";
import { PlanBuilder } from "./plan-builder";
import { ActionForm, CheckboxField, DemoCtx, Field, FileField, MoneyField, Submit } from "./form";

export function AddCalendarForm() {
  return (
    <ActionForm action={addCalendarSource} className="grid gap-3" resetOnSuccess aria-label="Connect a calendar">
      <Field name="name" label="Calendar name" placeholder="Personal, Shared with partner…" maxLength={60} required />
      <Field name="url" label="Secret iCal address" type="url" inputMode="url" autoComplete="off" placeholder="https://… or webcal://…" required
        hint="Stored privately and only read by the server. It's never shown back in full or exported." />
      <Submit pendingLabel="Connecting…">Connect & sync</Submit>
    </ActionForm>
  );
}

export function UploadIcsForm() {
  return (
    <ActionForm action={uploadIcs} className="grid gap-3" resetOnSuccess encType="multipart/form-data" aria-label="Upload a calendar file">
      <Field name="name" label="Name" placeholder="Work calendar export" maxLength={60} />
      <FileField name="file" label=".ics file" accept=".ics,text/calendar" hint="Up to 5 MB. Uploaded files don't update by themselves." />
      <Submit pendingLabel="Reading…">Upload</Submit>
    </ActionForm>
  );
}

export interface PlanContext {
  snapshot: Snapshot;
  today: ISODate;
  nextPayday: ISODate | null;
  events: PlannedEvent[];
  calendarIncomplete: boolean;
  /** Plan's usual everyday spending by day, so every answer's lowest point matches "Can I afford it?". */
  usualByDay?: Record<ISODate, number>;
}

/** What a plan form needs to answer "can I afford it?" live. Provided by Today and Calendar. */
export const PlanCtx = createContext<PlanContext | null>(null);

/**
 * Add a plan, or change one. While you type, it answers "can I afford it?" the same way the
 * What-if checker does. The cap is always worked out from your numbers when you save.
 * In the demo you can try it; only saving is off.
 */
export function PlanForm(props: PlanContext & { view?: EventView; onDone?: () => void }) {
  if (!props.view) return <PlanBuilder {...props} />;
  return <EditPlanForm {...props} />;
}

function EditPlanForm({ snapshot, today, nextPayday, events, calendarIncomplete, usualByDay, view, onDone }: PlanContext & { view?: EventView; onDone?: () => void }) {
  const demo = useContext(DemoCtx);
  const ev = view?.event;
  const [title, setTitle] = useState(ev?.title ?? "");
  const [date, setDate] = useState(ev?.date ?? addDays(today, 7));
  const [amount, setAmount] = useState(view && !view.estimate.needsInput && view.estimate.cents > 0 ? centsToInput(view.estimate.cents) : "");
  const [payWith, setPayWith] = useState(ev?.paymentAccountId ?? "");
  const [decision, setDecision] = useState(ev?.decision ?? "");
  const [notSpending, setNotSpending] = useState(view?.estimate.source === "not_spending");
  const cards = snapshot.accounts.filter((a) => !a.archived && a.kind === "credit_card");
  // When changing a plan, check it as if it were new: leave its current version out.
  const others = useMemo(() => (ev ? events.filter((e) => e.id !== ev.id) : events), [events, ev]);
  const ctx = useMemo(() => ({ input: toEngineInput(snapshot, today), events: others, calendarIncomplete, nextPayday, usualByDay }), [snapshot, today, others, calendarIncomplete, nextPayday, usualByDay]);
  const cents = parseDollars(useDeferredValue(amount));
  const validDate = isISODate(date) && date >= today;
  const skipping = decision === "skip" || decision === "postpone";
  const check = useMemo(
    () =>
      !notSpending && !skipping && cents && cents > 0 && cents <= 5_000_000 && validDate
        ? checkAffordability(ctx, { amountCents: cents, date, paymentAccountId: payWith || null, planId: ev?.id ?? null })
        : null,
    [ctx, cents, date, payWith, validDate, notSpending, skipping, ev?.id],
  );
  const short = title.length > 24 ? title.slice(0, 24) + "…" : title;
  return (
    <ActionForm action={ev ? correctEvent : addManualEvent} demoPreview demoNote={false} onSuccess={onDone} className="grid gap-3" aria-label={ev ? `Change ${ev.title}` : "Add a plan"}>
      {ev && <input type="hidden" name="eventId" value={ev.id} />}
      {ev ? (
        <>
          <input type="hidden" name="title" value={title} />
          <div className="flex items-center gap-3">
            <label className="flex min-w-0 flex-1 items-baseline gap-1 rounded-2xl bg-surface-2/70 px-4 py-3 ring-brand/50 focus-within:ring-2">
              <span className="font-display text-[28px] leading-none text-faint">$</span>
              <span className="sr-only">Amount</span>
              <input name="estimate" inputMode="decimal" autoComplete="off" placeholder="0" value={notSpending ? "0" : amount} disabled={notSpending} onChange={(e) => setAmount(e.target.value)}
                className="pill-input w-full min-w-0 border-0 bg-transparent p-0 font-display text-[40px] leading-none text-ink outline-none ring-0 placeholder:text-faint/50 focus:ring-0" />
            </label>
            <label className="shrink-0">
              <span className="sr-only">Date</span>
              <input name="date" type="date" min={today} required value={date} onChange={(e) => setDate(e.target.value)} className="input w-auto !min-h-[3.75rem] text-[15px]" />
            </label>
          </div>
        </>
      ) : (
        <>
          <Field name="title" label="What's the plan?" placeholder="Birthday dinner, concert, weekend away…" maxLength={200} required value={title} onChange={(e) => setTitle(e.target.value)} />
          <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-3 [&_input]:min-w-0 [&_input]:w-full">
            <Field name="date" type="date" label="When" min={today} required value={date} onChange={(e) => setDate(e.target.value)} />
            <MoneyField name="estimate" label="About how much?" value={notSpending ? "0" : amount} disabled={notSpending} onChange={(e) => setAmount(e.target.value)} />
          </div>
        </>
      )}
      {cards.length > 0 && (
        <div role="group" aria-label="Pay with" className="flex w-fit rounded-full bg-surface-2/80 p-1">
          <input type="hidden" name="paymentAccountId" value={payWith} />
          {[{ id: "", name: "Debit" }, ...cards.map((c) => ({ id: c.id, name: cards.length === 1 ? "Credit" : c.name }))].map((o) => (
            <button
              key={o.id}
              type="button"
              onClick={() => setPayWith(o.id)}
              aria-pressed={payWith === o.id}
              className={`min-h-8 tap rounded-full px-4 text-sm font-semibold transition ${payWith === o.id ? "bg-brand text-brand-ink" : "text-muted"}`}
            >
              {o.name}
            </button>
          ))}
        </div>
      )}
      {ev && (
        <details className="group rounded-2xl bg-surface-2/50 px-4 py-2.5 text-sm">
          <summary className="flex cursor-pointer list-none items-center justify-between font-semibold text-muted">More<span aria-hidden className="text-faint transition group-open:rotate-180">▾</span></summary>
          <div className="mt-3 grid gap-3">
          <div role="group" aria-label="Your call" className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-medium text-ink">Your call</span>
            <input type="hidden" name="decision" value={decision} />
            {[
              ["", "Auto"],
              ["proceed", "Go"],
              ["cheaper", "Cheaper"],
              ["postpone", "Later"],
              ["skip", "Skip"],
            ].map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setDecision(id!)}
                aria-pressed={decision === id}
                className={`min-h-8 tap rounded-full px-3 text-sm font-medium transition ${decision === id ? "bg-brand font-semibold text-brand-ink" : "bg-surface-2 text-muted"}`}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <CheckboxField name="essential" label="Can't skip this" defaultChecked={ev.essential} />
            <label className="flex items-start gap-3 text-sm">
              <input type="checkbox" name="notSpending" className="mt-0.5 h-5 w-5 accent-[var(--color-brand-fill)]" checked={notSpending} onChange={(e) => setNotSpending(e.target.checked)} />
              <span>Not a spending event</span>
            </label>
          </div>
          </div>
          <input type="hidden" name="rememberForSimilar" value="on" />
        </details>
      )}
      <div aria-live="polite">
        {check ? (
          <PlanImpact check={check} compact={!!ev} />
        ) : notSpending ? (
          <p className="text-sm text-muted">Not counted as spending.</p>
        ) : skipping ? (
          <p className="text-sm text-muted">Its money goes back to your days.</p>
        ) : (
          null
        )}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Submit className={ev ? "w-full" : ""}>{ev ? "Save" : title ? `Add “${short}”` : "Add plan"}</Submit>
        {demo && !ev && <span className="text-xs text-muted">Demo: try it freely. <Link href="/login?mode=signup" className="font-semibold text-brand underline">Create your own</Link> to save plans.</span>}
      </div>
    </ActionForm>
  );
}

export const AddPlanForm = PlanForm;

/** "Change" on a plan card: opens the plan in a pop-up with the live answer. */
export function EditPlanButton({ view }: { view: EventView }) {
  const ctx = useContext(PlanCtx);
  const [open, setOpen] = useState(false);
  if (!ctx) return null;
  return (
    <>
      <button type="button" className="btn btn-secondary btn-sm" onClick={() => setOpen(true)}>
        Edit plan
      </button>
      <Modal open={open} onClose={() => setOpen(false)} iconNode={<PlanCategoryIcon view={view} large />} title={view.event.title} subtitle={formatShort(view.event.date)}>
        <PlanForm {...ctx} view={view} onDone={() => setOpen(false)} />
      </Modal>
    </>
  );
}

/** A row that opens a plan to change it (a plain row when plans can't be changed here). */
export function PlanEditRow({ view, className = "", children }: { view?: EventView; className?: string; children: React.ReactNode }) {
  const ctx = useContext(PlanCtx);
  if (!ctx || !view) return <div className={className}>{children}</div>;
  return (
    <EventCard
      view={view}
      trigger={(open) => (
        <button type="button" onClick={open} aria-label={`Change ${view.event.title}`} className={`press w-full text-left ${className}`}>
          {children}
        </button>
      )}
    />
  );
}


/** Makes plan pop-ups available to every plan card inside. */
export function PlanProvider({ value, children }: { value: PlanContext; children: React.ReactNode }) {
  return <PlanCtx.Provider value={value}>{children}</PlanCtx.Provider>;
}

export function SyncButton({ id, label = "Sync now" }: { id?: string; label?: string }) {
  return (
    <ActionForm action={syncCalendar} aria-label={label}>
      {id && <input type="hidden" name="id" value={id} />}
      <Submit variant="secondary" className="btn-sm" pendingLabel="Syncing…">{label}</Submit>
    </ActionForm>
  );
}

/** "+ Add a plan" opens the add-a-plan pop-up. */
export function AddPlanButton(props: Omit<React.ComponentProps<typeof AddPlanForm>, "onDone"> & { className?: string; openFromUrl?: boolean }) {
  const { className = "btn btn-primary btn-sm", openFromUrl = false, ...form } = props;
  const [open, setOpen] = useState(false);
  // "?add=1" (from the landing page): open straight away, so you can try one of your own plans.
  useEffect(() => {
    if (!openFromUrl) return;
    const url = new URL(window.location.href);
    if (url.searchParams.get("add") !== "1") return;
    setOpen(true);
    url.searchParams.delete("add");
    window.history.replaceState(null, "", url.pathname + url.search);
  }, [openFromUrl]);
  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)}>
        + Add
      </button>
      <Modal open={open} onClose={() => setOpen(false)} icon="📅" title="Add a plan" subtitle="Three quick steps. You'll see if it fits before you save it.">
        <AddPlanForm {...form} onDone={() => setOpen(false)} />
      </Modal>
    </>
  );
}
