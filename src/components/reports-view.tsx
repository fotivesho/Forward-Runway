"use client";

import { diffDays } from "@/lib/dates";
import { createContext, useContext, useMemo, useState } from "react";
import { formatShort } from "@/lib/dates";
import { GROUPS, type CategoryItem, type SpendingReport } from "@/lib/view/budget";
import { categoryHistory, categoryRows, periodFrac, vsAverage } from "@/lib/view/category-history";
import { isBillLike } from "@/lib/view/insights";

/** Your usual month per category (the activity-month number), so every category sheet says the same "usually". */
const UsualCtx = createContext<Record<string, number> | null>(null);
export function UsualProvider({ usual, children }: { usual: Record<string, number>; children: React.ReactNode }) {
  return <UsualCtx.Provider value={usual}>{children}</UsualCtx.Provider>;
}
/** A category's usual month (the same "usually" as the category list), when the screen provides it. */
export function useUsualMonth(category?: string): number | undefined {
  const m = useContext(UsualCtx);
  return category && m?.[category] ? m[category] : undefined;
}

const TONE = { warn: "text-warn", brand: "text-brand", muted: "text-muted" } as const;
import type { CategoryGroup } from "@/lib/data/snapshot";
import { Glyph } from "@/components/icon";
import { Info } from "./info";
import { Money, useHideAmounts } from "./privacy";
import { Modal } from "./modal";
import { AvgLine, shortMoney } from "./avg-line";
import { useTxnDrill } from "./txn-drill";
import { CategoryEditButton } from "./category-editor";
import { MerchantDrill } from "./transaction-list";

const COLOR: Record<CategoryGroup, string> = { needs: "bg-info", wants: "bg-brand", savings: "bg-warn" };
const seg = (active: boolean) => `seg-opt flex-1 ${active ? "bg-seg text-ink shadow-sm" : "text-muted hover:text-ink"}`;
/** "$557", "$3.5k": short enough to sit above a bar. */
const short = (c: number) => (c >= 100_000 ? `$${(c / 100_000).toFixed(1).replace(/\.0$/, "")}k` : `$${Math.round(c / 100)}`);

/**
 * Slice and dice. Everything filters everything: tap a group, a category or a bar.
 * Monthly or by pay period; 6 or 12 of them.
 */
