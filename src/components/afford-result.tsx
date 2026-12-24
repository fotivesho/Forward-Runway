"use client";

import { diffDays, formatShort, type ISODate } from "@/lib/dates";
import { applyPlanOption } from "@/app/app/actions";
import { useContext, useState, useTransition } from "react";
import { DemoCtx } from "./form";
import { Info } from "./info";
import { ImpactTiles } from "./impact-tiles";
import { formatCents } from "@/lib/money";
import { Glyph } from "@/components/icon";
import type { AffordCheck } from "@/lib/engine";
import { verdictWord } from "@/lib/engine/afford";

/** Colours and icon for each verdict, shared by the checker and every plan card. */
export const LOOK = {
  yes: { panel: "border-brand/50 bg-brand/[0.07]", word: "text-brand", icon: "✓", badge: "border-brand/40 text-brand" },
  yes_with_plan: { panel: "border-warn/50 bg-warn/[0.07]", word: "text-warn", icon: "↺", badge: "border-warn/50 text-warn" },
  not_yet: { panel: "border-danger/40 bg-danger/[0.06]", word: "text-danger", icon: "✕", badge: "border-danger/50 text-danger" },
  /** A yes from the extra money already in checking (past spare cash): still a yes, never the same green as a coffee. */
  yes_extra: { panel: "border-warn/40 bg-warn/[0.05]", word: "text-warn", icon: "!", badge: "border-warn/50 text-warn" },
} as const;

/** The look for an answer: amber when the yes comes from the extra money in checking. */
export function lookOf(check: AffordCheck, today?: { amountCents: number; leftTodayCents: number }) {
  const v = shownVerdict(check);
  // Over today's limit is still a yes, but amber (the afford sheet says "Over today's limit").
  if (today && answerLine(check, today) === "Yes, but it's over today's limit.") return LOOK.yes_extra;
  return yesEyebrow(check) ? LOOK.yes_extra : LOOK[v];
}

export { dollars, span } from "@/lib/view/afford-text";
import { dollars, span, explain, shownVerdict, answerLine, daysLine, todayLine, yesEyebrow } from "@/lib/view/afford-text";
export { explain };

/** One answer tile: label, big number with a small note beside it, a bar, and a status line. */
export function Tile({
  label,
  value,
  aside,
  status,
  tone = "muted",
  compact = false,
  children,
}: {
  label: React.ReactNode;
  value: string;
  aside?: string;
  status: React.ReactNode;
  tone?: "muted" | "good" | "warn" | "bad";
  compact?: boolean;
  children: React.ReactNode;
}) {
  const toneClass = { muted: "text-muted", good: "text-brand", warn: "font-semibold text-warn", bad: "font-semibold text-danger" }[tone];
  return (
    <div className={`rounded-xl bg-surface/80 px-2.5 py-1.5 ${compact ? "" : "sm:p-3"}`}>
      <p className={`text-[12px] text-faint ${compact ? "" : "sm:text-xs"}`}>{label}</p>
      <p className="flex flex-wrap items-baseline gap-x-1">
        <span className={`font-bold tabular text-ink ${compact ? "text-xl" : "text-2xl sm:text-3xl"}`}>{value}</span>
        {aside && <span className={`text-[12px] text-muted ${compact ? "" : "sm:text-xs"}`}>{aside}</span>}
      </p>
      <div className="relative mt-1 h-1.5 rounded-full bg-surface-3" aria-hidden>
        {children}
      </div>
      <p className={`mt-0.5 text-[12px] ${compact ? "" : "sm:text-xs"} ${toneClass}`}>{status}</p>
    </div>
  );
}

/** Where the limit line sits on every bar, so over and under always read the same way. */
export const LINE = 70;
/**
 * Position (0–100) of a value on a bar whose limit sits at LINE%. Up to the limit scales
 * linearly; past it, `overRange` past the limit fills the remaining space (with a visible sliver minimum).
 */
