"use client";

import { useContext, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { EyeOff, Lightbulb, ThumbsDown, ThumbsUp } from "lucide-react";
import { capCategory, excludeTransaction, planFromInsight, rateInsight, snoozeInsight } from "@/app/app/actions";
import { formatShort } from "@/lib/dates";
import type { Noticed, Quick } from "@/lib/view/noticed";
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
const WASH = { good: "from-brand/15", warn: "from-warn/15", info: "from-info/12" } as const;
const RING = { good: "border-brand/40", warn: "border-warn/45", info: "border-line" } as const;

/**
 * The top of Trends: what we noticed, biggest first. The lead one large, with its evidence right
 * there; the rest a tap away. Each opens with the bars and charges behind it, what to do about it,
 * and whether it was useful.
 */
export function NoticedView({ items, base, smart = false }: { items: Noticed[]; base: string; smart?: boolean }) {
  const [open, setOpen] = useState<Noticed | null>(null);
  // The chart's line is the category's usual month, the same "usually" as the category list.
  const leadUsual = useUsualMonth(items[0]?.category);
  if (!items.length) {
    return (
      <section aria-labelledby="noticed-title" className="space-y-3">
        <h2 id="noticed-title" className="flex items-center gap-1.5 text-base font-bold text-ink"><Lightbulb size={16} className="text-brand" aria-hidden /> Noticed</h2>
        <div className="rounded-2xl border border-dashed border-line px-5 py-7 text-center">
          <Lightbulb size={26} className="mx-auto mb-3 text-brand" aria-hidden />
          <p className="text-base font-semibold text-ink">Insights show up here</p>
          <p className="mx-auto mt-1.5 max-w-xs text-sm text-muted">Nothing stands out right now. With a few weeks of spending, we point out habits that changed, what&apos;s run high for months and what you&apos;re doing well.</p>
        </div>
        <div className="panel p-4 opacity-55" aria-hidden>
          <p className="text-[11px] font-semibold uppercase tracking-wide text-faint">Example</p>
          <p className="text-sm font-semibold text-ink">Transport down last month</p>
          <p className="font-num text-2xl text-brand">−$62</p>
        </div>
      </section>
    );
  }
  const [lead, ...rest] = items;
  return (
    <section aria-labelledby="noticed-title" className="space-y-3">
      <h2 id="noticed-title" className="flex items-center gap-1.5 text-base font-bold text-ink">
        <Lightbulb size={16} className="text-brand" aria-hidden /> Noticed
        <Info label="Noticed">What stands out in your money right now, ranked by the dollars at stake. Tap one for the months and charges behind it and what you can do. Tell us if it was useful: the kinds you find useful come first next time.</Info>
      </h2>

      <article className="panel overflow-hidden">
        <button type="button" onClick={() => setOpen(lead!)} className={`block w-full bg-gradient-to-br ${WASH[lead!.tone]} to-transparent p-5 text-left`}>
          <div className="flex items-start gap-3">
            <Glyph name={lead!.icon} size="md" />
            <div className="min-w-0 flex-1">
              <p className="font-serif text-xl font-bold leading-snug text-ink">{lead!.title}</p>
              <p className={`mt-1 whitespace-nowrap text-4xl font-bold leading-none tracking-tight tabular ${STAT[lead!.tone]}`}>{lead!.stat}</p>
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
      </article>

      {rest.length > 0 && (
        <ul className="list-group">
          {rest.map((n) => (
            <li key={n.id}>
              <button type="button" onClick={() => setOpen(n)} className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition hover:bg-surface-2/60">
                <Glyph name={n.icon} size="sm" />
                <span className="min-w-0 flex-1 text-sm font-semibold leading-snug text-ink">{n.title}</span>
                <span className={`shrink-0 text-base font-semibold tabular ${STAT[n.tone]}`}>{n.stat}</span>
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
    <Modal open onClose={onClose} icon={n.icon} title={n.title} subtitle={<span className={`text-base font-semibold tabular ${STAT[n.tone]}`}>{n.stat}</span>}>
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
                        <span className="block text-[11px] text-muted">{formatShort(t.date)} · {drill!.accountName(t.accountId)}</span>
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
    <Link href={base + "/spend/trends"} className={`press flex items-center gap-3 rounded-[20px] p-3 ${lead.tone === "warn" ? "bg-warn/10" : lead.tone === "good" ? "bg-brand/10" : "bg-surface"}`}>
      <Glyph name={lead.icon} size="sm" />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-faint"><Lightbulb size={11} aria-hidden /> Noticed{items.length > 1 ? ` · ${items.length - 1} more` : ""}</span>
        <span className="block text-sm font-semibold leading-snug text-ink">{lead.title}</span>
      </span>
      <span className={`shrink-0 text-lg font-bold tabular ${STAT[lead.tone]}`}>{lead.stat}</span>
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