export function ReportsView({
  byMonth,
  byPeriod,
  groupOf,
  items,
  chart = true,
  today,
  usual,
}: {
  /** This month so far against your usual month (activity.ts usual): the same "usual" the top card uses. */
  usual?: Array<{ category: string; usualCents: number; nowCents: number }>;
  /** To compare this month so far with your usual pace by now. */
  today?: string;
  /** The spending-by-group chart above the categories (off on Trends, which leads with categories). */
  chart?: boolean;
  byMonth: SpendingReport;
  byPeriod: SpendingReport;
  groupOf: Record<string, CategoryGroup>;
  items: Record<string, CategoryItem[]>;
}) {
  const hide = useHideAmounts();
  const [by, setBy] = useState<"month" | "period">("month");
  const [range, setRange] = useState<6 | 12>(6);
  const [focus, setFocus] = useState<"all" | CategoryGroup>("all");
  const [cat, setCat] = useState<string | null>(null);
  const [quietOpen, setQuietOpen] = useState(false);
  const [billsOpen, setBillsOpen] = useState(false);
  const [pick, setPick] = useState<string | null>(null); // a period's start date
  const source = by === "month" ? byMonth : byPeriod;
  const data = source.slice(-range);
  const full = data.filter((m) => !m.current);
  const picked = data.find((m) => m.month === pick) ?? null;
  const inGroup = (c: string) => focus === "all" || groupOf[c] === focus;

  // Chart: one category, one group, or everything stacked by group.
  const series = (m: SpendingReport[number]): Array<{ key: string; cents: number; cls: string }> => {
    if (focus === "all") return GROUPS.map((g) => ({ key: g.id, cents: m.groups[g.id], cls: COLOR[g.id] }));
    return [{ key: focus, cents: m.groups[focus], cls: COLOR[focus] }];
  };
  const totals = data.map((m) => series(m).reduce((t, x) => t + x.cents, 0));
  const max = Math.max(1, ...totals);
  const avgTotal = full.length ? full.reduce((t, m) => t + series(m).reduce((a, x) => a + x.cents, 0), 0) / full.length : 0;

  // Categories: amounts for the picked period (or the latest), against the average.
  // How far into the period you are (1 once it's over, or for a past one you picked).
  const target0 = picked ?? data[data.length - 1];
  const frac = periodFrac(target0, today);
  const rows = useMemo(
    () => (target0 ? categoryRows(data, target0, inGroup) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data, focus, groupOf, picked],
  );

  // This month so far: the same usual as the card at the top of Insights, so the two always agree.
  const live = !picked && by === "month" && !!today && frac < 1 && frac >= 0.2 && !!usual?.length;
  const dayOfMonth = today ? Number(today.slice(8, 10)) : 1;
  const monthLen = today ? new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 0)).getUTCDate() : 30;
  // Bills and anything with no everyday spending (a gym membership): the same line Budget draws.
  const fixedCat = (c: string) => isBillLike(c) || (!!usual?.length && !usual.some((x) => x.category === c));
  const u = (c: string) => (live ? usual!.find((x) => x.category === c && x.usualCents > 0) : undefined);
  const title = focus === "all" ? "Spending by group" : GROUPS.find((g) => g.id === focus)!.label;
  const periodName = (m: SpendingReport[number]) => (by === "month" ? `${m.label} ${m.month.slice(0, 4)}` : m.label);

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      {chart && <section className="panel p-5" aria-labelledby="rep-title">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="rep-title" className="text-[20px] font-bold tracking-tight text-ink">{title}</h2>
          {(pick || focus !== "all") && (
            <button type="button" className="text-xs font-medium text-brand" onClick={() => { setPick(null); setFocus("all"); }}>Clear filters</button>
          )}
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2">
          <div className="flex rounded-full bg-surface-2 p-[3px]" role="group" aria-label="Group by">
            <button type="button" className={seg(by === "month")} aria-pressed={by === "month"} onClick={() => { setBy("month"); setPick(null); }}>Monthly</button>
            <button type="button" className={seg(by === "period")} aria-pressed={by === "period"} onClick={() => { setBy("period"); setPick(null); }} disabled={byPeriod.length === 0}>Pay period</button>
          </div>
          <div className="flex rounded-full bg-surface-2 p-[3px]" role="group" aria-label="How many">
            <button type="button" className={seg(range === 6)} aria-pressed={range === 6} onClick={() => { setRange(6); setPick(null); }}>Last 6</button>
            <button type="button" className={seg(range === 12)} aria-pressed={range === 12} onClick={() => { setRange(12); setPick(null); }}>Last 12</button>
          </div>
        </div>
        <div className="mt-2 flex rounded-full bg-surface-2 p-[3px]" role="group" aria-label="Group">
          <button type="button" className={seg(focus === "all")} aria-pressed={focus === "all"} onClick={() => { setFocus("all"); setCat(null); }}>All</button>
          {GROUPS.map((g) => (
            <button key={g.id} type="button" className={seg(focus === g.id)} aria-pressed={focus === g.id} onClick={() => { setFocus(g.id); setCat(null); }}>{g.label}</button>
          ))}
        </div>

        <div className="relative mt-4">
          {avgTotal > 0 && <AvgLine bottom={`calc(1.5rem + ${(avgTotal / max) * 10}rem)`} label={`avg ${hide ? "" : short(Math.round(avgTotal))}`} />}
          <ol className="grid items-end gap-1" style={{ gridTemplateColumns: `repeat(${data.length}, minmax(0, 1fr))` }} aria-label="Spending by period. Tap a bar to see that period.">
            {data.map((m, i) => {
              const parts = series(m);
              const selected = pick === m.month;
              const dim = pick != null && !selected;
              return (
                <li key={m.month} className="flex min-w-0 flex-col items-center">
                  <button
                    type="button"
                    onClick={() => setPick(selected ? null : m.month)}
                    aria-pressed={selected}
                    aria-label={`${periodName(m)}: ${hide ? "hidden" : short(totals[i]!)}`}
                    className={`flex w-full flex-col items-center rounded-md transition ${selected ? "bg-surface-3" : ""}`}
                  >
                    <span className={`mb-0.5 h-3.5 truncate text-[12px] tabular sm:text-[12px] ${dim ? "text-faint/50" : "text-muted"}`}>{hide || !totals[i] || (data.length > 8 && !selected) ? "" : short(totals[i]!)}</span>
                    <span className={`flex h-40 w-full max-w-9 flex-col overflow-hidden rounded-t transition ${m.current ? "opacity-70" : ""} ${dim ? "opacity-30" : ""}`}>
                      <span className="flex-1" />
                      {[...parts].reverse().map((x) => <span key={x.key} className={`shrink-0 ${x.cls}`} style={{ height: `${(x.cents / max) * 100}%` }} />)}
                    </span>
                  </button>
                  <span className={`mt-1 h-5 w-full truncate text-center text-[12px] sm:text-[12px] ${selected || (m.current && !pick) ? "font-semibold text-ink" : "text-faint"}`}>
                    {by === "month" ? m.label : `${Number(m.month.slice(5, 7))}/${Number(m.month.slice(8))}`}
                  </span>
                </li>
              );
            })}
          </ol>
        </div>
        <p className="mt-1 flex flex-wrap gap-x-3 text-[12px] text-muted">
          {focus === "all" && GROUPS.map((g) => <span key={g.id}><span className={`mr-1 inline-block h-2 w-2 rounded-full ${COLOR[g.id]}`} />{g.label}</span>)}
          <Info label="Reading the chart">Each bar is one {by === "month" ? "month" : "pay period"}, split into needs, wants and savings. Tap a bar to see that {by === "month" ? "month" : "pay period"}'s categories below. The dashed line is your average.</Info>
        </p>
      </section>}

      {rows.length > 0 && <section className="panel p-5" aria-labelledby="cats-title">
        <div className="flex items-baseline justify-between gap-2">
          <h2 id="cats-title" className="flex items-center text-[20px] font-bold tracking-tight text-ink">Categories{usual && <Info label="Usually">&ldquo;Usually&rdquo; is your middle month of the last three, so one big month doesn&apos;t skew it. It&apos;s what you tend to spend, not your budget (your budget is what you plan to spend). Mid-month, each row compares with what you&apos;d usually have spent by this day: usual × days so far ÷ days in the month. One-off buys you marked aren&apos;t counted in &ldquo;usually&rdquo;. Noticed compares against the months before a change started, so its number can differ.</Info>}</h2>
          <span className="text-xs text-muted">{picked ? `${periodName(picked)} vs avg` : frac < 0.2 ? "Early in the month: your averages" : frac < 1 ? (usual ? `So far vs usual by the ${ordinal(dayOfMonth)}` : "So far vs your usual pace") : "vs avg"}</span>
        </div>
        <ul className="mt-2 divide-y divide-line">
          {(quietOpen ? rows : rows.filter((r) => r.now > 0 || rows.every((x) => x.now <= 0))).filter((r) => billsOpen || !fixedCat(r.c) || rows.every((x) => fixedCat(x.c))).map((r) => {
            return (
              <li key={r.c}>
                <button type="button" onClick={() => setCat(r.c)} aria-haspopup="dialog" className="flex w-full items-center gap-3 rounded-lg px-1 py-2 text-left transition hover:bg-surface-2/60">
                  <Glyph name={r.c} size="md" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[16px] font-semibold text-ink">{r.c}</span>
                    {u(r.c) ? (
                      <span className="block truncate text-[13px] text-faint">{dayOfMonth < monthLen ? <>usually <Money cents={Math.round((u(r.c)!.usualCents * dayOfMonth) / monthLen)} whole /> by now</> : <>usually <Money cents={u(r.c)!.usualCents} whole />/mo</>}</span>
                    ) : (
                      <span className="block text-[13px] text-faint">{r.avg > 0 ? <>avg <Money cents={r.avg} whole /> a {by === "month" ? "month" : "pay period"}</> : <>Nothing here in recent {by === "month" ? "months" : "pay periods"}</>}</span>
                    )}
                  </span>
                  <span className="shrink-0 text-right text-sm tabular">
                    <Money cents={u(r.c)?.nowCents ?? r.now} whole className="font-semibold text-ink" />
                    {u(r.c) ? <VsUsual short now={u(r.c)!.nowCents} byNow={Math.round((u(r.c)!.usualCents * dayOfMonth) / monthLen)} /> : <VsAvg now={r.now} avg={r.avg} frac={frac} />}
                  </span>
                  <span aria-hidden className="text-faint">›</span>
                </button>
              </li>
            );
          })}
        </ul>
        {/* Bills and fixed costs live in Bills: folded here so the list is your everyday spending, like the card above. */}
        {!billsOpen && rows.some((r) => fixedCat(r.c)) && rows.some((r) => !fixedCat(r.c)) && (
          <button type="button" onClick={() => setBillsOpen(true)} className="mt-2 w-full rounded-xl px-1 py-2 text-left text-sm font-semibold text-muted transition hover:text-ink">
            Bills & fixed: {rows.filter((r) => fixedCat(r.c)).map((r) => r.c).join(", ")} ›
          </button>
        )}
        {!quietOpen && rows.some((r) => r.now <= 0) && rows.some((r) => r.now > 0) && (
          <button type="button" onClick={() => setQuietOpen(true)} className="mt-2 w-full rounded-xl px-1 py-2 text-left text-sm font-semibold text-muted transition hover:text-ink">
            {rows.filter((r) => r.now <= 0).length} more with nothing yet {picked ? "" : "this month"} ›
          </button>
        )}
      </section>}

      {cat && (
        <Modal open onClose={() => setCat(null)} icon={cat} title={cat} action={<CategoryEditButton name={cat} onChanged={() => setCat(null)} />} subtitle={<>Last {range} {by === "month" ? "months" : "pay periods"}</>}>
          <CategoryReport cat={cat} data={data} items={items[cat] ?? []} by={by} periodName={periodName} usualCents={live ? u(cat)?.usualCents : undefined} today={today} />
        </Modal>
      )}
    </div>
  );
}