export const gauge = (value: number, limit: number, overRange: number) =>
  value <= limit
    ? (Math.max(0, value) / Math.max(1, limit)) * LINE
    : LINE + Math.max(3, Math.min(1, (value - limit) / Math.max(1, overRange)) * (100 - LINE));
const w = (n: number) => `${Math.max(0, n)}%`;
export const LimitLine = () => (
  <span className="absolute -inset-y-1 w-0.5 -translate-x-1/2 rounded bg-ink" style={{ left: `${LINE}%` }} title="Limit" />
);

/**
 * The two answer tiles (free money or card statement, plus the lowest balance) and the card key.
 * `tile1After` and `lowestAfter` let the checker animate the numbers; plan cards pass nothing.
 */
export function AffordTiles({
  result,
  tile1After,
  lowestAfter,
  reservedCents = 0,
  compact = false,
}: {
  result: AffordCheck;
  tile1After?: number;
  lowestAfter?: number;
  /** Already set aside for this plan: shown as part of what it uses, so the bar isn't empty. */
  reservedCents?: number;
  compact?: boolean;
}) {
  const onCard = !!result.card && !result.cash.beyondHorizon;
  const first = tile1After ?? (onCard ? result.card!.withCents : result.room.after);
  const low = result.lowestUsual ?? result.lowest;
  const lowest = lowestAfter ?? low.after.cents;
  return (
    <>
      <div className={`grid grid-cols-2 gap-2 ${compact ? "" : "sm:gap-3"}`}>
        {onCard ? (
          (() => {
            const c = result.card!;
            const purchase = c.withCents - c.usualCents;
            const g = (v: number) => gauge(v, c.capCents, c.capCents);
            const over = c.withCents > c.capCents;
            // The part of this purchase that still fits under the max is green; anything past it is red.
            const fits = Math.max(0, Math.min(purchase, c.capCents - c.usualCents));
            // A small overage the next pay period absorbs is amber (still a plain yes); a real one is red.
            const overColor = result.verdict === "yes" ? "bg-warn" : "bg-danger";
            return (
              <Tile
                compact={compact}
                label={<>{c.name.split(" ")[0]} statement · {formatShort(c.due)}</>}
                value={dollars(first)}
                aside={`of ${dollars(c.capCents)} max`}
                tone={over ? (result.verdict === "yes" ? "warn" : "bad") : "good"}
                status={over ? (result.verdict === "yes" ? `${dollars(c.withCents - c.capCents)} over · next period covers it` : `${dollars(c.withCents - c.capCents)} over max`) : `${dollars(c.capCents - c.withCents)} under max`}
              >
                <div className="absolute inset-0 flex overflow-hidden rounded-full">
                  <span className="h-full bg-faint/70" style={{ width: w(g(c.onCardCents)) }} />
                  <span className="h-full bg-info/70" style={{ width: w(g(c.usualCents) - g(c.onCardCents)) }} />
                  <span className="h-full bg-brand transition-[width] duration-500" style={{ width: w(g(c.usualCents + fits) - g(c.usualCents)) }} />
                  <span className={`h-full transition-[width] duration-500 ${overColor}`} style={{ width: w(g(c.withCents) - Math.max(g(c.usualCents), g(c.usualCents + fits))) }} />
                </div>
                <LimitLine />
              </Tile>
            );
          })()
        ) : (
          (() => {
            const r = { ...result.room, before: result.room.before + reservedCents };
            const used = r.before - r.after + r.shortfall + r.borrowed;
            const overflow = r.shortfall > 0;
            const g = (v: number) => gauge(v, r.before, r.before);
            return (
              <Tile
                compact={compact}
                label={<>Spare cash · {span(r.start, r.end)}</>}
                value={formatCents(first)}
                aside={`left of ${dollars(r.before)}`}
                tone={overflow ? "warn" : r.borrowed > 0 ? "muted" : "good"}
                status={overflow ? `short ${dollars(r.shortfall)}` : r.borrowed > 0 ? `+${dollars(r.borrowed)} from next period` : "fits this pay period"}
              >
                <div className="absolute inset-0 flex overflow-hidden rounded-full">
                  <span className="h-full bg-brand transition-[width] duration-500" style={{ width: w(g(Math.min(used, r.before))) }} />
                  <span className="h-full bg-warn transition-[width] duration-500" style={{ width: w(used > r.before ? g(used) - LINE : 0) }} />
                </div>
                <LimitLine />
              </Tile>
            );
          })()
        )}
        {(() => {
          const floor = result.floorCents;
          const cushionAfter = low.after.cents - floor;
          const below = cushionAfter < 0;
          // Floor at the line; the space to its right is your minimum you had before this purchase.
          const cushionBefore = low.before.cents - floor;
          const pos = gauge(low.after.cents, floor, cushionBefore > 0 ? cushionBefore : floor);
          return (
            <Tile
              compact={compact}
              label={<>Lowest<span className={compact ? "hidden" : "hidden sm:inline"}> balance</span> · {formatShort(low.after.date)}</>}
              value={dollars(lowest)}
              aside={`floor ${dollars(floor)}`}
              tone={below ? "bad" : "good"}
              status={below ? `${dollars(-cushionAfter)} below your minimum` : `✓ ${dollars(cushionAfter)} above your minimum`}
            >
              <span className={`absolute inset-y-0 left-0 rounded-full transition-[width] duration-500 ${below ? "bg-danger" : "bg-brand"}`} style={{ width: w(pos) }} />
              <LimitLine />
            </Tile>
          );
        })()}
      </div>
      {onCard && (
        <p className={`mt-1.5 flex flex-wrap gap-x-2.5 gap-y-0.5 text-[12px] text-muted ${compact ? "" : "sm:gap-x-3 sm:text-xs"}`}>
          <span><span className="mr-1 inline-block h-2 w-2 rounded-full bg-faint/70 align-middle" />{dollars(result.card!.onCardCents)} on card</span>
          {result.card!.typicalCents > 0 && (
            <span><span className="mr-1 inline-block h-2 w-2 rounded-full bg-info/70 align-middle" />{dollars(result.card!.typicalCents)} expected</span>
          )}
          <span>
            <span className={`mr-1 inline-block h-2 w-2 rounded-full align-middle ${result.card!.withCents <= result.card!.capCents ? "bg-brand" : result.verdict === "yes" ? "bg-warn" : "bg-danger"}`} />
            {dollars(result.card!.withCents - result.card!.usualCents)} this purchase
          </span>
        </p>
      )}
    </>
  );
}

