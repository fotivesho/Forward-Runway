"use client";

import { useContext, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronLeft, ChevronRight, EyeOff, Lightbulb, MoreHorizontal, ThumbsDown, ThumbsUp } from "lucide-react";
import { capCategory, excludeTransaction, planFromInsight, rateInsight, snoozeInsight } from "@/app/app/actions";
import { formatShort, formatWeekday, type ISODate } from "@/lib/dates";
import type { WeekCheck } from "@/lib/view/patterns";
import { noticedFrame, type Noticed, type Quick } from "@/lib/view/noticed";
import { sameThing } from "@/lib/view/history";
import { DemoCtx } from "./form";
import { Glyph } from "@/components/icon";
import { HistoryChart } from "./history-chart";
import { useUsualMonth } from "./reports-view";
import { Info } from "./info";
import { Modal } from "./modal";
import { Money } from "./privacy";
import { useTxnDrill } from "./txn-drill";
import { useAliases } from "./aliases";
import { MerchantDrill } from "./transaction-list";
import { DraftButton } from "./smart-help";
import { useSmart } from "./smart-ctx";

const STAT = { good: "text-brand", warn: "text-warn", info: "text-display" } as const;
const DOT = { good: "bg-brand", warn: "bg-warn", info: "" } as const;
/** One shape for every value in a list: a signed amount, with "/mo" or "/yr" at most. */
const shortStat = (stat: string) => {
  const t = stat.replace(/^~/, "").replace(/ since .*$/, "");
  return t.endsWith(" less") ? "−" + t.slice(0, -5) : t;
};
const tidyTitle = (t: string) => t.replace(/ every ~(\d+) mo\b/, ", every $1 months").replace(/~/g, "");
const WASH = { good: "from-brand/15", warn: "from-warn/15", info: "from-info/12" } as const;
const RING = { good: "border-brand/40", warn: "border-warn/45", info: "border-line" } as const;

/**
 * The top of Trends: what we noticed, biggest first. The lead one large, with its evidence right
 * there; the rest a tap away. Each opens with the bars and charges behind it, what to do about it,
 * and whether it was useful.
 */
