"use client";

import { AffordSheet } from "./afford-sheet";

import { Sparkles } from "lucide-react";

import Link from "next/link";
import { useContext, useEffect, useMemo, useState, useTransition } from "react";
import { addFoundRepeats, checkPlan, coverShortfall, logLimit, unmatchPlan } from "@/app/app/actions";
import { Modal } from "./modal";
import { NoticedLine } from "./noticed-view";
import { StaleBanks, UpdatedAgo } from "./freshness";
import { LowMovedLine } from "./low-moved";
import { MorningPrompt } from "./morning-toggle";
import { noticed } from "@/lib/view/noticed";
import { shortfallWays } from "@/lib/view/shortfall";
import { tidyLabel } from "@/lib/labels";
import { ReasonRows } from "@/components/reason-rows";
import { streak, weekRecap, type DayResult } from "@/lib/view/streak";
import { useRouter } from "next/navigation";
import { DemoCtx } from "./form";
import { addDays, dayOfWeek, diffDays, formatShort, formatWeekday, type ISODate } from "@/lib/dates";
import { toEngineInput, type Snapshot } from "@/lib/data/snapshot";
import { dollars } from "@/lib/view/afford-text";
import { planNotes } from "@/lib/view/budget-month";
import { predict, spendModel } from "@/lib/view/patterns";
import { everydayCash } from "@/lib/engine";
import { buildDashboard, capDays } from "@/lib/view/dashboard";
import { paceLimit } from "@/lib/view/spend-today";
import { EventCard, QuestionCard, QuickLog } from "./advisor";
import { CountUpMoney, Money } from "./privacy";
import { Card, EmptyState, PlainWords, StatusPill } from "./ui";
import { Info } from "./info";
import { Glyph } from "./icon";
import { CardGuards } from "./card-guard";
import { StreakSheet } from "./streak-sheet";
import { AddPlanButton, PlanProvider } from "./calendar-forms";