/** A calendar plan's answer, in the same shape as "Can I afford it?": verdict, tiles, and the suggested move. */
/** What tapping "Do this" will do, said plainly before it happens. */
function confirmText(a: AffordCheck["action"]): string {
  const parts: string[] = [];
  const total = (a.apply?.moves ?? []).reduce((t, m) => t + m.cents, 0);
  if (total) parts.push(`plan a ${dollars(total)} transfer from savings${a.apply?.date ? ` on ${formatShort(a.apply.date)}` : ""}`);
  if (a.apply?.skipEventIds?.length) parts.push(`skip ${a.apply.skipEventIds.length === 1 ? "the other plan" : "those plans"}`);
  if (a.apply?.capCents) parts.push(`cap it at ${dollars(a.apply.capCents)}`);
  if (a.apply?.newDate) parts.push(`move it to ${formatShort(a.apply.newDate)}`);
  if (!parts.length) parts.push("keep it and spend lighter until then");
  return `This will ${parts.join(", ")}. Go ahead?`;
}

/** Option titles short enough for one line: "Move $410 from savings", "Skip Lake trip + $150 savings". */
function shortTitle(t: string): string {
  return t
    .replace(/ by [A-Z][a-z]{2} \d+$/, "")
    .replace(/ from [^$]*?(Savings|savings|Fund|fund)\b.*$/, " from savings")
    .replace(/ and move (\$[\d,]+)$/, " + $1 savings")
    .replace(/^Skip (Weekend |The )?/, "Skip ");
}

