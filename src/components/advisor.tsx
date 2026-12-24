"use client";
import { verdictWord } from "@/lib/engine/afford";
import { planCategory } from "@/lib/view/estimate";
import { PlanCategoryIcon } from "./plan-category-icon";

import { Glyph } from "@/components/icon";
import Link from "next/link";
import { useContext, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { applyPlanOption, bulkPlans, correctEvent, deleteEvent, saveRule, saveTransaction, setEventDuplicate, updateBalance } from "@/app/app/actions";
import { addDays, formatShort, type ISODate } from "@/lib/dates";
import { centsToInput } from "@/lib/money";
import { checkAffordability, previewOption, type Account } from "@/lib/engine";
import { everydayPaySplit } from "@/lib/engine/everyday-cash";
import { toEngineInput } from "@/lib/data/snapshot";
import type { EventView, Question } from "@/lib/view/dashboard";
import { ActionForm, DemoCtx, Field, MoneyField, QuickAction, SelectField, Submit } from "./form";
import { Money } from "./privacy";
import { StatusPill, Disclosure } from "./ui";
import { LOOK, PlanImpact } from "./afford-result";
import { yesEyebrow } from "@/lib/view/afford-text";
import { Info } from "./info";
import { CalendarDays, Check, CreditCard, Gift, Pencil, SkipForward, Trash2 } from "lucide-react";
import { Modal } from "./modal";
import { EstimateLine } from "./estimate-ui";
import { estimatePlan, readTitle, type Estimate } from "@/lib/view/estimate";
import { exploreData } from "@/lib/view/explore";
import { biasByCategory, learnedCost, likeLastTime, planResults } from "@/lib/view/actuals";
import { EditPlanButton, PlanCtx } from "./calendar-forms";

export const SPEND_CATEGORIES = ["Dining", "Groceries", "Coffee", "Shopping", "Transport", "Entertainment", "Gifts", "Personal care", "Health", "Travel", "Celebrations", "Home", "Other"];

const REC_LABEL = { proceed: "Go ahead", cheaper: "Cheaper version", postpone: "Postpone", skip: "Skip" } as const;
const REC_TONE = { proceed: "good", cheaper: "warn", postpone: "info", skip: "bad" } as const;

const SOURCE_LABEL: Record<string, string> = {
  your_correction: "Confirmed by you",
  similar_correction: "From a similar event you corrected",
  your_history: "From your spending history",
  typical: "Typical cost (estimate)",
  smart_guess: "Smart guess for this place (estimate)",
  not_spending: "Not a spending event",
  unknown: "Needs your estimate",
};

export function QuestionCard({ question, accounts, today }: { question: Question; accounts: Account[]; today: ISODate }) {
  const base = useContext(DemoCtx) ? "/demo" : "/app";
  const account = accounts.find((a) => a.id === question.accountId);
  const cash = accounts.find((a) => a.isSpendable && a.kind !== "credit_card" && a.kind !== "loan");
  return (
    <section aria-labelledby="question-title" className="rounded-3xl bg-warn/10 p-4 sm:p-5">
      <p className="text-xs font-semibold text-warn">One question</p>
      <h2 id="question-title" className="mt-1 text-[20px] font-bold tracking-tight text-ink">
        {question.text}
        <Info label="Why we ask">{question.why} Until you answer, we use a careful guess and mark the forecast incomplete.</Info>
      </h2>
      <div className="mt-3">
        {question.kind === "balance" && account && (
          <ActionForm action={updateBalance} className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end" aria-label={`Update ${account.name} balance`}>
            <input type="hidden" name="accountId" value={account.id} />
            <MoneyField
              name="balance"
              label={account.kind === "credit_card" ? "Amount owed" : "Current balance"}
              required
              // The last balance you saved, ready to confirm or change (an empty box read like "$0").
              defaultValue={account.balanceCents != null ? centsToInput(account.balanceCents) : undefined}
              hint={account.balanceCents != null && account.balanceAsOf ? `Last saved ${formatShort(account.balanceAsOf)}. Still right? Just save. Otherwise type what it says now.` : undefined}
            />
            <Field name="balanceAsOf" type="date" label="As of (start of day)" defaultValue={today} required />
            <Submit>Save</Submit>
          </ActionForm>
        )}
        {question.kind === "income" && cash && (
          <ActionForm action={saveRule} className="grid gap-3 sm:grid-cols-2" aria-label="Add your paycheck">
            <input type="hidden" name="kind" value="income" />
            <input type="hidden" name="accountId" value={cash.id} />
            <Field name="name" label="Name" defaultValue="Paycheck" required />
            <MoneyField name="amount" label="Take-home amount" required />
            <Field name="startDate" type="date" label="Next payday" defaultValue={today} required />
            <SelectField
              name="frequency"
              label="How often"
              defaultValue="biweekly"
              options={[
                { value: "weekly", label: "Every week" },
                { value: "biweekly", label: "Every 2 weeks" },
                { value: "semimonthly", label: "Twice a month (1st & 15th)" },
                { value: "monthly", label: "Monthly" },
              ]}
            />
            <input type="hidden" name="weekendAdjust" value="before" />
            <div className="sm:col-span-2">
              <Submit>Add payday</Submit>
            </div>
          </ActionForm>
        )}
        {question.kind === "event_estimate" && question.eventId && (
          <ActionForm action={correctEvent} className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end" aria-label="Estimate the cost">
            <input type="hidden" name="eventId" value={question.eventId} />
            <input type="hidden" name="rememberForSimilar" value="on" />
            <MoneyField name="estimate" label="Expected cost" hint="Enter 0 if it won't cost anything." required />
            <Submit>Save estimate</Submit>
          </ActionForm>
        )}
        {(question.kind === "card" || question.kind === "statement" || question.kind === "goal" || question.kind === "other" || (question.kind === "balance" && !account) || (question.kind === "income" && !cash)) && (
          <Link className="btn btn-primary" href={base + (question.kind === "income" ? "/spend" : "/accounts")}>
            Answer this
          </Link>
        )}
      </div>
    </section>
  );
}

export function QuickLog({ accounts, today }: { accounts: Account[]; today: ISODate }) {
  const payWith = accounts.filter((a) => !a.archived && (a.isSpendable || a.kind === "credit_card"));
  if (payWith.length === 0) return null;
  return (
    <Disclosure summary="Log spending">
      <ActionForm action={saveTransaction} resetOnSuccess className="grid gap-3 sm:grid-cols-2" aria-label="Log spending">
        <input type="hidden" name="direction" value="out" />
        <input type="hidden" name="status" value="posted" />
        <input type="hidden" name="flexible" value="on" />
        <MoneyField name="amount" label="Amount" required />
        <Field name="description" label="What for" placeholder="Lunch" required maxLength={120} />
        <SelectField name="category" label="Category" options={SPEND_CATEGORIES.map((c) => ({ value: c, label: c }))} />
        <SelectField
          name="accountId"
          label="Paid with"
          hint="Paying by card? The money leaves checking later, when you pay the card bill. We count it once, on that day."
          options={payWith.map((a) => ({ value: a.id, label: a.name }))}
        />
        <Field name="date" type="date" label="Date" defaultValue={today} required />
        <div className="flex items-end">
          <Submit className="w-full">Log it</Submit>
        </div>
      </ActionForm>
    </Disclosure>
  );
}

/**
 * One plan, collapsed to a single line: what, when, how much, and the verdict.
 * Tap to see the full answer and change it.
 */
export function EventCard({ view, compact = false, dateLabel, trigger, flat = false, overNote, roomNote }: { /** A row in a list, without its own card. */ flat?: boolean; /** "Dining: $120 of your $300 budget left this month, with this counted." (the sheet only). */ roomNote?: string; /** "puts Entertainment $24 over": the plan tips its budget (compact rows). */ overNote?: string; view: EventView; accounts?: Account[]; compact?: boolean; dateLabel?: string; /** Your own row that opens this plan's sheet (Budget, Activity). */ trigger?: (open: () => void) => React.ReactNode }) {
  const { event, estimate, advice, duplicate } = view;
  const savedCredit = !!view.creditCardId && event.paymentAccountId === view.creditCardId;
  const planCtx = useContext(PlanCtx);
  const [credit, setCredit] = useState(savedCredit);
  // Nothing picked yet: neither side is lit until you pick (it's counted the way you usually pay).
  const [picked, setPicked] = useState(!!event.paymentAccountId);
  // No amount yet (no cap, no estimate): reserved from spare cash only, not counted in card bills.
  const guessed = event.capCents == null && event.estimateCents == null;
  const shownPick: boolean | null = picked ? credit : null;
  // A plan with no card or account picked is counted the way you usually pay (split by your everyday card share).
  const cardShare = useMemo(() => {
    if (!planCtx || event.paymentAccountId || !view.creditCardId) return null;
    return everydayPaySplit(toEngineInput(planCtx.snapshot, planCtx.today)).find((x) => x.accountId === view.creditCardId)?.share ?? 0;
  }, [planCtx, event.paymentAccountId, view.creditCardId]);
  // Not picked yet and you mostly pay by card: the answer shown is the card one (the way it's counted).
  useEffect(() => { if (!picked && cardShare != null && cardShare > 0.5) setCredit(true); }, [cardShare, picked]);
  const [open, setOpen] = useState(false);
  // Smart estimate for this plan: kind and people from its title, your history, and how your past plans went.
  const smart = useMemo(() => {
    // Your own amount (or one carried over from a similar plan you set): no second guess beside it.
    if (!planCtx || duplicate || estimate.source === "not_spending" || estimate.source === "your_correction" || estimate.source === "similar_correction" || event.capCents != null) return null;
    const f = readTitle(event.title, event.category);
    if (!f.known) return null;
    const x = exploreData(planCtx.snapshot, planCtx.today);
    const learned = learnedCost(planResults(planCtx.snapshot, planCtx.today, 180), event.title, event.location, event.id);
    return estimatePlan(f, x, biasByCategory(planCtx.snapshot, planCtx.today)[f.category] ?? 1, learned);
  }, [planCtx, event.title, event.location, event.id, event.category, event.capCents, duplicate, estimate.source]);
  // "Like last time": past plans with the same person or place, and what they really came to.
  const like = useMemo(() => {
    if (!planCtx || duplicate || view.plannedCents <= 0 || event.date < planCtx.today) return null;
    return likeLastTime(planResults(planCtx.snapshot, planCtx.today, 180), event.title, event.location, view.plannedCents, event.id);
  }, [planCtx, duplicate, view.plannedCents, event.date, event.title, event.location, event.id]);
  const check = view.checkCredit && credit ? view.checkCredit : (view.checkDebit ?? view.check);
  const saved = view.check;
  const other = credit ? view.checkDebit : view.checkCredit;
  const rank = { yes: 0, yes_with_plan: 1, not_yet: 2 } as const;
  const betterOther = other && check && rank[other.verdict] < rank[check.verdict];
  const needs = !duplicate && estimate.needsInput && event.capCents == null;
  const cents = check ? view.plannedCents : (advice?.capCents ?? estimate.cents);
  // One status per plan, the same words and colour its sheet leads with: over budget, or a yes from the cushion, is amber.
  // The answer the sheet shows (debit or card), so the row and the sheet never disagree.
  const shown = check ?? saved;
  const eyebrow = shown ? yesEyebrow(shown) : null;
  // Its whole amount already set aside in your limits: "Fits · planned", like the plans whose check says so.
  const setAside = !!advice && advice.capCents > 0 && advice.capCents >= view.plannedCents;
  const verdictLabel = overNote && !needs ? "Over budget" : shown ? eyebrow ?? (shown.verdict === "yes" && setAside ? "Fits" : verdictWord(shown)) : "";
  // The estimate gets its own box only when it disagrees with what's planned; otherwise its range sits on the planned line.
  const estimateDiffers = !!smart && Math.abs(smart.cents - view.plannedCents) >= Math.max(500, view.plannedCents * 0.1);
  const badge = needs ? (
    <StatusPill tone="info">Add a price</StatusPill>
  ) : saved && !advice?.userDecided ? (
    <StatusPill tone={overNote || eyebrow ? "warn" : shown!.verdict === "yes" ? "good" : shown!.verdict === "yes_with_plan" ? "warn" : "bad"}>{verdictLabel}</StatusPill>
  ) : advice && !duplicate ? (
    <StatusPill tone={({ good: "good", warn: "warn", bad: "bad", info: "info", neutral: "neutral" } as const)[REC_TONE[advice.recommendation] as "good"] ?? "neutral"}>{advice.userDecided ? "✓ " : ""}{REC_LABEL[advice.recommendation]}</StatusPill>
  ) : duplicate ? (
    <StatusPill tone="neutral">Duplicate?</StatusPill>
  ) : null;
  const tone = needs ? "text-brand" : overNote || eyebrow ? "text-warn" : shown ? { yes: "text-brand", yes_with_plan: "text-warn", not_yet: "text-danger" }[shown.verdict] : "text-faint";
  const Wrap = trigger ? "div" : "li";
  return (
    <Wrap className="list-none">
      {trigger ? trigger(() => setOpen(true)) : <div className="relative">
      {compact ? (
        <button type="button" onClick={() => setOpen(true)} aria-haspopup="dialog" className="press flex w-full items-center gap-3 py-2 text-left">
          <Glyph name={planCategory(view) ?? "plan"} size="sm" />
          <span className="min-w-0 flex-1">
            <span className="line-clamp-2 text-sm font-semibold leading-snug text-ink break-words">{event.title}</span>
            <span className="block text-[12px] text-faint">
              {dateLabel ?? formatShort(event.date)} · <span className={`font-semibold ${overNote && !needs ? "text-warn" : tone}`}>{needs ? "Add a price" : overNote ? "Planned" : verdictLabel || "Plan"}</span>{overNote && !needs && <span className="text-warn"> · {overNote}</span>}
            </span>
          </span>
          {!needs && cents > 0 && <Money cents={-cents} whole sign className="text-sm font-bold tabular text-ink" />}
          {/* It opens the plan, like the bill rows beside it. */}
          <span aria-hidden className="text-faint">›</span>
        </button>
      ) : (
      <div className={`flex w-full items-center ${flat ? "" : "rounded-2xl bg-surface-2/60"}`}>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        className={`press flex min-w-0 flex-1 items-center gap-3 py-3 pl-4 pr-11 text-left ${flat ? "" : "rounded-2xl"}`}
      >
          <span className="relative shrink-0">
            <Glyph name={planCategory(view) ?? "plan"} size="md" />
            {!planCategory(view) && <span aria-hidden className="absolute -right-1 -top-1 flex h-4 w-4 items-center justify-center rounded-full bg-info text-[12px] font-bold text-surface">?</span>}
          </span>
          <span className="min-w-0 flex-1">
            <span className={`${flat ? "line-clamp-2 text-[15px] break-words" : "line-clamp-2 text-[16px] break-words"} font-semibold leading-snug text-ink`}>{event.title}</span>
            {/* The status sits under the name (as in Coming up on Today), so the name gets the room. */}
            {flat && dateLabel ? (
              <span className="block truncate text-[13px] text-muted">{dateLabel}{!needs && saved && !advice?.userDecided && verdictLabel && verdictLabel !== "Fits" && <> · <span className={`font-semibold ${tone}`}>{verdictLabel}</span></>}</span>
            ) : !needs && saved && !advice?.userDecided && verdictLabel && !(flat && verdictLabel === "Fits") && <span className={`block text-[13px] font-semibold ${tone}`}>{verdictLabel}</span>}
            {event.missingFromFeed && (
              <span className="block whitespace-nowrap text-[13px] text-faint">
                removed from calendar
              </span>
            )}
          </span>
          <span className="max-w-[38%] shrink-0 text-right">
            {!needs && cents > 0 && <Money cents={cents} whole className="block text-[16px] font-semibold tabular text-ink" />}
            {needs ? <span className={`block text-[13px] font-semibold ${tone}`}>Add a price</span> : saved && !advice?.userDecided ? null : badge}
          </span>
      </button>
      </div>
      )}
      {/* Compact rows (Today) stay clean: tapping the row opens the plan. */}
      {!duplicate && !compact && <PlanMenu view={view} onOpen={() => setOpen(true)} />}
      </div>}
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        iconNode={<PlanCategoryIcon view={view} large />}
        title={event.title}
        subtitle={<>{formatShort(event.date)}{planCategory(view) && <> · {planCategory(view)}</>}{!needs && verdictLabel && !(check && !advice?.userDecided) && <> · <span className={`font-semibold ${tone}`}>{verdictLabel}</span></>}</>}
      >
        <div>
          {duplicate ? (
            <>
              <p className="text-sm text-ink">Same as “{duplicate.ofTitle}”? Counted once.</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <QuickAction action={setEventDuplicate} fields={{ id: event.id, other: duplicate.ofId, verdict: "duplicate" }} variant="secondary">Same, hide it</QuickAction>
                <QuickAction action={setEventDuplicate} fields={{ id: event.id, other: duplicate.ofId, verdict: "different" }} variant="ghost">Different</QuickAction>
              </div>
            </>
          ) : (
            <>
              {needs ? <NeedCost view={view} likely={smart?.cents ?? null} /> : <PlanAmount view={view} usual={smart && !estimateDiffers ? smart : null} />}
              {smart && !needs && estimateDiffers && (
                <div className="mb-3">
                  <EstimateLine e={smart} />
                  {(needs || Math.abs(smart.cents - view.plannedCents) >= Math.max(500, view.plannedCents * 0.1)) && (
                    <div className="mt-2 flex items-center justify-between gap-2 text-xs text-muted">
                      <span>{needs ? "Or use the estimate" : <>Planned at <Money cents={view.plannedCents} whole className="font-semibold text-ink" /></>}</span>
                      <ActionForm action={correctEvent} demoPreview demoNote={false} aria-label="Use the estimate">
                        <input type="hidden" name="eventId" value={event.id} />
                        <input type="hidden" name="estimate" value={String(smart.cents / 100)} />
                        <Submit variant="secondary" className="btn-sm">Use ${Math.round(smart.cents / 100).toLocaleString("en-US")}</Submit>
                      </ActionForm>
                    </div>
                  )}
                </div>
              )}
              {like && !needs && (
                <div className="mb-3 rounded-xl bg-surface-2 px-3 py-2.5 text-[13px] leading-snug text-ink">
                  <span className="font-semibold">Like last time:</span> your last {like.count} plans with &ldquo;{like.word[0]!.toUpperCase() + like.word.slice(1)}&rdquo; came to about <Money cents={like.avgActualCents} whole className="font-semibold" /> each{like.avgPlannedCents !== like.avgActualCents ? <> (planned <Money cents={like.avgPlannedCents} whole />)</> : null}.
                  {like.suggestCents !== view.plannedCents && (
                    <ActionForm action={correctEvent} demoPreview demoNote={false} className="mt-1.5" aria-label="Plan it like last time">
                      <input type="hidden" name="eventId" value={event.id} />
                      <input type="hidden" name="estimate" value={String(like.suggestCents / 100)} />
                      <Submit variant="secondary" className="btn-sm">Plan ${Math.round(like.suggestCents / 100).toLocaleString("en-US")} instead of ${Math.round(view.plannedCents / 100).toLocaleString("en-US")}</Submit>
                    </ActionForm>
                  )}
                </div>
              )}
              {(needs || (!check && advice?.suggestedDate)) && (
                <p className="flex flex-wrap gap-1.5 text-[12px]">
                  {!check && advice?.suggestedDate && <span className="rounded-full bg-info/15 px-2 py-0.5 text-info">Try after {formatShort(advice.suggestedDate)}</span>}
                </p>
              )}
              {advice?.userDecided && (event.decision === "proceed" || event.decision === "cheaper" || event.decision === "skip") && (
                <PlanSetSummary view={view} />
              )}
              {check && view.checkCredit && !advice?.userDecided && (
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <span className="text-xs font-medium text-muted">Pay with</span>
                  <div className="flex rounded-lg border border-line p-0.5" role="group" aria-label="Pay with">
                    {[false, true].map((c) => (
                      <button key={String(c)} type="button" onClick={() => { setCredit(c); setPicked(true); }} aria-pressed={shownPick === c}
                        className={`min-h-8 tap rounded-md px-3 text-xs font-semibold ${shownPick === c ? "bg-brand text-brand-ink" : shownPick == null && credit === c ? "border border-dashed border-brand/60 text-ink" : "text-muted"}`}>
                        {/* Not picked yet: the one the answer is for is outlined, so one side always shows. */}
                        {c ? "Credit" : "Debit"}
                      </button>
                    ))}
                  </div>
                  {betterOther && (
                    <button type="button" onClick={() => setCredit(!credit)} className={`rounded-full border px-2 py-0.5 text-[12px] font-medium ${LOOK[other!.verdict].badge}`}>
                      {LOOK[other!.verdict].icon} {other!.verdict === "yes" ? "Fits" : "With a change"} on {credit ? "debit" : "credit"}
                    </button>
                  )}
                </div>
              )}
              {check && view.checkCredit && !advice?.userDecided && !picked && cardShare != null && cardShare > 0 && !guessed && (
                <p className="mt-1.5 text-[13px] leading-snug text-muted">
                  Not picked yet: counted the way you usually pay, about {Math.round(cardShare * 100)}% on your card. The answer below is for {credit ? "your card" : "debit"}; pick one to set it.
                </p>
              )}
              {check && !advice?.userDecided && guessed && (
                <p className="mt-1.5 text-[13px] leading-snug text-muted">
                  This amount is our estimate. Confirm it{view.checkCredit && !picked ? " and how you'll pay" : ""} so every screen counts the real price.
                </p>
              )}
              {/* The same note as its row on Today: this plan tips its budget this month. */}
              {overNote && !needs && <p className="mt-1.5 rounded-xl bg-warn/10 px-3 py-2 text-[13px] font-semibold text-warn">{guessed ? <>At our estimate, it {overNote}. If the real price is lower it may fit; otherwise raise that budget or trim another.</> : <>It {overNote}. Budget shows it the same way; raise that budget or trim another to make room.</>}</p>}
              {!overNote && roomNote && !needs && <p className="mt-1.5 text-[13px] text-muted">{roomNote}</p>}
              {check && !advice?.userDecided ? (
                <PlanImpact
                  compact
                  overBudget={!!overNote}
                  check={check}
                  reservedCents={check.reservedCents ?? 0}
                  eventId={event.id}
                  payWith={view.checkCredit ? (credit ? view.creditCardId : null) : undefined}
                  preview={planCtx ? (o) => previewOption(
                    { input: toEngineInput(planCtx.snapshot, planCtx.today), events: planCtx.events, calendarIncomplete: planCtx.calendarIncomplete, nextPayday: planCtx.nextPayday, usualByDay: planCtx.usualByDay },
                    { amountCents: view.plannedCents, date: event.date, paymentAccountId: view.checkCredit && credit ? view.creditCardId : null, reservedCents: check.reservedCents ?? 0, planId: event.id },
                    o,
                  ) : undefined}
                />
              ) : (
                !advice?.userDecided && advice && !needs && <p className="mt-2 text-sm text-muted">{advice.reason}</p>
              )}
              {(() => {
                // One row of actions: saving the way you'll pay leads (with what it means); editing sits beside it.
                const showSave = !!check && check.verdict === "yes" && !!view.checkCredit && (credit !== savedCredit || (picked && !event.paymentAccountId));
                if (!showSave && needs) return null;
                return (
                  <>
                    {showSave && <p className="mt-3 text-[13px] text-muted">{credit ? "On the card, it's paid with that card's bill, not from checking on the day." : "On debit, it leaves checking on the day."}</p>}
                    <div className="mt-2 flex flex-wrap items-center justify-end gap-2">
                      {!needs && <EditPlanButton view={view} />}
                      {showSave && (
                        <QuickAction action={applyPlanOption} fields={{ eventId: event.id, kind: "go", apply: JSON.stringify({ paymentAccountId: credit ? view.creditCardId : (planCtx?.snapshot.accounts.find((x) => x.kind === "checking" && !x.archived)?.id ?? null) }) }} variant="primary">
                          Save: pay with {credit ? "credit" : "debit"}
                        </QuickAction>
                      )}
                    </div>
                  </>
                );
              })()}
            </>
          )}
        </div>
      </Modal>
    </Wrap>
  );
}

/** A plan you've decided on: what was set up for it, and Undo. */
function PlanSetSummary({ view }: { view: EventView }) {
  const ctx = useContext(PlanCtx);
  const { event, advice } = view;
  const moves = (ctx?.snapshot.transfers ?? []).filter((t) => t.status === "planned" && t.note === `For ${event.title.slice(0, 100)}`);
  const card = ctx?.snapshot.accounts.find((a) => a.id === event.paymentAccountId && a.kind === "credit_card");
  const skipped = event.decision === "skip";
  return (
    <div className={`mt-2 rounded-xl border p-3 ${skipped ? "border-line bg-surface-2" : "border-brand/50 bg-brand/[0.08]"}`}>
      <p className={`text-base font-bold ${skipped ? "text-ink" : "text-brand"}`}>{skipped ? "Plan skipped" : "✓ Plan set"}</p>
      <ul className="mt-1 space-y-0.5 text-sm text-ink">
        {skipped && <li>• Its money is back in everyday spending</li>}
        {!skipped && <li>• Paying with {card ? card.name : "debit"}</li>}
        {moves.map((t) => (
          <li key={t.id}>• <Money cents={t.amountCents} whole /> from savings on {formatShort(t.date)}</li>
        ))}
        {event.decision === "cheaper" && advice && <li>• Capped at <Money cents={advice.capCents} whole /></li>}
        {view.check && !skipped && <li className="text-xs text-muted">Now: {view.check.verdict === "yes" ? "fits" : view.check.verdict === "yes_with_plan" ? "fits with a change" : "not yet"}</li>}
      </ul>
      <div className="mt-2 flex justify-end">
        <QuickAction action={applyPlanOption} fields={{ eventId: event.id, kind: "undo" }} variant="ghost" confirm="Undo? This removes the savings moves planned for it and goes back to the suggestion.">Undo</QuickAction>
      </div>
    </div>
  );
}

/** The planned amount, tap to set your own (it then counts everywhere instead of the estimate). */
function PlanAmount({ view, needs = false, usual = null }: { view: EventView; /** No cost yet: open, empty, ready to type. */ needs?: boolean; /** The estimate, when it agrees: its usual range sits on the same line. */ usual?: Estimate | null }) {
  const [edit, setEdit] = useState(needs);
  const e = view.event;
  if (!edit)
    return (
      <button type="button" onClick={() => setEdit(true)} className="mb-3 flex w-full items-center justify-between gap-2 rounded-xl border border-line px-3 py-2 text-left transition hover:bg-surface-2" aria-label="Change the planned amount">
        <span className="text-xs text-muted">Amount{e.estimateConfirmed ? " · set by you" : ""}</span>
        <span className="flex items-center gap-1.5 font-num text-xl text-ink"><Money cents={view.plannedCents} whole /><Pencil size={13} strokeWidth={2.4} className="text-faint" aria-hidden /></span>
      </button>
    );
  return (
    <ActionForm action={correctEvent} demoPreview demoNote={false} onSuccess={() => setEdit(false)} className="mb-3 flex items-end gap-2 rounded-xl border border-brand/40 px-3 py-2" aria-label="Set the planned amount">
      <input type="hidden" name="eventId" value={e.id} />
      {e.decision && <input type="hidden" name="decision" value={e.decision} />}
      {e.essential && <input type="hidden" name="essential" value="on" />}
      {e.paymentAccountId && <input type="hidden" name="paymentAccountId" value={e.paymentAccountId} />}
      <div className="min-w-0 flex-1"><MoneyField name="estimate" label={needs ? "What will it cost?" : "Planned amount"} defaultValue={needs ? "" : String(Math.round(view.plannedCents / 100))} autoFocus={!needs} required /></div>
      <Submit className="btn-sm" aria-label="Save amount"><Check size={15} strokeWidth={2.6} aria-hidden /></Submit>
      {!needs && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEdit(false)}>Cancel</button>}
    </ActionForm>
  );
}

