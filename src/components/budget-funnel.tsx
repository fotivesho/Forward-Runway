"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { Money, useHideAmounts } from "./privacy";

/*
 * Budget as a funnel, top down: what's coming in splits into bills, savings, everyday and what's
 * free; tap a part and the next bar fans out beneath it (everyday into families, a family into
 * its categories, a category into what's spent, each plan and what's left). Every bar is 100% of
 * the one above it, so the percentages read straight down.
 */

/** What's inside a part of the month: bills one by one, a category's spending, plans and what's left. */
export type MapChild = { key: string; label: string; cents: number; used: number; sub?: string; kind?: "left" | "spent" };

/** A part of the month as the budget screen hands it over: bills, savings, or one everyday category. */
export type MapBlock = { key: string; label: string; cents: number; used: number; href: string; sub?: string; children?: MapChild[] };

/**
 * Colour families: similar spending shares a hue (food is orange, going out purple...), and each
 * category in a family gets its own shade. Bills are always blue and savings gold.
 */
export const FAMILIES: Array<{ id: string; label: string; slot: number; match: RegExp }> = [
  { id: "food", label: "Food", slot: 2, match: /grocer|restaurant|dining|food|coffee|cafe|lunch|takeout|meal|snack/i },
  { id: "fun", label: "Going out & fun", slot: 7, match: /bar|nightlife|alcohol|drink|entertain|fun|movie|concert|game|hobby|music|stream|event/i },
  { id: "shop", label: "Shopping & you", slot: 5, match: /shop|cloth|apparel|amazon|personal|beauty|hair|care|electronic/i },
  { id: "gifts", label: "Gifts & occasions", slot: 8, match: /gift|celebrat|party|holiday|donat|charit|wedding/i },
  { id: "move", label: "Getting around", slot: 6, match: /transport|car|garage|gas|fuel|park|uber|lyft|ride|transit|auto|toll/i },
  { id: "life", label: "Health, home & travel", slot: 3, match: /./ },
];
export const familyOf = (name: string) => FAMILIES.find((f) => f.match.test(name))!;

/** One step of the funnel. */
type Node = {
  key: string;
  label: string;
  cents: number;
  used: number;
  /** Its hue; the bar shows it solid for what's gone and as a tint for what's still to come. */
  color: string;
  href?: string;
  sub?: string;
  /** free: money with no job (outlined); left: what's still free inside a category; spent: all gone. */
  kind?: "free" | "left" | "spent";
  /** What "used" means for it: paid, done, spent. */
  word?: string;
  children?: Node[];
};

const dollars = (c: number) => `$${Math.round(c / 100).toLocaleString("en-US")}`;
const pct = (part: number, whole: number) => {
  const p = (part / Math.max(whole, 1)) * 100;
  return p > 0 && p < 1 ? "<1%" : `${Math.round(p)}%`;
};
/** A shade of a hue: later siblings step toward the surface so neighbours stay apart. */
/** Siblings alternate darker and lighter steps of the hue, so neighbours never look alike. */
const STEPS = ["", "color-mix(in srgb, BASE 55%, var(--color-surface))", "color-mix(in srgb, BASE 72%, var(--color-ink))", "color-mix(in srgb, BASE 35%, var(--color-surface))", "color-mix(in srgb, BASE 55%, var(--color-ink))", "color-mix(in srgb, BASE 75%, var(--color-surface))"];
const shadeOf = (base: string, n: number) => (n % STEPS.length ? STEPS[n % STEPS.length]!.replace("BASE", base) : base);
const byCents = (a: { cents: number }, b: { cents: number }) => b.cents - a.cents;

function insides(kids: MapChild[] | undefined, base: string, word: string): Node[] | undefined {
  const list = (kids ?? []).filter((c) => c.cents > 0);
  if (!list.length) return undefined;
  let n = 0;
  return list.map((c) => ({
    key: c.key,
    label: c.label,
    cents: c.cents,
    used: c.used,
    sub: c.sub,
    kind: c.kind,
    word,
    color: c.kind === "left" ? "var(--color-brand)" : shadeOf(base, n++),
  }));
}