export function Dashboard({ snapshot, today, nowIso, demo = false, note = null, guardNote = null, weekNote = null }: { snapshot: Snapshot; today: ISODate; nowIso: string; demo?: boolean; /** This morning's note from smart help. */ note?: string | null; /** Why money's tight, in plain words (smart help). */ guardNote?: string | null; /** The Sunday check-in (smart help). */ weekNote?: { headline: string; note: string } | null }) {
  const now = useMemo(() => new Date(nowIso), [nowIso]);
  const m = useMemo(() => buildDashboard(snapshot, today, 30, now), [snapshot, today, now]);
  const lead = useMemo(() => noticed(snapshot, today, 4), [snapshot, today]);
  const run = useMemo(() => streak(snapshot, today), [snapshot, today]);
  const [streakDay, setStreakDay] = useState<ISODate | null>(null);
  const recapWin = useMemo(() => (dayOfWeek(today) === 0 ? noticed(snapshot, today, 6).find((n) => n.tone === "good") ?? null : null), [snapshot, today]);
  const { plan } = m;
  const allowance = plan.allowance;
  // Today's number: cash is the ceiling, this month's budget sets the pace (as on Budget).
  const st = m.spendToday;
  const accounts = snapshot.accounts;
  const base = demo ? "/demo" : "/app";

  if (accounts.length === 0) {
    return (
      <EmptyState icon="income" title="Let's set up your runway" action={<Link className="btn btn-primary" href={base + "/onboarding"}>Start setup</Link>}>
        Add your checking balance, payday and main bills to see what&apos;s safe to spend.
      </EmptyState>
    );
  }

  const daysToPayday = m.nextPayday ? diffDays(today, m.nextPayday) : null;
  const incomplete = !m.forecast90.complete;
  // Plans that cost something (meetings and "not spending" events are left to the Calendar tab).
  const costly = m.events.filter((v) => v.plannedCents > 0 || v.estimate.needsInput);

  return (
    <PlanProvider value={{ snapshot, today, nextPayday: m.nextPayday, events: m.planned, calendarIncomplete: m.coverage.incomplete, usualByDay: m.usualByDay }}>
    <div className="mx-auto w-full max-w-2xl xl:max-w-6xl">
      {/* Phone: one column. Wide screens: the number and what's coming on the left, your days and the rest on the right. */}
      <div className="flex flex-col gap-5 xl:grid xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] xl:items-start xl:gap-6">
      <div className="flex flex-col gap-5">
        {m.question && <QuestionCard question={m.question} accounts={accounts} today={today} />}

        {/* The hero: one number, on its own */}
        <section aria-labelledby="safe-title" className="hero-dark overflow-hidden">
          <div className="px-5 pb-5 pt-5 sm:px-6">
            <div className="flex items-center justify-between gap-2">
              <h2 id="safe-title" className="text-sm font-bold text-muted">
                Left today
                <Info label="Left today">
                  {plan.todayCap.spentCents > 0 && <span className="mb-1.5 block">Today started at <b><Money cents={st.cents + plan.todayCap.spentCents} whole={(st.cents + plan.todayCap.spentCents) % 100 === 0} /></b>. You&apos;ve spent <b><Money cents={plan.todayCap.spentCents} /></b> so far.</span>}
                  This is how much you can still spend today on everyday things (food, coffee, rides, shopping) without missing any bills, card payments, savings or plans before your next paycheck.
                  {st.budgetCents != null && <span className="mt-1.5 block">We look at two things and take the lower number:</span>}
                  {/* How spare cash is worked out, with the real numbers, so a big checking balance and a small spare figure add up. */}
                  {allowance.current.days > 0 && (
                    <span className="mt-2 block rounded-lg bg-surface-2/70 p-2 tabular">
                      {/* Three numbers at most: the two rules, and the lower one you see. The rest is one tap deeper. */}
                      {st.budgetCents != null ? (
                        <>
                          <span className="flex justify-between gap-2"><span>Your cash allows today</span><Money cents={st.cashCents} whole /></span>
                          {/* Why it's more than spare cash ÷ days: it's shared by how you usually spend each day. */}
                          <span className="-mt-0.5 block text-[12px] text-faint">Your <Money cents={Math.max(0, plan.poolCents - plan.days.reduce((t, d) => t + d.eventCents, 0))} whole /> spare cash, shared over the {allowance.current.days} {allowance.current.days === 1 ? "day" : "days"} to payday: more on days you usually spend more.</span>
                          <span className="flex justify-between gap-2"><span>Your budgets allow today</span><Money cents={st.budgetCents} whole /></span>
                          <span className="flex justify-between gap-2 font-semibold text-ink"><span>Left today (the lower)</span><Money cents={st.cents} whole /></span>
                        </>
                      ) : (
                        <span className="flex justify-between gap-2 font-semibold text-ink"><span>Spare cash until payday</span><Money cents={Math.max(0, plan.poolCents - plan.days.reduce((t, d) => t + d.eventCents, 0))} whole /></span>
                      )}
                      <details className="mt-1.5 border-t border-line/60 pt-1.5">
                        <summary className="disclose cursor-pointer text-[13px] font-semibold text-brand">How your cash is worked out</summary>
                        <span className="mt-1 flex justify-between gap-2"><span>Your money for the {allowance.current.days} {allowance.current.days === 1 ? "day" : "days"} to payday</span><Money cents={plan.poolCents} whole /></span>
                        {plan.days.reduce((t, d) => t + d.eventCents, 0) > 0 && <span className="flex justify-between gap-2"><span>Plans</span><span>−<Money cents={plan.days.reduce((t, d) => t + d.eventCents, 0)} whole /></span></span>}
                        <span className="flex justify-between gap-2 font-semibold text-ink"><span>Spare cash</span><Money cents={Math.max(0, plan.poolCents - plan.days.reduce((t, d) => t + d.eventCents, 0))} whole /></span>
                        <span className="mt-1 block text-[12px] text-faint">We spread spare cash across the days until payday, putting more on the days you usually spend more. Most of what&apos;s in checking is for bills before later paydays, so spare cash is smaller than your balance.</span>
                      </details>
                    </span>
                  )}
                  <span className="mt-1.5 block">Spend less today and tomorrow&apos;s number goes up. Spend more and it goes down.</span>
                  {st.budgetCents != null && <span className="mt-1.5 block">For budgets, we take what&apos;s left in them this month and spread it across the days left. You always see the lower of the two, so you stay on track for both.</span>}
                  {/* The line at the top already says what's spent today. */}
                  {plan.notes.filter((n) => n !== allowance.explanation[0] && !(plan.todayCap.spentCents > 0 && n.startsWith("You've already spent"))).length > 0 && (
                    <span className="mt-1.5 block">{plan.notes.filter((n) => n !== allowance.explanation[0] && !(plan.todayCap.spentCents > 0 && n.startsWith("You've already spent"))).join(" ")}</span>
                  )}
                </Info>
              </h2>
              {run.run >= 2 ? (
                <button type="button" className="press" aria-haspopup="dialog" aria-label={`${run.run}-day streak: see your days`} onClick={() => setStreakDay(run.results[run.results.length - 1]?.date ?? today)}><StatusPill tone="good">✓ {run.run}-day streak</StatusPill></button>
              ) : run.recentOf >= 5 && run.recentUnder < run.recentOf ? (
                <button type="button" className="press" aria-haspopup="dialog" aria-label="See your last days" onClick={() => setStreakDay(run.results[run.results.length - 1]?.date ?? today)}><StatusPill tone={m.lean ? "warn" : "good"}>{run.recentUnder} of the last {run.recentOf}</StatusPill></button>
              ) : m.lean ? (
                <StatusPill tone="warn">Tight</StatusPill>
              ) : st.status === "over" ? (
                <StatusPill tone="warn">Over budget</StatusPill>
              ) : st.status === "hot" ? (
                <StatusPill tone="warn">Tight</StatusPill>
              ) : (
                <StatusPill tone={allowance.status === "shortfall" ? "bad" : allowance.status === "tight" ? "warn" : "good"}>
                  {allowance.status === "shortfall" ? "Short" : allowance.status === "tight" ? "Tight" : "On track"}
                </StatusPill>
              )}
            </div>
            <p className={`font-num mt-3 text-7xl leading-none tracking-tight ${m.lean ? "text-warn" : "text-display"}`}>
              <CountUpMoney cents={st.cents} whole />
            </p>
            {(m.lean || allowance.status === "shortfall" || (incomplete && m.coverage.status !== "none")) && <p className="mt-3 text-sm text-faint">
              {m.lean ? (
                <>today · tight until {formatShort(m.lean.until)}<Info label="Tight days">Best to keep it tight until <b>{formatShort(m.lean.until)}</b>.{m.lean.shortCents > 0 ? <> This pay period is short by <b><Money cents={m.lean.shortCents} whole /></b>.</> : null} Each day&apos;s limit is just what that day usually needs, from your history: groceries on your usual days, transit on workdays, nothing for dining out or shopping. Even if savings covers the gap, keeping it tight refills it sooner.</Info></>
              ) : allowance.status === "shortfall" ? (
                <><Money cents={allowance.shortfallCents} whole /> short on {formatShort(allowance.shortfallDate!)}</>
              ) : null}
              {incomplete && m.coverage.status !== "none" && <span className="text-warn"> · some data out of date</span>}
            </p>}
            {allowance.cardFirst && (
              <p className="mt-3 flex items-start gap-2 rounded-2xl bg-info/[0.08] px-3.5 py-2.5 text-[13px] leading-snug text-muted">
                <Glyph name="card" size="sm" />
                <span>
                  <b className="text-ink">Pay by card until {formatShort(allowance.cardFirst.until)}.</b> Your cash is set aside for bills until then. What you put on{" "}
                  {accounts.find((a) => a.id === allowance.cardFirst!.accountId)?.name ?? "your card"} is paid next month, from later paychecks.
                </span>
              </p>
            )}
            {m.lean && !allowance.shortfallDate && <LeanWhy lean={m.lean} demo={demo} />}
            {allowance.shortfallDate && (
              <ShortfallFix snapshot={snapshot} m={m} cents={allowance.shortfallCents} date={allowance.shortfallDate} why={`${allowance.explanation[0] ?? ""} ${allowance.explanation[1] ?? ""}`.trim()} base={base} />
            )}
            {guardNote && !note && (m.lean || allowance.shortfallDate) && <PlainWords text={guardNote} className="mt-3" />}
            {note && (
              <div className="mt-4 border-t border-line/70 pt-4">
                <span className="mb-1 flex items-center gap-1 text-[12px] font-semibold text-brand"><Sparkles size={12} aria-hidden /> Your game plan</span>
                <p className="text-[15px] leading-snug text-ink">{note}</p>
              </div>
            )}
            <LowMovedLine snapshot={snapshot} today={today} demo={demo} />
            <UpdatedAgo snapshot={snapshot} className="mt-2" />
            <div className="mt-5 flex flex-wrap items-center gap-2">
              <AffordSheet snapshot={snapshot} today={today} m={m} base={base} />
              {!demo && <QuickLog accounts={accounts} today={today} />}
            </div>
          </div>
        </section>

        <LimitLogger cents={Math.max(0, st.cents + plan.todayCap.spentCents)} lean={!!m.lean} demo={demo} />
        {/* Ranked by usefulness, like a daily brief: what's coming, your days, what we noticed, then the rest. */}
        <StaleBanks snapshot={snapshot} base={base} />
        {dayOfWeek(today) === 0 && <WeekRecap snapshot={snapshot} today={today} m={m} win={recapWin} smart={weekNote} />}
      </div>
      <div className="flex flex-col gap-5">
        <DailyCaps m={m} today={today} past={run.run >= 2 || (run.recentOf >= 5 && run.recentUnder < run.recentOf) ? [] : thisWeek(run.results, today)} best={run.best} onPickDay={setStreakDay} />
        {/* Coming up: plans first (tap one for its answer), then bills and paydays. */}
        <Card
          id="plans"
          title="Coming up"
          action={
            <span className="flex items-center gap-1">
              <AddPlanButton snapshot={snapshot} today={today} nextPayday={m.nextPayday} events={m.planned} calendarIncomplete={m.coverage.incomplete} className="press inline-flex h-9 items-center rounded-full bg-surface-2 px-3.5 text-[14px] font-semibold text-ink" />
            </span>
          }
        >
          {m.coverage.incomplete && (
            <details className="mb-3 rounded-xl border border-warn/50 bg-warn/5 px-3 py-2 text-sm">
              <summary className="cursor-pointer font-medium text-ink">{m.coverage.status === "none" ? "No calendars connected" : "A calendar can't be read"} ›</summary>
              <p className="mt-1 text-xs text-muted">{m.coverage.notes.join(" ")} A small buffer is held back for plans we can't see.</p>
            </details>
          )}
          <ComingUpList m={m} today={today} plans={costly} accounts={accounts} base={base} />
        </Card>
        {streakDay && <StreakSheet snapshot={snapshot} today={today} start={streakDay} run={run.run} onClose={() => setStreakDay(null)} />}
        <NoticedLine items={recapWin ? lead.filter((n) => n.id !== recapWin.id) : lead} base={base} />
        {m.found.length > 0 && <FoundRepeats items={m.found} />}
        <MorningPrompt demo={demo} />
        {/* A card bill that's tight or over stays in view; otherwise it waits with the rest under More. */}
        <CardGuards snapshot={snapshot} today={today} base={base} place="top" note={guardNote && !m.lean && !allowance.shortfallDate ? guardNote : null} />
        {(m.checkins.length > 0 || snapshot.accounts.some((a) => a.kind === "credit_card" && !a.archived)) && (
          <details className="group">
            <summary className="flex min-h-11 cursor-pointer list-none items-center justify-center gap-1.5 rounded-full bg-surface-2 text-[15px] font-semibold text-ink [&::-webkit-details-marker]:hidden">
              More for today <svg aria-hidden viewBox="0 0 12 12" className="h-3 w-3 text-muted transition-transform group-open:rotate-180" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M2.5 4.5 6 8l3.5-3.5" /></svg>
            </summary>
            <div className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-4">
              {m.checkins.length > 0 && <PlanCheckins items={m.checkins} />}
              <CardGuards snapshot={snapshot} today={today} base={base} place="bottom" note={null} />
            </div>
          </details>
        )}
      </div>
      </div>
    </div>
    </PlanProvider>
  );
}

