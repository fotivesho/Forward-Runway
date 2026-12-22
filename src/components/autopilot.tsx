import Link from "next/link";
import { ArrowLeftRight, Banknote, ChevronLeft, ChevronRight, House, PiggyBank, Search, Tv, X, Zap, type LucideIcon } from "lucide-react";
import { Money } from "@/components/privacy";
import { styleFor } from "@/components/icon";
import type { Autopilot, AutoGroupKey } from "@/lib/view/autopilot";

/** One colour per group, the same in the hero bar, the flow and the rows. */
export const GROUP_COLOR: Record<AutoGroupKey | "yours" | "in", string> = {
  home: "var(--color-grp-home)",
  bills: "var(--color-grp-bills)",
  subs: "var(--color-grp-subs)",
  save: "var(--color-grp-save)",
  yours: "var(--color-pine-300)",
  in: "var(--color-pine-600)",
};
// Still to come: the group colour in 45° stripes, so it reads as "not yet" at a glance, in light and dark.
const stripes = (c: string) => `repeating-linear-gradient(45deg, ${c} 0 2px, color-mix(in srgb, ${c} 30%, transparent) 2px 5px)`;
/** Two letters: the first two words' initials ("YouTube TV" is YT), or a one-word name's first two ("Rent" is Re). */
const short = (n: string) => {
  const w = n.split(/[^A-Za-z0-9]+/).filter((x) => x && !/^(the|and|of|inc|llc)$/i.test(x));
  if (w.length === 0) return "•";
  return w.length > 1 ? (w[0]![0]! + w[1]![0]!).toUpperCase() : w[0]!.slice(0, 1).toUpperCase() + w[0]!.slice(1, 2).toLowerCase();
};

/** Each group's symbol, so the list reads at a glance (letters only for an item of your own). */
const GROUP_ICON: Record<string, LucideIcon> = { "Money in": Banknote, Home: House, Housing: House, Bills: Zap, Subscriptions: Tv, "Savings & debt": PiggyBank, Moves: ArrowLeftRight, "Moves between accounts": ArrowLeftRight };

/** A rounded square with a group's symbol, or an item's letters. */
export function Monogram({ name, color, size = 38 }: { name: string; color: string; size?: number }) {
  const light = color === GROUP_COLOR.bills || color === GROUP_COLOR.yours;
  // A group, or a category with its own symbol (Utilities, Insurance…); letters only for an item of your own.
  const Icon = GROUP_ICON[name] ?? styleFor(name)?.[0];
  return (
    <span aria-hidden className="flex shrink-0 items-center justify-center rounded-lg font-extrabold" style={{ width: size, height: size, background: color, color: light ? "#5a2f14" : "#fff", fontSize: size * 0.37 }}>
      {Icon ? <Icon size={Math.round(size * 0.5)} strokeWidth={2.2} /> : short(name)}
    </span>
  );
}

