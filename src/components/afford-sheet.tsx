"use client";

import Link from "next/link";
import { useContext, useDeferredValue, useMemo, useState, useTransition } from "react";
import { coverShortfall } from "@/app/app/actions";
import { DemoCtx } from "./form";
import type { AffordCheck } from "@/lib/engine";
import { addDays, formatShort, formatWeekday, isISODate, type ISODate } from "@/lib/dates";
import { parseDollars } from "@/lib/money";
import { checkAffordability, goalSlowdown } from "@/lib/engine";
import { goalDelays, goalLines, goalTime } from "@/lib/view/accounts";
import { toEngineInput, type Snapshot } from "@/lib/data/snapshot";
import type { buildDashboard } from "@/lib/view/dashboard";
import { LOOK, lookOf, dollars, explain } from "./afford-result";
import { answerLine, doableTitle, yesEyebrow, fitsOutright, goalSlowText, shownVerdict, todayLine } from "@/lib/view/afford-text";
import { Modal } from "./modal";
import { DayStrip } from "./day-strip";

const QUICK = [50, 100, 250, 500, 1_000];

/**
 * "Can I afford it?" as a pop-up: an amount, a day, and one answer. The same check as
 * the app's sheet and Plan › What if; the full detail (best day to buy, card or debit) is one tap away.
 */