/** Right after connecting a bank: everything that looks like it repeats, ticked, added in one tap. */
function FoundRepeats({ items }: { items: ReturnType<typeof buildDashboard>["found"] }) {
  const [on, setOn] = useState<Set<string>>(new Set(items.map((x) => x.key)));
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const freq: Record<string, string> = { weekly: "weekly", biweekly: "every 2 weeks", semimonthly: "twice a month", monthly: "monthly" };
  const save = (keys: string[]) =>
    start(async () => {
      const r = await addFoundRepeats(keys);
      setMsg(keys.length ? `Added ${r.added}. They're counted ahead in your limits and forecast now.` : "Okay. You'll still find suggestions under Money → Bills.");
    });
  if (msg) return <p className="panel p-5 text-sm text-brand" aria-live="polite">{msg}</p>;
  return (
    <section className="panel p-5" aria-labelledby="found-repeats">
      <h2 id="found-repeats" className="flex items-center text-[20px] font-bold tracking-tight text-ink">
        We found what repeats
        <Info label="What repeats">From your bank history: paychecks, rent, bills and subscriptions that come on a rhythm. Add them and they&apos;re counted ahead of time, so your daily limit already makes room for them. Untick anything that doesn&apos;t repeat.</Info>
      </h2>
      <ul className="mt-2 divide-y divide-line rounded-xl border border-line">
        {items.map((x) => {
          const checked = on.has(x.key);
          return (
            <li key={x.key}>
              <label className="flex cursor-pointer items-center gap-3 px-3 py-2">
                <input type="checkbox" checked={checked} onChange={() => setOn((s) => { const n = new Set(s); if (n.has(x.key)) n.delete(x.key); else n.add(x.key); return n; })} className="h-4 w-4 accent-[var(--color-brand-fill)]" />
                <Glyph name={x.kind === "income" ? "income" : x.category} size="sm" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-ink">{x.name}</span>
                  <span className="block text-[12px] text-muted">{freq[x.frequency] ?? x.frequency} · next {formatShort(x.nextDate)} · seen {x.seen}×</span>
                </span>
                <Money cents={x.kind === "income" ? x.amountCents : -x.amountCents} sign tone="auto" whole={x.amountCents >= 10_000} className={`shrink-0 text-sm font-semibold ${checked ? "" : "opacity-40"}`} />
              </label>
            </li>
          );
        })}
      </ul>
      <div className="mt-3 flex items-center gap-2">
        <button type="button" disabled={busy || on.size === 0} onClick={() => save([...on])} className="btn btn-primary btn-sm">{busy ? "Adding…" : `Add ${on.size}`}</button>
        <button type="button" disabled={busy} onClick={() => save([])} className="btn btn-ghost btn-sm">Not now</button>
      </div>
    </section>
  );
}

/**
 * "How did it go?": a recent plan, what it was estimated at, and the charge we think was it.
 * One tap to confirm (estimates learn from it) or to say it wasn't that one.
 */
