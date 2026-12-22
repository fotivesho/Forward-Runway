"use client";

import { goalDelays, goalTime } from "@/lib/view/accounts";
import { verdictWord } from "@/lib/engine/afford";
import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { addManualEvent, coverShortfall, deleteEvent, deleteScenario, saveScenario } from "@/app/app/actions";
import { addDays, dayOfWeek, diffDays, formatShort, formatWeekday, isISODate, type ISODate } from "@/lib/dates";
import { parseDollars } from "@/lib/money";
import { checkAffordability, compareScenario, everydayCash, previewOption, nextOccurrence, ruleOccurrences, type Adjustment } from "@/lib/engine";
import { lookOf, NoteLine, PlanImpact, explain, impactNote } from "./afford-result";
import { planPutsOver } from "@/lib/view/budget-month";
import { answerLine, dollars, fitsOutright, shownVerdict, todayLine, yesEyebrow } from "@/lib/view/afford-text";
import { Info } from "./info";
import { toEngineInput, type Snapshot } from "@/lib/data/snapshot";
import { ForecastChart } from "./forecast-chart";
import { CashPath } from "./cash-path";
import { ChevronDown, Plus } from "lucide-react";
import { Modal } from "./modal";
import { DayStrip } from "./day-strip";
import { Dropdown } from "./dropdown";
import { exploreData } from "@/lib/view/explore";
import { estimatePlan } from "@/lib/view/estimate";
import { biasByCategory } from "@/lib/view/actuals";
import { EstimateLine, PeopleStepper } from "./estimate-ui";
import { predict, spendModel } from "@/lib/view/patterns";
import { buildDashboard } from "@/lib/view/dashboard";
import { ActionForm, QuickAction, Submit } from "./form";
import { Money } from "./privacy";
import { Glyph } from "@/components/icon";
import { Card, Disclosure, EmptyState, Notice } from "./ui";


const COMMON: Array<{ label: string; emoji: string; cents: number }> = [
  { label: "Dinner out", emoji: "🍽️", cents: 8_000 },
  { label: "Concert", emoji: "🎟️", cents: 18_000 },
  { label: "Weekend away", emoji: "🏕️", cents: 65_000 },
  { label: "New phone", emoji: "📱", cents: 110_000 },
  { label: "Laptop", emoji: "💻", cents: 240_000 },
];
const OWN_KINDS: Array<[string | null, string]> = [
  ["Dining", "Dining out"], ["Shopping", "Shopping"], ["Entertainment", "Event or show"], ["Travel", "Trip"], ["Gifts", "Gift"],
  ["Celebrations", "Party"], ["Personal care", "Self-care"], ["Home", "Home"], ["Car", "Car"], [null, "Something else"],
];

/**
 * What if: the money question, answered in one place. Your numbers up top, one question box,
 * the answer in plain words with things you can do, the best time to buy, debit vs credit,
 * and "add to my plans". Bigger changes (income, bills, cushion) sit in a fold underneath.
 */