/** The whole month as a tree: income → parts → families → categories → what's inside them. */
function buildTree(blocks: MapBlock[], free: number, income: number, past: boolean, everydayHref: string): Node {
  const bills = blocks.find((b) => b.key === "bills");
  const save = blocks.find((b) => b.key === "save");
  const cats = blocks.filter((b) => b.key.startsWith("cat:")).sort(byCents);
  const fams = FAMILIES.map((f) => {
    const mine = cats.filter((c) => familyOf(c.label).id === f.id);
    const base = `var(--viz-${f.slot})`;
    return {
      key: `fam:${f.id}`,
      label: f.label,
      cents: mine.reduce((t, c) => t + c.cents, 0),
      used: mine.reduce((t, c) => t + c.used, 0),
      color: base,
      word: "spent",
      sub: mine.map((c) => c.label).join(", "),
      children: mine.map((c, n): Node => ({ key: c.key, label: c.label, cents: c.cents, used: c.used, href: c.href, sub: c.sub, word: "spent", color: shadeOf(base, n), children: insides(c.children, shadeOf(base, n), "spent") })),
    };
  }).filter((f) => f.cents > 0).sort(byCents);
  const parts: Node[] = [
    ...(bills ? [{ key: "bills", label: "Bills", cents: bills.cents, used: bills.used, href: bills.href, sub: bills.sub, word: "paid", color: "var(--viz-1)", children: insides(bills.children, "var(--viz-1)", "paid") }] : []),
    ...(save ? [{ key: "save", label: "Savings & debt", cents: save.cents, used: save.used, href: save.href, sub: save.sub, word: "done", color: "var(--viz-4)", children: insides(save.children, "var(--viz-4)", "done") }] : []),
    ...(fams.length ? [{ key: "everyday", label: "Everyday", cents: fams.reduce((t, f) => t + f.cents, 0), used: fams.reduce((t, f) => t + f.used, 0), href: everydayHref, word: "spent", color: "color-mix(in srgb, var(--color-ink) 58%, var(--color-surface))", sub: fams.map((f) => f.label).join(", "), children: fams }] : []),
    ...(free > 0 ? [{ key: "free", label: past ? "Left over" : "Free", cents: free, used: 0, kind: "free" as const, color: "var(--color-brand)", sub: past ? "never given a job" : "no job yet" }] : []),
  ];
  const planned = parts.reduce((t, p) => t + p.cents, 0);
  return { key: "root", label: planned > income + 50 ? "Planned" : past ? "Came in" : "Coming in", cents: Math.max(income, planned), used: 0, color: "var(--color-brand)", children: parts };
}