/** The two ⓘ notes on a card bill, written to teach: where "from next pay" comes from, and what "max" is made of. */
export function billNotes(check: AffordCheck): { borrow: React.ReactNode; max: React.ReactNode } {
  const r = check.room;
  const c = check.card;
  const extra = r.borrowed || Math.max(0, (c?.withCents ?? 0) - (c?.capCents ?? 0));
  const perDay = check.action.detail.match(/about (\$[\d,.]+) a day less to spend until ([A-Z][a-z]{2} \d+)/);
  const free = c ? Math.max(0, c.capCents - c.usualCents) : 0;
  const B = ({ children }: { children: React.ReactNode }) => <strong className="font-semibold">{children}</strong>;
  return {
    borrow: (
      <>
        This purchase is a little bigger than what this paycheck can cover on its own.
        <span className="mt-1.5 block">
          The extra <B>{dollars(extra)}</B> comes out of your <B>next paycheck&apos;s everyday money</B>
          {perDay ? <>: about <B>{perDay[1]} a day less</B> to spend until {perDay[2]}</> : null}.
        </span>
        <span className="mt-1.5 block">Your bills and savings aren&apos;t touched, and the card is still paid off in full.</span>
      </>
    ),
    max: c ? (
      <>
        The biggest bill on <B>{formatShort(c.due)}</B> you can pay from the money you'll have. It&apos;s what&apos;s left after everything else:
        {c.capLines ? (
          <span className="mt-1.5 block space-y-0.5">
            {c.capLines.map((l) => (
              <span key={l.label} className="flex justify-between gap-3"><span>{l.label}</span><span className="shrink-0 whitespace-nowrap tabular">{l.cents < 0 ? "−" : "+"}{dollars(Math.abs(l.cents))}</span></span>
            ))}
            <span className="flex justify-between gap-3 border-t border-current/20 pt-0.5 font-semibold"><span>Max</span><span className="tabular">{c.capCents < 0 ? "−" : ""}{dollars(Math.abs(c.capCents))}</span></span>
          </span>
        ) : null}
        <span className="mt-1.5 block">
          The bill, <B>{dollars(c.withCents)}</B>, is what&apos;s on the card{c.typicalCents > 0 ? <> plus about {dollars(c.typicalCents)} of usual card spending until it closes {formatShort(c.closes)}</> : null}, plus this purchase.
          {c.capCents < 0 ? <> Max is below zero: cash is already short before this bill, so all of it, and a bit more to get back to your minimum, would come from savings.</> : <> Anything over max would come from savings.</>}
        </span>
      </>
    ) : null,
  };
}

/**
 * One line of context when things were already tight, or when your usual pace tells a different
 * story from your limits. "loud" (amber) when it's within a month or this makes it clearly worse;
 * "quiet" (grey) for a heads-up further out.
 */
export function impactNote(check: AffordCheck, today?: ISODate): { tone: "loud" | "quiet"; text: string } | null {
  const now = today ?? check.room.start;
  const floor = check.floorCents;
  const low = check.lowestUsual ?? check.lowest;
  const drop = Math.max(0, low.before.cents - low.after.cents);
  const card = check.card && !check.cash.beyondHorizon ? check.card : null;
  if (card && card.usualCents > card.capCents) {
    return { tone: "loud", text: `That ${card.name.replace(/^credit card\s*/i, "Card ").split(" ").slice(0, 2).join(" ")} bill is already ${dollars(card.usualCents - card.capCents)} more than cash covers. This adds ${dollars(card.withCents - card.usualCents)}.` };
  }
  const soon = (d: ISODate) => diffDays(now, d) <= 30;
  if (low.before.cents < floor) {
    const tiny = drop * 20 < floor - low.after.cents;
    return {
      tone: soon(low.before.date) ? "loud" : "quiet",
      text: `You're already ${dollars(floor - low.before.cents)} under your minimum by ${formatShort(low.before.date)}. ${drop > 0 ? (tiny ? `This adds ${dollars(drop)}.` : `This makes it ${dollars(drop)} worse.`) : ""}`.trim(),
    };
  }
  if (check.verdict === "yes" && low.after.cents < floor) {
    return { tone: soon(low.after.date) ? "loud" : "quiet", text: `At your usual pace you'd dip under your minimum around ${formatShort(low.after.date)}. This adds ${dollars(drop)}.` };
  }
  return null;
}