export function WhatIf({ snapshot, today, nowIso, demo = false }: { snapshot: Snapshot; today: ISODate; nowIso: string; demo?: boolean }) {
  const input = useMemo(() => toEngineInput(snapshot, today), [snapshot, today]);
  const m = useMemo(() => buildDashboard(snapshot, today, 30, new Date(nowIso)), [snapshot, today, nowIso]);
  const ctx = useMemo(() => ({ input, events: m.planned, calendarIncomplete: m.coverage.incomplete, nextPayday: m.nextPayday, usualByDay: m.usualByDay }), [input, m]);
  const cards = snapshot.accounts.filter((a) => a.kind === "credit_card" && !a.archived);
  const hasAccounts = snapshot.accounts.some((a) => !a.archived && a.isSpendable);

  const [what, setWhat] = useState("");
  const [amount, setAmount] = useState("650");
  const [date, setDate] = useState(today);
  const [payWith, setPayWith] = useState<string | null>(null);
  const [reserved, setReserved] = useState(0);
  // A plan you already have, picked from its chip: its card charge is already on the bill, so it's counted once.
  const [planId, setPlanId] = useState<string | undefined>(undefined);
  const [added, setAdded] = useState<string | null>(null);
  const [addedId, setAddedId] = useState<string | null>(null);
  // Came from "Can I afford it?": start from the amount and day typed there.
  useEffect(() => {
    try {
      const q = new URLSearchParams(window.location.search);
      const a = q.get("amount");
      const d = q.get("date");
      if (a && /^\d+(\.\d+)?$/.test(a)) setAmount(a);
      if (d && isISODate(d) && d >= today) setDate(d as ISODate);
    } catch {
      /* no URL */
    }
  }, [today]);
  // "+ Your own": pick what it is, and the amount starts from what it usually costs you.
  const history = useMemo(() => exploreData(snapshot, today), [snapshot, today]);
  const bias = useMemo(() => biasByCategory(snapshot, today), [snapshot, today]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [ownCat, setOwnCat] = useState<string | null>(null);
  const [ownPeople, setOwnPeople] = useState(1);
  const ownEst = useMemo(() => (ownCat ? estimatePlan({ category: ownCat, people: ownPeople }, history, bias[ownCat] ?? 1) : null), [ownCat, ownPeople, history]);
  const chooseOwn = (cat: string | null, label: string) => {
    setPickerOpen(false);
    setReserved(0);
    setAdded(null);
    setOwnPeople(1);
    if (!cat) {
      setOwnCat(null);
      setWhat("");
      setAmount("");
      window.setTimeout(() => document.getElementById("wi-amount")?.focus(), 0);
      return;
    }
    setOwnCat(cat);
    setWhat(label);
    setAmount(String(estimatePlan({ category: cat, people: 1 }, history, bias[cat] ?? 1).cents / 100));
  };
  const cents = parseDollars(useDeferredValue(amount));
  const valid = !!cents && cents > 0 && cents <= 5_000_000 && isISODate(date) && date >= today;

  const check = useMemo(
    () => (valid && hasAccounts ? checkAffordability(ctx, { amountCents: cents!, date, paymentAccountId: payWith, reservedCents: reserved, planId }) : null),
    [ctx, valid, cents, date, payWith, reserved, planId, hasAccounts],
  );

  // Best time to buy: the same amount on a few dates that matter.
  const saturday = addDays(today, (6 - dayOfWeek(today) + 7) % 7 || 7);
  const paydays = m.plan.allowance.periods.filter((p) => p.startsWithIncome).map((p) => p.start);
  const times = useMemo(() => {
    const list: Array<{ label: string; date: ISODate }> = [
      { label: "Today", date: today },
      { label: dayOfWeek(today) === 6 ? `Next Sat ${formatShort(saturday)}` : `Sat ${formatShort(saturday)}`, date: saturday },
      ...(paydays[0] ? [{ label: `Payday ${formatWeekday(paydays[0])}`, date: paydays[0] }] : []),
      ...(paydays[1] ? [{ label: `Payday ${formatShort(paydays[1])}`, date: paydays[1] }] : []),
      { label: "In a month", date: addDays(today, 30) },
    ];
    const seen = new Set<string>();
    // In date order, so "Best day" is the earliest that fits (as on the landing page and Someday).
    return list.filter((t) => (seen.has(t.date) ? false : (seen.add(t.date), true))).sort((a, b) => (a.date < b.date ? -1 : 1));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [today, saturday, paydays.join()]);
  const timeChecks = useMemo(
    () => (valid ? times.map((t) => ({ ...t, c: checkAffordability(ctx, { amountCents: cents!, date: t.date, paymentAccountId: payWith }) })) : []),
    [ctx, valid, cents, times, payWith],
  );
  const payChecks = useMemo(
    () =>
      valid && cards.length
        ? [{ id: null as string | null, name: "Debit" }, ...cards.map((c) => ({ id: c.id as string | null, name: cardName(c.name) }))].map((o) => ({
            ...o,
            c: checkAffordability(ctx, { amountCents: cents!, date, paymentAccountId: o.id, reservedCents: reserved, planId }),
          }))
        : [],
    [ctx, valid, cents, date, cards, reserved, planId],
  );
  // The earliest day it fits within spare cash; only if none does, the earliest it fits from the extra money in checking.
  // Best day: the first that fits from spare cash (and, today, within today's limit); else the one that draws least from the extra in checking.
  const fits = timeChecks.filter((t) => fitsOutright(t.c));
  const overToday = (t: (typeof timeChecks)[number]) => t.date === today && !!cents && todayLine(t.c, cents, m.spendToday.cents)?.startsWith("That's");
  const notOver = fits.filter((t) => !overToday(t));
  const firstGood = notOver.find((t) => t.c.room.cushion == null)
    ?? [...notOver].sort((a, b) => (a.c.room.cushion ?? 0) - (b.c.room.cushion ?? 0))[0]
    ?? fits[0];
  // The other way to pay, and the cheapest fix that works: another card, then another day; savings and the rest stay in the options.
  const other = payChecks.find((o) => o.id !== payWith) ?? null;
  // On the Debit / Credit switch: a ✓ beside the one that fits, only when debit and card answer differently.
  // Strict ("only say yes from spare cash"): the card is never offered as the way around it.
  const strict = ctx.input.strictYes === true;
  const payDiffers = !strict && payChecks.length > 1 && payChecks.some((o) => o.c.verdict !== payChecks[0]!.c.verdict);
  const fitsMark = (id: string | null) =>
    payDiffers && payChecks.some((o) => o.id === id && fitsOutright(o.c)) ? <span className={`ml-1.5 rounded-full px-1.5 py-0.5 text-[11px] font-bold uppercase tracking-wide ${payWith === id ? "bg-white/20" : "bg-brand/15 text-brand"}`}>fits</span> : null;
  const smaller = check && check.verdict !== "yes" ? [check.action, ...check.alternatives].find((x) => x.kind === "cheaper")?.apply?.capCents ?? null : null;
  // Waiting for a card's statement to close puts the purchase on the next bill, a month later.
  // Only offered when the close is known (it's on the check) and within a week.
  const afterClose = useMemo(() => {
    if (!valid || !hasAccounts) return [];
    return cards.flatMap((c) => {
      const now = c.id === payWith && check ? check : checkAffordability(ctx, { amountCents: cents!, date, paymentAccountId: c.id, reservedCents: reserved, planId });
      const closes = now.card?.closes;
      if (now.verdict === "yes" || !closes || closes < date || diffDays(date, closes) > 7) return [];
      const d2 = addDays(closes, 1);
      const later = checkAffordability(ctx, { amountCents: cents!, date: d2, paymentAccountId: c.id, reservedCents: reserved, planId });
      return later.verdict === "yes" ? [{ id: c.id, name: cardName(c.name), date: d2, due: later.card?.due ?? null }] : [];
    });
  }, [valid, hasAccounts, cards, payWith, check, ctx, cents, date, reserved, planId]);
  // Already under your minimum (or the card bill already over what cash covers): the fix is one move
  // from savings that covers the whole gap, by two days before the low point. Never a protected fund.
  const low = check ? (check.lowestUsual ?? check.lowest) : null;
  const alreadyShort = !!check && !!low && (low.before.cents < check.floorCents || (!!check.card && !check.cash.beyondHorizon && check.card.usualCents > check.card.capCents));
  const protectedIds = new Set(snapshot.goals.filter((g) => g.protected).map((g) => g.accountId));
  const moveFrom = snapshot.accounts.filter((a) => a.kind === "savings" && !a.archived && !protectedIds.has(a.id) && (a.balanceCents ?? 0) > 0).sort((a, b) => (b.balanceCents ?? 0) - (a.balanceCents ?? 0))[0];
  const moveNeed = check && low ? Math.ceil(Math.max(check.floorCents - low.after.cents, check.card && !check.cash.beyondHorizon ? check.card.withCents - check.card.capCents : 0) / 1_000) * 1_000 : 0;
  const moveBy = low ? (addDays(low.after.date, -2) > today ? addDays(low.after.date, -2) : today) : today;
  const [moved, setMoved] = useState<string | null>(null);
  const moveShort =
    check && alreadyShort && moveNeed > 0 && moveFrom && (moveFrom.balanceCents ?? 0) >= moveNeed
      ? {
          label: `Plan a ${formatCentsWhole(moveNeed)} move from savings ${moveBy <= today ? "today" : `by ${formatShort(moveBy)}`}`,
          go: async () => {
            if (demo) return setMoved(`Demo: a ${formatCentsWhole(moveNeed)} move from ${moveFrom.name} would be planned for ${formatShort(moveBy)}.`);
            const r = await coverShortfall(moveFrom.id, moveNeed, moveBy);
            setMoved(r.ok ? `✓ Planned: ${formatCentsWhole(moveNeed)} from ${moveFrom.name} ${moveBy <= today ? "today" : `by ${formatShort(moveBy)}`}.` : (r.error ?? "Couldn't plan it."));
          },
        }
      : null;
  // The cheapest fix that works: a smaller amount when you're close (not when the starred answer is a move
  // from savings: that one leads, so the two never compete), another card, waiting (for a
  // statement to close, or a better day), then savings. When things were already short, the move comes first.
  const cheaper =
    !check || check.verdict === "yes"
      ? null
      : smaller && !alreadyShort && cents && smaller * 2 >= cents && check.action.kind !== "move"
        ? { label: `Keep it to ${formatCentsWhole(smaller)}: fits`, go: () => setAmount(String(smaller / 100)) }
        : other && !strict && fitsOutright(other.c)
          ? { label: `Put it on ${other.id ? other.name : "debit"} instead: fits`, go: () => setPayWith(other.id) }
          : afterClose[0] && !strict
            ? {
                label: `Wait until ${formatShort(afterClose[0].date)} on the ${afterClose[0].name}: fits`,
                sub: afterClose[0].due ? `It lands on the ${formatShort(afterClose[0].due)} bill instead.` : "It lands on the next bill instead.",
                go: () => { setPayWith(afterClose[0]!.id); setDate(afterClose[0]!.date); },
              }
            : firstGood && firstGood.date !== date
              ? { label: `Buy it ${formatShort(firstGood.date)} instead: fits`, go: () => setDate(firstGood.date) }
              : null;
  const note = check ? impactNote(check, today) : null;
  // A dip within a month: the move covers both, so it leads. Further out: the cheaper fix leads, and the
  // move only shows when nothing cheaper works and this purchase needs one.
  // The starred answer is a move from savings (this purchase causes the dip): that move is the one tap, so
  // "Add to my plans" never outranks the change it needs.
  const starMoves = check && check.verdict !== "yes" && check.action.kind === "move" ? check.action.apply?.moves ?? [] : [];
  const starBy = check?.action.apply?.date ?? today;
  const starTotal = starMoves.reduce((t, x) => t + x.cents, 0);
  const starFrom = starMoves.map((x) => snapshot.accounts.find((a) => a.id === x.fromAccountId)?.name ?? "savings").join(" and ");
  const starMove = starMoves.length && starTotal > 0
    ? {
        label: `Plan a ${formatCentsWhole(starTotal)} move from ${starFrom} ${starBy <= today ? "today" : `by ${formatShort(starBy)}`}`,
        sub: check!.action.detail.includes("includes $100") ? "That includes $100 so you don't land right on your minimum." : undefined,
        go: async () => {
          if (demo) return setMoved(`Demo: a ${formatCentsWhole(starTotal)} move from ${starFrom} would be planned for ${formatShort(starBy)}.`);
          for (const x of starMoves) {
            const r = await coverShortfall(x.fromAccountId, x.cents, starBy);
            if (!r.ok) return setMoved(r.error ?? "Couldn't plan it.");
          }
          setMoved(`✓ Planned: ${formatCentsWhole(starTotal)} from ${starFrom} ${starBy <= today ? "today" : `by ${formatShort(starBy)}`}.`);
        },
      }
    : null;
  const move = moveShort ?? starMove;
  const fix: { label: string; sub?: string; go: () => void } | null =
    (note?.tone === "loud" ? move ?? cheaper : cheaper ?? (check && check.verdict !== "yes" ? move : null)) ?? null;
  // The headline names the starred option, the same answer the afford sheet and landing give.
  const said = check ? explain(check, reserved) : { title: "", why: "" };
  // The answer leads with one sentence; "Why?" opens the rest (as Can I afford it? does).
  const [whyOpen, setWhyOpen] = useState(false);
  useEffect(() => setWhyOpen(false), [cents, date, payWith]);
  const whyFirst = said.why.match(/^.*?[.!?](?=\s+[A-Z(]|$)/)?.[0] ?? said.why;
  const whyMore = whyFirst.length < said.why.trim().length;
  const [open, setOpen] = useState<string | null>(null);
  const [otherDay, setOtherDay] = useState(false);

  // The ripple: cash ahead with your usual everyday spending, with and without this purchase.
  const model = useMemo(() => spendModel(snapshot, today), [snapshot, today]);
  const ripple = useMemo(() => {
    if (!check || !valid) return null;
    // 60 days, or past the low point the answer talks about (a card bill can be further out), whichever is longer.
    const lowAt = m.forecast90.days.findIndex((d) => d.date === (check.lowestUsual ?? check.lowest).after.date);
    const cashAt = m.forecast90.days.findIndex((d) => d.date === check.cash.date);
    const days = m.forecast90.days.slice(0, Math.max(61, lowAt + 8, cashAt + 8));
    if (days.length < 2) return null;
    const p = model ? predict(model, today, days[days.length - 1]!.date) : null;
    const cash = everydayCash(input, m.forecast90, (d) => p?.byDay[d] ?? 0);
    // The forecast already counts a plan you picked: "Without" puts its set-aside back, so the two lines differ by the plan.
    const forecastLine = days.map((d, i) => d.closingCents - cash.cumulative[i]!);
    const without = forecastLine.map((c, i) => c + (days[i]!.date >= check.cash.date ? reserved : 0));
    const extra = Math.max(0, cents! - reserved);
    const withIt = days.map((d, i) => forecastLine[i]! - (d.date >= check.cash.date ? extra : 0));
    const low = withIt.reduce((b, c, i) => (c < withIt[b]! ? i : b), 0);
    // Usual spending in the pay period the answer is about (its spare cash), not always this one.
    const win = { start: check.room.start, end: check.room.end };
    const usualCents = p ? Object.entries(p.byDay).filter(([d]) => d >= win.start && d <= win.end).reduce((a, [, c]) => a + c, 0) : 0;
    return { dates: days.map((d) => d.date), without, with: withIt, usualCents, win, lowWith: withIt[low]!, lowDate: days[low]!.date };
  }, [check, valid, m, model, today, cents, reserved]);

  const withMove = ripple && starMove && starTotal > 0 ? ripple.with.map((c, i) => c + (ripple.dates[i]! >= starBy ? starTotal : 0)) : null;
  const plans = m.allEvents.filter((v) => v.plannedCents > 0 && v.event.decision !== "skip").slice(0, 4);
  // One of your plans at its planned amount that tips its budget: the same answer its sheet gives.
  const overB = check && planId && reserved > 0 && cents === reserved && shownVerdict(check) === "yes" ? planPutsOver(m.budgetMonth, planId) : null;
  const pick = (label: string, c: number, d?: ISODate, r = 0, id?: string) => {
    setOwnCat(null);
    setPlanId(id);
    // A plan's own card (or debit) comes with it, so this switch and Day by day say the same thing.
    const pay = id ? m.allEvents.find((v) => v.event.id === id)?.event.paymentAccountId ?? null : null;
    setPayWith(pay && cards.some((c) => c.id === pay) ? pay : null);
    setWhat(label);
    setAmount(String(c / 100));
    // A plan brings its own day; a generic idea (Laptop, Weekend away) starts from today, not the last plan's day.
    setDate(d ?? today);
    setReserved(r);
    setAdded(null);
  };
  const goalCost = useMemo(() => (cents ? goalDelays(snapshot, m.forecast90.openingByAccount, cents) : []), [snapshot, m, cents]);
  const savings = [...m.savings.map((v) => v.valueCents), ...m.goals.filter((g) => !g.goal.protected).map((g) => g.balanceCents)].reduce((a, b) => a + b, 0);
  const seg = (on: boolean) => `min-h-8 tap rounded-full px-3 text-[13px] font-medium ${on ? "bg-seg text-ink shadow-sm" : "text-muted"}`;
  const chip = (on: boolean) => `min-h-9 tap shrink-0 whitespace-nowrap rounded-full px-3 text-[13px] font-medium transition active:scale-95 ${on ? "bg-surface-3 font-semibold text-ink ring-1 ring-brand/40" : "bg-surface-2/80 text-muted"}`;

  if (!hasAccounts) return <EmptyState title="Add a cash account first">What if needs a checking balance to work from.</EmptyState>;

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      {/* The question, big: like Safe to spend on Today */}
      <section className="panel overflow-hidden" aria-labelledby="wi-q">
        <div className="bg-gradient-to-br from-surface-3 to-surface p-4 sm:p-5">
          <div className="flex items-center justify-between gap-2">
            <h2 id="wi-q" className="text-base font-bold text-ink">What if I spend</h2>
          </div>
          <label className="mt-1 flex items-baseline gap-1">
            <span className="font-display text-4xl text-muted">$</span>
            <input
              id="wi-amount"
              aria-label="How much"
              className="w-full min-w-0 bg-transparent font-num text-6xl leading-none tracking-tight text-display tabular outline-none placeholder:text-faint"
              inputMode="decimal"
              value={withCommas(amount)}
              placeholder="0"
              onChange={(e) => { setAmount(e.target.value.replace(/[^0-9.]/g, "")); setReserved(0); }}
            />
          </label>
          <input
            aria-label="On what"
            className="mt-1 w-full border-b border-line bg-transparent pb-1 text-base text-ink outline-none placeholder:text-faint focus:border-brand"
            value={what}
            onChange={(e) => { setWhat(e.target.value); setReserved(0); setPlanId(undefined); }}
            placeholder="on what?"
            maxLength={80}
          />
          {ownCat && ownEst && (
            <div className="mt-3 grid gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" onClick={() => setPickerOpen(true)} className="flex min-h-9 tap items-center gap-1.5 rounded-full bg-ink px-3 text-[13px] font-bold text-bg">
                  <Glyph name={ownCat} size="xs" bare /> {OWN_KINDS.find((k) => k[0] === ownCat)?.[1] ?? ownCat} <ChevronDown size={14} aria-hidden />
                </button>
                <PeopleStepper value={ownPeople} onChange={(n) => { setOwnPeople(n); setAmount(String(estimatePlan({ category: ownCat, people: n }, history, bias[ownCat] ?? 1).cents / 100)); }} />
              </div>
              <EstimateLine e={ownEst} selected={parseDollars(amount)} onPick={(c) => setAmount(String(c / 100))} />
            </div>
          )}
          <div className="mt-3 flex gap-1.5 overflow-x-auto pb-1">
            {plans.map((v) => (
              <button key={v.event.id} type="button" className={chip(what === v.event.title)} onClick={() => pick(v.event.title, v.plannedCents, v.event.date, v.advice?.capCents ?? 0, v.event.id)}>
                <Glyph name="📅" size="xs" /> {v.event.title} · <Money cents={v.plannedCents} whole />
              </button>
            ))}
            {COMMON.map((c) => (
              <button key={c.label} type="button" className={chip(what === c.label)} onClick={() => pick(c.label, c.cents)}>
                <Glyph name={c.emoji} size="xs" bare /> {c.label}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setPickerOpen(true)}
              className="flex min-h-9 tap shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-brand px-3.5 text-[13px] font-bold text-brand-ink shadow-[0_4px_14px_-6px_var(--color-brand)] transition active:scale-95"
            >
              <Plus size={15} strokeWidth={2.6} aria-hidden /> Your own <ChevronDown size={14} strokeWidth={2.6} aria-hidden />
            </button>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {times.slice(0, 3).map((t) => (
              <button key={t.date} type="button" className={chip(date === t.date)} onClick={() => setDate(t.date)}>{t.label}</button>
            ))}
            {/* Any other day behind one chip, as in the Can I afford it? pop-up. */}
            {otherDay || !times.slice(0, 3).some((t) => t.date === date) ? (
              <DayStrip today={today} value={date as ISODate} onChange={setDate} />
            ) : (
              <button type="button" className={chip(false)} onClick={() => setOtherDay(true)}>Other day ›</button>
            )}
            {cards.length > 0 && (
              <span className="ml-auto flex rounded-full bg-surface-2/80 p-0.5" role="group" aria-label="Pay with">
                <button type="button" aria-pressed={payWith === null} className={seg(payWith === null)} onClick={() => setPayWith(null)}>Debit{fitsMark(null)}</button>
                {cards.map((c) => (
                  <button key={c.id} type="button" aria-pressed={payWith === c.id} className={seg(payWith === c.id)} onClick={() => setPayWith(c.id)}>{cards.length === 1 ? "Credit" : cardName(c.name)}{fitsMark(c.id)}</button>
                ))}
              </span>
            )}
          </div>
        </div>
      </section>

      {/* The answer: the verdict, why in one line, the cheapest fix as one tap, then short lines that open the detail */}
      {check && (
        <section className="panel p-4 sm:p-5" aria-live="polite" aria-labelledby="wi-a">
          <div className={`rounded-2xl p-4 ${lookOf(check, date === today && cents ? { amountCents: cents, leftTodayCents: m.spendToday.cents } : undefined).panel} !border-transparent border`}>
            {/* What this answer is about: the amount, the day, how you'd pay. */}
            <p className="text-xs font-bold uppercase tracking-wide text-faint">{dollars(cents ?? 0)} {date === today ? "today" : `on ${formatShort(date)}`}{payWith ? ` · on ${cardName(cards.find((c) => c.id === payWith)?.name ?? "card")}` : ""}</p>
            <h2 id="wi-a" className={`mt-0.5 text-lg font-bold leading-snug ${overB ? "text-warn" : lookOf(check, date === today && cents ? { amountCents: cents, leftTodayCents: m.spendToday.cents } : undefined).word}`}>{overB ? "!" : lookOf(check, date === today && cents ? { amountCents: cents, leftTodayCents: m.spendToday.cents } : undefined).icon} {overB ? "Planned, but over budget." : answerLine(check, date === today && cents ? { amountCents: cents, leftTodayCents: m.spendToday.cents } : undefined)}</h2>
            {overB && <p className="mt-1 text-sm font-semibold text-warn">It puts {overB.category} {dollars(overB.cents)} over this month. Raise that budget or trim another to make room.</p>}
            {!note && (
              <p className={`mt-1 text-sm ${lookOf(check, date === today && cents ? { amountCents: cents, leftTodayCents: m.spendToday.cents } : undefined).word}`}>
                {whyOpen ? said.why : whyFirst}
                {whyMore && <button type="button" onClick={() => setWhyOpen(!whyOpen)} aria-expanded={whyOpen} className="ml-1.5 font-semibold underline underline-offset-2">{whyOpen ? "Less" : "Why?"}</button>}
              </p>
            )}
            <NoteLine note={note} />
            {fix && (
              <button type="button" className="btn btn-primary mt-3 w-full" onClick={fix.go}>
                {fix === move ? fix.label : `Or ${fix.label.charAt(0).toLowerCase()}${fix.label.slice(1).replace(/: fits$/, " and it fits")}`}
              </button>
            )}
            {fix?.sub && <p className="mt-1.5 text-center text-[13px] text-warn">{fix.sub}</p>}
            {moved && <p className="mt-1.5 text-center text-[13px] text-muted">{moved}</p>}
            {/* In goal time: about how many days of saving toward each goal this is. */}
            {cents && goalCost.length > 0 && (
              <p className="mt-2 text-center text-[13px] text-muted">
                In goal time: {goalCost.slice(0, 2).map((g, i) => <span key={g.id}>{i > 0 ? " · " : ""}{goalTime(g.days)} of your <b className="font-semibold text-ink">{g.name}</b></span>)}
              </p>
            )}
            {/* A plan you already have: it's in your plans, so no "add" and no best day to hunt for. */}
            {reserved > 0 ? (
              <p className="mt-2 text-center text-[13px] text-muted">Already in your plans for {formatShort(date)}. Change it on Today or in Plan.</p>
            ) : (
            <div className="mt-2">
                      <button
                        type="button"
                        className={`btn ${fix ? "btn-secondary" : "btn-primary"} w-full`}
                        disabled={!!added}
                        onClick={async () => {
                          const title = what.trim() || ownCat || `${dollars(cents ?? 0)} purchase`;
                          if (demo) return setAdded(`Demo: "${title}" would be added to your plans on ${formatShort(date)}.`);
                          const f = new FormData();
                          f.set("title", title);
                          f.set("date", date);
                          f.set("estimate", String(cents! / 100));
                          if (payWith) f.set("paymentAccountId", payWith);
                          const r = await addManualEvent(null, f);
                          setAddedId(r?.ok ? r.id ?? null : null);
                          setAdded(r?.ok ? `Added "${title}" to your plans. Open it on Today to pick an option.` : (r && !r.ok ? r.error ?? "Couldn't add it." : "Couldn't add it."));
                        }}
                      >
                        {added ? "✓ Added" : fix ? "Add to my plans as is" : "Add to my plans"}
                      </button>
            </div>
            )}
            {added && (
              <p className="mt-2 flex items-center justify-between gap-2 text-xs text-muted">
                <span>{added}</span>
                {/* Added by mistake: one tap takes it back out. */}
                {addedId && (
                  <button type="button" className="press shrink-0 font-semibold text-brand underline underline-offset-2" onClick={async () => {
                    const f = new FormData();
                    f.set("id", addedId);
                    await deleteEvent(f);
                    setAddedId(null);
                    setAdded(null);
                  }}>Undo</button>
                )}
              </p>
            )}
          </div>

          <ul className="mt-3 divide-y divide-line text-sm">
            {timeChecks.length > 1 && reserved === 0 && firstGood && (
              <Line id="day" open={open} setOpen={setOpen} label="Best day"
                value={firstGood ? <span className="font-semibold text-brand">✓ {formatShort(firstGood.date)}{times.find((t) => t.date === firstGood.date)?.label.startsWith("Payday") ? " (payday)" : firstGood.date === today ? " (today)" : ""}</span> : <span className="text-faint">none in the next month</span>}>
                      {timeChecks.length > 1 && (
                        <div className="mt-1">
                                        <div className="mt-1.5 grid grid-cols-3 gap-1.5 sm:grid-cols-5">
                            {timeChecks.map((t) => (
                              <button
                                key={t.date}
                                type="button"
                                onClick={() => setDate(t.date)}
                                aria-pressed={date === t.date}
                                className={`rounded-lg border px-1 py-1.5 text-center transition ${lookOf(t.c).panel} ${date === t.date ? "ring-2 ring-ink/40" : ""}`}
                              >
                                <span className="block truncate text-[11px] text-muted">{t.label}</span>
                                <span className="block text-[11px] font-semibold text-ink">{formatShort(t.date)}</span>
                                {(() => {
                                  // Tight (close to your minimum, or little spare until payday) is amber with no ✓; over today is red.
                                  const eb = yesEyebrow(t.c);
                                  const tight = !!eb && eb !== "Fits from extra cash";
                                  return <span className={`block text-[11px] font-bold ${overToday(t) ? "text-out" : tight ? "text-warn" : lookOf(t.c).word}`}>{overToday(t) || tight ? "" : `${lookOf(t.c).icon} `}{overToday(t) ? "Over limit" : shownVerdict(t.c) !== t.c.verdict ? "On limits" : eb ? (tight ? "Tight" : "Extra cash") : verdictWord(t.c)}</span>;
                                })()}
                              </button>
                            ))}
                          </div>
                          {firstGood && firstGood.date !== date && check.verdict !== "yes" && (
                            <p className="mt-1 text-xs text-brand">Fits on {formatShort(firstGood.date)}.</p>
                          )}
                        </div>
                      )}
              </Line>
            )}
            {smaller && (
              <li className="flex items-center justify-between gap-3 py-3">
                <span className="text-ink">Smaller version</span>
                <button type="button" className="text-right" onClick={() => setAmount(String(smaller / 100))}><Money cents={smaller} whole className="font-semibold text-ink" /> <span className="text-muted">fits</span> <span className="text-faint">›</span></button>
              </li>
            )}
            <Line id="full" open={open} setOpen={setOpen} label="See the full picture" value={<span className="text-faint">options and chart</span>}>
              <div className="mt-1 grid grid-cols-[minmax(0,1fr)] gap-3">
                        <PlanImpact hideNote hideAnswer overBudget={!!overB} check={check} reservedCents={reserved} today={date === today && cents ? { amountCents: cents, leftTodayCents: m.spendToday.cents, budget: m.spendToday.by === "budget" ? { daysLeft: m.spendToday.daysLeft } : null } : undefined} preview={(o) => previewOption(ctx, { amountCents: cents!, date, paymentAccountId: payWith, reservedCents: reserved, planId }, o)} />
              {/* Savings you could draw on (the spending money and lowest balance are in the tiles above) */}
              <p className="flex items-center justify-between rounded-xl bg-surface-2/60 px-3.5 py-2.5 text-sm">
                <span className="text-muted">Savings you could use</span>
                <Money cents={savings} whole className="font-semibold text-ink" />
              </p>
                      {ripple && (
                        <div className="rounded-xl bg-surface-2/60 p-3">
                          <p className="flex items-center justify-between text-sm font-bold text-ink">
                            <span>Your balance, {ripple.dates.length} days</span>
                            <Info label="The ripple">
                              Your checking balance over {ripple.dates.length} days from today (past the lowest day when that's further out), with and without this purchase. Both lines include paychecks, bills and your usual everyday spending. The gap between them is the purchase. The dashed line is your minimum: if the colored line dips below it, money gets tight that day.
                            </Info>
                          </p>
                          <div className="mt-2">
                            <CashPath
                              dates={ripple.dates}
                              floorCents={snapshot.settings.cashFloorCents}
                              lines={[
                                { id: "without", label: "Without", cents: ripple.without, color: "text-muted", faint: true },
                                { id: "with", label: "With this", cents: ripple.with, color: check.verdict === "not_yet" ? "text-danger" : check.verdict === "yes" ? "text-brand" : "text-warn" },
                                // The suggested move from savings: where the balance goes once it's in checking.
                                ...(withMove ? [{ id: "moved", label: "With the move", cents: withMove, color: "text-brand" }] : []),
                              ]}
                            />
                          </div>
                          {ripple.usualCents > 0 && (
                            <p className="mt-2 text-xs text-muted">
                              Usual spend {formatShort(ripple.win.start)}–{formatShort(ripple.win.end)} ~<Money cents={ripple.usualCents} whole className="font-semibold text-ink" />
                              {ripple.lowWith < snapshot.settings.cashFloorCents && Math.min(...ripple.without) >= snapshot.settings.cashFloorCents && <span className="font-semibold text-warn"> · dips under your minimum {formatShort(ripple.lowDate)}{withMove && Math.min(...withMove) >= snapshot.settings.cashFloorCents ? <span className="text-brand"> unless you make the move</span> : null}</span>}
                            </p>
                          )}
                        </div>
                      )}
              </div>
            </Line>
          </ul>
        </section>
      )}

      <Modal open={pickerOpen} onClose={() => setPickerOpen(false)} icon="plan" title="What is it?" subtitle="Amounts start from what you usually spend.">
        <ul className="divide-y divide-line">
          {OWN_KINDS.map(([cat, label]) => {
            const e = cat ? estimatePlan({ category: cat, people: 1 }, history, bias[cat] ?? 1) : null;
            return (
              <li key={label}>
                <button type="button" onClick={() => chooseOwn(cat, label)} className="flex w-full items-center gap-3 py-2.5 text-left">
                  <Glyph name={cat ?? "plan"} size="md" />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-bold text-ink">{label}</span>
                    <span className="block text-xs text-faint">
                      {!e ? "type your own amount" : e.basedOn ? <>you usually spend <Money cents={e.perPersonCents} whole /></> : <>typical <Money cents={e.cents} whole /> · no history yet</>}
                    </span>
                  </span>
                  {e && <Money cents={e.cents} whole className="text-sm font-bold tabular text-ink" />}
                </button>
              </li>
            );
          })}
        </ul>
      </Modal>

      <Disclosure summary="Bigger what-ifs">
        <ScenarioBuilder snapshot={snapshot} input={input} today={today} />
      </Disclosure>
    </div>
  );
}

function describe(adj: Adjustment, snapshot: Snapshot): string {
  const rule = "ruleId" in adj ? snapshot.rules.find((r) => r.id === adj.ruleId) : undefined;
  switch (adj.type) {
    case "add_one_time":
      return `${adj.direction === "in" ? "Extra income" : "Extra expense"} “${adj.label}” ${adj.direction === "in" ? "+" : "−"}$${(adj.amountCents / 100).toFixed(2)} on ${formatShort(adj.date)}`;
    case "change_rule_amount":
      return `${rule?.name ?? "Item"} becomes $${(adj.amountCents / 100).toFixed(2)}`;
    case "pause_rule":
      return `Stop ${rule?.name ?? "item"}`;
    case "skip_occurrence":
      return `Skip ${rule?.name ?? "item"} on ${formatShort(adj.date)}`;
    case "set_balance":
      return `Set balance to $${(adj.balanceCents / 100).toFixed(2)}`;
    case "set_floor":
      return `Minimum balance $${(adj.cents / 100).toFixed(2)}`;
  }
}

function ScenarioBuilder({ snapshot, input, today }: { snapshot: Snapshot; input: ReturnType<typeof toEngineInput>; today: ISODate }) {
  const [adjs, setAdjs] = useState<Adjustment[]>([]);
  const [type, setType] = useState<Adjustment["type"]>("add_one_time");
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(addDays(today, 7));
  const [label, setLabel] = useState("");
  const [direction, setDirection] = useState<"in" | "out">("out");
  const [ruleId, setRuleId] = useState(snapshot.rules[0]?.id ?? "");
  const [occDate, setOccDate] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const horizon = 90;
  const primary = snapshot.accounts.find((a) => a.isSpendable && a.kind !== "credit_card" && a.kind !== "loan");
  const cmp = useMemo(() => (adjs.length ? compareScenario(input, adjs, horizon) : null), [input, adjs]);
  const rule = snapshot.rules.find((r) => r.id === ruleId);
  const occs = rule ? ruleOccurrences(rule, snapshot.overrides, today, addDays(today, horizon)).filter((o) => !o.posted).slice(0, 8) : [];

  function add() {
    setError(null);
    const cents = parseDollars(amount);
    let adj: Adjustment | null = null;
    if (type === "add_one_time") {
      if (!cents || cents <= 0) return setError("Enter an amount.");
      if (!isISODate(date)) return setError("Choose a date.");
      if (!primary) return setError("Add a cash account first.");
      adj = { type, date, amountCents: cents, direction, accountId: primary.id, label: label || (direction === "in" ? "Extra income" : "Extra expense") };
    } else if (type === "change_rule_amount") {
      if (!rule) return setError("Choose an item.");
      if (!cents || cents <= 0) return setError("Enter the new amount.");
      adj = { type, ruleId: rule.id, amountCents: cents };
    } else if (type === "pause_rule") {
      if (!rule) return setError("Choose an item.");
      adj = { type, ruleId: rule.id };
    } else if (type === "skip_occurrence") {
      if (!rule) return setError("Choose an item.");
      const d = occDate || nextOccurrence(rule, snapshot.overrides, today)?.originalDate;
      if (!d) return setError("That item has no upcoming dates.");
      adj = { type, ruleId: rule.id, date: d };
    } else if (type === "set_floor") {
      if (cents == null || cents < 0) return setError("Enter a minimum balance.");
      adj = { type, cents };
    }
    if (adj) {
      setAdjs((a) => [...a, adj!]);
      setAmount("");
      setLabel("");
    }
  }

  return (
    <Card title={<>What-if scenarios <Info label="What-if scenarios">Try a change and see its effect, without changing anything real. For example: a raise, cancelling a subscription, skipping a bill once, or a bigger minimum balance. Nothing is saved unless you save the scenario.</Info></>} id="scenarios">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1">
          <span className="text-sm font-medium">Change</span>
          <Dropdown label="Change" value={type} onChange={(v) => setType(v as Adjustment["type"])} buttonClassName="input flex w-full items-center justify-between gap-2 text-left"
            options={[
              { value: "add_one_time", label: "Add a one-time amount", icon: "plan" },
              ...(snapshot.rules.length ? [{ value: "change_rule_amount", label: "Change a recurring amount", icon: "bill" }, { value: "pause_rule", label: "Stop a recurring item", icon: "Subscriptions" }, { value: "skip_occurrence", label: "Skip one date", icon: "plan" }] : []),
              { value: "set_floor", label: "Different minimum balance", icon: "save" },
            ]} />
        </div>
        {type === "add_one_time" && (
          <>
            <div className="flex flex-col gap-1"><label htmlFor="s-label" className="text-sm font-medium">Label</label><input id="s-label" className="input" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Bonus" /></div>
            <div className="flex flex-col gap-1"><span className="text-sm font-medium">Money</span><Dropdown label="Money" value={direction} onChange={(v) => setDirection(v as "in" | "out")} buttonClassName="input flex w-full items-center justify-between gap-2 text-left" options={[{ value: "out", label: "Out", icon: "spend" }, { value: "in", label: "In", icon: "income" }]} /></div>
            <div className="flex flex-col gap-1"><label htmlFor="s-date" className="text-sm font-medium">Date</label><input id="s-date" type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} /></div>
          </>
        )}
        {(type === "change_rule_amount" || type === "pause_rule" || type === "skip_occurrence") && (
          <div className="flex flex-col gap-1">
            <span className="text-sm font-medium">Item</span>
            <Dropdown label="Item" value={ruleId} onChange={(v) => { setRuleId(v); setOccDate(""); }} buttonClassName="input flex w-full items-center justify-between gap-2 text-left" options={snapshot.rules.map((r) => ({ value: r.id, label: r.name, icon: r.category ?? (r.kind === "income" ? "income" : "bill") }))} />
          </div>
        )}
        {type === "skip_occurrence" && (
          <div className="flex flex-col gap-1">
            <span className="text-sm font-medium">Which date</span>
            <Dropdown label="Which date" value={occDate} onChange={setOccDate} buttonClassName="input flex w-full items-center justify-between gap-2 text-left" options={occs.map((o) => ({ value: o.originalDate, label: formatShort(o.date) }))} />
          </div>
        )}
        {type !== "pause_rule" && type !== "skip_occurrence" && (
          <div className="flex flex-col gap-1"><label htmlFor="s-amt" className="text-sm font-medium">{type === "set_floor" ? "Minimum balance" : type === "change_rule_amount" ? "New amount" : "Amount"}</label><input id="s-amt" className="input" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" /></div>
        )}
        <div className="flex items-end"><button type="button" className="btn btn-secondary w-full" onClick={add}>Add to scenario</button></div>
      </div>
      {error && <p role="alert" className="mt-2 text-sm text-danger">{error}</p>}

      {adjs.length > 0 && (
        <ul className="mt-3 space-y-1 text-sm">
          {adjs.map((a, i) => (
            <li key={i} className="flex items-center justify-between gap-2 rounded-lg border border-line px-3 py-1.5">
              <span>{describe(a, snapshot)}</span>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAdjs((x) => x.filter((_, k) => k !== i))} aria-label={`Remove ${describe(a, snapshot)}`}>✕</button>
            </li>
          ))}
        </ul>
      )}

      {cmp && (
        <div className="mt-4 space-y-3" aria-live="polite">
          <dl className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-3">
            {[
              ["Lowest in 90 days", cmp.base.lowest.cents, cmp.scenario.lowest.cents, cmp.lowestDeltaCents],
              ["Cash in 90 days", cmp.base.endingCashCents, cmp.scenario.endingCashCents, cmp.endingDeltaCents],
              ["Daily allowance", cmp.baseDailyAllowanceCents, cmp.scenarioDailyAllowanceCents, cmp.dailyAllowanceDeltaCents],
            ].map(([l, b, s, d]) => (
              <div key={l as string} className="rounded-xl bg-surface-2/60 p-2.5">
                <dt className="text-xs text-faint">{l}</dt>
                <dd><Money cents={b as number} className="text-muted" /> → <Money cents={s as number} className="font-semibold" /></dd>
                <dd className="text-xs"><Money cents={d as number} sign tone="auto" /></dd>
              </div>
            ))}
          </dl>
          {cmp.scenario.firstBelowFloor && <Notice tone="warn">In this scenario cash falls below your minimum on {formatShort(cmp.scenario.firstBelowFloor)}.</Notice>}
          <ForecastChart days={cmp.scenario.days} floorCents={cmp.scenario.floorCents} lowest={cmp.scenario.lowest} />
          <ActionForm action={saveScenario} aria-label="Save scenario" className="flex flex-wrap items-end gap-2" onSuccess={() => setName("")}>
            <input type="hidden" name="adjustments" value={JSON.stringify(adjs)} />
            <div className="flex min-w-48 flex-1 flex-col gap-1">
              <label htmlFor="s-name" className="text-sm font-medium">Scenario name</label>
              <input id="s-name" name="name" className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="Cancel gym, pick up weekend shifts" />
            </div>
            <Submit variant="secondary">Save scenario</Submit>
          </ActionForm>
        </div>
      )}

      <h3 className="mt-5 text-sm font-bold text-ink">Saved scenarios</h3>
      {snapshot.scenarios.length === 0 ? (
        <EmptyState title="No saved scenarios" />
      ) : (
        <ul className="mt-2 space-y-2">
          {snapshot.scenarios.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line px-3 py-2 text-sm">
              <span>{s.name} <span className="text-faint">· {s.adjustments.length} change{s.adjustments.length === 1 ? "" : "s"}</span></span>
              <span className="flex gap-1">
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => setAdjs(s.adjustments)}>Load</button>
                <QuickAction action={deleteScenario} fields={{ id: s.id }} confirm="Delete this scenario?">Delete</QuickAction>
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/** One answer line: label left, the short answer right; tap to open the detail underneath. */
function Line({ id, open, setOpen, label, value, children }: { id: string; open: string | null; setOpen: (v: string | null) => void; label: string; value: React.ReactNode; children: React.ReactNode }) {
  const on = open === id;
  return (
    <li className="py-3">
      <button type="button" aria-expanded={on} onClick={() => setOpen(on ? null : id)} className="flex w-full items-center justify-between gap-3 text-left">
        <span className="text-ink">{label}</span>
        <span className="flex items-center gap-1 text-right">{value}<ChevronDown size={14} className={`shrink-0 text-faint transition ${on ? "rotate-180" : ""}`} aria-hidden /></span>
      </button>
      {on && <div className="pop-in">{children}</div>}
    </li>
  );
}

/** "CREDIT CARD ••8224" reads as "Card ••8224"; "Chase Sapphire" as "Chase". */
function cardName(name: string): string {
  const n = name.replace(/^credit card\s*/i, "Card ").trim();
  return /^Card\b/.test(n) ? n : n.split(" ")[0]!;
}

/** "$1,460": whole dollars for buttons. */
function formatCentsWhole(c: number): string {
  return "$" + Math.round(c / 100).toLocaleString("en-US");
}

/** "2000" → "2,000" while typing (the decimals are left as typed), as in the afford pop-up. */
function withCommas(v: string): string {
  const [whole, dec] = v.split(".");
  const w = (whole ?? "").replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return dec != null ? `${w}.${dec}` : w;
}