/** One bar: the children of a node side by side, each as wide as its share. */
function Bar({ node, selected, onPick, depth }: { node: Node; selected: string | null; onPick: (key: string) => void; depth: number }) {
  const hide = useHideAmounts();
  const kids = node.children ?? [];
  const total = kids.reduce((t, k) => t + k.cents, 0);
  return (
    <div className="flex h-[52px] gap-[3px] sm:h-[60px]" role="group" aria-label={`${node.label}, split`}>
      {kids.map((k) => {
        const share = k.cents / Math.max(total, 1);
        const on = selected === k.key;
        const dim = selected != null && !on;
        const level = k.kind === "spent" ? 1 : Math.min(1, k.used / Math.max(k.cents, 1));
        const over = k.used > k.cents + 50 && k.kind !== "spent";
        const outlined = k.kind === "free" || k.kind === "left";
        const can = !!k.children?.length;
        const detail = `${k.label}: ${dollars(k.cents)}, ${pct(k.cents, total)} of ${node.label.toLowerCase()}${k.kind ? "" : `, ${dollars(k.used)} ${k.word ?? "gone"}`}`;
        return (
          <button
            key={k.key}
            type="button"
            onClick={() => onPick(k.key)}
            title={detail}
            aria-label={detail}
            aria-pressed={on}
            className={`group relative min-w-[6px] overflow-hidden rounded-[10px] text-left transition-[flex-grow,opacity,transform] duration-500 ease-out hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink/70 ${dim ? "opacity-60 hover:opacity-90" : ""} ${on ? "z-10 -translate-y-0.5 shadow-[0_10px_22px_-12px_rgba(0,0,0,0.6)] ring-2 ring-ink/80" : ""} ${outlined ? "border-2 border-dashed" : ""}`}
            style={{
              flex: `${k.cents} 1 0px`,
              backgroundColor: outlined ? "color-mix(in srgb, var(--color-brand) 7%, transparent)" : `color-mix(in srgb, ${k.color} calc(var(--viz-tint) - 4%), var(--color-surface))`,
              borderColor: outlined ? "color-mix(in srgb, var(--color-brand) 65%, transparent)" : undefined,
            }}
          >
            {!outlined && <span aria-hidden className="absolute inset-y-0 left-0 transition-[width] duration-700" style={{ width: `${level * 100}%`, backgroundColor: over ? "var(--color-danger)" : k.color, opacity: 0.9 }} />}
            {share >= 0.07 && (
              <span className={`relative flex h-full flex-col justify-center px-2.5 ${share < 0.14 ? "max-sm:hidden" : ""}`}>
                <span className="truncate text-[12.5px] font-semibold leading-tight text-ink [text-shadow:0_1px_2px_color-mix(in_srgb,var(--color-surface)_60%,transparent)]">{k.label}</span>
                <span className="truncate text-[11.5px] leading-tight text-ink/75 [text-shadow:0_1px_2px_color-mix(in_srgb,var(--color-surface)_60%,transparent)]">{pct(k.cents, total)} · {hide ? "$•••" : dollars(k.cents)}</span>
              </span>
            )}
            {can && share >= 0.04 && <ChevronRight size={14} aria-hidden className={`absolute right-1 top-1/2 -translate-y-1/2 rotate-90 text-ink/60 transition ${on ? "opacity-100" : "opacity-0 group-hover:opacity-100"}`} />}
          </button>
        );
      })}
    </div>
  );
}