export function AffordSheet({ snapshot, today, m, base }: { snapshot: Snapshot; today: ISODate; m: ReturnType<typeof buildDashboard>; base: string }) {
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState<ISODate>(today);
  const [picking, setPicking] = useState(false);
  const input = useMemo(() => (open ? toEngineInput(snapshot, today) : null), [open, snapshot, today]);
  const cents = parseDollars(useDeferredValue(amount));
  const valid = !!cents && cents > 0 && cents <= 5_000_000 && isISODate(date) && date >= today;
  const hasAccounts = snapshot.accounts.some((a) => !a.archived && a.isSpendable);
  const check = useMemo(
    () =>
      input && valid && hasAccounts
        ? checkAffordability({ input, events: m.planned, calendarIncomplete: m.coverage.incomplete, nextPayday: m.nextPayday, usualByDay: m.usualByDay }, { amountCents: cents!, date, paymentAccountId: null, reservedCents: 0 })
        : null,
    [input, valid, hasAccounts, m, cents, date],
  );
  const said = check ? explain(check) : null;
  // What it does to today's limit, when it's for today (the number on Today's hero).
  const onToday = check && date === today && cents ? todayLine(check, cents, m.spendToday.cents, m.spendToday.by === "budget" ? { daysLeft: m.spendToday.daysLeft } : null) : null;
  // When debit needs a change but a card fits, say so here too (the same fix Plan › What if offers first).
  const cardTry = useMemo(() => {
    // Strict ("only say yes from spare cash"): the card isn't offered as a way around it.
    if (!input || input.strictYes || !check || fitsOutright(check) || !cents) return null;
    let miss: { name: string; low: { cents: number; date: ISODate }; room: { cents: number; due: ISODate } | null; fix: string | null } | null = null;
    for (const c of snapshot.accounts.filter((a) => a.kind === "credit_card" && !a.archived)) {
      const r = checkAffordability({ input, events: m.planned, calendarIncomplete: m.coverage.incomplete, nextPayday: m.nextPayday, usualByDay: m.usualByDay }, { amountCents: cents, date, paymentAccountId: c.id, reservedCents: 0 });
      const low = (r.lowestUsual ?? r.lowest).after;
      // The same test as Plan › What if: on the card it fits, and your balance stays above your minimum.
      if (fitsOutright(r)) return { fits: { name: c.name, due: r.card?.due ?? null, bill: r.card?.withCents ?? null, low }, miss: null };
      // Over the card's max bill: name its room, the same number Accounts shows ("room for $X more").
      const over = r.card && r.card.withCents > r.card.capCents ? { cents: Math.max(0, Math.floor((r.card.capCents - r.card.usualCents) / 100) * 100), due: r.card.due } : null;
      // What it takes on the card, as the card's own check says it (it counts the extra money already in checking).
      const fix = shownVerdict(r) === "yes_with_plan" ? doableTitle(r.action) : null;
      miss ??= { name: c.name, low, room: over, fix };
    }
    return { fits: null, miss };
  }, [input, check, cents, date, snapshot.accounts, m]);
  const onCard = cardTry?.fits ?? null;
  // In goal time: about how many days of saving toward each goal this is.
  const goalCost = useMemo(() => (cents ? goalDelays(snapshot, m.forecast90.openingByAccount, cents) : []), [snapshot, m, cents]);
  // Your goals in it: a goal that's behind, and how much less a month you could add to it after buying (debit).
  const slows = useMemo(
    () => (input && check && cents && !onCard && shownVerdict(check) !== "not_yet" ? goalSlowdown(input, goalLines(snapshot, today, m.forecast90), { amountCents: cents, date }, m.usualByDay) : null),
    [input, check, cents, onCard, snapshot, today, m, date],
  );
  // Checked the card and it doesn't fit either: say so, so it's clear it was considered.
  const cardMiss = cardTry?.miss ?? null;
  // "Why?" opens the rest of the answer; a new amount or day starts short again.
  const [whyOpen, setWhyOpen] = useState(false);
  const [whyKey, setWhyKey] = useState("");
  if (whyKey !== `${cents}|${date}`) { setWhyKey(`${cents}|${date}`); setWhyOpen(false); }
  const hasMore = !onCard && !!check && (
    (shownVerdict(check) !== "yes" && m.goals.some((g) => g.goal.protected && g.balanceCents > 0)) ||
    (!!slows && ((cents ?? 0) >= 25_000 && slows.beforeCents - slows.afterCents >= 5_000 || check.room.cushion != null)) ||
    !!cardMiss);

  return (
    <>
      <button type="button" className="btn btn-primary" onClick={() => setOpen(true)}>Can I afford it?</button>
      <Modal open={open} onClose={() => setOpen(false)} title="Can I afford it?" subtitle={input?.strictYes ? <span className="inline-flex items-center gap-1 rounded-full bg-surface-2 px-2 py-0.5 text-[11px] font-semibold text-ink">Strict · spare cash only, leaving room for everyday</span> : undefined}>
        <div className="space-y-4">
          <label className="block text-center">
            <span className="text-xs font-semibold uppercase tracking-wide text-faint">How much?</span>
            {/* One soft amount field: the dollar sign quiet beside the number, no default box. */}
            <span className="mx-auto mt-2 flex w-fit items-baseline justify-center gap-1 rounded-[22px] bg-surface-2/80 px-6 py-3 font-display text-[48px] leading-none text-ink ring-1 ring-line/60 transition focus-within:ring-2 focus-within:ring-brand/50">
              <span aria-hidden className="text-[28px] text-faint">$</span><input
                autoFocus
                inputMode="decimal"
                aria-label="Amount in dollars"
                value={withCommas(amount)}
                onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ""))}
                placeholder="0"
                className="pill-input w-[5.5ch] appearance-none border-0 focus-visible:outline-none bg-transparent p-0 text-center shadow-none outline-none ring-0 placeholder:text-faint focus:ring-0"
              />
            </span>
          </label>
          <div className="grid grid-cols-5 gap-1.5">
            {QUICK.map((d) => (
              <button key={d} type="button" onClick={() => setAmount(String(d))} aria-pressed={amount === String(d)}
                className={`min-h-9 tap rounded-full text-[13px] font-semibold tabular-nums transition ${amount === String(d) ? "bg-brand text-brand-ink" : "border border-line bg-surface-2/70 text-ink"}`}>
                {d >= 1_000 ? `$${d / 1_000}k` : `$${d}`}
              </button>
            ))}
          </div>
          {/* When: a few likely days as chips; any other day behind the last one. */}
          {/* One row that scrolls sideways on a narrow phone, never wrapping; the day strip opens under it. */}
          <div className="-mx-1 flex items-center gap-1.5 overflow-x-auto px-1 text-[13px] [scrollbar-width:none]" role="group" aria-label="When">
            <span className="mr-1 shrink-0 text-muted max-[400px]:sr-only">When</span>
            {whenChips(today, m.nextPayday).map((c) => (
              <button key={c.date} type="button" onClick={() => { setDate(c.date); setPicking(false); }} aria-pressed={date === c.date}
                className={`min-h-8 tap shrink-0 whitespace-nowrap rounded-full px-2.5 font-semibold transition ${date === c.date ? "bg-brand text-brand-ink" : "border border-line bg-surface-2/70 text-ink"}`}>
                {c.label}
              </button>
            ))}
            {!(picking || !whenChips(today, m.nextPayday).some((c) => c.date === date)) && (
              <button type="button" onClick={() => setPicking(true)} className="min-h-8 tap shrink-0 whitespace-nowrap rounded-full border border-line bg-surface-2/70 px-2.5 font-semibold text-ink">Other ›</button>
            )}
          </div>
          {(picking || !whenChips(today, m.nextPayday).some((c) => c.date === date)) && <DayStrip today={today} value={date} onChange={setDate} />}

          <div aria-live="polite" className="min-h-[92px]">
            {check && said ? (
              <div className="space-y-2">
                {/* When the card is the easy way, it leads; paying cash comes second, with what it takes. */}
                {onCard && (
                  <div className={`rounded-2xl border !border-transparent p-4 ${LOOK.yes.panel}`}>
                    <p className={`text-xs font-bold uppercase tracking-[0.1em] ${LOOK.yes.word}`}>{LOOK.yes.icon} On credit · Fits</p>
                    <p className="mt-1 text-base font-semibold leading-snug text-ink">Put it on your {onCard.name}{onCard.due ? <> and it&apos;s paid in full with the {formatShort(onCard.due)} bill{onCard.bill ? <> (~{dollars(onCard.bill)})</> : null}</> : null}.</p>
                    <p className="mt-1 text-sm text-muted">Your lowest balance would be {dollars(onCard.low.cents)} ({formatShort(onCard.low.date)}), still {dollars(onCard.low.cents - check.floorCents)} above your minimum.</p>
                  </div>
                )}
                {(() => {
                  const line = answerLine(check, date === today && cents ? { amountCents: cents, leftTodayCents: m.spendToday.cents } : undefined);
                  // Over today's limit is still a yes, but amber, never the coffee green.
                  const overToday = line === "Yes, but it's over today's limit.";
                  const look = overToday ? LOOK.yes_extra : lookOf(check);
                  const t = overToday ? "Over today's limit" : yesEyebrow(check) ?? said.title;
                  return (
                <div className={`rounded-2xl border !border-transparent ${onCard ? "p-3.5" : "p-4"} ${look.panel}`}>
                  <p className={`text-xs font-bold uppercase tracking-[0.1em] ${look.word}`}>{look.icon} {onCard ? `On debit · ${t}` : t}</p>
                  {/* The answer in one plain line first; the why underneath. */}
                  {!onCard && <p className="mt-1 text-[20px] font-bold leading-tight text-ink">{line}</p>}
                  {/* One line first; the rest of the why (and the side notes below) behind "Why?". */}
                  <p className={`mt-1 leading-snug ${onCard ? "text-sm text-ink" : "text-[15px] text-muted"}`}>
                    {whyOpen ? said.why : firstSentence(said.why)}
                    {(said.why.length > firstSentence(said.why).length || hasMore) && (
                      <button type="button" onClick={() => setWhyOpen(!whyOpen)} aria-expanded={whyOpen} className="ml-1.5 whitespace-nowrap text-[13px] font-semibold text-brand">{whyOpen ? "Less" : "Why?"}</button>
                    )}
                  </p>
                </div>
                  );
                })()}
                {/* "Only with savings.": the move as one tap, so the answer is something you can do. */}
                {!onCard && shownVerdict(check) === "yes_with_plan" && check.action.kind === "move" && (check.action.apply?.moves?.length ?? 0) > 0 && (
                  <MoveNow key={`${cents}-${date}`} action={check.action} by={check.action.apply?.date ?? date} today={today} names={snapshot.accounts} />
                )}
                {onToday && <p className="px-1 text-[13px] font-semibold text-ink">{onToday}</p>}
                {whyOpen && <>
                {/* Needs savings or doesn't fit: say which savings are protected and never used, so "can't cover it" isn't a mystery. */}
                {!onCard && shownVerdict(check) !== "yes" && (check.action.kind === "move" || check.verdict === "not_yet") && (() => {
                  const locked = m.goals.filter((g) => g.goal.protected && g.balanceCents > 0);
                  return locked.length ? <p className="px-1 text-[13px] text-muted">🔒 {locked.map((g) => `${g.goal.name} (${dollars(g.balanceCents)})`).join(" and ")} {locked.length === 1 ? "is" : "are"} protected, so {locked.length === 1 ? "it's" : "they're"} never used for this. You can change that on the goal.</p> : null;
                })()}
                {/* Only when it matters: $50 a month or more off the goal, or past your spare cash. */}
                {slows && check && ((cents ?? 0) >= 25_000 && slows.beforeCents - slows.afterCents >= 5_000 || check.room.cushion != null) && <p className="px-1 text-[13px] text-muted">{goalSlowText(slows)}</p>}
                {cents && goalCost.length > 0 && <p className="px-1 text-[13px] text-muted">In goal time: {goalCost.slice(0, 2).map((g) => `${goalTime(g.days)} of your ${g.name}`).join(" · ")}</p>}
                {cardMiss?.fix ? (
                  cardMiss.fix !== doableTitle(check.action) && <p className="px-1 text-[13px] text-muted">If you put it on your {cardMiss.name} instead: {cardMiss.fix.charAt(0).toLowerCase() + cardMiss.fix.slice(1)}</p>
                ) : cardMiss?.room ? (
                  <p className="px-1 text-[13px] text-muted">On credit it doesn&apos;t fit either: your {cardMiss.name} has room for {dollars(cardMiss.room.cents)} more on the {formatShort(cardMiss.room.due)} bill.</p>
                ) : cardMiss && cardMiss.low.cents < check.floorCents && (
                  <p className="px-1 text-[13px] text-muted">On credit it doesn&apos;t fit either: your lowest balance would be {dollars(cardMiss.low.cents)} on {formatShort(cardMiss.low.date)}, under your {dollars(check.floorCents)} minimum.</p>
                )}
                </>}
              </div>
            ) : (
              <p className="pt-6 text-center text-sm text-faint">
                {hasAccounts ? `Type an amount to see if it fits${date === today ? " today" : ` on ${formatShort(date)}`}.` : "Add a checking account first."}
              </p>
            )}
          </div>

          <Link href={`${base}/plan/what-if${valid ? `?amount=${cents! / 100}&date=${date}` : ""}#afford`} className="block text-center text-[13px] font-semibold text-brand">
            Best day to buy, card or debit, and other options →
          </Link>
        </div>
      </Modal>
    </>
  );
}