export function NoticedView({ items, base, smart = false, list = false }: { items: Noticed[]; base: string; smart?: boolean; /** Every insight as a row, with no big lead card. */ list?: boolean }) {
  const [open, setOpen] = useState<Noticed | null>(null);
  // The chart's line is the category's usual month, the same "usually" as the category list.
  const leadUsual = useUsualMonth(items[0]?.category);
  if (!items.length) {
    return (
      <section aria-labelledby="noticed-title" className="space-y-3">
        <h2 id="noticed-title" className="flex items-center gap-1.5 text-[20px] font-bold tracking-tight text-ink"><Lightbulb size={16} className="text-brand" aria-hidden /> Noticed</h2>
        <div className="rounded-2xl border border-dashed border-line px-5 py-7 text-center">
          <Lightbulb size={26} className="mx-auto mb-3 text-brand" aria-hidden />
          <p className="text-base font-semibold text-ink">Insights show up here</p>
          <p className="mx-auto mt-1.5 max-w-xs text-sm text-muted">Nothing stands out right now. With a few weeks of spending, we point out habits that changed, what&apos;s run high for months and what you&apos;re doing well.</p>
        </div>
        <div className="panel p-4 opacity-55" aria-hidden>
          <p className="text-[12px] font-semibold uppercase tracking-wide text-faint">Example</p>
          <p className="text-sm font-semibold text-ink">Transport down last month</p>
          <p className="font-num text-2xl text-brand">−$62</p>
        </div>
      </section>
    );
  }
  const [lead, ...others] = items;
  const rest = list ? items : others;
  return (
    <section aria-labelledby="noticed-title" className="space-y-3">
      <h2 id="noticed-title" className="flex items-center gap-1.5 text-[20px] font-bold tracking-tight text-ink">
        <Lightbulb size={16} className="text-brand" aria-hidden /> Noticed
        <Info label="Noticed">What stands out in your money right now, ranked by the dollars at stake. Tap one for the months and charges behind it and what you can do. Tell us if it was useful: the kinds you find useful come first next time.</Info>
      </h2>

      {!list && <article className="panel overflow-hidden">
        <button type="button" onClick={() => setOpen(lead!)} className={`block w-full bg-gradient-to-br ${WASH[lead!.tone]} to-transparent p-5 text-left`}>
          <div className="flex items-start gap-3">
            <Glyph name={lead!.icon} size="md" />
            <div className="min-w-0 flex-1">
              <p className="text-xl font-bold tracking-tight leading-snug text-ink">{lead!.title}</p>
              <p className={`mt-1 whitespace-nowrap font-display text-4xl leading-none tabular ${STAT[lead!.tone]}`}>{lead!.stat.replace(/^~/, "")}</p>
            </div>
          </div>
          <p className="mt-3 text-sm leading-relaxed text-muted">{lead!.detail}</p>
        </button>
        {lead!.bars && lead!.bars.length > 1 && (
          <div className="px-5 pb-1">
            <HistoryChart bars={lead!.bars} usual={lead!.kind === "hot" && lead!.avgCents ? lead!.avgCents : leadUsual} usualLabel={lead!.kind === "hot" && lead!.avgCents ? "before" : undefined} tone={lead!.tone === "good" ? "in" : "out"} selected={null} onSelect={() => setOpen(lead!)} />
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2 px-5 pb-4 pt-2">
          {lead!.cap && <CapButton cap={lead!.cap} />}
          {lead!.quick?.map((q) => <QuickButton key={q.label} n={lead!} q={q} base={base} />)}
          {smart && lead!.price && <DraftButton kind="price" name={lead!.price.name} cents={lead!.price.cents} oldCents={lead!.price.oldCents} />}
          {lead!.actions.map((a) => <Link key={a.path} href={base + a.path} className="btn btn-secondary btn-sm">{a.label}</Link>)}
          <button type="button" onClick={() => setOpen(lead!)} className="btn btn-ghost btn-sm">The details</button>
        </div>
      </article>}

      {rest.length > 0 && (
        <ul className="list-group">
          {rest.map((n) => (
            <li key={n.id}>
              <button type="button" onClick={() => setOpen(n)} className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition hover:bg-surface-2/60">
                <Glyph name={n.icon} size="sm" />
                <span className="min-w-0 flex-1 truncate text-sm font-semibold leading-snug text-ink">{tidyTitle(n.title)}</span>
                <span className="flex shrink-0 items-center gap-1.5 text-[15px] font-semibold tabular text-ink">{DOT[n.tone] && /^[+−-]/.test(shortStat(n.stat)) && <span aria-hidden className={`h-1.5 w-1.5 rounded-full ${DOT[n.tone]}`} />}{shortStat(n.stat)}</span>
                <span aria-hidden className="text-faint">›</span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {open && <NoticedModal n={open} base={base} onClose={() => setOpen(null)} />}
    </section>
  );
}

/**
 * This week's digest: the top few insights as swipeable cards, each with its time frame, the number,
 * one sentence and one thing to do, ending on "You're caught up". Everything stays in the full list below.
 */
export function DigestView({ items, base, story, smart = false, checkIn }: { items: Noticed[]; base: string; /** The month's story, first after a month closes. */ story?: React.ReactNode; smart?: boolean; /** Last week's forecast against what happened (patterns.ts weekCheck). */ checkIn?: CheckIn | null }) {
  const [open, setOpen] = useState<Noticed | null>(null);
  const [hidden, setHidden] = useState<string[]>([]);
  const [at, setAt] = useState(0);
  const row = useRef<HTMLOListElement>(null);
  const cards = items.filter((n) => !hidden.includes(n.id));
  const count = cards.length + (story ? 1 : 0) + (checkIn ? 1 : 0);
  const go = (i: number) => {
    const el = row.current?.children[Math.max(0, Math.min(count, i))] as HTMLElement | undefined;
    el?.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "start" });
  };
  const onScroll = () => {
    const el = row.current;
    if (!el) return;
    const w = (el.children[0] as HTMLElement | undefined)?.offsetWidth ?? el.clientWidth;
    setAt(Math.round(el.scrollLeft / (w + 12)));
  };
  if (!items.length && !story) {
    return (
      <>
      <section aria-labelledby="digest-title" className="panel p-5">
        <p className="text-[12px] font-bold uppercase tracking-[0.1em] text-brand-strong">This week</p>
        <h2 id="digest-title" className="mt-1 font-display text-[22px] leading-tight text-ink">Quiet week</h2>
        <p className="mt-1 text-[15px] text-muted">Nothing unusual. Your full picture is below.</p>
      </section>
      {checkIn && <CheckInCard c={checkIn} />}
      </>
    );
  }
  return (
    <section aria-labelledby="digest-title" aria-roledescription="carousel">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 id="digest-title" className="flex items-baseline gap-2 text-[20px] font-bold tracking-tight text-ink">
          This week
        </h2>
        <span className="hidden items-center gap-1 sm:flex">
          <button type="button" onClick={() => go(at - 1)} disabled={at <= 0} aria-label="Previous card" className="tap flex size-9 items-center justify-center rounded-full bg-surface-2 text-ink disabled:opacity-40"><ChevronLeft size={18} aria-hidden /></button>
          <button type="button" onClick={() => go(at + 1)} disabled={at >= count} aria-label="Next card" className="tap flex size-9 items-center justify-center rounded-full bg-surface-2 text-ink disabled:opacity-40"><ChevronRight size={18} aria-hidden /></button>
        </span>
      </div>
      <ol ref={row} onScroll={onScroll} tabIndex={0} aria-label="This week's insights"
        onKeyDown={(e) => { if (e.key === "ArrowRight") { e.preventDefault(); go(at + 1); } if (e.key === "ArrowLeft") { e.preventDefault(); go(at - 1); } }}
        className="-mx-4 flex snap-x snap-mandatory gap-3 overflow-x-auto scroll-px-4 px-4 pb-2 outline-none [scrollbar-width:none] sm:mx-0 sm:scroll-px-0 sm:px-0 [&::-webkit-scrollbar]:hidden">
        {story && (
          <li className="w-[86%] shrink-0 snap-start sm:w-[calc((100%-24px)/3)]" aria-roledescription="slide" aria-label="Your month">
            <div className="panel flex h-full flex-col p-5">
              <p className="text-[12px] font-bold uppercase tracking-[0.1em] text-brand-strong">Last month, in a few lines</p>
              <div className="mt-2 flex-1 text-[15px] leading-relaxed text-ink">{story}</div>
            </div>
          </li>
        )}
        {checkIn && (
          <li className="w-[86%] shrink-0 snap-start sm:w-[calc((100%-24px)/3)]" aria-roledescription="slide" aria-label="Weekly check-in">
            <CheckInCard c={checkIn} />
          </li>
        )}
        {cards.map((n, i) => (
          <li key={n.id} className="w-[86%] shrink-0 snap-start sm:w-[calc((100%-24px)/3)]" aria-roledescription="slide" aria-label={`${i + 1 + (story ? 1 : 0) + (checkIn ? 1 : 0)} of ${count}: ${n.title}`}>
            <DigestCard n={n} base={base} smart={smart} onOpen={() => setOpen(n)} onHide={() => setHidden((h) => [...h, n.id])} />
          </li>
        ))}
        <li className="w-[86%] shrink-0 snap-start sm:w-[calc((100%-24px)/3)]" aria-roledescription="slide" aria-label="You're caught up">
          <div className="flex h-full min-h-[220px] flex-col items-center justify-center rounded-3xl border border-dashed border-line p-5 text-center">
            <span aria-hidden className="flex size-11 items-center justify-center rounded-full bg-brand/15 text-xl text-brand-strong">✓</span>
            <p className="mt-3 font-display text-[22px] leading-tight text-ink">You&apos;re caught up</p>
            <p className="mt-1 text-[15px] text-muted">New ones show up as your week unfolds. Everything else is below.</p>
          </div>
        </li>
      </ol>
      <div className="mt-1 flex justify-center gap-1.5" aria-hidden>
        {Array.from({ length: count + 1 }, (_, i) => <span key={i} className={`h-1.5 rounded-full transition-all ${i === at ? "w-4 bg-brand" : "w-1.5 bg-line"}`} />)}
      </div>
      {open && <NoticedModal n={open} base={base} onClose={() => setOpen(null)} />}
    </section>
  );
}

/** What the check-in card needs, worked out on the server. */
export interface CheckIn {
  from: ISODate;
  to: ISODate;
  expectedCents: number;
  actualCents: number;
  days: WeekCheck["days"];
  missDate: ISODate | null;
  text: { headline: string; miss: string | null; note: string | null };
}

/**
 * The weekly check-in: what the forecast expected last week against what you spent, day by day, and the
 * day that ran over, with why. The forecast grading itself, so you can tell how far to trust it.
 */
function CheckInCard({ c }: { c: CheckIn }) {
  const top = Math.max(1, ...c.days.flatMap((d) => [d.expectedCents, d.actualCents]));
  const h = (n: number) => `${Math.max(n > 0 ? 6 : 0, Math.round((n / top) * 100))}%`;
  return (
    <article className="panel flex h-full min-h-[220px] flex-col p-5" aria-labelledby="checkin-title">
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-[12px] font-bold uppercase tracking-[0.1em] text-brand-strong">Weekly check-in</p>
        <span className="text-[12px] text-faint">{formatShort(c.from)} – {formatShort(c.to)}</span>
      </div>
      <h3 id="checkin-title" className="mt-1 text-[19px] font-semibold leading-snug text-ink">{c.text.headline}</h3>
      {/* Each day: what it expected (the pale bar) and what you spent (the solid one). */}
      <div className="mt-3 grid grid-cols-7 gap-1.5" role="img" aria-label={c.days.map((d) => `${formatWeekday(d.date)}: expected $${Math.round(d.expectedCents / 100)}, spent $${Math.round(d.actualCents / 100)}`).join("; ")}>
        {c.days.map((d) => (
          <div key={d.date} className="flex flex-col items-center gap-1">
            <div className="flex h-14 w-full items-end justify-center gap-[2px]">
              <span className="w-1.5 rounded-t-[3px] bg-line" style={{ height: h(d.expectedCents) }} />
              <span className={`w-1.5 rounded-t-[3px] ${d.date === c.missDate ? "bg-warn" : "bg-brand"}`} style={{ height: h(d.actualCents) }} />
            </div>
            <span className={`text-[12px] ${d.date === c.missDate ? "font-bold text-ink" : "text-faint"}`}>{formatWeekday(d.date).slice(0, 1)}</span>
          </div>
        ))}
      </div>
      <p className="mt-1 flex items-center gap-3 text-[12px] text-muted" aria-hidden>
        <span className="flex items-center gap-1"><span className="h-2 w-1.5 rounded-sm bg-line" />Expected</span>
        <span className="flex items-center gap-1"><span className="h-2 w-1.5 rounded-sm bg-brand" />Spent</span>
      </p>
      {c.text.miss && <p className="mt-3 text-[15px] leading-snug text-ink">{c.text.miss}</p>}
    </article>
  );
}

/** One digest card: when, the number, one sentence, one thing to do; snooze and "not useful" in the ⋯ menu. */
function DigestCard({ n, base, smart, onOpen, onHide }: { n: Noticed; base: string; smart: boolean; onOpen: () => void; onHide: () => void }) {
  const demo = useContext(DemoCtx);
  const [menu, setMenu] = useState(false);
  const [, start] = useTransition();
  const first = n.detail.split(/(?<=[.!?])\s/)[0] ?? n.detail;
  const primary = n.quick?.find((q) => q.primary);
  const hide = (useful: boolean | null) => start(async () => {
    setMenu(false);
    onHide();
    if (demo) return;
    if (useful === false) await rateInsight(n.id, n.kind, false, n.title);
    await snoozeInsight(n.id, useful === false ? 3650 : 7);
  });
  return (
    <article className={`panel relative flex h-full min-h-[220px] flex-col overflow-hidden bg-gradient-to-br ${WASH[n.tone]} to-transparent p-5`}>
      <div className="flex items-start justify-between gap-2">
        <p className="text-[12px] font-bold uppercase tracking-[0.1em] text-muted">{noticedFrame(n)}</p>
        <button type="button" onClick={() => setMenu((m) => !m)} aria-expanded={menu} aria-label="More options" className="tap -mr-2 -mt-2 flex size-9 items-center justify-center rounded-full text-muted hover:bg-surface-2"><MoreHorizontal size={18} aria-hidden /></button>
        {menu && (
          <div role="menu" className="absolute right-3 top-11 z-10 w-48 overflow-hidden rounded-xl border border-line bg-surface shadow-lg">
            <button role="menuitem" type="button" onClick={() => hide(null)} className="block min-h-11 w-full px-4 text-left text-[15px] text-ink hover:bg-surface-2">Snooze for a week</button>
            <button role="menuitem" type="button" onClick={() => hide(false)} className="block min-h-11 w-full px-4 text-left text-[15px] text-ink hover:bg-surface-2">Not useful</button>
          </div>
        )}
      </div>
      <button type="button" onClick={onOpen} className="mt-2 flex flex-1 flex-col text-left">
        <span className="flex items-center gap-3">
          <Glyph name={n.icon} size="md" />
          <span className={`whitespace-nowrap font-display text-[28px] leading-none tabular ${STAT[n.tone]}`}>{n.stat.replace(/^~/, "")}</span>
        </span>
        <span className="mt-3 block text-[16px] font-semibold leading-snug text-ink">{n.title}</span>
        <span className="mt-1 line-clamp-3 block text-[15px] leading-snug text-muted">{first}</span>
      </button>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {n.cap ? <CapButton cap={n.cap} /> : primary ? <QuickButton n={n} q={primary} base={base} onDone={onHide} /> : smart && n.price ? <DraftButton kind="price" name={n.price.name} cents={n.price.cents} oldCents={n.price.oldCents} /> : n.actions[0] ? <Link href={base + n.actions[0].path} className="btn btn-secondary btn-sm">{n.actions[0].label}</Link> : null}
        <button type="button" onClick={onOpen} className="btn btn-ghost btn-sm first:-ml-3">Tell me more</button>
      </div>
    </article>
  );
}

/** One insight, in full: the number, why, the evidence, what to do, and was it useful. */
function NoticedModal({ n, base, onClose }: { n: Noticed; base: string; onClose: () => void }) {
  const smart = useSmart();
  const demo = useContext(DemoCtx);
  const router = useRouter();
  const drill = useTxnDrill();
  const aliases = useAliases();
  const [txn, setTxn] = useState<string | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const usualMonth = useUsualMonth(n.category);
  const [rated, setRated] = useState<boolean | null>(null);
  const [busy, start] = useTransition();
  // The charges behind it: the ones it names, or this month's in its category / at its merchant.
  const monthStart = drill ? `${drill.today.slice(0, 7)}-01` : "";
  const evidence = drill
    ? n.txnIds?.length
      ? drill.txns.filter((t) => n.txnIds!.includes(t.id))
      : drill.txns
          .filter((t) => t.direction === "out" && t.status === "posted" && (sel ? t.date.startsWith(sel.slice(0, 7)) : t.date >= monthStart) && (n.merchant ? sameThing(t.description, n.merchant, aliases) : n.category ? (t.category ?? "") === n.category : false))
          .sort((a, b) => (a.date < b.date ? 1 : -1))
          .slice(0, 12)
    : [];
  const rate = (useful: boolean) =>
    start(async () => {
      setRated(useful);
      if (!demo) await rateInsight(n.id, n.kind, useful, n.title);
    });
  const snooze = () =>
    start(async () => {
      if (!demo) await snoozeInsight(n.id, 30);
      onClose();
      router.refresh();
    });

  return (
    <Modal open onClose={onClose} icon={n.icon} title={n.title} subtitle={<span className={`text-base font-semibold tabular ${STAT[n.tone]}`}>{n.stat.replace(/^~/, "")}</span>}>
      {txn ? (
        <MerchantDrill txnId={txn} onBack={() => setTxn(null)} />
      ) : (
        <div className="space-y-4">
          <p className="text-sm leading-relaxed text-ink">{n.detail}</p>
          {n.bars && n.bars.length > 1 && <HistoryChart bars={n.bars} usual={n.kind === "hot" && n.avgCents ? n.avgCents : usualMonth} usualLabel={n.kind === "hot" && n.avgCents ? "before" : undefined} tone={n.tone === "good" ? "in" : "out"} selected={sel} onSelect={(k) => setSel(sel === k ? null : k)} />}
          {evidence.length > 0 && (
            <div>
              <p className="mb-1 text-xs font-bold text-ink">{n.txnIds?.length ? "The charges" : sel ? "That month" : "This month"}</p>
              <ul className="divide-y divide-line rounded-xl border border-line">
                {evidence.map((t) => (
                  <li key={t.id}>
                    <button type="button" onClick={() => setTxn(t.id)} className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm transition hover:bg-surface-2/60">
                      <span className="min-w-0">
                        <span className="block truncate font-medium text-ink">{t.description}</span>
                        <span className="block text-[12px] text-muted">{formatShort(t.date)} · {drill!.accountName(t.accountId)}</span>
                      </span>
                      <span className="flex shrink-0 items-center gap-1.5"><Money cents={-t.amountCents} sign tone="auto" className="font-semibold" /><span aria-hidden className="text-faint">›</span></span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {(n.actions.length > 0 || n.cap || n.quick?.length || (smart && n.price)) && (
            <div className="flex flex-wrap gap-2">
              {n.cap && <CapButton cap={n.cap} />}
              {n.quick?.map((q) => <QuickButton key={q.label} n={n} q={q} base={base} onDone={onClose} />)}
              {smart && n.price && <DraftButton kind="price" name={n.price.name} cents={n.price.cents} oldCents={n.price.oldCents} />}
              {n.actions.map((a) => <Link key={a.path} href={base + a.path} className="btn btn-primary btn-sm">{a.label}</Link>)}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3 text-xs text-muted">
            {rated == null ? (
              <>
                <span>Useful?</span>
                <button type="button" disabled={busy} onClick={() => rate(true)} aria-label="Useful" className="flex h-8 w-8 items-center justify-center rounded-full border border-line transition hover:border-brand/60"><ThumbsUp size={14} aria-hidden /></button>
                <button type="button" disabled={busy} onClick={() => rate(false)} aria-label="Not useful" className="flex h-8 w-8 items-center justify-center rounded-full border border-line transition hover:border-warn/60"><ThumbsDown size={14} aria-hidden /></button>
              </>
            ) : (
              <span>{rated ? "Thanks: more like this first." : "Got it: fewer like this."}{demo ? " (Demo: not saved.)" : ""}</span>
            )}
            <button type="button" disabled={busy} onClick={snooze} className="ml-auto inline-flex items-center gap-1 font-semibold text-muted transition hover:text-ink"><EyeOff size={13} aria-hidden /> Hide for 30 days</button>
          </div>
        </div>
      )}
    </Modal>
  );
}

/** On Today: the one thing worth knowing, a tap from the rest. */
export function NoticedLine({ items, base }: { items: Noticed[]; base: string }) {
  const lead = items[0];
  if (!lead) return null;
  return (
    <Link href={base + "/spend/trends"} className="panel press flex items-center gap-3 p-3">
      <Glyph name={lead.icon} size="sm" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15px] font-semibold leading-snug text-ink">{lead.title}</span>
        <span className="block text-[12px] text-muted">Noticed{items.length > 1 ? ` · ${items.length - 1} more` : ""}</span>
      </span>
      <span className="shrink-0 text-[15px] font-semibold tabular text-ink">{shortStat(lead.stat)}</span>
      <span aria-hidden className="text-faint">›</span>
    </Link>
  );
}

/** "Cap Shopping at $450": sets the budget in one tap, right on the insight. */
function CapButton({ cap }: { cap: { category: string; cents: number } }) {
  const demo = useContext(DemoCtx);
  const router = useRouter();
  const [done, setDone] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const amount = "$" + Math.round(cap.cents / 100).toLocaleString("en-US");
  if (done) return <span className="inline-flex min-h-9 tap items-center text-sm font-semibold text-brand">{done}</span>;
  return (
    <button type="button" disabled={busy} className="btn btn-primary btn-sm"
      onClick={() => start(async () => {
        if (demo) return setDone("Demo: not saved");
        const r = await capCategory(cap.category, cap.cents);
        setDone(r.ok ? "✓ " + cap.category + " capped at " + amount : (r.error ?? "Couldn't save"));
        if (r.ok) router.refresh();
      })}>
      Cap {cap.category} at {amount}
    </button>
  );
}

/** A one-tap answer on an insight: exclude the charge, add it as a plan, or say it's fine. */
function QuickButton({ n, q, base, onDone }: { n: Noticed; q: Quick; base: string; onDone?: () => void }) {
  const demo = useContext(DemoCtx);
  const router = useRouter();
  const [done, setDone] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const cls = q.primary ? "btn btn-primary btn-sm" : "btn btn-secondary btn-sm";
  if (q.kind === "link") return <Link href={base + q.path} className={cls}>{q.label}</Link>;
  if (done) return <span className="inline-flex min-h-9 tap items-center text-sm font-semibold text-brand">{done}</span>;
  const run = () =>
    start(async () => {
      if (demo) return setDone("Demo: not saved");
      let ok = true;
      let msg = "✓ Done";
      if (q.kind === "exclude") {
        ok = (await excludeTransaction(q.txnId, true)).ok;
        msg = "✓ Excluded from spending";
      } else if (q.kind === "plan") {
        ok = (await planFromInsight(q.plan.title, q.plan.date, q.plan.cents, q.plan.category)).ok;
        msg = "✓ Added as a plan";
      }
      if (ok) await snoozeInsight(n.id, q.kind === "snooze" ? q.days : 3650);
      setDone(ok ? (q.kind === "snooze" ? "✓ Got it" : msg) : "Couldn't save");
      if (ok) {
        router.refresh();
        onDone?.();
      }
    });
  return <button type="button" disabled={busy} onClick={run} className={cls}>{q.label}</button>;
}