/** Every block of a bar by name in one line under it, so even slivers are named; each one taps like its block. */
function Names({ node, selected, onPick }: { node: Node; selected: string | null; onPick: (key: string) => void }) {
  const kids = node.children ?? [];
  const total = kids.reduce((t, k) => t + k.cents, 0);
  return (
    <p className="mt-2 flex flex-wrap gap-x-1 gap-y-1">
      {kids.map((k) => {
        const outlined = k.kind === "free" || k.kind === "left";
        const on = selected === k.key;
        return (
          <button key={k.key} type="button" onClick={() => onPick(k.key)} aria-pressed={on}
            className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[12px] transition ${on ? "bg-ink/10 font-semibold text-ink" : "text-muted hover:bg-ink/5 hover:text-ink"}`}>
            <span className={`h-2 w-2 shrink-0 rounded-full ${outlined ? "border border-dashed border-brand" : ""}`} style={outlined ? undefined : { backgroundColor: k.color }} aria-hidden />
            {k.label} <span className="font-semibold text-ink/80">{pct(k.cents, total)}</span>
          </button>
        );
      })}
    </p>
  );
}

/** Where a picked block sits along its bar (0–100), so the panel below can point up at it. */
function centerOf(node: Node, key: string) {
  const kids = node.children ?? [];
  const total = kids.reduce((t, k) => t + k.cents, 0);
  let before = 0;
  for (const k of kids) {
    if (k.key === key) return ((before + k.cents / 2) / Math.max(total, 1)) * 100;
    before += k.cents;
  }
  return 50;
}

/** The funnel, from a starting node down the picked path, with the deepest level listed under it. */
function Funnel({ root, start, rootOf }: { root: Node; start: string[]; /** The name the top percentages are "of". */ rootOf: string }) {
  const [path, setPath] = useState<string[]>(start);
  // Each row is a node whose children are drawn; the pick on that row leads to the next.
  const rows: Array<{ node: Node; pick: string | null }> = [];
  let node: Node | undefined = root;
  for (let d = 0; node; d++) {
    const pick: string | null = path[d] ?? null;
    rows.push({ node, pick });
    const next: Node | undefined = pick ? node.children?.find((c) => c.key === pick) : undefined;
    node = next?.children?.length ? next : undefined;
  }
  const last = rows[rows.length - 1]!;
  const picked = last.pick ? last.node.children?.find((c) => c.key === last.pick) ?? null : null;
  const pickAt = (depth: number, key: string) => setPath((p) => (p[depth] === key && p.length === depth + 1 ? p.slice(0, depth) : [...p.slice(0, depth), key]));
  const listOf = last.node;
  const listTotal = (listOf.children ?? []).reduce((t, k) => t + k.cents, 0);
  return (
    <div>
      {rows.map(({ node: n, pick }, d) => {
        return (
          <div key={n.key} className={d ? "funnel-row-in relative mt-3 rounded-2xl p-3 sm:p-4" : ""} style={d ? { backgroundColor: `color-mix(in srgb, ${n.color} 12%, transparent)` } : undefined}>
            {d > 0 && (
              <span aria-hidden className="absolute -top-[9px] h-0 w-0 -translate-x-1/2 border-x-[9px] border-b-[9px] border-x-transparent transition-[left] duration-500"
                style={{ left: `clamp(18px, ${centerOf(rows[d - 1]!.node, n.key)}%, calc(100% - 18px))`, borderBottomColor: `color-mix(in srgb, ${n.color} 12%, transparent)` }} />
            )}
            <div className="mb-2 flex items-start gap-2 px-0.5">
              {d > 0 && <span className="mt-[5px] h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ backgroundColor: n.color }} aria-hidden />}
              <span className="min-w-0 flex-1 text-[13px] leading-snug text-muted">
                <span className="text-[14px] font-semibold text-ink">{n.label}</span>{" "}
                <Money cents={n.cents} whole className="font-semibold text-ink" />
                {d > 0 && <span className="whitespace-nowrap"> · {pct(n.cents, root.cents)} of {rootOf}</span>}
                {d > 0 && !n.kind && <span className="whitespace-nowrap"> · <Money cents={n.used} whole /> {n.word ?? "gone"}</span>}
              </span>
              {d > 0 && n.href && <Link href={n.href} className="shrink-0 text-[13px] font-semibold text-brand">Open ›</Link>}
            </div>
            <Bar node={n} selected={pick} depth={d} onPick={(k) => pickAt(d, k)} />
            <Names node={n} selected={pick} onPick={(k) => pickAt(d, k)} />
            <div className="h-1" />
          </div>
        );
      })}
      {picked && !picked.children?.length && (
        <div className="funnel-row-in mb-3 rounded-2xl bg-surface-2/70 px-4 py-3">
          <p className="flex items-baseline justify-between gap-3">
            <span className="flex min-w-0 items-center gap-2"><span className="h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ backgroundColor: picked.color }} aria-hidden /><span className="truncate text-[15px] font-semibold text-ink">{picked.label}</span></span>
            <Money cents={picked.cents} whole className="font-num text-[20px] text-ink" />
          </p>
          <p className="mt-1 text-[13px] text-muted">
            {pct(picked.cents, listTotal)} of {listOf.label.toLowerCase()} · {pct(picked.cents, root.cents)} of {rootOf}
            {picked.kind === "free" ? " · no job yet" : picked.kind === "left" ? " · still free to spend here" : picked.kind === "spent" ? " · already spent" : picked.sub ? ` · ${picked.sub}` : ""}
            {!picked.kind && picked.used > 0 && <> · <Money cents={picked.used} whole /> {picked.word ?? "gone"}</>}
          </p>
          {picked.href && <Link href={picked.href} className="mt-2 inline-block text-[13px] font-semibold text-brand">Open {picked.label} ›</Link>}
        </div>
      )}
      <ul className="mt-1 grid grid-cols-1 gap-x-6 sm:grid-cols-2">
        {(listOf.children ?? []).map((k) => {
          const over = k.used > k.cents + 50 && k.kind !== "spent";
          const outlined = k.kind === "free" || k.kind === "left";
          const level = k.kind === "spent" ? 1 : Math.min(1, k.used / Math.max(k.cents, 1));
          const body = (
            <>
              <span className={`h-3 w-3 shrink-0 rounded-[4px] ${outlined ? "border-2 border-dashed border-brand" : ""}`} style={outlined ? undefined : { backgroundColor: k.color }} aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline justify-between gap-2">
                  <span className="truncate text-[14px] font-semibold text-ink">{k.label}</span>
                  <span className="shrink-0 text-[12.5px] text-muted">
                    <b className="font-semibold text-ink">{pct(k.cents, listTotal)}</b> · <Money cents={k.cents} whole />
                  </span>
                </span>
                <span className="mt-1.5 block h-[5px] overflow-hidden rounded-full" style={{ backgroundColor: `color-mix(in srgb, ${k.color} 20%, transparent)` }} aria-hidden>
                  <span className="block h-full rounded-full" style={{ width: `${outlined ? 0 : level * 100}%`, backgroundColor: over ? "var(--color-danger)" : k.color }} />
                </span>
                <span className={`mt-1 block truncate text-[12px] ${over ? "font-semibold text-danger" : "text-faint"}`}>
                  {k.kind === "free" ? "No job yet" : k.kind === "left" ? "Still free to spend" : k.kind === "spent" ? "Already spent" : over ? `${dollars(k.used - k.cents)} over` : k.word === "paid" || k.word === "done" ? (k.sub ?? (level >= 0.99 ? "Paid" : "")) : <><Money cents={Math.max(0, k.cents - k.used)} whole /> left{k.sub && !k.children ? ` · ${k.sub}` : ""}</>}
                </span>
              </span>
            </>
          );
          return (
            <li key={k.key} className="border-b border-line/50">
              {k.children?.length ? (
                <button type="button" onClick={() => pickAt(rows.length - 1, k.key)} className="press -mx-1 flex w-full items-center gap-3 rounded-lg px-1 py-2.5 text-left">{body}<ChevronRight size={16} className="-mr-1 rotate-90 text-faint/70" aria-hidden /></button>
              ) : k.href ? (
                <Link href={k.href} className="press -mx-1 flex items-center gap-3 rounded-lg px-1 py-2.5">{body}<ChevronRight size={16} className="-mr-1 text-faint/70" aria-hidden /></Link>
              ) : (
                <div className="-mx-1 flex items-center gap-3 px-1 py-2.5">{body}</div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Budget's funnel: the whole month, opened on everyday's biggest family. */
export function BudgetFunnel({ blocks, free, income, past, everydayHref }: { blocks: MapBlock[]; free: number; income: number; past: boolean; everydayHref: string }) {
  const root = useMemo(() => buildTree(blocks, free, income, past, everydayHref), [blocks, free, income, past, everydayHref]);
  const every = root.children?.find((c) => c.key === "everyday");
  const start = every ? ["everyday", every.children?.[0]?.key].filter(Boolean) as string[] : [];
  return (
    <section aria-label="Where this month's money goes" className="mt-6">
      <Funnel root={root} start={start} rootOf={past ? "what came in" : "what's coming in"} />
      <p className="mt-3 px-0.5 text-[11.5px] text-faint">Each bar is everything in the one above it. The solid part is what&apos;s already gone. Tap a block to open what&apos;s inside.</p>
    </section>
  );
}

/** The same funnel, starting at one part (Bills, Savings, Everyday), for the top of its own screen. */
export function PartFunnel({ blocks, part, income }: { blocks: MapBlock[]; part: "bills" | "save" | "everyday"; income: number }) {
  const root = useMemo(() => buildTree(blocks, 0, income, false, ""), [blocks, income]);
  const node = root.children?.find((c) => c.key === part);
  if (!node?.children?.length) return null;
  const top: Node = { ...node, href: undefined };
  const start = part === "everyday" && node.children[0] ? [node.children[0].key] : [];
  return (
    <section aria-label={`${node.label}, split`} className="rounded-[28px] bg-surface p-4 shadow-[0_1px_2px_rgba(20,40,28,0.05)] sm:p-6">
      <Funnel root={top} start={start} rootOf={node.label.toLowerCase()} />
      <p className="mt-2 px-0.5 text-[11.5px] text-faint">{part === "everyday" ? "Tap a family to see its categories, then a category to see what's spent, planned and left." : "Each block is a share of the total; the solid part is what's paid."}</p>
    </section>
  );
}