export function NoteLine({ note }: { note: { tone: "loud" | "quiet"; text: string } | null }) {
  if (!note) return null;
  return (
    <p className={`mt-2.5 flex gap-2 rounded-xl px-3 py-2 text-[13px] leading-snug ${note.tone === "loud" ? "bg-warn/15 text-warn" : "bg-ink/[0.04] text-muted"}`}>
      <span aria-hidden>{note.tone === "loud" ? "⚠︎" : "ⓘ"}</span>
      <span>{note.text}</span>
    </p>
  );
}

/**
 * A plan's answer at a glance: a plain headline in the verdict's colour, one sentence of why,
 * and two numbers anyone can read: spending money left, and the lowest your balance gets.
 */
export function PlanImpact({
  check: base,
  reservedCents = 0,
  eventId,
  payWith,
  preview,
  hideNote = false,
  hideAnswer = false,
  today,
  compact = false,
  overBudget = false,
}: {
  /** The plan tips its budget this month: the yes is amber and says so (never a green ✓ beside "over"). */
  overBudget?: boolean;
  /** A plan's sheet: the answer and the best option; the numbers and other options a tap away. */
  compact?: boolean;
  /** The note is already shown above (What if's answer card). */
  hideNote?: boolean;
  /** The answer line is already the heading above (What if): only show one while trying another option. */
  hideAnswer?: boolean;
  /** Bought today: the amount and what's left today, so the headline matches the top answer and the cost is spread the same way. */
  today?: { amountCents: number; leftTodayCents: number; budget?: { daysLeft: number } | null };
  check: AffordCheck;
  /** Tap an option to see its effect before doing it. */
  preview?: (option: AffordCheck["action"]) => AffordCheck | null;
  reservedCents?: number;
  /** A saved plan: options get a "Do this" button. */
  eventId?: string;
  /** The payment method shown; doing an option also saves it. */
  payWith?: string | null;
}) {
  const [trying, setTrying] = useState<string | null>(null);
  const tried = trying ? [base.action, ...base.alternatives].find((x) => x.title === trying) : undefined;
  const previewed = tried && preview ? preview(tried) : null;
  const check = previewed ?? base;
  const over = overBudget && shownVerdict(check) === "yes";
  // Over budget: amber with a warning mark, never a ✓ beside "over".
  const look = over ? { ...LOOK.yes_extra, icon: "!" } : lookOf(check);
  const floor = check.floorCents;
  const { why } = explain(check, reservedCents);
  const [chosen, setChosen] = useState<{ option: AffordCheck["action"]; payWith?: string | null; decline?: boolean } | null>(null);
  const [more, setMore] = useState(!compact);
  const demo = useContext(DemoCtx);
  if (chosen) return <ChosenBanner chosen={chosen} demo={demo} card={check.cash.viaCard ?? null} />;
  return (
    <div className={`mt-2 rounded-xl border p-3 ${look.panel}`}>
      <p className={`flex items-start gap-1.5 text-base font-bold leading-tight ${look.word}${hideAnswer && !tried ? " sr-only" : ""}`}>
        <span aria-hidden>{look.icon}</span>
        {/* Wraps to two lines rather than cutting off; a planned one over budget says just that. */}
        <span className="min-w-0">{over ? (answerLine(check, today) === "Yes, it's already planned." ? "Planned, but over budget." : `${answerLine(check, today).replace(/\.$/, "")}, but over budget.`) : answerLine(check, today)}</span>
        <Info label="Why">
          {why}
          {check.cash.viaCard && !check.cash.beyondHorizon && <> On {check.cash.viaCard.split(" ")[0]}, cash leaves {formatShort(check.cash.date)}.</>}
          <span className="mt-2 block text-muted">
            <strong className="font-semibold">Spare cash</strong> is what&apos;s truly free this pay period: your paycheck minus bills, savings and other plans.
            <span className="mt-1 block"><strong className="font-semibold">Lowest in 90 days</strong> is the lowest your bank account will dip in the next 90 days with everything scheduled and your usual everyday spending: the same line Forecast draws.</span>
            <span className="mt-1 block"><strong className="font-semibold">Minimum</strong> ({dollars(floor)}) is a safety amount you never want your account to drop below.</span>
          </span>
        </Info>
      </p>
      {!hideNote && <NoteLine note={impactNote(check)} />}
      {(() => {
        // Bought today and over today's limit: the same spread as the top answer; otherwise what it does to the days ahead.
        const t = today ? todayLine(check, today.amountCents, today.leftTodayCents, today.budget) : null;
        const line = t?.startsWith("That's") ? t : daysLine(check);
        return line ? <p className="mt-1 text-[13px] leading-snug text-muted">{line}</p> : null;
      })()}
      {more && <ImpactTiles check={check} reservedCents={reservedCents} own={!!eventId || compact} />}
      {!more && base.verdict === "yes" && <button type="button" onClick={() => setMore(true)} className="mt-2 text-[13px] font-semibold text-brand">See the full picture ›</button>}
      {base.verdict !== "yes" && (() => {
        const all = [base.action, ...base.alternatives].filter((x) => x.kind !== "none");
        const opts = more ? all : all.slice(0, 1);
        if (!opts.length) return null;
        const tint: Record<string, string> = {
          move: "border-warn/50 bg-warn/10",
          skip_plan: "border-info/50 bg-info/10",
          lean: "border-brand/50 bg-brand/10",
          wait: "border-brand/50 bg-brand/10",
          goal: "border-info/50 bg-info/10",
          cheaper: "border-line bg-surface-2",
        };
        const icon: Record<string, string> = { move: "🛟", skip_plan: "✂️", lean: "🥗", wait: "⏳", goal: "🎯", cheaper: "🏷️" };
        return (
          <div className="mt-3">
            <p className="mb-1.5 flex items-center justify-between text-sm font-bold text-ink">
              {more ? "Options" : "Best option"}
              {more && preview && <span className="text-[12px] font-normal text-faint">{previewed ? <button type="button" className="underline" onClick={() => setTrying(null)}>Back to without</button> : "Tap one to see it"}</span>}
            </p>
            <ul className="grid grid-cols-[minmax(0,1fr)] gap-1.5">
              {opts.map((x, i) => (
                <li key={x.title} className={`flex min-w-0 items-center gap-2 rounded-lg border px-2.5 py-1.5 transition ${tint[x.kind] ?? "border-line bg-surface-2"} ${trying === x.title ? "ring-2 ring-ink/60" : ""}`}>
                  <p
                    className={`flex min-w-0 flex-1 items-center gap-1.5 text-[13px] font-semibold leading-snug text-ink ${preview && x.apply ? "cursor-pointer" : ""}`}
                    role={preview && x.apply ? "button" : undefined}
                    tabIndex={preview && x.apply ? 0 : undefined}
                    aria-pressed={preview && x.apply ? trying === x.title : undefined}
                    onClick={preview && x.apply ? () => setTrying((t) => (t === x.title ? null : x.title)) : undefined}
                    onKeyDown={preview && x.apply ? (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setTrying((t) => (t === x.title ? null : x.title)); } } : undefined}
                  >
                    <Glyph name={icon[x.kind]} size="xs" />
                    <span className="min-w-0" title={x.title}>
                      {i === 0 && <span className="mr-1 text-warn" title="Best option">★</span>}
                      {shortTitle(x.title)}
                      {x.detail && <Info label={`About: ${x.title}`}>{x.detail}</Info>}
                    </span>
                  </p>
                    {eventId && (x.apply || x.kind === "lean") && (
                      <DoThis
                        eventId={eventId}
                        option={x}
                        payWith={payWith}
                        primary={i === 0}
                        onDone={() => setChosen({ option: x, payWith })}
                      />
                    )}
                </li>
              ))}
            </ul>
            {eventId && (
              <div className="mt-2 flex items-center justify-between gap-2">
                {!more ? <button type="button" onClick={() => setMore(true)} className="text-[13px] font-semibold text-brand">See the full picture{all.length > 1 ? ` · ${all.length - 1} more option${all.length === 2 ? "" : "s"}` : ""} ›</button> : <span />}
                <DoThis eventId={eventId} option={{ kind: "none", title: "Skip this plan", detail: "" }} decline onDone={() => setChosen({ option: { kind: "none", title: "Skip this plan", detail: "" }, decline: true })} />
              </div>
            )}
          </div>
        );
      })()}
    </div>
  );
}