/** The hero: your pay as one bar, split into each group (solid = paid, stripes = still to come) and what's yours. */
export function AutoHero({ a, monthName, mode, budgetsCents, budgetHref }: { a: Autopilot; monthName: string; mode: "now" | "past" | "plan"; /** Everyday budgets for the month, to set beside what's left after bills. */ budgetsCents?: number; budgetHref?: string }) {
  const yours = Math.max(0, a.yoursCents);
  const total = Math.max(1, a.outCents + yours);
  const still = a.outCents - a.doneCents;
  return (
    <section className="hero-soft p-4 sm:p-5" aria-label="Bills this month">
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-[13px] text-muted">{monthName} pay <Money cents={a.payCents} whole className="font-bold text-ink" /></p>
      </div>
      <p className="mt-0.5 font-display text-[40px] leading-tight">
        <Money cents={a.outCents} whole /> <span className="font-sans text-[15px] text-ink">{mode === "past" ? "went out automatically" : "goes out automatically"}</span>
      </p>
      <div role="img" aria-label={`${a.groups.map((g) => `${g.name} ${Math.round(g.cents / 100)} dollars`).join(", ")}, yours ${Math.round(yours / 100)} dollars. Solid is paid, striped is still to come.`} className="mt-3 flex h-[34px] gap-[2px] overflow-hidden rounded-lg">
        {a.groups.map((g) => (
          <span key={g.key} className="flex min-w-[6px]" style={{ flex: g.cents / total }}>
            <span style={{ width: `${g.cents ? (g.doneCents / g.cents) * 100 : 0}%`, background: GROUP_COLOR[g.key] }} />
            <span className="flex-1" style={{ background: stripes(GROUP_COLOR[g.key]) }} />
          </span>
        ))}
        {yours > 0 && <span style={{ flex: yours / total, background: GROUP_COLOR.yours }} />}
      </div>
      {mode === "now" && (
        <p className="mt-1.5 flex flex-wrap gap-x-3.5 text-[13px] text-muted">
          <span><Swatch c="var(--color-muted)" /> Paid <Money cents={a.doneCents} whole className="font-bold text-ink" /></span>
          <span><Swatch c="var(--color-muted)" striped /> Still to come <Money cents={still} whole className="font-bold text-ink" /></span>
        </p>
      )}
      <div className="mt-3 grid gap-1.5">
        {a.groups.map((g) => (
          <div key={g.key} className="flex items-center gap-2 text-[13px]">
            <Swatch c={GROUP_COLOR[g.key]} />
            <span className="flex-1 text-ink">{g.name}</span>
            {mode !== "past" && g.cents > g.doneCents && <span className="text-[13px] text-muted"><Money cents={g.cents - g.doneCents} whole /> to come</span>}
            <Money cents={g.cents} whole className="w-[64px] text-right font-bold" />
          </div>
        ))}
        <div className="flex items-center gap-2 border-t border-line pt-2 text-[15px] font-bold text-brand">
          <Swatch c={GROUP_COLOR.yours} />
          <span className="flex-1">{a.yoursCents < 0 ? "Short this month" : "After bills & savings"}</span>
          <Money cents={a.yoursCents} whole />
        </div>
        {/* Beside it, the budgets that have to fit in it: the same gap Budget calls "over your pay". */}
        {budgetsCents != null && budgetsCents > 0 && Math.abs(budgetsCents - a.yoursCents) >= 500 && (
          <p className="flex items-center gap-2 text-[13px] text-muted">
            <span className="flex-1">
              Everyday with plans <Money cents={budgetsCents} whole className="font-bold text-ink" />
              {budgetsCents > a.yoursCents
                ? <> · <span className="font-semibold text-warn"><Money cents={(Math.round(budgetsCents / 100) - Math.round(a.yoursCents / 100)) * 100} whole /> more than this</span></>
                : <> · <span className="whitespace-nowrap"><Money cents={(Math.round(a.yoursCents / 100) - Math.round(budgetsCents / 100)) * 100} whole /> not planned</span></>}
            </span>
            {budgetHref && <Link href={budgetHref} className="press inline-flex items-center font-bold text-brand">Budget <ChevronRight size={14} aria-hidden /></Link>}
          </p>
        )}
      </div>
    </section>
  );
}

function Swatch({ c, striped }: { c: string; striped?: boolean }) {
  return <span aria-hidden className="inline-block size-2.5 shrink-0 rounded-sm align-[-1px]" style={{ background: striped ? stripes(c) : c }} />;
}

/** "Needs a look": price rises, bills set up twice and ones that may have stopped. */
export function LookRow({ count, href, words }: { count: number; href: string; words: string }) {
  if (count === 0) return null;
  return (
    <Link href={href} className="press flex items-center gap-3 rounded-2xl border border-[#e7b07f] bg-[#fbeedd] px-3.5 py-2.5 text-ink dark:border-[#7a5236] dark:bg-[#2e2418]">
      <span className="flex size-[30px] shrink-0 items-center justify-center rounded-full bg-out font-extrabold text-white dark:text-[#1d1208]">{count}</span>
      <span className="min-w-0 flex-1 truncate text-[15px]"><b>Needs a look</b> <span className="text-muted">· {words}</span></span>
      <ChevronRight size={20} className="text-faint" aria-hidden />
    </Link>
  );
}

