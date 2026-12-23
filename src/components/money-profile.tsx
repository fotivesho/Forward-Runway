"use client";

import { useEffect, useState } from "react";
import { CalendarCheck, MessageCircle, Repeat, Scale, ShieldCheck, ShoppingBag, Sparkles, X } from "lucide-react";
import type { Every100Key, MoneyProfile } from "@/lib/view/profile";
import type { ActivityMonth, WhyMoved, WhyPart } from "@/lib/view/activity";
import { traitText } from "@/lib/view/profile";
import { Glyph } from "./icon";
import { Info } from "./info";
import { Money } from "./privacy";
import { GROUP_COLOR } from "./autopilot";

const ask = (question: string) => {
  window.dispatchEvent(new CustomEvent("runway:ask", { detail: question }));
};

/** Without smart help: a plain line from the traits and your top category. */
function fallback(p: MoneyProfile): string {
  const top = p.week[0]?.category;
  const weekend = p.traits.some((t) => t.kind === "weekend");
  const auto = p.traits.some((t) => t.kind === "autopilot");
  const parts = [
    weekend ? `Most of your spending lands Friday to Sunday${top ? `, with ${top} leading the way` : ""}.` : top ? `${top} is where most of your everyday money goes.` : "",
    auto ? "Your bills run on their own, so the rest is yours to steer." : "",
  ];
  return parts.filter(Boolean).join(" ");
}

/** A light card (deep green in dark mode): only Today keeps the dark hero. */
const HERO = { bg: "var(--color-surface)", line: "var(--color-line)", cream: "var(--color-ink)", soft: "var(--color-muted)", mid: "var(--color-ink)", mint: "var(--color-brand)", over: "var(--color-warn)" };
const usd = (c: number) => `$${Math.round(Math.abs(c) / 100).toLocaleString("en-US")}`;

/** Insights' top card: this month's everyday spending against a usual month by now, and what's different. */
const WHY_ICON: Record<WhyPart["kind"], typeof Repeat> = { plans: CalendarCheck, big: ShoppingBag, often: Repeat, fewer: Repeat, bigger: Scale, smaller: Scale };