/**
 * ⋯ on a plan: change the amount or how you pay (opens the plan), move the date (with the answer
 * for the new day before you save), skip it, or delete it.
 */
function PlanMenu({ view, onOpen }: { view: EventView; onOpen: () => void }) {
  const { event } = view;
  const demo = useContext(DemoCtx);
  const planCtx = useContext(PlanCtx);
  const router = useRouter();
  const [menu, setMenu] = useState(false);
  const [moving, setMoving] = useState(false);
  const [date, setDate] = useState<ISODate | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menu) return;
    const close = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setMenu(false);
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [menu]);
  const today = planCtx?.today ?? event.date;
  const choices = useMemo(() => {
    const out: Array<{ d: ISODate; label: string }> = [];
    const week = addDays(event.date, 7);
    if (week > today) out.push({ d: week, label: formatShort(week) });
    const pay = planCtx?.nextPayday;
    if (pay && pay > event.date) out.push({ d: pay, label: `${formatShort(pay)} · payday` });
    const two = addDays(event.date, 14);
    out.push({ d: two, label: formatShort(two) });
    return out.filter((c, i, a) => a.findIndex((x) => x.d === c.d) === i).sort((x, y) => (x.d < y.d ? -1 : 1));
  }, [event.date, planCtx?.nextPayday, today]);
  // The answer for the new date, the same check the plan itself gets.
  const answer = useMemo(() => {
    if (!planCtx || !date || view.plannedCents <= 0) return null;
    const ctx = { input: toEngineInput(planCtx.snapshot, planCtx.today), events: planCtx.events.filter((e) => e.id !== event.id), calendarIncomplete: planCtx.calendarIncomplete, nextPayday: planCtx.nextPayday, usualByDay: planCtx.usualByDay };
    return checkAffordability(ctx, { amountCents: view.plannedCents, date, paymentAccountId: event.paymentAccountId ?? null, planId: event.id });
  }, [planCtx, date, view.plannedCents, event.id, event.paymentAccountId]);
  const move = () =>
    start(async () => {
      if (!date) return;
      if (demo) return setNote("Demo: not saved.");
      const f = new FormData();
      f.set("eventId", event.id);
      f.set("date", date);
      if (event.decision) f.set("decision", event.decision);
      if (event.essential) f.set("essential", "on");
      if (event.paymentAccountId) f.set("paymentAccountId", event.paymentAccountId);
      if (event.capCents != null) f.set("cap", String(event.capCents / 100));
      const r = await correctEvent({ ok: false, message: "" } as never, f);
      if (r && "ok" in r && !r.ok) return setNote("Couldn't move it. Try again.");
      setMoving(false);
      setDate(null);
      router.refresh();
    });
  const act = (what: "skip" | "delete" | "free") => {
    setMenu(false);
    if (what === "delete" && !window.confirm(`Delete “${event.title}”?`)) return;
    start(async () => {
      if (demo) return setNote("Demo: not saved.");
      const f = new FormData();
      if (what === "free") {
        await bulkPlans([event.id], "notSpending");
      } else if (what === "skip") {
        f.set("eventId", event.id);
        f.set("kind", "decline");
        await applyPlanOption(f);
      } else {
        f.set("id", event.id);
        await deleteEvent(f);
      }
      router.refresh();
    });
  };
  const item = "flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-sm transition hover:bg-surface-2";
  return (
    <>
      <div ref={box} className={`absolute right-1.5 top-1/2 -translate-y-1/2 ${menu ? "z-40" : ""}`}>
        <button type="button" onClick={() => setMenu((m) => !m)} aria-haspopup="menu" aria-expanded={menu} aria-label={`More for ${event.title}`} className="flex h-9 w-9 items-center justify-center rounded-full text-lg leading-none text-muted transition hover:bg-surface-3 hover:text-ink">⋯</button>
        {menu && (
          <div role="menu" className="pop-in absolute right-0 top-full z-30 mt-1 w-56 overflow-hidden rounded-2xl border border-line bg-surface shadow-[0_18px_40px_-12px_rgba(0,0,0,0.55)]">
            <button type="button" role="menuitem" className={item} onClick={() => { setMenu(false); onOpen(); }}><Pencil className="h-4 w-4 shrink-0 text-muted" aria-hidden />Change amount</button>
            <button type="button" role="menuitem" disabled={busy} className={item} onClick={() => act("free")}><Gift className="h-4 w-4 shrink-0 text-muted" aria-hidden />Costs nothing</button>
            <button type="button" role="menuitem" className={item} onClick={() => { setMenu(false); setMoving(true); }}><CalendarDays className="h-4 w-4 shrink-0 text-muted" aria-hidden />Move date</button>
            <button type="button" role="menuitem" className={item} onClick={() => { setMenu(false); onOpen(); }}><CreditCard className="h-4 w-4 shrink-0 text-muted" aria-hidden />Pay with card or debit</button>
            <button type="button" role="menuitem" disabled={busy} className={`${item} border-t border-line`} onClick={() => act("skip")}><SkipForward className="h-4 w-4 shrink-0 text-muted" aria-hidden />Skip this plan</button>
            <button type="button" role="menuitem" disabled={busy} className={`${item} text-danger`} onClick={() => act("delete")}><Trash2 className="h-4 w-4 shrink-0" aria-hidden />Delete</button>
          </div>
        )}
      </div>
      {moving && (
        <div className="fade-up mt-2 space-y-2 rounded-xl border border-line bg-surface-2/40 p-3">
          <p className="text-xs font-semibold text-ink">Move “{event.title}” to</p>
          <div className="flex flex-wrap gap-1.5">
            {choices.map((c) => (
              <button key={c.d} type="button" onClick={() => setDate(c.d)} aria-pressed={date === c.d} className={`min-h-8 tap rounded-full border px-3 text-xs font-semibold transition ${date === c.d ? "border-brand text-brand" : "border-line text-ink"}`}>{c.label}</button>
            ))}
            <input type="date" aria-label="Pick a date" min={today} value={date && !choices.some((c) => c.d === date) ? date : ""} onChange={(e) => e.target.value && setDate(e.target.value as ISODate)} className="min-h-8 tap rounded-full border border-line bg-transparent px-2 text-xs text-ink" />
          </div>
          {answer && date && (
            <p className="text-xs text-muted">
              On {formatShort(date)}: <span className={answer.verdict === "yes" ? "font-semibold text-brand" : answer.verdict === "yes_with_plan" ? "font-semibold text-warn" : "font-semibold text-danger"}>{verdictWord(answer)}</span>
            </p>
          )}
          <div className="flex gap-2">
            <button type="button" disabled={!date || busy} onClick={move} className="btn btn-primary btn-sm">{date ? `Move to ${formatShort(date)}` : "Pick a day"}</button>
            <button type="button" onClick={() => { setMoving(false); setDate(null); }} className="btn btn-ghost btn-sm">Cancel</button>
          </div>
          {note && <p className="text-xs text-muted">{note}</p>}
        </div>
      )}
    </>
  );
}