/** "Do this" / "Skip this plan": asks once, does it (or, in the demo, shows what it would do). */
function DoThis({
  eventId,
  option,
  payWith,
  primary = false,
  decline = false,
  onDone,
}: {
  eventId: string;
  option: AffordCheck["action"];
  payWith?: string | null;
  primary?: boolean;
  decline?: boolean;
  onDone: () => void;
}) {
  const demo = useContext(DemoCtx);
  const [pending, start] = useTransition();
  const run = () => {
    const msg = decline ? "Skip this plan? Its money goes back to everyday spending." : confirmText(option);
    if (!window.confirm(demo ? `${msg}\n\n(Demo: nothing is saved.)` : msg)) return;
    if (demo) return onDone();
    start(async () => {
      const f = new FormData();
      f.set("eventId", eventId);
      f.set("kind", decline ? "decline" : option.kind);
      f.set("apply", JSON.stringify({ ...(option.apply ?? {}), ...(payWith !== undefined ? { paymentAccountId: payWith } : {}) }));
      await applyPlanOption(f);
      onDone();
    });
  };
  return (
    <button type="button" onClick={run} disabled={pending} className={`btn btn-sm shrink-0 ${decline ? "btn-ghost" : primary ? "btn-primary" : "btn-secondary"}`}>
      {pending ? "…" : decline ? "Skip this plan" : "Do this"}
    </button>
  );
}

