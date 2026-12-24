"use client";

import { formatShort } from "@/lib/dates";
import type { AffordCheck } from "@/lib/engine";

/** Whole dollars, with a real minus sign. */
const d = (c: number) => (c < 0 ? "−$" : "$") + Math.abs(Math.round(c / 100)).toLocaleString("en-US");
const B = ({ children, className = "text-ink" }: { children: React.ReactNode; className?: string }) => <b className={`font-semibold ${className}`}>{children}</b>;
const GOLD = "var(--color-warn-fill)";
const STRIPES = "repeating-linear-gradient(135deg, var(--color-danger) 0 5px, color-mix(in srgb, var(--color-danger) 40%, transparent) 5px 10px)";
const GOLD_STRIPES = "repeating-linear-gradient(135deg, var(--color-warn-fill) 0 5px, color-mix(in srgb, var(--color-danger) 55%, transparent) 5px 10px)";

type Seg = { cents: number; bg: string; key: string };

/** A bar made of parts: green what's left or covered, gold this purchase, red stripes what's short. */
function Parts({ segs, label }: { segs: Seg[]; label: string }) {
  const total = segs.reduce((a, s) => a + Math.max(0, s.cents), 0) || 1;
  const shown = segs.filter((s) => s.cents > 0);
  return (
    <div className="my-3 flex h-3.5 overflow-hidden rounded-full bg-surface-3" role="img" aria-label={label}>
      {shown.map((s) => (
        <span key={s.key} className="h-full" style={{ width: `${Math.max(3, (s.cents / total) * 100)}%`, background: s.bg }} />
      ))}
    </div>
  );
}

function Key({ items }: { items: Array<[string, string]> }) {
  return (
    <p className="flex flex-wrap gap-3 text-[12px] text-faint" aria-hidden>
      {items.map(([bg, t]) => (
        <span key={t} className="flex items-center gap-1"><i className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: bg }} />{t}</span>
      ))}
    </p>
  );
}

function Shell({ label, when, children }: { label: string; when: string; children: React.ReactNode }) {
  return (
    <div className="rounded-xl bg-surface px-3.5 py-3 shadow-sm">
      <p className="flex items-baseline justify-between gap-2"><span className="text-sm font-semibold text-ink">{label}</span><span className="text-xs text-faint">{when}</span></p>
      {children}
    </div>
  );
}

/**
 * The impact of a purchase, the same everywhere: one picture per tile, one sentence that narrates it.
 * Spending money (or the card bill, paying by card) as a bar of parts; the lowest balance as a dot
 * moving along a line with your minimum marked on it.
 */
export function ImpactTiles({ check, reservedCents = 0, own = false }: { check: AffordCheck; reservedCents?: number; /** One of your saved plans: "before" is without it. */ own?: boolean }) {
  const card = check.card && !check.cash.beyondHorizon ? check.card : null;
  const low = check.lowestUsual ?? check.lowest;
  return (
    <div className="mt-3 grid gap-2">
      {card ? <CardTile card={card} cushion={check.room.cushion ?? 0} own={own} /> : <PotTile check={check} reservedCents={reservedCents} />}
      <LowTile before={low.before.cents} after={low.after.cents} date={low.after.date} floor={check.floorCents} own={own}
        moved={check.verdict !== "yes" && check.action.kind === "move" ? (check.action.apply?.moves ?? []).reduce((t, x) => t + x.cents, 0) : 0} />
    </div>
  );
}

/** The extra money already in checking above your minimum. */
const CUSHION = "color-mix(in srgb, var(--color-brand-fill) 45%, transparent)";

