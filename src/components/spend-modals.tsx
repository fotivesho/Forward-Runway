"use client";

import { useState } from "react";
import { deleteRule, setOverride, setPayFloor, setRuleAmount, toggleRule } from "@/app/app/actions";
import { useRouter } from "next/navigation";
import { AmountBox } from "./amount-box";
import { DraftButton } from "./smart-help";
import { useSmart } from "./smart-ctx";
import { formatShort, type ISODate } from "@/lib/dates";
import { describeSchedule, type Account, type Occurrence, type RecurringRule } from "@/lib/engine";
import { RuleForm, TransactionForm, TransferForm } from "./entity-forms";
import { QuickAction } from "./form";
import { Modal } from "./modal";
import { Money } from "./privacy";
import { Glyph } from "@/components/icon";
import { Badge } from "./ui";
import { Pencil } from "lucide-react";
import { HistoryChart } from "./history-chart";
import type { HistoryView } from "@/lib/view/history";
import { cleanName } from "@/lib/view/recurring";
import { OccurrenceControls } from "./occurrence-controls";
import { Monogram } from "./autopilot";

const KIND_ICON: Partial<Record<RecurringRule["kind"], string>> = { income: "💰", loan_payment: "🏦", card_payment: "💳", savings_transfer: "🐷", transfer: "↔️", subscription: "🔁" };
export const ruleIcon = (r: RecurringRule) => KIND_ICON[r.kind] ?? r.category ?? "bill";

export interface RuleTile {
  rule: RecurringRule;
  occurrences: Occurrence[];
  next: ISODate | null;
  onCard: boolean;
  from: string;
  to: string | null;
  /** Its account is archived, so it isn't in the forecast. */
  orphaned?: boolean;
  /** Its last few dates and the next few, for the chart. */
  history?: HistoryView;
  /** This month: what it comes to (paid, or as scheduled, with any one-off change) and whether it's all paid. */
  month?: { cents: number; paid: boolean; due: ISODate | null; changed: boolean; count?: number };
  /** Autopilot rows: the group's colour, and a flag worth seeing ("up $15", "may have stopped"). */
  color?: string;
  badge?: { text: string; tone: "warn" | "ok" };
  /** Income: "My pay varies" (the amount it's planned at, if set) and the lowest recent paycheck to suggest. */
  payVaries?: { floor: number | null; suggest: { cents: number; count: number } | null };
}