/** What was just set up, in plain words. */
function ChosenBanner({ chosen, demo, card }: { chosen: { option: AffordCheck["action"]; payWith?: string | null; decline?: boolean }; demo: boolean; card: string | null }) {
  const a = chosen.option.apply ?? {};
  const moved = (a.moves ?? []).reduce((t, m) => t + m.cents, 0);
  const lines: string[] = [];
  if (chosen.decline) lines.push("Skipped. Its money is back in everyday spending.");
  else {
    if (chosen.payWith !== undefined) lines.push(chosen.payWith ? `Paying with ${card?.split(" ")[0] ?? "credit"}` : "Paying with debit");
    if (moved) lines.push(`${dollars(moved)} from savings scheduled${a.date ? ` for ${formatShort(a.date)}` : ""}`);
    if (a.skipEventIds?.length) lines.push(`${a.skipEventIds.length === 1 ? "Other plan" : "Other plans"} skipped`);
    if (a.capCents) lines.push(`Capped at ${dollars(a.capCents)}`);
    if (a.newDate) lines.push(`Moved to ${formatShort(a.newDate)}`);
    if (chosen.option.kind === "lean") lines.push("Daily limits tighten until then");
  }
  return (
    <div className={`mt-2 rounded-xl border p-3 ${chosen.decline ? "border-line bg-surface-2" : "border-brand/50 bg-brand/[0.08]"}`} role="status">
      <p className={`text-base font-bold ${chosen.decline ? "text-ink" : "text-brand"}`}>{chosen.decline ? "Plan skipped" : "✓ Plan set"}</p>
      <ul className="mt-1 space-y-0.5 text-sm text-ink">{lines.map((l) => <li key={l}>• {l}</li>)}</ul>
      <p className="mt-1.5 text-[12px] text-muted">{demo ? "Demo preview: in your account this updates your forecast, caps and calendar." : "Your forecast, caps and calendar are updated."}</p>
    </div>
  );
}