function PotTile({ check, reservedCents }: { check: AffordCheck; reservedCents: number }) {
  const r = { ...check.room, before: check.room.before + reservedCents };
  const left = Math.max(0, r.after);
  const take = Math.max(0, r.before - left);
  const over = r.shortfall + r.borrowed;
  const when = `to ${formatShort(r.end)}`;
  let say: React.ReactNode;
  // Of the price: the part past spare cash (what's kept for everyday things isn't part of it).
  const fromExtra = r.cushion ? Math.max(0, r.cushion - (r.keep ?? 0)) : 0;
  // The savings move the answer needs, so the parts add up to the price.
  const moved = check.verdict !== "yes" && check.action.kind === "move" ? (check.action.apply?.moves ?? []).reduce((t, m) => t + m.cents, 0) : 0;
  const andMoved = moved > 0 ? <>, and <B className="text-warn">{d(moved)}</B> moved in from savings</> : null;
  if (fromExtra > 0) {
    say = r.before > 0
      ? <>Uses <B>{d(take)}</B> of your {d(r.before)}, plus <B>{d(fromExtra)}</B> from your cushion above your minimum{andMoved}.</>
      : <>Your plans already use the spare cash {when}, so <B>{d(fromExtra)}</B> comes from your cushion above your minimum{andMoved}.</>;
  } else if (r.shortfall > 0) {
    say = r.before > 0 ? <>Takes all of your <B>{d(r.before)}</B> and needs <B className="text-warn">{d(over)} more</B>.</> : <>Nothing left to spend until {formatShort(r.end)}, so this needs <B className="text-warn">{d(over)}</B>.</>;
  } else if (r.borrowed > 0) {
    say = <>Uses all of your <B>{d(r.before)}</B> plus <B className="text-warn">{d(r.borrowed)}</B> from next pay period.</>;
  } else {
    say = <>Takes <B>{d(take)}</B> of your {d(r.before)}. <B className="text-brand">{d(left)} left</B> {when}.</>;
  }
  return (
    <Shell label="Spare cash" when={when}>
      {fromExtra > 0 ? (
        <>
          {/* Covered: spare cash, then the cushion, then savings, so the bar is the sentence below it. */}
          <Parts
            label={`${d(take)} spare cash, ${d(fromExtra)} cushion${moved > 0 ? `, ${d(moved)} from savings` : ""}`}
            segs={[
              { key: "this", cents: take, bg: GOLD },
              { key: "cushion", cents: fromExtra, bg: CUSHION },
              { key: "moved", cents: moved, bg: "var(--color-warn-fill)" },
            ]}
          />
          <Key items={[[GOLD, "spare cash"], [CUSHION, "cushion"], ...(moved > 0 ? [["var(--color-warn-fill)", "from savings"] as [string, string]] : [])]} />
        </>
      ) : (
        <>
          <Parts
            label={`Spare cash: ${d(left)} left, ${d(take)} this${over > 0 ? `, ${d(over)} short` : ""}`}
            segs={[
              { key: "left", cents: left, bg: "var(--color-brand-fill)" },
              { key: "this", cents: take, bg: GOLD },
              { key: "over", cents: over, bg: STRIPES },
            ]}
          />
          <Key items={[...(left > 0 ? [["var(--color-brand-fill)", "left"] as [string, string]] : []), [GOLD, "this"], ...(over > 0 ? [["var(--color-danger)", r.borrowed > 0 && !r.shortfall ? "next pay" : "short"] as [string, string]] : [])]} />
        </>
      )}
      <p className="mt-2 text-[13px] leading-snug text-muted">{say}</p>
    </Shell>
  );
}

function CardTile({ card, cushion, own }: { own: boolean; card: NonNullable<AffordCheck["card"]>; /** What the extra money already in checking covers (the check's own number). */ cushion: number }) {
  const bill = card.withCents;
  const usual = Math.max(0, Math.min(bill, card.usualCents));
  const cap = Math.max(0, Math.min(bill, card.capCents));
  const over = card.withCents - card.capCents; // can exceed the bill when cash is already short
  // Said in whole dollars rounded up, the same as the "Move $X from savings" option beside it.
  // Past the max bill, the extra money already in checking covers what it can (the same rule as the verdict);
  // only the rest comes from savings.
  const extra = over > 0 ? Math.min(over, Math.max(0, cushion)) : 0;
  const overSaid = Math.max(0, Math.ceil((over - extra) / 100) * 100);
  const name = card.name.replace(/^credit card\s*/i, "Card ").trim();
  const short = /^Card\b/.test(name) ? name : name.split(" ")[0]!;
  const segs: Seg[] = [
    { key: "usual-ok", cents: Math.min(usual, cap), bg: "var(--color-brand-fill)" },
    { key: "usual-over", cents: Math.max(0, usual - cap), bg: STRIPES },
    { key: "this-ok", cents: Math.max(0, cap - usual), bg: GOLD },
    { key: "this-over", cents: bill - Math.max(usual, cap), bg: GOLD_STRIPES },
  ];
  // Where it starts without this: the bill as Accounts shows it, minus this plan when it's one of yours.
  const from = usual > 0 ? `from about ${d(usual)}${own ? " without this plan" : ""} ` : "";
  const say =
    over <= 0 ? (
      <>Bill goes {from}to <B>{d(bill)}</B>, <B className="text-brand">all paid from cash</B>.</>
    ) : overSaid <= 0 ? (
      <>Bill goes {from}to <B>{d(bill)}</B>. Cash covers {d(Math.max(0, card.capCents))}; <B className="text-brand">the other {d(Math.ceil(extra / 100) * 100)} comes from your cushion above your minimum</B>.</>
    ) : extra >= 100 ? (
      <>Bill goes {from}to <B>{d(bill)}</B>. Cash and your cushion above your minimum cover {d(Math.max(0, Math.round(bill / 100) * 100 - overSaid))}; <B className="text-warn">{d(overSaid)} comes from savings</B>.</>
    ) : card.capCents <= 0 ? (
      <>Bill goes {from}to <B>{d(bill)}</B>. Cash can&apos;t cover it, so <B className="text-warn">{d(overSaid)} comes from savings</B>.</>
    ) : (
      <>Bill goes {from}to <B>{d(bill)}</B>. Cash covers {d(card.capCents)}; <B className="text-warn">{d(overSaid)} comes from savings</B>.</>
    );
  return (
    <Shell label={`${short} bill`} when={`due ${formatShort(card.due)}`}>
      <Parts label={`${short} bill ${d(bill)}`} segs={segs} />
      <Key items={[...(cap > 0 ? [["var(--color-brand-fill)", "cash covers"] as [string, string]] : []), [GOLD, "this"], ...(overSaid > 0 ? [["var(--color-danger)", "from savings"] as [string, string]] : [])]} />
      <p className="mt-2 text-[13px] leading-snug text-muted">{say}</p>
    </Shell>
  );
}