/** One group: its letters, count and next date, a bar for its size, the monthly total. */
export function GroupRow({ href, name, color, sub, cents, share }: { href: string; name: string; color: string; sub: string; cents: number; share: number }) {
  return (
    <Link href={href} className="press flex items-center gap-3 border-b border-line py-2.5 last:border-0">
      <Monogram name={name} color={color} />
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-bold text-ink">{name}</span>
        <span className="block truncate text-[13px] text-muted">{sub}</span>
        <span aria-hidden className="mt-1.5 block h-1 rounded-full" style={{ width: `${Math.max(3, Math.min(100, share * 100))}%`, background: color }} />
      </span>
      <span className="text-right">
        <Money cents={cents} whole className="block text-[15px] font-bold text-ink" />
        <span className="block text-[13px] text-muted">this month</span>
      </span>
      <ChevronRight size={20} className="text-faint" aria-hidden />
    </Link>
  );
}

export function ListHead({ title, searchHref }: { title: string; searchHref?: string }) {
  return (
    <div className="flex items-center justify-between">
      <h2 className="text-[17px] font-bold text-ink">{title}</h2>
      {searchHref && (
        <Link href={searchHref} aria-label="Search" className="press flex size-9 items-center justify-center rounded-full border border-line bg-surface text-muted">
          <Search size={16} aria-hidden />
        </Link>
      )}
    </div>
  );
}

/** A screen inside Autopilot: back, a serif title and a line of totals. */
export function AutoHeader({ back, backLabel = "Bills", title, line }: { back: string; backLabel?: string; title: string; line?: React.ReactNode }) {
  return (
    <header className="pt-1">
      <Link href={back} className="-ml-1 inline-flex items-center text-[15px] font-semibold text-brand">
        <ChevronLeft size={20} aria-hidden /> {backLabel}
      </Link>
      <h1 className="mt-1 font-display text-[34px] leading-tight text-display">{title}</h1>
      {line && <p className="mt-1 text-[15px] text-muted">{line}</p>}
    </header>
  );
}

/** Each item's share of a group, as one segmented bar. */
export function ShareBar({ items, color }: { items: Array<{ key: string; label: string; cents: number }>; color: string }) {
  const total = Math.max(1, items.reduce((t, i) => t + i.cents, 0));
  return (
    <div role="img" aria-label={items.map((i) => `${i.label} ${Math.round((i.cents / total) * 100)}%`).join(", ")} className="flex h-[26px] gap-[2px] overflow-hidden rounded-lg">
      {items.map((i, n) => (
        <span key={i.key} className="min-w-[3px]" style={{ flex: i.cents / total, background: color, opacity: Math.max(0.28, 1 - n * 0.09) }} />
      ))}
    </div>
  );
}

export function SortChips({ items }: { items: Array<{ href: string; label: string; on: boolean }> }) {
  return (
    <nav aria-label="Sort" className="no-scrollbar -mx-1 flex gap-1.5 overflow-x-auto px-1">
      {items.map((c) => (
        <Link key={c.label} href={c.href} aria-current={c.on ? "true" : undefined} className={`whitespace-nowrap rounded-full border px-3 py-1.5 text-[13px] font-semibold ${c.on ? "border-ink bg-ink text-bg" : "border-line bg-surface text-muted"}`}>
          {c.label}
        </Link>
      ))}
    </nav>
  );
}

export function CloseLink({ href }: { href: string }) {
  return (
    <Link href={href} aria-label="Close" className="press flex size-9 items-center justify-center rounded-full bg-flow-panel text-flow-ink">
      <X size={16} aria-hidden />
    </Link>
  );
}