/** A plan with no cost: type it (big, centred), or tap the likely amount. */
function NeedCost({ view, likely }: { view: EventView; likely: number | null }) {
  const id = view.event.id;
  return (
    <div className="pb-2 pt-1">
      <ActionForm action={correctEvent} demoPreview demoNote={false} className="flex items-center gap-3" aria-label="Set the cost">
        <input type="hidden" name="eventId" value={id} />
        <label className="flex min-w-0 flex-1 items-baseline justify-center gap-1 rounded-2xl bg-surface-2/70 px-4 py-3 ring-brand/50 focus-within:ring-2">
          <span className="font-display text-[34px] leading-none text-faint">$</span>
          <span className="sr-only">Cost</span>
          <input name="estimate" inputMode="decimal" autoComplete="off" required placeholder={likely ? String(Math.round(likely / 100)) : "0"}
            className="pill-input w-full min-w-0 border-0 bg-transparent p-0 font-display text-[40px] leading-none text-ink outline-none ring-0 placeholder:text-faint/50 focus:ring-0" />
        </label>
        <Submit className="!h-14 !w-14 shrink-0 !rounded-full !p-0" aria-label="Save cost"><Check size={22} strokeWidth={2.6} aria-hidden /></Submit>
      </ActionForm>
      {likely == null && <p className="mt-2 text-center text-[13px] text-muted">What you expect to spend, all in. Until it has a price, this plan isn&apos;t in your limits or forecast.</p>}
      {likely != null && (
        <ActionForm action={correctEvent} demoPreview demoNote={false} className="mt-3 flex justify-center" aria-label="Use the likely cost">
          <input type="hidden" name="eventId" value={id} />
          <input type="hidden" name="estimate" value={String(Math.round(likely / 100))} />
          <button type="submit" className="press rounded-full bg-brand/15 px-4 py-2 text-sm font-semibold text-brand">Likely ${Math.round(likely / 100).toLocaleString("en-US")}</button>
        </ActionForm>
      )}
    </div>
  );
}