function LowTile({ before, after, date, floor, own, moved = 0 }: { before: number; after: number; date: string; floor: number; own: boolean; /** The suggested move from savings. */ moved?: number }) {
  // With the suggested move from savings, where the low point ends up (only when it's needed to stay above the minimum).
  const fixed = moved > 0 && after < floor ? after + moved : null;
  const lo = Math.min(before, after, floor);
  const hi = Math.max(before, after, floor, fixed ?? floor);
  const pad = Math.max((hi - lo) * 0.12, 5_000);
  const min = lo - pad;
  const span = hi + pad - min;
  const x = (v: number) => ((v - min) / span) * 100;
  const drop = before - after;
  const tiny = drop * 20 < Math.abs(floor - after);
  // Under your minimum, the low point is said in whole dollars rounded down, as "Can I afford it?" says it.
  const low = after < floor ? Math.floor(after / 100) * 100 : after;
  let say: React.ReactNode;
  if (drop <= 0) say = <>Doesn&apos;t change it: <B>{d(after)}</B>.</>;
  else if (after >= floor) say = <>From <B>{d(before)}</B>{own ? " without this plan" : ""} to <B>{d(after)}</B>, <B className="text-brand">still {d(after - floor)} above your minimum</B>.</>;
  else if (before >= floor) say = <>From <B>{d(before)}</B>{own ? " without this plan" : ""} to <B>{d(low)}</B>, <B className="text-danger">{d(floor - low)} under your minimum</B>.</>;
  else if (tiny) say = <>Barely moves it: <B>{d(low)}</B>, <B className="text-danger">{d(floor - low)} under your minimum</B> either way.</>;
  else say = <>From <B>{d(before)}</B>{own ? " without this plan" : ""} to <B>{d(low)}</B>, <B className="text-danger">{d(floor - low)} under your minimum</B>.</>;
  const c = x(floor);
  return (
    <Shell label="Lowest in 90 days" when={formatShort(date)}>
      <div className="relative mx-2 mb-1 mt-3 h-9" role="img" aria-label={`Lowest in 90 days from ${d(before)} to ${d(after)}, minimum ${d(floor)}`}>
        <div className="absolute inset-x-0 top-[13px] h-1.5 rounded-full" style={{ background: `linear-gradient(90deg, color-mix(in srgb, var(--color-danger) 30%, transparent) ${c}%, color-mix(in srgb, var(--color-brand-fill) 25%, transparent) ${c}%)` }} />
        <div className="absolute top-[4px] h-6 border-l-2 border-dashed border-muted" style={{ left: `${c}%` }} />
        <span className="absolute top-[26px] -translate-x-1/2 text-[12px] text-faint" style={{ left: `${c}%` }}>minimum</span>
        {drop > 0 && <div className="absolute top-[15px] h-0.5 bg-ink" style={{ left: `${x(after)}%`, width: `${x(before) - x(after)}%` }} />}
        <span className="absolute top-[8px] h-4 w-4 -translate-x-1/2 rounded-full border-2 border-faint bg-surface" style={{ left: `${x(before)}%` }} title={`Before: ${d(before)}`} />
        <span className="absolute top-[8px] h-4 w-4 -translate-x-1/2 rounded-full bg-ink" style={{ left: `${x(after)}%` }} title={`After: ${d(after)}`} />
        {fixed != null && <span className="absolute top-[8px] h-4 w-4 -translate-x-1/2 rounded-full bg-brand ring-2 ring-surface" style={{ left: `${x(fixed)}%` }} title={`With the move: ${d(fixed)}`} />}
      </div>
      <p className="mt-2 text-[13px] leading-snug text-muted">{say}</p>
      {fixed != null && (
        <p className="mt-1 flex items-start gap-1.5 text-[13px] leading-snug text-muted">
          <i className="mt-[5px] inline-block h-2.5 w-2.5 shrink-0 rounded-full bg-brand" aria-hidden />
          <span>With the {d(moved)} move from savings, it stays at <B>{d(fixed)}</B>{fixed >= floor ? <>, <B className="text-brand">{d(fixed - floor)} above your minimum</B></> : null}.</span>
        </p>
      )}
    </Shell>
  );
}