/** A category's average, counted only from the first period it showed up (earlier ones are before your history). */

/**
 * One category, up close: how it's trending, a bar for each period with the average as a dotted
 * line, and its transactions below. Tap a bar to list just that period.
 */
export const monthPeriodName = (m: SpendingReport[number]) => `${m.label} ${m.month.slice(0, 4)}`;

export function CategoryReport({ cat, data, items, by = "month", periodName = monthPeriodName, usualCents: given, today, children }: { /** The page's today (the same date the row used), so the row and the sheet never disagree by a day. */ today?: string; cat: string; data: SpendingReport; items: CategoryItem[]; by?: "month" | "period"; periodName?: (m: SpendingReport[number]) => string; /** Your usual month for it (the same number as the row that opened this), used instead of a plain average so the two agree. */ usualCents?: number; children?: React.ReactNode }) {
  const shared = useContext(UsualCtx);
  const usualCents = given ?? (by === "month" && shared?.[cat] ? shared[cat] : undefined);
  const hide = useHideAmounts();
  const [pick, setPick] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  // The newest month first; earlier ones wait behind a button so the sheet stays short.
  const [earlier, setEarlier] = useState(false);
  const drillCtx = useTxnDrill();
  const [drill, setDrill] = useState<string | null>(null);
  const h = categoryHistory(data, cat, 1, by);
  const avg = usualCents ?? h.avgCents;
  const avgWord = usualCents != null ? "usually" : "avg";
  const shown = data.slice(data.length - h.bars.length);
  const max = h.maxCents;
  const now = data[data.length - 1]!;
  const nowCents = h.nowCents;
  const unit = by === "month" ? "month" : "pay period";
  const picked = data.find((m) => m.month === pick) ?? null;
  const from = picked?.month ?? shown[0]!.month;
  const to = picked?.end ?? now.end;
  const list = items.filter((i) => i.date >= from && i.date <= to);
  const rows = list;
  // How far into this month or period today is, and what you'd usually have spent by now: the number that ties "this month" to "usually".
  const day = today ?? localToday();
  const frac = now.current ? Math.min(1, (diffDays(now.month, day) + 1) / (diffDays(now.month, now.end) + 1)) : 1;
  const byNow = usualCents != null ? Math.round(usualCents * frac) : null;
  // One rule for amber everywhere: at least $25 past usual by now (as the row's "+$X vs usual").
  const overNow = byNow != null && now.current ? Math.round(nowCents / 100) - Math.round(byNow / 100) >= 25 : avg > 0 && nowCents > avg * 1.1;
  // The one before this: a plain fact, so it can't disagree with what Insights noticed.
  const prevBar = shown[shown.findIndex((m) => m.month === now.month) - 1] ?? null;

  // A level deeper: one name's history, with a way back to the category.
  if (drill) return <MerchantDrill txnId={drill} onBack={() => setDrill(null)} />;
  return (
    <div className="space-y-4">
      <ul className={`grid gap-2 text-center ${prevBar == null ? "grid-cols-2" : "grid-cols-3"}`}>
        <li className="rounded-xl bg-surface-2/60 px-1 py-2">
          <span className="block text-[12px] text-faint">This {unit}</span>
          <span className={`block font-num text-lg leading-tight ${overNow ? "text-warn" : "text-ink"}`}><Money cents={nowCents} whole /></span>
          {/* With your usual month known, the same "vs usual by today" the Insights row shows. */}
          {usualCents != null && now.current
            ? <VsUsual small now={nowCents} byNow={byNow!} showBase={frac < 1} />
            : <VsAvg now={nowCents} avg={avg} small frac={frac} />}
        </li>
        <li className="rounded-xl bg-surface-2/60 px-1 py-2">
          {/* Nothing before this month: new, not "average $0". */}
          <span className="block text-[12px] text-faint">{usualCents != null ? "Usually" : avg > 0 ? "Average" : "History"}</span>
          <span className="block font-num text-lg leading-tight text-display">{usualCents != null || avg > 0 ? <Money cents={avg} whole /> : "New"}</span>
          <span className="block text-[12px] text-faint">{usualCents != null || avg > 0 ? `for a whole ${unit}` : `this ${unit}`}</span>
        </li>
        {prevBar != null && <li className="rounded-xl bg-surface-2/60 px-1 py-2">
          <span className="block text-[12px] text-faint">Last {unit}</span>
          <span className="block font-num text-lg leading-tight text-display"><Money cents={prevBar.categories[cat] ?? 0} whole /></span>
          <span className="block text-[12px] text-faint">{by === "month" ? prevBar.label : formatShort(prevBar.month)}</span>
        </li>}
      </ul>


      {children}
      {/* The usual line's name sits above the chart, so it never covers a bar. */}
      {avg > 0 && <p className="mt-2 flex items-center justify-end gap-1.5 text-[12px] font-medium tabular text-muted"><span aria-hidden className="w-5 border-t border-dotted border-muted/70" />{avgWord} {hide ? "" : shortMoney(avg)}</p>}
      <div className="relative pt-2">
        {avg > 0 && <AvgLine bottom={`calc(1.5rem + ${(avg / max) * 8}rem)`} label={null} />}
        <ol className="grid items-end gap-1.5" style={{ gridTemplateColumns: `repeat(${shown.length}, minmax(0, 1fr))` }} aria-label={`${cat} by ${unit}. Tap a bar to list it.`}>
          {shown.map((m) => {
            const v = m.categories[cat] ?? 0;
            const on = pick === m.month;
            const dim = pick != null && !on;
            // The bar still going is judged against usual by now (the same as the tile above); finished ones against the whole month.
            const hot = m.current && byNow != null ? Math.round(v / 100) - Math.round(byNow / 100) >= 25 : v > avg * 1.1 && avg > 0;
            return (
              <li key={m.month}>
                <button type="button" onClick={() => setPick(on ? null : m.month)} aria-pressed={on} aria-label={`${periodName(m)}: ${hide ? "hidden" : shortMoney(v)}`} className="flex w-full flex-col items-center">
                  <span className="flex h-32 w-full items-end justify-center">
                    <span className={`w-full max-w-[22px] rounded-full transition ${m.current ? "opacity-60" : ""} ${dim ? "opacity-25" : ""}`} style={{ height: `${Math.max(v ? 4 : 0, (v / max) * 100)}%`, background: `linear-gradient(to top, color-mix(in srgb, var(${hot ? "--color-warn" : "--color-brand"}) 50%, transparent), var(${hot ? "--color-warn" : "--color-brand"}))`, boxShadow: on ? "0 0 12px -2px var(--color-brand-fill)" : undefined }} />
                  </span>
                  <span className={`mt-1 h-4 text-[12px] ${on ? "font-bold text-ink" : "text-faint"}`}>{by === "month" ? m.label : `${Number(m.month.slice(5, 7))}/${Number(m.month.slice(8))}`}</span>
                </button>
              </li>
            );
          })}
        </ol>
        {(shown.some((m) => m.current) || shown.some((m) => avg > 0 && (m.categories[cat] ?? 0) > avg * 1.1)) && (
          <p className="mt-1 flex flex-wrap gap-x-3 text-[12px] text-muted">
            {shown.some((m) => m.current) && <span><span className="mr-1 inline-block h-2 w-2 rounded-full bg-muted opacity-50" />Faded bar: {by === "month" ? "this month" : "this period"} so far (not finished)</span>}
            {shown.some((m) => avg > 0 && (m.categories[cat] ?? 0) > avg * 1.1) && <span><span className="mr-1 inline-block h-2 w-2 rounded-full bg-warn" />Over {usualCents != null ? "usual" : "avg"}</span>}
          </p>
        )}
      </div>

      <div>
        {picked &&<div className="mb-1 flex justify-end"><button type="button" onClick={() => setPick(null)} className="text-xs font-semibold text-brand">Show all months</button></div>}
        {list.length === 0 ? (
          <p className="text-sm text-muted">Nothing here.</p>
        ) : (
          <div className="space-y-3">
            {monthsIn(rows).slice(0, earlier || picked ? undefined : 1).map((key) => {
              const these = rows.filter((i) => i.date.startsWith(key));
              const all = list.filter((i) => i.date.startsWith(key));
              return (
                <section key={key}>
                  <div className="sticky top-0 z-10 -mx-1 mb-1 flex items-baseline justify-between bg-surface/95 px-1 py-1.5 backdrop-blur">
                    <span className="text-xs font-bold text-ink">{monthYear(key)}</span>
                    <Money cents={all.reduce((t, i) => t + i.cents, 0)} whole className="text-xs font-semibold text-ink" />
                  </div>
                  <ul className="divide-y divide-line rounded-xl border border-line">
            {these.map((i, k) => {
              const body = (
                <>
                  <span className="min-w-0">
                    <span className="block truncate font-medium text-ink">{i.label}</span>
                    <span className="block text-[12px] text-muted">{formatShort(i.date)} · {i.account}{i.repeating ? " · repeating" : ""}{i.pending ? " · pending" : ""}</span>
                  </span>
                  <span className="flex shrink-0 items-center gap-1.5">
                    <Money cents={-i.cents} sign tone="auto" className="font-semibold" />
                    {i.txnId && drillCtx && <span aria-hidden className="text-faint">›</span>}
                  </span>
                </>
              );
              return (
                <li key={`${i.date}-${k}`}>
                  {i.txnId && drillCtx ? (
                    <button type="button" onClick={() => setDrill(i.txnId!)} className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm transition hover:bg-surface-2/60">{body}</button>
                  ) : (
                    <div className="flex items-center justify-between gap-2 px-3 py-2 text-sm">{body}</div>
                  )}
                </li>
              );
            })}
                  </ul>
                </section>
              );
            })}
            {!earlier && !picked && monthsIn(rows).length > 1 && (
              <button type="button" onClick={() => setEarlier(true)} className="w-full rounded-full border border-line bg-surface-2/60 py-2.5 text-sm font-semibold text-ink">
                Earlier months ({monthsIn(rows).length - 1})
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/** The months a list covers, newest first ("2026-11"). */
function monthsIn(items: CategoryItem[]): string[] {
  return [...new Set(items.map((i) => i.date.slice(0, 7)))].sort((a, b) => (a < b ? 1 : -1));
}
const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const monthYear = (key: string) => `${MONTH_NAMES[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`;

/** This month so far against your usual by this day, in dollars (the top card's numbers): "+$173", "−$40", "on pace". */
function VsUsual({ now, byNow, small, short, showBase }: { now: number; byNow: number; small?: boolean; /** In a list row: "+$72 vs usual", so the name keeps its room. */ short?: boolean; /** Say what "usual so far" is ("than the $319 usual by now"), so the numbers add up on screen. */ showBase?: boolean }) {
  // From the whole dollars shown, so "$528 vs $457" reads "+$71", not "+$72".
  const d = Math.round(now / 100) * 100 - Math.round(byNow / 100) * 100;
  const size = small ? "text-[12px]" : "text-[13px]";
  if (Math.abs(d) < 2_500) return <span className={`block ${size} whitespace-nowrap text-faint`}>{short ? "≈ usual" : "about usual so far"}</span>;
  if (short) return <span className={`block ${size} whitespace-nowrap font-semibold ${d > 0 ? "text-warn" : "text-brand"}`}>{d > 0 ? "+" : "−"}<Money cents={Math.abs(d)} whole /> vs usual</span>;
  // Against your usual by this day (not the budget), so it says "usual".
  return <span className={`block ${size} font-semibold ${d > 0 ? "text-warn" : "text-brand"}`}><Money cents={Math.abs(d)} whole /> {d > 0 ? "more" : "less"} than {showBase ? <>the <Money cents={byNow} whole /> usual by now</> : "usual so far"}</span>;
}

/** How far from average: "+20%" in amber when higher, "−15%" in green when lower, "≈ avg" when close. */
function VsAvg({ now, avg, small, frac = 1 }: { now: number; avg: number; small?: boolean; /** How far into the period (under 1 while it's still going). */ frac?: number }) {
  const size = small ? "text-[12px]" : "text-[12px]";
  const v = vsAverage(now, avg, frac);
  if (!v) return avg <= 0 ? <span className={`block ${size} text-faint`} /> : null;
  return <span className={`block ${size} ${v.tone === "muted" ? (v.text === "new" ? "text-faint" : "text-muted") : `font-semibold ${TONE[v.tone]}`}`}>{v.text}</span>;
}

/** Today's date on this device, as YYYY-MM-DD. */
function localToday() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** 21 → "21st". */
function ordinal(n: number) {
  const t = n % 100;
  return `${n}${t >= 11 && t <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th"}`;
}