/** The savings move as a button: planned as a transfer into checking (never a protected fund: the engine only suggests others). */
function MoveNow({ action, by, today, names }: { action: AffordCheck["action"]; by: ISODate; today: ISODate; names: Array<{ id: string; name: string }> }) {
  const demo = useContext(DemoCtx);
  const [busy, start] = useTransition();
  const [done, setDone] = useState<string | null>(null);
  const moves = action.apply?.moves ?? [];
  const total = moves.reduce((t, m) => t + m.cents, 0);
  const from = moves.map((m) => names.find((a) => a.id === m.fromAccountId)?.name ?? "savings").join(" and ");
  const label = `Move ${dollars(total)} from ${from} ${by <= today ? "today" : `by ${formatShort(by)}`}`;
  if (done) return <p className="px-1 text-center text-[13px] font-semibold text-brand">{done}</p>;
  return (
    <button
      type="button"
      disabled={busy}
      className="btn btn-primary w-full"
      onClick={() =>
        start(async () => {
          if (demo) return setDone(`Demo: ${dollars(total)} from ${from} would be planned for ${formatShort(by)}.`);
          for (const m of moves) {
            const r = await coverShortfall(m.fromAccountId, m.cents, by);
            if (!r.ok) return setDone(r.error ?? "Couldn't plan it.");
          }
          setDone(`✓ Planned: ${dollars(total)} from ${from} by ${formatShort(by)}. It's in your forecast now.`);
        })
      }
    >
      {busy ? "…" : label}
    </button>
  );
}

/** The first sentence of a why ("… minimum. At your usual pace …" → "… minimum."). */
function firstSentence(t: string): string {
  const m = t.match(/^.*?[.!?](?=\s+[A-Z(]|$)/);
  return m ? m[0] : t;
}

/** "2000" → "2,000" while typing (the decimals are left as typed). */
function withCommas(v: string): string {
  const [whole, dec] = v.split(".");
  const w = (whole ?? "").replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return dec != null ? `${w}.${dec}` : w;
}

/** Today, tomorrow and payday (when it's further out), as chips. */
function whenChips(today: ISODate, payday: ISODate | null): Array<{ date: ISODate; label: string }> {
  const out = [{ date: today, label: "Today" }, { date: addDays(today, 1), label: "Tomorrow" }];
  if (payday && payday > addDays(today, 1)) out.push({ date: payday, label: `Payday ${formatWeekday(payday)}` });
  return out;
}
