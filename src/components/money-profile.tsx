"use client";

import { useEffect, useState } from "react";
import { MessageCircle, ShieldCheck, Sparkles, X } from "lucide-react";
import type { Every100Key, MoneyProfile } from "@/lib/view/profile";
import { traitText } from "@/lib/view/profile";
import { Glyph } from "./icon";
import { Money } from "./privacy";
import { GROUP_COLOR } from "./autopilot";

const DAYS = ["M", "T", "W", "T", "F", "S", "S"];
const DAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
/** Sequential mint on the dark card: more spending, brighter cell. */
const HEAT = ["#1d3a28", "#28513a", "#3a7150", "#559a6c", "#7fd39a"];

const ask = (question: string) => {
  window.dispatchEvent(new CustomEvent("runway:ask", { detail: question }));
  document.getElementById("ask")?.scrollIntoView({ behavior: "smooth", block: "start" });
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

/** Insights' top card: who you are with money. The name and paragraph come from smart help when it's on. */
export function ProfileHero({ p, name, summary, smart }: { p: MoneyProfile; name?: string; summary?: string; smart: boolean }) {
  const title = name || p.title;
  const cut = title.indexOf(",");
  const [first, second] = cut > 0 ? [title.slice(0, cut + 1), title.slice(cut + 1).trim()] : [title, ""];
  const max = Math.max(1, ...p.week.flatMap((w) => w.cells));
  const step = (c: number) => (c <= 0 ? -1 : Math.min(HEAT.length - 1, Math.floor((c / max) * HEAT.length)));
  return (
    <section aria-labelledby="profile-title" className="rounded-[24px] bg-[#12271a] px-4 pb-4 pt-4 text-[#f6f1e4] sm:px-6 sm:pt-5">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#b4bcaa]">Your money profile</p>
        {smart && name && (
          <span className="inline-flex items-center gap-1 rounded-full bg-[#7fd39a]/15 px-2 py-0.5 text-[10.5px] font-semibold uppercase tracking-wide text-[#7fd39a]">
            <Sparkles size={11} aria-hidden /> Smart help
          </span>
        )}
      </div>
      <h2 id="profile-title" className="mt-1.5 font-display text-[30px] leading-[1.08] sm:text-[36px]">
        {first}
        {second && <span className="block text-[#7fd39a]">{second}</span>}
      </h2>
      {(summary || fallback(p)) && <p className="mt-2.5 max-w-prose text-[14.5px] leading-snug text-[#d9dccf]">{summary || fallback(p)}</p>}

      {p.week.length > 0 && (
        <div className="mt-4 rounded-2xl border border-[#2b4a36] p-3">
          <table className="w-full table-fixed border-separate border-spacing-[3px]" aria-label="A usual week of your top categories, last 13 weeks">
            <thead>
              <tr>
                <th className="w-[34%] text-left text-[10.5px] font-semibold uppercase tracking-wide text-[#b4bcaa]"><span className="sr-only">Category</span></th>
                {DAYS.map((d, i) => (
                  <th key={i} scope="col" className="text-center text-[10.5px] font-semibold text-[#b4bcaa]"><abbr title={DAY_NAMES[i]} className="no-underline">{d}</abbr></th>
                ))}
              </tr>
            </thead>
            <tbody>
              {p.week.map((w) => {
                const top = w.cells.indexOf(Math.max(...w.cells));
                return (
                  <tr key={w.category}>
                    <th scope="row" className="truncate pr-1 text-left text-[12.5px] font-medium text-[#d9dccf]">
                      <span className="inline-flex min-w-0 items-center gap-1.5"><Glyph name={w.category} size="xs" /><span className="truncate">{w.category}</span></span>
                    </th>
                    {w.cells.map((c, i) => {
                      const s = step(c);
                      return (
                        <td key={i} title={`${w.category}, a usual ${DAY_NAMES[i]}: $${Math.round(c / 100)}`} className="h-7 rounded-[7px] p-0 text-center align-middle text-[10px] font-bold sm:h-8" style={{ background: s < 0 ? "#173022" : HEAT[s], color: s >= 3 ? "#12271a" : "#d9dccf" }}>
                          <span className={i === top && c > 0 ? "" : "sr-only"}>${Math.round(c / 100)}</span>
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
          <div className="mt-1.5 flex items-center justify-between gap-2 px-[3px] text-[10.5px] text-[#b4bcaa]">
            <span>When you spend · a usual week, last 13 weeks</span>
            <span aria-hidden className="flex items-center gap-1">less{HEAT.map((h) => <span key={h} className="h-2 w-2 rounded-[2px]" style={{ background: h }} />)}more</span>
          </div>
        </div>
      )}

      {p.traits.length > 0 && (
        <ul className="mt-3 flex flex-wrap gap-1.5" aria-label="Your traits">
          {p.traits.map((t) => (
            <li key={t.kind} className="rounded-full border border-[#2b4a36] bg-[#173022] px-2.5 py-1 text-[12px] font-medium text-[#d9dccf]">{traitText(t)}</li>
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
        <p className="mt-3 text-[13.5px] leading-snug text-muted">
          {move.category} runs <b className="font-semibold text-ink"><Money cents={move.weekendMonthCents} whole /></b> a month Friday to Sunday, <b className="font-semibold text-ink"><Money cents={move.weekdayMonthCents} whole /></b> on weekdays.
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
        <p className="mt-2.5 text-[11.5px] text-faint">Just an idea. Nothing in your budget changes unless you change it.</p>
      </div>
    </section>
  );
}

const E100: Record<Every100Key, { label: string; color: string }> = {
  home: { label: "Home", color: GROUP_COLOR.home },
  bills: { label: "Bills", color: GROUP_COLOR.bills },
  subs: { label: "Subscriptions", color: GROUP_COLOR.subs },
  save: { label: "Savings", color: GROUP_COLOR.save },
  everyday: { label: "Everyday", color: "#3f8f5a" },
  left: { label: "No job yet", color: "#8f9c8c" },
};

/** Every $100 of this month's pay as 100 dots. */
export function Every100({ parts }: { parts: NonNullable<MoneyProfile["every100"]> }) {
  const dots = parts.flatMap((p) => Array.from({ length: p.share }, () => p.key));
  const shown = parts.filter((p) => p.share > 0);
  return (
    <section aria-labelledby="e100-title" className="panel p-4 sm:p-5">
      <h2 id="e100-title" className="text-[15px] font-semibold text-ink">Every $100 you&rsquo;re paid</h2>
      <p className="text-[12.5px] text-muted">This month, where each dollar is headed</p>
      <div className="mt-3 grid grid-cols-[minmax(0,180px)_minmax(0,1fr)] items-center gap-4 sm:gap-6">
        <div role="img" aria-label={shown.map((p) => `${E100[p.key].label} $${p.share}`).join(", ")} className="grid aspect-square grid-cols-10 gap-[3px]">
          {dots.map((k, i) => <span key={i} className="rounded-full" style={{ background: E100[k].color, opacity: k === "left" ? 0.55 : 1 }} />)}
        </div>
        <ul className="space-y-1.5">
          {shown.map((p) => (
            <li key={p.key} className="flex items-center gap-2 text-[13.5px]">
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
          <h2 id="runway-title" className="text-[15px] font-semibold text-ink">Your runway</h2>
          <p className="mt-0.5 font-display text-[32px] leading-none text-ink">{runway.months} <span className="text-[18px]">months</span></p>
        </div>
        <ShieldCheck size={22} className="mt-1 text-brand" aria-hidden />
      </div>
      <p className="mt-2 text-[13px] leading-snug text-muted">
        If pay stopped today, your savings (<Money cents={runway.savingsCents} whole />) would cover home, bills and subscriptions (<Money cents={runway.monthlyCents} whole /> a month) this long.
      </p>
      <div className="mt-3">
        <div className="relative h-2.5 rounded-full bg-line/80">
          <span className="absolute inset-y-0 left-0 rounded-full bg-brand" style={{ width: `${pct}%` }} />
        </div>
        <div aria-hidden className="relative mt-1 h-4 text-[10.5px] text-faint">
          {ticks.map((t) => (
            <span key={t} className="absolute -translate-x-1/2 whitespace-nowrap first:translate-x-0 last:-translate-x-full" style={{ left: `${(t / scale) * 100}%` }}>{t === 0 ? "0" : `${t} mo`}</span>
          ))}
        </div>
      </div>
    </section>
  );
}