export function MonthPulse({ m, why = [] }: { m: ActivityMonth; why?: WhyMoved[] }) {
  if (m.usualMonthCents <= 0) return null;
  const gap = m.vsUsualCents; // positive: under usual
  const even = Math.abs(gap) < 2_500;
  const usualNow = m.spentCents + gap;
  // The gap from the two rounded numbers below it, so "$39 less" is exactly $1,074 − $1,035.
  const gapShown = Math.round(usualNow / 100) * 100 - Math.round(m.spentCents / 100) * 100;
  return (
    <section aria-labelledby="pulse-title" className="hero-soft px-4 pb-4 pt-4 sm:px-6 sm:pt-5">
      <p className="flex items-center text-[13px] font-semibold" style={{ color: HERO.soft }}>This month so far<Info label="This month so far">Everyday spending only. Bills and savings aren&rsquo;t counted. Tap a category for why it moved.</Info></p>
      <h2 id="pulse-title" className="mt-1.5 font-display text-[28px] leading-[1.08] sm:text-[40px]">
        {even ? "Right on your usual pace" : <><span style={{ color: gap > 0 ? HERO.mint : HERO.over }}>{usd(gapShown)} {gap > 0 ? "less" : "more"}</span> than usual</>}
      </h2>
      <p className="mt-2 text-[15px] leading-snug" style={{ color: HERO.mid }}>
        <b className="font-semibold" style={{ color: HERO.cream }}>{usd(m.spentCents)}</b> spent · usually {usd(usualNow)} by now
      </p>
      {m.moved.length > 0 && (
        <div className="mt-3 border-t" style={{ borderColor: HERO.line }}>
          <ul className="divide-y" style={{ borderColor: HERO.line }}>
            {m.moved.map((x) => {
              // From the whole dollars shown on the line, so it matches Categories below.
              const d = Math.round(x.nowCents / 100) * 100 - Math.round(x.byNowCents / 100) * 100;
              const parts = why.find((w) => w.category === x.category)?.parts ?? [];
              return (
                <li key={x.category} style={{ borderColor: HERO.line }}>
                 <details className="group">
                  <summary className="press flex min-h-12 cursor-pointer list-none items-center gap-2.5 [&::-webkit-details-marker]:hidden">
                    <Glyph name={x.category} size="sm" />
                    <span className="min-w-0 flex-1 truncate text-[15px] font-medium" style={{ color: HERO.cream }}>{x.category}</span>
                    <span className="text-[15px] font-semibold tabular-nums" style={{ color: d > 0 ? HERO.over : HERO.mint }}>{d > 0 ? "+" : "−"}{usd(d)}</span>
                    <svg aria-hidden viewBox="0 0 12 12" className="h-3 w-3 shrink-0 transition-transform group-open:rotate-180" style={{ color: HERO.soft }} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M2.5 4.5 6 8l3.5-3.5" /></svg>
                  </summary>
                  <div className="pb-2.5">
                  <p className="ml-[42px] text-[13px]" style={{ color: HERO.soft }}>{usd(x.nowCents)} so far · usually {usd(x.byNowCents)} by now</p>
                  {/* The gap split into its causes: your plans, a big buy, or the everyday habit. */}
                  {parts.length > 0 && (
                    <ul className="ml-[42px] mt-1.5 space-y-1" aria-label={`Why ${x.category} moved`}>
                      {parts.map((p) => {
                        const Icon = WHY_ICON[p.kind];
                        return (
                          <li key={p.kind} className="flex items-start gap-1.5 text-[13px] leading-snug" style={{ color: HERO.mid }}>
                            <Icon size={13} aria-hidden className="mt-[3px] shrink-0" style={{ color: p.cents > 0 ? HERO.over : HERO.mint }} />
                            <span>
                              {/* One reason is the whole gap (already on the row); with more, each shows its share. */}
                              {parts.length > 1 && <b className="font-semibold tabular-nums" style={{ color: HERO.cream }}>{p.cents > 0 ? "+" : "−"}{usd(p.cents)} </b>}
                              {p.text}
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                  </div>
                 </details>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}

/** Who you are with money. The name and paragraph come from smart help when it's on. */
export function ProfileHero({ p, name, summary, smart }: { p: MoneyProfile; name?: string; summary?: string; smart: boolean }) {
  const title = name || p.title;
  const cut = title.indexOf(",");
  const [first, second] = cut > 0 ? [title.slice(0, cut + 1), title.slice(cut + 1).trim()] : [title, ""];
  return (
    <section aria-labelledby="profile-title" className="panel p-4 sm:p-5">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-faint">Your money profile</p>
        {smart && name && (
          <span className="inline-flex items-center gap-1 rounded-full bg-brand/10 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-brand">
            <Sparkles size={11} aria-hidden /> Smart help
          </span>
        )}
      </div>
      <h2 id="profile-title" className="mt-1 font-display text-[22px] leading-[1.12] text-ink">
        {first} {second && <span className="text-brand">{second}</span>}
      </h2>
      {(summary || fallback(p)) && <p className="mt-1.5 max-w-prose text-[15px] leading-snug text-muted">{summary || fallback(p)}</p>}
      {p.traits.length > 0 && (
        <ul className="mt-3 flex flex-wrap gap-1.5" aria-label="Your traits">
          {p.traits.map((t) => (
            <li key={t.kind} className="rounded-full border border-line px-2.5 py-1 text-[13px] font-medium text-muted">{traitText(t)}</li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** One idea with real dollars. Asking or saying no changes nothing in the budget. */
export function BestMove({ move, note, month, smart }: { move: NonNullable<MoneyProfile["move"]>; note?: string; month: string; smart: boolean }) {
  const key = `insights.move.no:${month}:${move.category}`;
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    try { if (localStorage.getItem(key)) setHidden(true); } catch {}
  }, [key]);
  if (hidden) return null;
  const what = move.category === "Dining" ? "meals out" : move.category === "Coffee" ? "coffee runs" : `${move.category.toLowerCase()} buys`;
  return (
    <section aria-labelledby="move-title" className="panel overflow-hidden p-0">
      <div className="bg-gradient-to-br from-brand/[0.12] via-transparent to-transparent p-4 sm:p-5">
        <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.1em] text-brand"><Sparkles size={12} aria-hidden /> Your best move this month</p>
        <div className="mt-2 flex items-start gap-3">
          <Glyph name={move.category} size="lg" />
          <div className="min-w-0 flex-1">
            <h2 id="move-title" className="text-[17px] font-semibold leading-snug text-ink">Two fewer {what} a month</h2>
            <p className="mt-1 flex flex-wrap items-baseline gap-x-2">
              <span className="font-display text-[34px] leading-none text-ink"><Money cents={move.perYearCents} whole /></span>
              <span className="text-[13px] text-muted">a year, about <Money cents={move.perMonthCents} whole /> a month</span>
            </p>
          </div>
        </div>
        <p className="mt-3 text-[13px] leading-snug text-muted">
          {/* A share, not a second monthly total: Categories already says what it usually comes to. */}<b className="font-semibold text-ink">{Math.round((move.weekendMonthCents * 100) / Math.max(1, move.weekendMonthCents + move.weekdayMonthCents))}%</b> of your {move.category.toLowerCase()} lands Friday to Sunday, so that&apos;s the easy place to skip one.
          {note && <> {note}</>}
        </p>
        <div className="mt-3.5 flex flex-wrap items-center gap-2">
          {smart && (
            <button type="button" onClick={() => ask(`How could I have two fewer ${what} a month without missing them?`)} className="btn btn-primary inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-sm">
              <MessageCircle size={15} aria-hidden /> Ask how
            </button>
          )}
          <button type="button" onClick={() => { try { localStorage.setItem(key, "1"); } catch {} setHidden(true); }} className="inline-flex items-center gap-1 rounded-full border border-line px-3 py-2 text-sm text-muted hover:text-ink">
            <X size={14} aria-hidden /> Not for me
          </button>
        </div>
        <p className="mt-2.5 text-[11px] text-faint">Just an idea. Nothing in your budget changes unless you change it.</p>
      </div>
    </section>
  );
}

const E100: Record<Every100Key, { label: string; color: string }> = {
  home: { label: "Housing", color: GROUP_COLOR.home },
  bills: { label: "Utilities", color: GROUP_COLOR.bills },
  subs: { label: "Subscriptions", color: GROUP_COLOR.subs },
  save: { label: "Savings & debt", color: GROUP_COLOR.save },
  everyday: { label: "Everyday", color: "#3f8f5a" },
  left: { label: "Not planned", color: "#8f9c8c" },
};

/** Every $100 of this month's pay as 100 dots. */
export function Every100({ parts }: { parts: NonNullable<MoneyProfile["every100"]> }) {
  const dots = parts.flatMap((p) => Array.from({ length: p.share }, () => p.key));
  const shown = parts.filter((p) => p.share > 0);
  return (
    <section aria-labelledby="e100-title" className="panel p-4 sm:p-5">
      <h2 id="e100-title" className="text-[15px] font-semibold text-ink">Every $100 you&rsquo;re paid</h2>
      <p className="text-[13px] text-muted">This month, where each dollar is headed</p>
      <div className="mt-3 grid grid-cols-[minmax(0,180px)_minmax(0,1fr)] items-center gap-4 sm:gap-6">
        <div role="img" aria-label={shown.map((p) => `${E100[p.key].label} $${p.share}`).join(", ")} className="grid aspect-square grid-cols-10 gap-[3px]">
          {dots.map((k, i) => <span key={i} className="rounded-full" style={{ background: E100[k].color, opacity: k === "left" ? 0.55 : 1 }} />)}
        </div>
        <ul className="space-y-1.5">
          {shown.map((p) => (
            <li key={p.key} className="flex items-center gap-2 text-[13px]">
              <span aria-hidden className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: E100[p.key].color, opacity: p.key === "left" ? 0.55 : 1 }} />
              <span className="min-w-0 flex-1 truncate text-muted">{E100[p.key].label}</span>
              <span className="font-semibold tabular-nums text-ink">${p.share}</span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

/** How long savings would cover what has to be paid. */
export function RunwayCard({ runway }: { runway: NonNullable<MoneyProfile["runway"]> }) {
  const scale = Math.max(6, Math.ceil(runway.months / 3) * 3);
  const pct = Math.min(100, (runway.months / scale) * 100);
  const ticks = Array.from({ length: scale / 3 + 1 }, (_, i) => i * 3);
  return (
    <section aria-labelledby="runway-title" className="panel p-4 sm:p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 id="runway-title" className="text-[15px] font-semibold text-ink">Emergency runway</h2>
          <p className="mt-0.5 font-display text-[28px] leading-none text-ink">{runway.months} <span className="text-[22px]">months</span></p>
        </div>
        <ShieldCheck size={22} className="mt-1 text-brand" aria-hidden />
      </div>
      <p className="mt-2 text-[13px] leading-snug text-muted">
        If pay stopped today, your savings (<Money cents={runway.savingsCents} whole />, not counting protected goals) would cover rent, bills, loan payments and groceries (<Money cents={runway.monthlyCents} whole /> a month) this long.
      </p>
      <div className="mt-3">
        <div className="relative h-2.5 rounded-full bg-line/80">
          <span className="absolute inset-y-0 left-0 rounded-full bg-brand" style={{ width: `${pct}%` }} />
        </div>
        <div aria-hidden className="relative mt-1 h-4 text-[11px] text-faint">
          {ticks.map((t) => (
            <span key={t} className="absolute -translate-x-1/2 whitespace-nowrap first:translate-x-0 last:-translate-x-full" style={{ left: `${(t / scale) * 100}%` }}>{t === 0 ? "0" : `${t} mo`}</span>
          ))}
        </div>
      </div>
    </section>
  );
}