/** Repeating items as tiles; tapping one opens it in a pop-up to edit, skip a date, pause or delete. */
export function RecurringTiles({ tiles, accounts, today, layout = "tiles", edit }: { tiles: RuleTile[]; accounts: Account[]; today: ISODate; layout?: "tiles" | "rows" | "auto"; /** Budget: the amount is changed in place, for this month or from it on. */ edit?: { month: string; name: string } }) {
  const [openId, setOpenIdRaw] = useState<string | null>(null);
  const [editing, setEditingRaw] = useState(false);
  const [from, setFrom] = useState<ISODate | null>(null);
  const setEditing = (v: boolean | ((e: boolean) => boolean)) => { setEditingRaw(v); setFrom(null); };
  const setOpenId = (id: string | null) => { setOpenIdRaw(id); setEditing(false); };
  const editFrom = (d: ISODate) => { setEditingRaw(true); setFrom(d); };
  const open = tiles.find((t) => t.rule.id === openId) ?? null;
  return (
    <>
      {layout === "auto" ? (
        <ul>
          {tiles.map(({ rule: r, next, month, from, color, badge }) => {
            const cents = month && month.cents > 0 ? month.cents : r.amountCents;
            const when = r.active === false ? "Paused" : month?.paid ? (r.kind === "income" ? "In" : "Paid") : month?.due ? `next ${formatShort(month.due)}` : next ? `next ${formatShort(next)}` : describeSchedule(r.schedule);
            return (
              <li key={r.id} className="border-b border-line last:border-0">
                <button type="button" onClick={() => setOpenId(r.id)} className={`press flex w-full items-center gap-3 py-2.5 text-left ${r.active === false ? "opacity-60" : ""}`}>
                  <Monogram name={r.name} color={color ?? "#2e7346"} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[15px] font-bold text-ink">{r.name}</span>
                    <span className="block truncate text-[13px] text-muted">{from} · {when}</span>
                  </span>
                  <span className="shrink-0 text-right">
                    <Money cents={cents} whole={cents % 100 === 0} className="block text-[15px] font-bold text-ink" />
                    {/* More than once this month: the month's total above, each one here, so it matches the item's own sheet. */}
                    {r.amountCents > 0 && cents > r.amountCents && cents % r.amountCents === 0 && <span className="block text-[11px] text-muted"><Money cents={r.amountCents} whole={r.amountCents % 100 === 0} /> × {cents / r.amountCents}</span>}
                    {badge && <span className={`mt-0.5 inline-block rounded-md px-1.5 py-px text-[11px] font-bold ${badge.tone === "warn" ? "bg-[#fbeedd] text-warn dark:bg-[#2e2418]" : "bg-surface-3 text-brand"}`}>{badge.text}</span>}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : layout === "rows" ? (
        <ul className={edit ? "" : "divide-y divide-line"}>
          {tiles.map(({ rule: r, next, onCard, orphaned, month }) => {
            const isIncome = r.kind === "income";
            const notThisMonth = !!month && month.cents === 0;
            const cents = notThisMonth ? r.amountCents : month?.cents ?? r.amountCents;
            return (
              <li key={r.id} className={`flex items-center gap-2 ${edit ? "px-4" : ""}`}>
                <button type="button" onClick={() => setOpenId(r.id)} className={`flex min-w-0 flex-1 items-center gap-3 text-left transition ${edit ? "py-3" : "py-2.5 hover:bg-surface-2/40"} ${r.active === false ? "opacity-60" : ""}`}>
                  <Glyph name={ruleIcon(r)} size="md" />
                  <span className="min-w-0 flex-1">
                    <span className={`block truncate font-semibold text-ink ${edit ? "text-[16px]" : "text-sm"}`}>{r.name}</span>
                    {edit ? (
                      <span className="block truncate text-[13px] text-faint">
                        {r.active === false ? "Paused" : notThisMonth ? `Next ${next ? formatShort(next) : "—"}` : month?.paid ? <span className="text-brand">✓ {isIncome ? "In" : "Paid"}</span> : month?.due ? `${isIncome ? "Expected" : "Due"} ${formatShort(month.due)}` : next ? `Next ${formatShort(next)}` : describeSchedule(r.schedule)}
                        {!isIncome && (month?.count ?? 0) > 1 && <> · {month!.count}×</>}
                        {month?.changed && <span className="text-warn"> · changed</span>}
                      </span>
                    ) : (
                    <span className="block truncate text-xs text-faint">
                      {r.active === false ? "Paused" : notThisMonth ? `Not this month · next ${next ? formatShort(next) : "—"}` : month?.paid ? <span className="text-brand">✓ {isIncome ? "In" : "Paid"} this month</span> : month?.due ? `${isIncome ? "Expected" : "Due"} ${formatShort(month.due)}` : next ? `Next ${formatShort(next)}` : describeSchedule(r.schedule)}
                      {month?.changed && <span className="text-warn"> · changed this month</span>}
                      {edit && !isIncome && (month?.count ?? 0) > 1 && <> · {month!.count} × this</>}
                      {r.isEstimate && " · estimate"}
                      {onCard && " · on card"}
                    </span>
                    )}
                    {orphaned && <span className="block text-[11px] font-semibold text-warn">Its account is archived, so it isn&apos;t counted. Tap to choose another.</span>}
                  </span>
                  {edit && isIncome && <Money cents={cents} whole={cents % 100 === 0} className="shrink-0 text-[16px] font-semibold tabular text-ink" />}
                  {!edit && <Money cents={isIncome ? cents : -cents} sign tone={notThisMonth ? undefined : "auto"} whole={cents % 100 === 0} className={`shrink-0 text-sm font-semibold ${notThisMonth ? "text-faint" : ""}`} />}
                </button>
                {edit && !isIncome && (
                  <AmountBox
                    editKey={`rule:${r.id}`}
                    label={r.name}
                    month={edit.name}
                    cents={notThisMonth ? r.amountCents : Math.round(cents / Math.max(1, month?.count ?? 1))}
                    onSave={(c, scope) => setRuleAmount(r.id, edit.month, c, scope)}
                  />
                )}
              </li>
            );
          })}
        </ul>
      ) : (
      <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
        {tiles.map(({ rule: r, next, onCard, orphaned }) => {
          const isIncome = r.kind === "income";
          return (
            <li key={r.id}>
              <button
                type="button"
                onClick={() => setOpenId(r.id)}
                className={`flex h-full w-full flex-col gap-0.5 rounded-xl border p-3 text-left transition hover:-translate-y-0.5 hover:shadow-md ${isIncome ? "border-brand/40 bg-brand/[0.06]" : "border-line bg-surface-2/50"} ${r.active === false ? "opacity-60" : ""}`}
              >
                <span className="flex items-center justify-between gap-1">
                  <Glyph name={ruleIcon(r)} size="md" />
                  <span className="text-[11px] text-faint">{r.active === false ? "Paused" : next ? `Next ${formatShort(next)}` : ""}</span>
                </span>
                <span className="truncate text-sm font-medium text-ink">{r.name}</span>
                <Money cents={isIncome ? r.amountCents : -r.amountCents} sign tone="auto" className="text-lg font-bold" />
                <span className="truncate text-[11px] text-muted">{describeSchedule(r.schedule)}</span>
                {orphaned && <span className="mt-0.5 text-[11px] font-semibold text-warn"><Glyph name="⚠" size="xs" /> Its account is archived, so it isn't counted. Tap to choose another.</span>}
                {(r.isEstimate || onCard) && (
                  <span className="mt-0.5 flex flex-wrap gap-1">
                    {r.isEstimate && <Badge tone="warn">Estimate</Badge>}
                    {onCard && <Badge title="Charged to a card; paid with the statement">On card</Badge>}
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ul>
      )}
      {open && (
        <Modal
          open
          onClose={() => setOpenId(null)}
          icon={ruleIcon(open.rule)}
          tone={open.rule.kind === "income" ? "in" : "out"}
          action={
            <button type="button" onClick={() => setEditing((e) => !e)} aria-pressed={editing} className="flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-surface-3/70 px-3 text-xs font-semibold text-ink transition hover:bg-surface-3">
              {editing ? "Done" : <><Pencil size={13} strokeWidth={2.4} aria-hidden /> Edit</>}
            </button>
          }
          title={open.rule.name}
          subtitle={
            <>
              {describeSchedule(open.rule.schedule)}
              <span className="block text-xs">
                {open.rule.kind === "income" ? "Into" : "From"} {open.from}
                {open.to && ` → ${open.to}`}
                {open.rule.category && ` · ${open.rule.category}`}
              </span>
            </>
          }
        >
          {editing ? (
            <div className="space-y-4">
              {from && <p className="rounded-xl bg-surface-2/70 px-3 py-2 text-xs text-muted">Changes apply from <b className="text-ink">{formatShort(from)}</b> on. Earlier ones stay as they were.</p>}
              <RuleForm key={from ?? "all"} rule={open.rule} startFrom={from ?? undefined} accounts={accounts} today={today} onDone={() => setEditing(false)} />
              <div className="flex items-center justify-between gap-2 border-t border-line pt-3">
                <QuickAction action={toggleRule} fields={{ id: open.rule.id, active: open.rule.active === false ? "true" : "false" }} variant="ghost">
                  {open.rule.active === false ? "Resume" : "Pause"}
                </QuickAction>
                <QuickAction action={deleteRule} fields={{ id: open.rule.id }} variant="ghost" confirm={`Delete “${open.rule.name}” and all its date changes?`}>
                  <span className="text-danger">Delete</span>
                </QuickAction>
              </div>
            </div>
          ) : (
            <>
              <RuleView tile={open} onEditFrom={editFrom} />
            </>
          )}
        </Modal>
      )}
    </>
  );
}

/**
 * "My pay varies": plan this paycheck at a lower amount you choose (your lowest recent one is suggested), so the
 * forecast, today's limit and "Can I afford it?" hold even in a short month. Same as the app's paycheck screen.
 */
/** A repeating item's view: "My pay varies" (for a paycheck) and the chart, which follows the switch right away. */
function RuleView({ tile, onEditFrom }: { tile: RuleTile; onEditFrom: (d: ISODate) => void }) {
  const [floor, setFloor] = useState<number | null>(tile.payVaries?.floor ?? null);
  return (
    <>
      {tile.payVaries && <PayVaries rule={tile.rule} pv={tile.payVaries} onChange={setFloor} />}
      <RuleBody tile={tile} onEditFrom={onEditFrom} floor={floor} />
    </>
  );
}

function PayVaries({ rule, pv, onChange }: { rule: RecurringRule; pv: NonNullable<RuleTile["payVaries"]>; onChange?: (cents: number | null) => void }) {
  const router = useRouter();
  const demo = typeof window !== "undefined" && window.location.pathname.startsWith("/demo");
  const [floor, setFloor] = useState<number | null>(pv.floor);
  const [draft, setDraft] = useState(String(Math.round((pv.floor ?? pv.suggest?.cents ?? Math.round(rule.amountCents * 0.8)) / 100)));
  const [note, setNote] = useState<string | null>(null);
  const save = async (cents: number | null) => {
    setFloor(cents);
    onChange?.(cents);
    if (demo) return setNote("Demo: not saved.");
    const r = await setPayFloor(rule.id, cents);
    setNote(r.ok ? null : "Couldn't save that. Try again.");
    router.refresh();
  };
  const cents = Math.round(Number(draft.replace(/[^0-9.]/g, "")) * 100);
  return (
    <section aria-label="My pay varies" className="mb-4 rounded-2xl bg-surface-2/60 p-3.5">
      <div className="flex items-center justify-between gap-3">
        <p className="min-w-0 text-sm">
          <span className="block font-semibold text-ink">My pay varies</span>
          <span className="block text-[12.5px] text-muted">
            {floor != null ? <>Planned at <Money cents={floor} whole /> a check (usually <Money cents={rule.amountCents} whole />). Your forecast, today&apos;s limit and &ldquo;Can I afford it?&rdquo; use the lower amount.</> : pv.suggest ? <>Your lowest of the last {pv.suggest.count} checks was <Money cents={pv.suggest.cents} whole />. Plan on that so a short month never surprises you.</> : <>Plan on a lower amount so a short month never surprises you.</>}
          </span>
        </p>
        <button type="button" role="switch" aria-checked={floor != null} aria-label="My pay varies" onClick={() => save(floor != null ? null : cents > 0 ? cents : pv.suggest?.cents ?? Math.round(rule.amountCents * 0.8))}
          className={`relative h-7 w-12 shrink-0 rounded-full transition ${floor != null ? "bg-brand" : "bg-surface-3"}`}>
          <span className={`absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition-all ${floor != null ? "left-[22px]" : "left-0.5"}`} />
        </button>
      </div>
      {floor != null && (
        <form onSubmit={(e) => { e.preventDefault(); if (cents > 0) save(cents); }} className="mt-2.5 flex items-center gap-2">
          <label className="text-[13px] text-muted" htmlFor="pay-floor">Plan on</label>
          <input id="pay-floor" value={draft} onChange={(e) => setDraft(e.target.value)} inputMode="decimal" className="input w-28 !min-h-9 tap py-1.5 text-right" aria-label="Plan on this much per check" />
          <button type="submit" className="press rounded-full bg-brand px-3.5 py-1.5 text-[13px] font-semibold text-brand-ink">Save</button>
        </form>
      )}
      {note && <p className="mt-1.5 text-[12px] text-brand" aria-live="polite">{note}</p>}
    </section>
  );
}

/** Inside a repeating item: the chart (past solid, ahead dashed), the picked date's actions, details folded away. */
/** A repeating item: the chart (the selected amount is the one big number), then every time, newest first. */
function RuleBody({ tile, onEditFrom, floor: shown }: { tile: RuleTile; onEditFrom: (d: ISODate) => void; /** "My pay varies" as just switched (before it's saved). */ floor?: number | null }) {
  const smart = useSmart();
  const { rule, history } = tile;
  // "My pay varies": coming paychecks are planned at the lower amount, so show them that way.
  const floor = shown !== undefined ? shown : (tile.payVaries?.floor ?? null);
  const bars = (history?.bars ?? []).map((b) => (floor != null && b.kind === "ahead" && b.cents === rule.amountCents ? { ...b, cents: floor } : b));
  const income = rule.kind === "income";
  const [sel, setSel] = useState<string | null>(bars.find((b) => b.kind === "ahead")?.key ?? bars[bars.length - 1]?.key ?? null);
  const picked = bars.find((b) => b.key === sel);
  const ahead = bars.filter((b) => b.kind === "ahead");
  const past = [...(history?.items ?? [])].reverse();
  const signed = (c: number) => (income ? c : -c);
  const nextDate = (b: (typeof bars)[number]) => b.occurrence?.date ?? b.key.slice(2);
  return (
    <div className="space-y-4">
      {bars.length > 0 && <HistoryChart bars={bars} tone={income ? "in" : "out"} selected={sel} onSelect={setSel} />}
      {/* Past ones are what happened; a coming one can be changed from that date on. */}
      {picked?.kind === "ahead" && (
        <div className="fade-up space-y-2 rounded-2xl border border-line bg-surface-2/40 p-3">
          {picked.occurrence && (
            <>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[15px] font-semibold text-ink">{formatShort(nextDate(picked))}</span>
                <AmountBox
                  label={rule.name}
                  month={formatShort(nextDate(picked))}
                  cents={picked.cents}
                  onSave={(c, scope) => {
                    const o = picked.occurrence!;
                    if (scope === "on") return setRuleAmount(rule.id, o.date.slice(0, 7), c, "on");
                    const f = new FormData();
                    f.set("ruleId", rule.id);
                    f.set("originalDate", o.originalDate);
                    f.set("action", "modify");
                    f.set("newDate", o.date);
                    f.set("amount", (c / 100).toFixed(2));
                    return setOverride({ ok: false }, f).then((r) => ({ ok: !!r?.ok }));
                  }}
                />
              </div>
              <p className="text-xs font-semibold text-faint">{formatShort(nextDate(picked))} only</p>
              <OccurrenceControls ruleId={rule.id} originalDate={picked.occurrence.originalDate} date={picked.occurrence.date} amountCents={picked.occurrence.amountCents} overridden={picked.occurrence.overridden} income={income} />
            </>
          )}
          <button type="button" onClick={() => onEditFrom(nextDate(picked))} className="flex w-full items-center justify-between rounded-full border border-line bg-surface px-4 py-2 text-sm text-muted transition hover:border-brand/60">
            <span>Change from <b className="text-ink">{formatShort(nextDate(picked))}</b> on</span>
            <span aria-hidden className="text-faint">›</span>
          </button>
        </div>
      )}
      <div>
        <p className="mb-1 text-xs font-semibold text-faint">Every time</p>
        <ul className="divide-y divide-line rounded-xl border border-line">
          {[...ahead].reverse().map((b) => (
            <li key={b.key}>
              <button type="button" onClick={() => setSel(b.key)} className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm ${sel === b.key ? "bg-brand/[0.07]" : ""}`}>
                <span><span className="font-semibold text-ink">{formatShort(nextDate(b))}</span> <span className="text-xs text-faint">expected</span></span>
                {b.cents !== rule.amountCents && <Money cents={signed(b.cents)} sign className="shrink-0 text-xs text-faint" />}
              </button>
            </li>
          ))}
          {past.map((i) => (
            <li key={i.id} className="flex items-center justify-between gap-2 px-3 py-2 text-sm">
              <span className="min-w-0 truncate"><span className="font-semibold text-ink">{formatShort(i.date)}</span> <span className="text-xs text-muted">{prettyName(i.description)}</span></span>
              <Money cents={signed(i.cents)} sign tone="auto" className="shrink-0 font-semibold" />
            </li>
          ))}
          {past.length === 0 && [...bars].filter((b) => b.kind === "past").reverse().map((b) => (
            <li key={b.key} className="flex items-center justify-between gap-2 px-3 py-2 text-sm">
              <span><span className="font-semibold text-ink">{b.title}</span> <span className="text-xs text-faint">paid</span></span>
            </li>
          ))}
          {past.length === 0 && (
            <li className="px-3 py-2 text-[11px] text-faint">Expected · real {income ? "deposits" : "charges"} replace these as they arrive</li>
          )}
        </ul>
      </div>
      {smart && rule.kind === "subscription" && (
        <div className="flex justify-center"><DraftButton kind="cancel" name={rule.name} cents={rule.amountCents} /></div>
      )}
      <div className="flex justify-center">
        <QuickAction action={deleteRule} fields={{ id: rule.id }} variant="ghost" confirm={`Stop “${rule.name}” repeating? It won't be counted ahead anymore. Past transactions stay.`}>
          <span className="text-xs text-muted">Stop repeating</span>
        </QuickAction>
      </div>
    </div>
  );
}

/** "TRINET 11102026 PAYROLL PPD ID: 84…" → "Trinet Payroll". */
function prettyName(s: string): string {
  const k = cleanName(s);
  if (!k) return s;
  return k.split(" ").map((w) => w[0]!.toUpperCase() + w.slice(1)).join(" ");
}

/** "+ Add" buttons that open the matching form in a pop-up. */
export function AddButton({ what, accounts, today, label = "+ Add", row = false, soft = false, icon = false }: { what: "rule" | "transaction" | "transfer"; accounts: Account[]; today: ISODate; label?: string; /** A list row with a + tile. */ row?: boolean; /** A soft green pill. */ soft?: boolean; /** A round + icon button (44px), beside other round buttons. */ icon?: boolean }) {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  const meta = {
    rule: { icon: "🔁", title: "Add something that repeats", subtitle: "A payday, bill, subscription or savings transfer." },
    transaction: { icon: "🧾", title: "Add income or spending", subtitle: "A one-time purchase, refund or payment." },
    transfer: { icon: "↔️", title: "Add a transfer", subtitle: "Between your accounts, or a card payment." },
  }[what];
  return (
    <>
      {row ? (
        <button type="button" onClick={() => setOpen(true)} className="press flex w-full items-center gap-3 px-4 py-3 text-left">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand/15 text-xl leading-none text-brand" aria-hidden>+</span>
          <span className="text-[15px] font-semibold text-brand">{label}</span>
        </button>
      ) : (
        <button type="button" aria-label={icon ? `Add a ${what}` : undefined} className={icon ? "press flex size-11 shrink-0 items-center justify-center rounded-full bg-brand text-[24px] leading-none text-brand-ink" : soft ? "press shrink-0 rounded-full bg-brand/15 px-4 py-2.5 text-sm font-semibold text-brand-strong" : "btn btn-secondary btn-sm"} onClick={() => setOpen(true)}>
          {icon ? <span aria-hidden>+</span> : label}
        </button>
      )}
      <Modal open={open} onClose={close} icon={meta.icon} title={meta.title} subtitle={meta.subtitle}>
        {what === "rule" && <RuleForm accounts={accounts} today={today} onDone={close} />}
        {what === "transaction" && <TransactionForm accounts={accounts} today={today} onDone={close} />}
        {what === "transfer" && <TransferForm accounts={accounts} today={today} onDone={close} />}
      </Modal>
    </>
  );
}