function PlanCheckins({ items }: { items: ReturnType<typeof buildDashboard>["checkins"] }) {
  const demo = useContext(DemoCtx);
  const [done, setDone] = useState<Record<string, string>>({});
  const [busy, start] = useTransition();
  const answer = (r: (typeof items)[number], ok: boolean | null) =>
    start(async () => {
      if (!demo) await (ok === true ? checkPlan(r.eventId, true, r.actual!.txnId) : unmatchPlan(r.eventId, ok === false ? r.actual!.txnId : null));
      setDone((d) => ({ ...d, [r.eventId]: ok === true ? "Thanks. Your next estimate will be closer." : ok === false ? "Got it. We'll look for the real charge." : "Got it. Nothing spent." }));
    });
  return (
    <section className="panel p-5" aria-labelledby="checkin-title">
      <h2 id="checkin-title" className="flex items-center text-[20px] font-bold tracking-tight text-ink">
        Did we match these right?
        <Info label="Did we match these right?">After a plan, we match it to the charge that looks like it. Confirm, and your next estimate for plans like this gets closer.</Info>
      </h2>
      <ul className="mt-2 space-y-2">
        {items.map((r) => {
          const over = (r.diffCents ?? 0) > 0;
          return (
            <li key={r.eventId} className="border-t border-line/50 pt-3 first:border-0 first:pt-0">
              <p className="flex items-baseline justify-between gap-2 text-sm">
                <span className="min-w-0 truncate font-semibold text-ink">{r.title}</span>
                <span className="shrink-0 text-xs text-faint">{formatShort(r.date)}</span>
              </p>
              <p className="mt-0.5 text-xs text-muted">
                Matched to <span className="font-semibold text-ink">{r.actual!.description}</span> · <Money cents={r.actual!.cents} whole className={`font-semibold ${over ? "text-warn" : "text-brand"}`} /> <span className="text-faint">(planned <Money cents={r.plannedCents} whole />)</span>
              </p>
              {done[r.eventId] ? (
                <p className="mt-2 text-xs text-brand" aria-live="polite">{demo ? "Demo: not saved. " : ""}{done[r.eventId]}</p>
              ) : (
                <div className="mt-2 flex flex-wrap gap-2">
                  <button type="button" disabled={busy} onClick={() => answer(r, true)} className="btn btn-primary btn-sm">Yes, that&apos;s it</button>
                  <button type="button" disabled={busy} onClick={() => answer(r, false)} className="btn btn-ghost btn-sm">Not this one</button>
                  <button type="button" disabled={busy} onClick={() => answer(r, null)} className="btn btn-ghost btn-sm">Didn&apos;t spend</button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** The week's daily limits: the selected day is unmistakable, the amounts scan at a glance. */
/** The strip's days: this week from Monday, the same days "Your week" counts (the last 7 early in the week, when that card is hidden). */
function thisWeek<T extends { date: ISODate }>(results: T[], today: ISODate): T[] {
  const monday = addDays(today, -((dayOfWeek(today) + 6) % 7));
  const week = results.filter((r) => r.date >= monday && r.date < today);
  return week.length >= 3 ? week : results.slice(-7);
}

const WEEKDAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function DailyCaps({ m, today, past = [], best = 0, onPickDay }: { m: ReturnType<typeof buildDashboard>; today: ISODate; past?: DayResult[]; best?: number; /** A day of the streak, tapped: opens it with every day further back. */ onPickDay: (d: ISODate) => void }) {
  // The same number for each day as everywhere else: cash is the ceiling, the budget sets the pace.
  const days = capDays(m, today).map((d) => { const c = paceLimit(m.spendToday, today, d.date, d.baseCents, d.eventCents); return { ...d, capCents: c, remainingCents: c }; });
  const [span, setSpan] = useState<7 | 30 | 90>(7);
  // Nothing picked at first: the hero already answers today, so a day's breakdown opens when you tap it.
  const [selected, setSelected] = useState<ISODate | null>(null);
  const visible = days.slice(0, span);
  // A new month starts its own budgets: say so where the limit steps on the 1st.
  const monthStep = visible.find((d, i) => i > 0 && d.date.endsWith("-01") && Math.abs((d.capCents - d.eventCents) - (visible[i - 1]!.capCents - visible[i - 1]!.eventCents)) >= 500);
  // Late in a month whose budgets are nearly used, the days left are small. Say why once, so a $3 day
  // doesn't read as a mistake: what the budgets have left for those days, beside what they usually take.
  const rest = days.filter((d, i) => i > 0 && !d.estimate && d.date.slice(0, 7) === today.slice(0, 7));
  const roomOf = (d: (typeof days)[number]) => Math.max(0, d.capCents - d.eventCents);
  const usualOf = (d: (typeof days)[number]) => m.usualByDay?.[d.date] ?? 0;
  const smallDays = rest.filter((d) => !d.lean && usualOf(d) >= 1_000 && roomOf(d) < usualOf(d) * 0.25);
  const nearlyUsed = smallDays.length >= 2 ? { left: rest.reduce((t, d) => t + roomOf(d), 0), usual: rest.reduce((t, d) => t + usualOf(d), 0), days: rest.length } : null;
  const sel = days.find((d) => d.date === selected) ?? null;
  const fday = sel ? m.forecast90.days.find((d) => d.date === sel.date) : undefined;
  const planById = new Map(m.allEvents.map((v) => [v.event.id, v]));
  // The tallest light: the biggest day in view (today counted at its morning size).
  const tallest = Math.max(1, ...visible.map((d) => Math.max(0, d.capCents - d.eventCents) + (d.date === today ? m.plan.todayCap.spentCents : 0)));
  // Until payday: what the limits add up to (plans on top), beside the spare cash the hero names, so the two never look like a mismatch.
  const toPay = days.filter((d) => !d.estimate && (!m.nextPayday || d.date < m.nextPayday));
  // Summed in the whole dollars each day shows, so the total matches the strip to the dollar.
  const whole = (c: number) => Math.round(c / 100) * 100;
  const limitsSum = toPay.reduce((t, d) => t + whole(Math.max(0, d.capCents - d.eventCents)), 0);
  const plansSum = toPay.reduce((t, d) => t + whole(d.eventCents), 0);
  const spare = Math.max(0, m.plan.poolCents - m.plan.days.reduce((t, d) => t + d.eventCents, 0));
  return (
    <section className="panel p-5" aria-labelledby="caps-title">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 id="caps-title" className="text-[20px] font-bold whitespace-nowrap tracking-tight text-ink">Days ahead<Info label="Days ahead">Each light is a day: the taller it is, the more room that day has. A solid light is known; an outlined one is an estimate until its pay period starts. A dot above means a plan sits on that day, with its money set aside on top. {toPay.length > 1 && <>Until payday these add up to <Money cents={limitsSum} whole /> of your <Money cents={spare} whole /> spare cash{plansSum > 0 ? <>, with <Money cents={plansSum} whole /> for plans on top</> : null}. </>}Each limit is a sensible most to spend that day, not counting plans. It starts from what&apos;s left after bills and savings and follows your habits: busier weekdays and payday get more, quiet days less, and a regular trip (like groceries, when it&apos;s been a while) gets room on its likely day (small spark). Spend less one day and the rest rolls into the days ahead. Under each day, a blue dot is a plan and a gold dot a tight day (a smaller limit). Faded days come after payday and settle closer to the day.</Info></h2>
        {days.length > 7 && (
          <div role="group" aria-label="How far ahead" className="flex rounded-full bg-surface-2 p-[3px]">
            {([7, 30, 90] as const).map((n) => (
              <button key={n} type="button" onClick={() => setSpan(n)} aria-pressed={span === n}
                className={`seg-opt ${span === n ? "bg-seg text-ink shadow-sm" : "text-muted hover:text-ink"}`}>
                {n}d
              </button>
            ))}
          </div>
        )}
      </div>
      {/* The lights: one capsule per day on one baseline. Height is that day's room; solid is known, outline is an
          estimate; a bead above is a plan; today is the wide first light and drains as you spend. */}
      <ol className={`flex items-end ${span === 7 ? "gap-2" : "gap-1 overflow-x-auto pb-1"}`} aria-label="Daily limits">
        {visible.map((d, i) => {
          const on = selected === d.date;
          const limit = Math.max(0, d.capCents - d.eventCents);
          const isToday = d.date === today;
          const spent = isToday ? m.plan.todayCap.spentCents : 0;
          const full = isToday ? limit + spent : limit;
          const h = 24 + Math.round(48 * Math.min(1, full / tallest));
          const payday = !!m.nextPayday && d.date === m.nextPayday;
          const tone = d.lean ? "var(--color-warn-fill)" : "var(--color-brand-fill)";
          const short = `$${Math.round(limit / 100).toLocaleString("en-US")}`;
          return (
            <li key={d.date} className={span === 7 ? (isToday ? "flex-[1.5]" : "flex-1") : "w-3 shrink-0"}>
              <button type="button" onClick={() => setSelected(on ? null : d.date)} aria-pressed={on}
                aria-label={`${formatShort(d.date)}: ${Math.round(limit / 100)} dollars${d.estimate ? ", an estimate" : ""}${d.eventIds.length ? `, plus ${Math.round(d.eventCents / 100)} for a plan` : ""}${d.lean ? ", a tight day" : ""}`}
                className="group flex w-full flex-col items-center">
                <span aria-hidden className="flex h-[82px] w-full flex-col items-center justify-end gap-1">
                  {d.eventIds.length > 0 && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-ink" />}
                  <span className={`light relative block ${span === 7 ? (isToday ? "w-11" : "w-6") : "w-full"} overflow-hidden rounded-full transition-[box-shadow] ${on ? "ring-2 ring-ink ring-offset-2 ring-offset-surface" : ""}`}
                    style={{ height: h, animationDelay: `${Math.min(i, 30) * 28}ms`, ...(d.estimate ? { boxShadow: `inset 0 0 0 1.5px color-mix(in srgb, ${tone} 55%, transparent)` } : { background: isToday ? `color-mix(in srgb, ${tone} 22%, transparent)` : tone }) }}>
                    {isToday && !d.estimate && <span className="absolute inset-x-0 bottom-0 transition-[height] duration-500" style={{ height: `${full > 0 ? Math.round((limit / full) * 100) : 0}%`, background: tone }} />}
                  </span>
                </span>
                {span === 7 && (
                  <>
                    <span className={`mt-1.5 text-[13px] font-semibold leading-none tabular-nums ${d.estimate ? "text-muted" : "text-ink"}`}>{short}</span>
                    <span className={`mt-1 text-[12px] leading-none ${isToday || payday ? "font-bold text-brand" : "text-faint"}`}>{isToday ? "Today" : payday ? "Pay" : WEEKDAY_SHORT[dayOfWeek(d.date)]}</span>
                  </>
                )}
              </button>
            </li>
          );
        })}
      </ol>
      {visible.some((d) => d.eventIds.length > 0) && (
        <p className="mt-2.5 flex items-center gap-1.5 text-[13px] text-faint"><span aria-hidden className="h-1.5 w-1.5 rounded-full bg-ink" />A plan that day</p>
      )}
      {nearlyUsed && (
        <p className="mt-3 flex items-center gap-1.5">
          <StatusPill tone="warn">Budgets nearly used</StatusPill>
          <Info label="Budgets nearly used">
            This month&apos;s budgets have about <b><Money cents={nearlyUsed.left} whole /></b> left for the next {nearlyUsed.days} days, where you&apos;d usually spend about <b><Money cents={nearlyUsed.usual} whole /></b>. That&apos;s why these days are small. Budgets start fresh on the 1st.
          </Info>
        </p>
      )}
      {span > 7 && <p className="mt-1 flex justify-between text-[12px] text-faint"><span>Today</span><span>{formatShort(visible[visible.length - 1]!.date)}</span></p>}
      {past.length > 0 && (
        <div className="mt-3 flex items-center gap-2" aria-label="Your last days">
          <span className="text-[12px] text-faint">{/* The days the strip covers, so its ticks never read as days still to come. */}{past.length >= 3 ? `${formatShort(past[0]!.date)}–${past[0]!.date.slice(5, 7) === past[past.length - 1]!.date.slice(5, 7) ? Number(past[past.length - 1]!.date.slice(8)) : formatShort(past[past.length - 1]!.date)}` : "Streak"}</span>
          <ol className="flex flex-1 gap-1">
            {past.map((r) => (
              <li key={r.date} className="flex flex-1">
                <button type="button" onClick={() => onPickDay(r.date)}
                  aria-label={`${formatShort(r.date)}: spent ${Math.round(r.spentCents / 100)} of ${Math.round(r.limitCents / 100)}`}
                  className={`flex h-6 flex-1 items-center justify-center rounded-md text-[12px] font-bold transition ${r.under ? (r.lean ? "bg-warn/20 text-warn" : "bg-brand/15 text-brand") : "bg-out/15 text-out"}`}>
                  {r.under ? "✓" : `+${Math.round((r.spentCents - r.limitCents) / 100)}`}
                </button>
              </li>
            ))}
            {/* Until there's a week of days: today (it counts tomorrow), then the days still to come. */}
            {past.length < 7 && (
              <li title="Today: it counts once the day is over" className="flex h-6 flex-1 items-center justify-center rounded-md border border-dashed border-brand/50 text-[12px] font-semibold text-brand">today</li>
            )}
            {Array.from({ length: Math.max(0, 6 - past.length) }, (_, k) => (
              <li key={`e${k}`} aria-hidden className="h-6 flex-1 rounded-md bg-surface-2/70" />
            ))}
          </ol>
          {best >= 5 && <span className="text-[12px] text-faint">best {best} days</span>}
          <Info label="Your last days">A ✓ is a day you stayed under that morning&apos;s limit (gold: under on a needs-only day). Bills, plans already set aside and excluded charges don&apos;t count. A day over is spread across the next ones, and a single day never resets the count.</Info>
        </div>
      )}
      {sel ? <DayCard sel={sel} fday={fday} planById={planById} today={today} onCard={(fday?.nonCashItems ?? []).filter((u) => u.kind === "card_purchase")} /> : null}
    </section>
  );
}

/**
 * Why it's lean, in one line: the payment that takes the room, and how much more cash would bring
 * back limits at your usual pace. One tap plans that move from savings (it shows in the forecast).
 */
function LeanWhy({ lean, demo }: { lean: NonNullable<ReturnType<typeof buildDashboard>["lean"]>; demo: boolean }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [done, setDone] = useState<string | null>(null);
  if (!lean.cause) return null;
  const move = () =>
    start(async () => {
      if (demo) return setDone("Demo: not saved.");
      const r = await coverShortfall(lean.from!.id, lean.moveCents, lean.moveBy);
      if (!r.ok) return setDone(r.error ?? "Couldn't plan that. Try again.");
      setDone(`Planned for ${formatShort(lean.moveBy)}. It's in your forecast now.`);
      router.refresh();
    });
  return (
    <div className="mt-3 rounded-2xl bg-warn/[0.07] px-3.5 py-2.5 text-[13px] leading-snug text-muted">
      <p>
        <span className="font-semibold text-ink">Why tight:</span> {tidyLabel(lean.cause.label)} (<Money cents={lean.cause.cents} whole className="font-semibold text-ink" />) on {formatShort(lean.cause.date)} takes almost all your cash.
        {lean.moveCents > 0 && <> About <Money cents={lean.moveCents} whole className="font-semibold text-ink" /> more would bring back limits at your usual pace.</>}
      </p>
      {lean.moveCents > 0 && lean.from && !done && (
        <button type="button" disabled={busy} onClick={move} className="mt-2 rounded-full border border-warn/40 px-3 py-1 text-xs font-semibold text-ink transition hover:bg-warn/10">
          Move <Money cents={lean.moveCents} whole /> from {lean.from.name} by {formatShort(lean.moveBy)}
        </button>
      )}
      {done && <p className="mt-1.5 text-xs text-brand" aria-live="polite">{done}</p>}
    </div>
  );
}

/** One day: what's left, and a short list of what happened or is due. */
function DayCard({
  sel,
  fday,
  planById,
  today,
  onCard = [],
}: {
  /** Card purchases due that day (like the weekly groceries): no cash leaves, but they're in Coming up, so they show here too. */
  onCard?: ReturnType<typeof buildDashboard>["upcoming"];
  sel: ReturnType<typeof buildDashboard>["plan"]["days"][number];
  fday: ReturnType<typeof buildDashboard>["forecast90"]["days"][number] | undefined;
  planById: Map<string, ReturnType<typeof buildDashboard>["allEvents"][number]>;
  today: ISODate;
}) {
  const items = [
    ...sel.eventIds.map((id) => {
      const v = planById.get(id);
      return { id, glyph: "plan", label: v?.event.title ?? "Plan", cents: -(v?.advice?.capCents ?? 0) };
    }),
    ...(fday?.items ?? []).map((it) => ({ id: it.id, glyph: it.cashEffectCents > 0 ? "income" : (it.category ?? "spend"), label: it.label, cents: it.cashEffectCents })),
    ...onCard.map((it) => ({ id: it.id, glyph: it.category ?? "card", label: `${it.label} · on your card, set aside already`, cents: -it.postings.reduce((t, p) => t + Math.max(0, -p.deltaCents), 0) })),
  ];
  return (
    <div className="mt-4 border-t border-line/50 pt-3.5" aria-live="polite">
      <p className="flex items-baseline justify-between gap-2">
        <span className="text-sm font-bold text-ink">{sel.date === today ? "Today" : `${formatWeekday(sel.date)} ${formatShort(sel.date)}`}</span>
        <span className="text-sm">
          <Money cents={Math.max(0, sel.capCents - sel.eventCents)} whole={sel.date !== today || (sel.capCents - sel.eventCents) % 100 === 0} className="font-num text-2xl text-display" /> <span className="text-faint">{sel.date === today || sel.spentCents > 0 ? "left" : "to spend"}</span>
        </span>
      </p>
      {/* A day with a plan: how its number splits, in the same whole dollars, so it adds up on screen. */}
      {sel.eventCents > 0 && (
        <p className="mt-0.5 text-right text-[13px] text-faint tabular">
          plus <Money cents={sel.eventCents} whole /> set aside for {sel.eventIds.length === 1 ? tidyLabel(planById.get(sel.eventIds[0]!)?.event.title ?? "a plan") : "plans"}
        </p>
      )}
      <ReasonRows reasons={sel.reasons} className="mt-2" compact date={sel.date} capCents={sel.capCents} />
      {items.length > 0 && (
        <ul className="mt-2 space-y-1">
          {items.map((it) => (
            <li key={it.id} className="flex items-start justify-between gap-3 text-sm">
              <span className="flex min-w-0 items-start gap-2 text-muted"><Glyph name={it.glyph} size="xs" /><span className="[overflow-wrap:anywhere]">{tidyLabel(it.label)}</span></span>
              <Money cents={it.cents} sign whole tone={it.cents > 0 ? "in" : undefined} className={`shrink-0 whitespace-nowrap tabular ${it.cents > 0 ? "" : "text-ink"}`} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}





const KIND_GLYPH: Record<string, string> = { income: "income", bill: "bill", subscription: "Subscriptions", loan_payment: "Debt", card_payment: "card", savings_transfer: "save", expense: "spend" };

/** The next 7 days, scheduled: bills, paydays and transfers. */
function ComingUpList({ m, today, plans = [], accounts = [], base }: { m: ReturnType<typeof buildDashboard>; today: ISODate; plans?: ReturnType<typeof buildDashboard>["events"]; accounts?: Snapshot["accounts"]; base?: string }) {
  const end = addDays(today, 6);
  const when = (d: ISODate) => (d === today ? "Today" : d === addDays(today, 1) ? "Tomorrow" : `${formatWeekday(d)} ${formatShort(d)}`);
  // Spending that already happened today isn't "coming up".
  const ahead = m.upcoming.filter((it) => !(it.source === "one_time" && it.date <= today));
  const scheduled = ahead.filter((it) => it.date <= end);
  const later = ahead.filter((it) => it.date > end).slice(0, 3);
  const amount = (it: (typeof m.upcoming)[number]) => (it.cashEffectCents === 0 ? -it.postings.reduce((t, p) => t + Math.max(0, -p.deltaCents), 0) : it.cashEffectCents);
  const inner = (it: (typeof m.upcoming)[number]) => (
    <>
      <Glyph name={KIND_GLYPH[it.kind] ?? it.category ?? "bill"} size="sm" />
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold leading-snug text-ink">{it.label}</span>
        <span className="block text-[12px] text-faint">{it.date === today ? "Today" : it.date === addDays(today, 1) ? "Tomorrow" : `${formatWeekday(it.date)} ${formatShort(it.date)}`}</span>
      </span>
      <Money cents={amount(it)} whole sign tone={amount(it) > 0 ? "in" : undefined} className={`text-sm font-bold tabular ${amount(it) > 0 ? "" : "text-ink"}`} />
    </>
  );
  // A bill or payday opens Bills, where it can be changed, skipped or stopped; a repeating everyday buy
  // (weekly groceries) opens its category in Money, where it's planned.
  const hrefOf = (it: (typeof m.upcoming)[number]) =>
    (it.kind === "expense" || it.kind === "card_purchase") && it.category && it.category !== "Subscriptions" ? `${base}/spend?part=everyday&cat=${encodeURIComponent(it.category)}` : `${base}/spend/bills`;
  const row = (it: (typeof m.upcoming)[number]) => (
    <li key={it.id}>
      {base && it.source === "rule" ? (
        <Link href={hrefOf(it)} className="press flex items-center gap-3 py-2">{inner(it)}<span aria-hidden className="text-faint">›</span></Link>
      ) : (
        <span className="flex items-center gap-3 py-2">{inner(it)}</span>
      )}
    </li>
  );
  // Plans and bills together, in date order: the week ahead, then the rest folded under Later.
  type Entry = { date: ISODate; key: string; node: React.ReactNode };
  // A plan that tips its budget says so beside its answer (Budget shows the same over).
  const overNoteOf = (id: string) => planNotes(m.budgetMonth, id).overNote;
  const roomNoteOf = (id: string) => planNotes(m.budgetMonth, id).roomNote;
  const planRow = (v: (typeof plans)[number]): Entry => ({ date: v.event.date, key: `p-${v.event.id}`, node: <EventCard key={`p-${v.event.id}`} view={v} accounts={accounts} compact dateLabel={when(v.event.date)} overNote={overNoteOf(v.event.id)} roomNote={roomNoteOf(v.event.id)} /> });
  const billRow = (it: (typeof m.upcoming)[number]): Entry => ({ date: it.date, key: it.id, node: row(it) });
  const byDate = (a: Entry, b: Entry) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0);
  const week = [...plans.filter((v) => v.event.date <= end).map(planRow), ...scheduled.map(billRow)].sort(byDate);
  const rest = [...plans.filter((v) => v.event.date > end).map(planRow), ...later.map(billRow)].sort(byDate);
  return (
    <>
      {week.length > 0 ? <ul className="rows -my-1" style={{ ["--rows-left" as string]: "40px" }}>{week.map((e) => e.node)}</ul> : <p className="text-sm text-muted">Nothing planned or due this week.</p>}
      {rest.length > 0 && (
        <details className="mt-2 text-sm">
          <summary className="flex min-h-9 cursor-pointer list-none items-center gap-1 text-[13px] font-semibold text-muted [&::-webkit-details-marker]:hidden">Later · {rest.length}<svg aria-hidden viewBox="0 0 12 12" className="h-3 w-3 transition-transform group-open:rotate-180" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M2.5 4.5 6 8l3.5-3.5" /></svg></summary>
          <ul className="rows" style={{ ["--rows-left" as string]: "40px" }}>{rest.map((e) => e.node)}</ul>
        </details>
      )}
    </>
  );
}

/**
 * When bills need more than you'll have: how short, by when, and the real ways to close it, right
 * here: move it from savings (one tap plans the move), skip or trim plans before then, or trim a
 * bill. Lean mode is already doing its part.
 */
function ShortfallFix({ snapshot, m, cents, date, why, base }: { snapshot: Snapshot; m: ReturnType<typeof buildDashboard>; cents: number; date: ISODate; why: string; base: string }) {
  const demo = useContext(DemoCtx);
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const ways = useMemo(() => {
    const plans = m.allEvents
      .filter((v) => v.event.date <= date && !v.duplicate && v.event.decision !== "skip" && (v.advice?.capCents ?? 0) > 0)
      .map((v) => ({ id: v.event.id, title: v.event.title, date: v.event.date, capCents: v.advice?.capCents ?? 0 }));
    return shortfallWays(toEngineInput(snapshot, m.today), cents, date, plans);
  }, [snapshot, m, cents, date]);
  const { savings, plans, plansCents } = ways;
  const move = (id: string, amt: number) =>
    start(async () => {
      if (demo) return setNote("Demo: not saved.");
      const r = await coverShortfall(id, amt, ways.moveDate);
      if (!r.ok) return setNote(r.error ?? "Couldn't plan that. Try again.");
      setNote(`Planned: move it by ${formatShort(date)}. It's in your forecast now.`);
      router.refresh();
    });
  return (
    <div className="mt-3">
      <p className="rounded-xl border border-danger/50 bg-danger/5 px-3 py-2 text-sm font-semibold text-ink">
        <Money cents={cents} whole /> short by {formatShort(date)}{m.lean ? ", even running lean" : ""}
        <Info label="Why short">{why} Bills and card payments come first, so this is what&apos;s missing to cover them.</Info>
        <button type="button" onClick={() => setOpen(true)} className="ml-2 font-semibold text-brand underline">Fix it →</button>
      </p>
      {open && (
        <Modal open onClose={() => setOpen(false)} icon="bill" title={`Short ${"$"}${Math.round(cents / 100).toLocaleString()} by ${formatShort(date)}`} subtitle="Ways to cover it. Any one, or a mix.">
          <div className="space-y-4 text-sm">
            {note && <p className="rounded-xl bg-surface-2/70 px-3 py-2 text-xs text-muted" aria-live="polite">{note}</p>}
            <section>
              <h3 className="mb-1.5 font-bold text-ink">Move it from savings</h3>
              {savings.length ? (
                <ul className="divide-y divide-line rounded-xl border border-line">
                  {savings.map((a) => {
                    const amt = a.amountCents;
                    return (
                      <li key={a.id} className="flex items-center gap-3 px-3 py-2">
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-ink">{a.name}</span>
                          <span className="block text-[12px] text-muted"><Money cents={a.balanceCents} whole /> there{a.partial ? " · covers part of it" : ""}</span>
                        </span>
                        <button type="button" disabled={busy} onClick={() => move(a.id, amt)} className="btn btn-primary btn-sm">Move <Money cents={amt} whole /></button>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="text-xs text-muted">No savings free to use. Protected goals stay untouched.</p>
              )}
              <p className="mt-1 text-[12px] text-faint">Plans the move by {formatShort(date)}; you make it in your bank. Tight limits then refill it faster.</p>
            </section>
            {plans.length > 0 && (
              <section>
                <h3 className="mb-1.5 font-bold text-ink">Skip or trim plans before then <span className="font-normal text-muted">· <Money cents={plansCents} whole /></span></h3>
                <ul className="divide-y divide-line rounded-xl border border-line">
                  {plans.map((p) => (
                    <li key={p.id} className="flex items-center justify-between gap-2 px-3 py-2">
                      <span className="min-w-0 truncate text-ink">{p.title} <span className="text-[12px] text-muted">· {formatShort(p.date)}</span></span>
                      <Money cents={p.capCents} whole className="shrink-0 font-semibold" />
                    </li>
                  ))}
                </ul>
                <Link href={base + "/plan/month"} className="mt-1 inline-block text-xs font-semibold text-brand">Open them in Plan →</Link>
              </section>
            )}
            <section>
              <h3 className="mb-1 font-bold text-ink">Trim a bill</h3>
              <p className="text-xs text-muted">Cancel or pause a subscription, or move a bill&apos;s date past payday.</p>
              <Link href={base + "/spend#bills"} className="mt-1 inline-block text-xs font-semibold text-brand">See your bills →</Link>
            </section>
            {m.lean && <p className="text-xs text-muted">Today&apos;s limit is already just what the day needs.</p>}
          </div>
        </Modal>
      )}
    </div>
  );
}

/** Writes down this morning's limit once a day, so tomorrow can tell whether you stayed under. */
function LimitLogger({ cents, lean, demo }: { cents: number; lean: boolean; demo: boolean }) {
  useEffect(() => {
    if (demo) return;
    const day = new Date().toDateString();
    try {
      if (localStorage.getItem("rt-limit-logged") === day) return;
    } catch {}
    logLimit(Math.round(cents), lean).then((r) => {
      if (r.ok) {
        try {
          localStorage.setItem("rt-limit-logged", day);
        } catch {}
      }
    });
  }, [cents, lean, demo]);
  return null;
}

/** Sundays: the week in one card. Days under, what you kept, a win and a heads-up, next week's tightest day. */
function WeekRecap({ snapshot, today, m, win, smart }: { snapshot: Snapshot; today: ISODate; m: ReturnType<typeof buildDashboard>; win: ReturnType<typeof noticed>[number] | null; smart?: { headline: string; note: string } | null }) {
  const w = useMemo(() => weekRecap(snapshot, today), [snapshot, today]);
  // Next week's lowest point at your usual pace: the same line Plan draws, so the numbers match.
  const tight = useMemo(() => {
    const model = spendModel(snapshot, today);
    const p = model ? predict(model, today, m.forecast90.endDate) : null;
    const cash = everydayCash(toEngineInput(snapshot, today), m.forecast90, (d) => p?.byDay[d] ?? 0);
    const days = m.forecast90.days.map((d, i) => ({ date: d.date, closingCents: d.closingCents - cash.cumulative[i]! })).filter((d) => d.date > today && d.date <= addDays(today, 7));
    return days.reduce((b, d) => (b == null || d.closingCents < b.closingCents ? d : b), null as (typeof days)[number] | null);
  }, [snapshot, today, m]);
  if (w.days.length < 3) return null;
  const kept = w.limitCents - w.spentCents;
  return (
    <section className="panel p-5" aria-labelledby="week-title">
      <div className="flex items-baseline justify-between">
        <h2 id="week-title" className="text-[20px] font-bold tracking-tight text-ink">Your week</h2>
        <span className="text-xs text-faint">{formatShort(w.from)} – {formatShort(today)}</span>
      </div>
      <p className="mt-2 text-center text-xs text-muted">Days under your limit</p>
      <p className="text-center font-num text-5xl text-display">{w.under} of {w.days.length}{w.days.length < 7 && <span className="ml-1.5 font-sans text-base text-muted">so far</span>}</p>
      {/* The day-by-day ticks live once, in Daily limits below (tap a day there); this card keeps the week's count. */}
      {w.limitCents > 0 && <p className="mt-2 text-center text-xs text-muted">Spent <Money cents={w.spentCents} whole /> of <Money cents={w.limitCents} whole />{kept > 0 && <> · <span className="text-brand"><Money cents={kept} whole /> under</span></>}</p>}
      {smart && (
        <div className="mt-4 rounded-2xl bg-brand/[0.06] px-4 py-3">
          <span className="mb-1 flex items-center gap-1 text-[12px] font-semibold text-brand"><Sparkles size={12} aria-hidden /> Your check-in</span>
          <p className="font-display text-lg leading-snug text-ink">{smart.headline}</p>
          <p className="mt-1 text-[15px] leading-snug text-muted">{smart.note}</p>
        </div>
      )}
      {tight && <p className="mt-2 text-xs text-muted">Next week: tightest day <b className="text-ink">{formatWeekday(tight.date)} {formatShort(tight.date)}</b> · lowest <Money cents={tight.closingCents} whole /></p>}
    </section>
  );
}

