"use client";

import { useContext, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { setTransactionCategory } from "@/app/app/actions";
import { formatShort } from "@/lib/dates";
import type { FlowItem } from "@/lib/view/spend";
import { DemoCtx } from "./form";
import { Glyph } from "@/components/icon";
import { CategoryMenu } from "./category-menu";
import { INCOME_CATEGORIES, NOT_SPENDING } from "@/lib/categories";
import { Info } from "./info";
import { Modal } from "./modal";
import { Money } from "./privacy";

type Which = "income" | "fixed" | "save" | "spent" | "net";

/**
 * The month at a glance: Income, Spent, Net, each one tappable to see exactly what it's made of,
 * so a wrong number (a transfer counted as income) is easy to spot and fix.
 */
export function MonthTiles({ month, items, today, expectedPerDayCents, calendarHref, limit, usual, nav, future, past, budgets }: { month: string; items: { in: FlowItem[]; out: FlowItem[] }; today: string; expectedPerDayCents?: number; calendarHref?: string; limit?: { cents: number; until: string; href: string }; usual?: { income: number; bills: number; save?: number }; nav?: { prev: string | null; next: string | null; now: string | null }; future?: { everydayCents: number }; past?: boolean; budgets?: Array<{ category: string; budgetCents: number; spentCents: number }> }) {
  const [open, setOpen] = useState<Which | null>(null);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const ins = items.in.filter((i) => !hidden.has(i.key));
  const income = sum(ins);
  // The month as one sum, built from what happened and what's still coming:
  // In − Bills (bills, subscriptions, loans, savings moves) − Everyday (spent so far + plans and planned buys) = Left.
  const spending = items.out.filter((i) => i.kind === "spending" && i.when === "done");
  const spent = sum(spending);
  const billItems = items.out.filter((i) => i.kind === "bill");
  const saveItems = items.out.filter((i) => i.kind === "savings");
  const fixedItems = billItems;
  const bills = sum(billItems);
  const saved = sum(saveItems);
  const planned = items.out.filter((i) => !(i.kind === "spending" && i.when === "done") && i.kind !== "bill" && i.kind !== "savings");
  const plans = sum(planned);
  // A month ahead: your everyday budget is what's planned for everyday life (plans are inside it).
  const plan = future ? planAhead(budgets ?? [], planned) : null;
  const everyday = plan ? plan.total : spent + plans;
  const net = income - bills - saved - everyday;
  const tiles: Array<{ k: Which; label: string; value: React.ReactNode }> = [
    { k: "income", label: "In", value: <Money cents={income} whole tone="in" /> },
    { k: "fixed", label: "Bills", value: <Money cents={bills} whole /> },
    { k: "save", label: "Savings & debt", value: <Money cents={saved} whole /> },
    { k: "spent", label: "Everyday", value: <Money cents={everyday} whole /> },
    { k: "net", label: "Left", value: <Money cents={net} whole sign tone="auto" /> },
  ];
  const dot = { income: "bg-brand", fixed: "bg-grp-home", save: "bg-grp-save", spent: "bg-grp-bills", net: net < 0 ? "bg-danger" : "bg-brand/50" } as const;
  const total = Math.max(income, bills + saved + everyday, 1);
  const paidBills = sum(billItems.filter((i) => i.when === "done"));
  return (
    <section aria-labelledby="month-title" className="card p-4 sm:p-5">
      <h2 id="month-title" className="flex items-center justify-between gap-2">
        <span className="flex items-center text-[15px] font-semibold text-ink">
          {month}
          <Info label={month}>
            The month as one sum, from what&apos;s happened and what&apos;s still coming. <b>In</b>: what came in, plus paydays still ahead this month. <b>Bills</b>: bills and subscriptions, paid or still due (your one-off changes included). <b>Savings &amp; debt</b>: savings moves and loan payments. <b>Everyday</b>: what you&apos;ve spent so far, plus plans and planned purchases. <b>Left</b>: in − bills − everyday. &ldquo;Usually&rdquo; is a typical month from your repeating items. Moves between your own accounts and card payments aren&apos;t counted. Tap any number to see what it&apos;s made of.
          </Info>
        </span>
        <span className="flex items-center gap-1">
          {nav?.now && <a href={nav.now} className="mr-1 rounded-full bg-surface-2 px-2 py-0.5 text-[12px] font-semibold text-brand">This month</a>}
          {nav?.prev ? <a href={nav.prev} aria-label="Previous month" className="flex h-8 w-8 items-center justify-center rounded-full text-lg text-muted hover:bg-surface-2">‹</a> : <span className="w-8" />}
          {nav?.next ? <a href={nav.next} aria-label="Next month" className="flex h-8 w-8 items-center justify-center rounded-full text-lg text-muted hover:bg-surface-2">›</a> : <span className="w-8" />}
        </span>
      </h2>
      {future && <p className="mt-0.5 text-xs text-faint">Planning ahead: what&apos;s scheduled, plus your everyday budget.</p>}
      <div className="mt-3 flex h-3.5 overflow-hidden rounded-full bg-surface-3" aria-hidden>
        <span className="h-full bg-grp-home" style={{ width: `${(bills / total) * 100}%` }} />
        <span className="h-full bg-grp-save" style={{ width: `${(saved / total) * 100}%` }} />
        <span className="h-full bg-grp-bills" style={{ width: `${(spent / total) * 100}%` }} />
        <span className="h-full" style={{ width: `${(plans / total) * 100}%`, background: "repeating-linear-gradient(135deg,var(--color-grp-bills) 0 4px,color-mix(in srgb,var(--color-grp-bills) 40%,transparent) 4px 8px)" }} />
        {net < 0 && <span className="h-full" style={{ width: `${(-net / total) * 100}%`, background: "repeating-linear-gradient(135deg,var(--color-danger) 0 4px,color-mix(in srgb,var(--color-danger) 35%,transparent) 4px 8px)" }} />}
      </div>
      <ul className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 sm:grid-cols-5 sm:gap-1.5">
        {tiles.map((t) => (
          <li key={t.k} className={t.k === "net" ? "col-span-2 border-t border-line pt-2 sm:col-span-1 sm:border-0 sm:pt-0" : ""}>
            <button type="button" onClick={() => setOpen(t.k)} aria-haspopup="dialog" className="w-full min-w-0 rounded-xl px-1.5 py-1 text-left transition hover:bg-surface-2/60">
              <span className="flex items-center gap-1 text-[12px] text-muted"><i className={`inline-block h-2 w-2 shrink-0 rounded-full ${dot[t.k]}`} />{t.label}</span>
              <span className="block truncate text-[15px] font-bold tabular text-ink">{t.value}</span>
              <span className="block truncate text-[12px] text-faint">
                {t.k === "income" && usual ? <>usually <Money cents={usual.income} whole /></> : null}
                {t.k === "fixed" ? (usual ? <>usually <Money cents={usual.bills} whole /></> : <><Money cents={paidBills} whole /> paid</>) : null}
                {t.k === "save" ? (usual?.save != null ? <>usually <Money cents={usual.save} whole /></> : "this month") : null}
                {t.k === "spent" && future ? "budgeted" : null}
                {t.k === "spent" && !future && plans > 0 ? <><Money cents={plans} whole /> planned</> : null}
                {t.k === "spent" && !future && plans === 0 ? (past ? "spent" : "so far") : null}
                {t.k === "net" ? (future ? "if you keep to it" : past ? "that month" : "this month") : null}
              </span>
            </button>
          </li>
        ))}
      </ul>
      <p className="mt-3 border-t border-line pt-3 text-[13px] leading-relaxed text-muted">
        {net >= 0 ? <b className="text-brand"><Money cents={net} whole /> to spare{future ? "" : past ? " that month" : " this month"}</b> : <b className="text-danger"><Money cents={-net} whole /> over{future ? "" : past ? " that month" : " this month"}</b>}
        {limit && <> · <a href={limit.href} className="whitespace-nowrap font-semibold text-brand">Today <Money cents={limit.cents} whole /> ›</a></>}
      </p>
      {open && (
        <Modal open onClose={() => setOpen(null)} icon={open === "income" ? "income" : open === "spent" ? "spend" : open === "fixed" ? "bill" : open === "save" ? "save" : "📊"} title={`${tiles.find((t) => t.k === open)!.label} · ${month}`}
          subtitle={<span className="font-num text-2xl text-display">{tiles.find((t) => t.k === open)!.value}</span>}>
          {open === "income" && <IncomeList items={ins} onHide={(k) => setHidden((h) => new Set(h).add(k))} />}
          {open === "spent" && (budgets && budgets.length > 0 ? (
            <CategoryBudgets budgets={budgets} spent={spending} planned={planned} mode={future ? "plan" : past ? "past" : "now"} />
          ) : (
            <div className="space-y-3">
              <SpentList items={spending} />
              {planned.length > 0 && <Group title="Planned" items={planned}>{(i) => <Row key={i.key} i={i} sign={-1} />}</Group>}
            </div>
          ))}
          {open === "fixed" && (
            <div className="space-y-3">
              <Group title="Paid" items={fixedItems.filter((i) => i.when === "done")}>{(i) => <Row key={i.key} i={i} sign={-1} />}</Group>
              <Group title="Still coming" items={fixedItems.filter((i) => i.when === "coming")}>{(i) => <Row key={i.key} i={i} sign={-1} />}</Group>
            </div>
          )}
          {open === "save" && (
            <div className="space-y-3">
              <Group title="Done" items={saveItems.filter((i) => i.when === "done")}>{(i) => <Row key={i.key} i={i} sign={-1} />}</Group>
              <Group title="Still coming" items={saveItems.filter((i) => i.when === "coming")}>{(i) => <Row key={i.key} i={i} sign={-1} />}</Group>
            </div>
          )}
          {open === "net" && (plan ? <PlanLeft income={income} bills={billItems} save={saveItems} plan={plan} /> : <NetList income={income} out={items.out} />)}
        </Modal>
      )}
    </section>
  );
}

const sum = (xs: FlowItem[]) => xs.reduce((t, i) => t + i.cents, 0);

function Row({ i, sign = 1, children }: { i: FlowItem; sign?: 1 | -1; children?: React.ReactNode }) {
  return (
    <li className="flex items-center gap-3 px-3 py-2">
      <Glyph name={i.kind === "income" ? "income" : i.category ?? "spend"} size="sm" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium text-ink">{i.label}</span>
        <span className="block truncate text-[12px] text-muted">{formatShort(i.date)}{i.account ? ` · ${i.account}` : ""}{i.when === "coming" ? " · coming" : ""}</span>
        {children}
      </span>
      <Money cents={sign * i.cents} sign tone="auto" className={`shrink-0 text-sm font-semibold ${i.when === "coming" ? "opacity-60" : ""}`} />
    </li>
  );
}

/** Income, item by item. Each one's category is a tap away: a refund goes back to its spending category, a move between your accounts becomes a transfer. */
function IncomeList({ items, onHide }: { items: FlowItem[]; onHide: (key: string) => void }) {
  const demo = useContext(DemoCtx);
  const router = useRouter();
  const [busy, start] = useTransition();
  const [note, setNote] = useState<string | null>(null);
  const [cats, setCats] = useState<Record<string, string>>({});
  const [ask, setAsk] = useState<{ i: FlowItem; c: string } | null>(null);
  const choose = (i: FlowItem, c: string, scope: "one" | "all" = "one") =>
    start(async () => {
      setAsk(null);
      if (!demo) {
        const r = await setTransactionCategory(i.txnId!, c, scope);
        if (!r.ok) return setNote(r.error ?? "Couldn't save that. Try again.");
      }
      setCats((x) => ({ ...x, [i.key]: c }));
      const stays = INCOME_CATEGORIES.has(c);
      if (!stays) onHide(i.key);
      setNote(
        (demo ? "Demo: not saved. " : "") +
          (stays ? `“${i.label}” is now ${c}.` : NOT_SPENDING.has(c) ? `“${i.label}” is now a transfer, so it's not income.` : `“${i.label}” is now a ${c} refund: it lowers your ${c} spending instead of counting as income.`),
      );
      if (!demo) router.refresh();
    });
  const done = items.filter((i) => i.when === "done");
  const coming = items.filter((i) => i.when === "coming");
  return (
    <div className="space-y-4">
      <p className="text-xs text-muted">
        Tap a category to fix it.
        <Info label="Fixing income">A refund (like money back from DoorDash) belongs to its spending category, so pick Dining and it lowers your Dining spending instead. Money moved from your own savings or another account of yours is a Transfer. Anything else stays as income.</Info>
      </p>
      {ask && (
        <div className="fade-up rounded-2xl border border-brand/40 bg-brand/[0.06] p-3" role="group" aria-label="Recategorize">
          <p className="text-sm text-ink">Make “{ask.i.label}” <b>{ask.c}</b>:</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" onClick={() => choose(ask.i, ask.c, "one")} className="btn btn-secondary btn-sm">Just this one</button>
            <button type="button" onClick={() => choose(ask.i, ask.c, "all")} className="btn btn-primary btn-sm">All with this name</button>
            <button type="button" onClick={() => setAsk(null)} className="btn btn-ghost btn-sm">Cancel</button>
          </div>
          <p className="mt-1.5 text-[12px] text-faint">&ldquo;All&rdquo; also sets new ones from your bank.</p>
        </div>
      )}
      {note && <p className="rounded-xl bg-surface-2/70 px-3 py-2 text-xs text-muted" aria-live="polite">{note}</p>}
      <Group title="Came in" items={done}>
        {(i) => (
          <Row key={i.key} i={i}>
            {i.txnId && (
              <>
                <span className="mt-1 block"><CategoryMenu size="sm" direction="in" disabled={busy} value={cats[i.key] ?? i.category ?? "Income"} onPick={(c) => setAsk({ i, c })} /></span>
              </>
            )}
          </Row>
        )}
      </Group>
      <Group title="Still coming" items={coming}>{(i) => <Row key={i.key} i={i} />}</Group>
    </div>
  );
}

/** Spending so far, by category (biggest first); open one to see its transactions. */
function SpentList({ items }: { items: FlowItem[] }) {
  const by = new Map<string, FlowItem[]>();
  for (const i of items) by.set(i.category ?? "Other", [...(by.get(i.category ?? "Other") ?? []), i]);
  const cats = [...by.entries()].map(([c, list]) => ({ c, list, cents: sum(list) })).sort((a, b) => b.cents - a.cents);
  const max = Math.max(1, ...cats.map((c) => c.cents));
  return (
    <ul className="space-y-1.5">
      {cats.map(({ c, list, cents }) => (
        <li key={c}>
          <details className="group rounded-xl border border-line">
            <summary className="flex cursor-pointer list-none items-center gap-3 px-3 py-2">
              <Glyph name={c} size="sm" />
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline justify-between gap-2 text-sm">
                  <span className="truncate font-medium text-ink">{c} <span className="text-xs font-normal text-faint">· {list.length}</span></span>
                  <Money cents={cents} whole className="font-semibold text-ink" />
                </span>
                <span className="mt-1 block h-1.5 rounded-full bg-surface-3"><span className="block h-1.5 rounded-full bg-out/70" style={{ width: `${(cents / max) * 100}%` }} /></span>
              </span>
            </summary>
            <ul className="divide-y divide-line border-t border-line">{list.map((i) => <Row key={i.key} i={i} sign={-1} />)}</ul>
          </details>
        </li>
      ))}
    </ul>
  );
}

/** Net, as a short sum: income, minus each kind of money going out. */
function NetList({ income, out }: { income: number; out: FlowItem[] }) {
  const parts = [
    { label: "Spent so far", list: out.filter((i) => i.kind === "spending" && i.when === "done") },
    { label: "Bills", list: out.filter((i) => i.kind === "bill") },
    { label: "Savings moves", list: out.filter((i) => i.kind === "savings") },
    { label: "Planned purchases", list: out.filter((i) => i.kind === "spending" && i.when === "coming") },
    { label: "Calendar plans", list: out.filter((i) => i.kind === "plan") },
  ].filter((p) => p.list.length > 0);
  const net = income - sum(out);
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between rounded-xl border border-line px-3 py-2 text-sm">
        <span className="font-medium text-ink">Income</span>
        <Money cents={income} sign tone="in" className="font-semibold" />
      </div>
      {parts.map((p) => (
        <details key={p.label} className="group rounded-xl border border-line">
          <summary className="flex cursor-pointer list-none items-center justify-between px-3 py-2 text-sm">
            <span className="font-medium text-ink">{p.label} <span className="text-xs font-normal text-faint">· {p.list.length}{p.list.some((i) => i.when === "coming") ? " · some still coming" : ""}</span></span>
            <span className="flex items-center gap-2"><Money cents={-sum(p.list)} sign tone="auto" className="font-semibold" /><span aria-hidden className="text-faint transition group-open:rotate-180">▾</span></span>
          </summary>
          <ul className="divide-y divide-line border-t border-line">{p.list.map((i) => <Row key={i.key} i={i} sign={-1} />)}</ul>
        </details>
      ))}
      <div className="flex items-center justify-between border-t-2 border-line px-3 pt-2 text-sm">
        <span className="font-bold text-ink">Net</span>
        <Money cents={net} sign tone="auto" className="font-num text-lg" />
      </div>
    </div>
  );
}

function Group({ title, items, children }: { title: string; items: FlowItem[]; children: (i: FlowItem) => React.ReactNode }) {
  if (items.length === 0) return null;
  return (
    <div>
      <p className="mb-1 flex justify-between text-xs font-semibold text-faint"><span>{title} · {items.length}</span><Money cents={sum(items)} whole /></p>
      <ul className="divide-y divide-line rounded-xl border border-line">{items.map(children)}</ul>
    </div>
  );
}

/**
 * The month in one picture: income, minus what's fixed (bills, savings moves, plans), leaves what
 * you live on; part of that's already spent; the rest, spread over the days left, against what a
 * day usually costs you.
 */
function WhereItGoes({ income, out, today, expectedPerDayCents, calendarHref, limit }: { income: number; out: FlowItem[]; today: string; expectedPerDayCents: number; calendarHref?: string; limit?: { cents: number; until: string; href: string } }) {
  const [drill, setDrill] = useState<string | null>(null);
  const parts = [
    { k: "Fixed", list: out.filter((i) => i.kind === "bill" || i.kind === "savings" || (i.kind === "spending" && i.when === "coming")), color: "bg-out/80", sign: -1 as const },
    { k: "Plans", list: out.filter((i) => i.kind === "plan"), color: "bg-info", sign: -1 as const },
    { k: "Spent", list: out.filter((i) => i.kind === "spending" && i.when === "done"), color: "bg-warn", sign: -1 as const },
  ];
  const fixed = sum(parts[0]!.list) + sum(parts[1]!.list);
  const spent = sum(parts[2]!.list);
  const free = income - fixed;
  const left = free - spent;
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7));
  const daysLeft = new Date(Date.UTC(y, m, 0)).getUTCDate() - Number(today.slice(8)) + 1;
  // Today's limit comes from the same plan as Today (payday, floor and card payments included).
  const perDay = limit ? limit.cents : Math.round(Math.max(0, left) / daysLeft);
  const scale = Math.max(1, income, fixed + spent);
  const pct = (c: number) => `${Math.max(0, (c / scale) * 100)}%`;
  const ok = perDay >= expectedPerDayCents;
  const gap = Math.abs(perDay - expectedPerDayCents);
  const open = parts.find((p) => p.k === drill);
  return (
    <div className="card mt-3 p-4">
      <p className="flex items-center text-sm font-bold text-ink">
        Where it goes
        <Info label="Where it goes">
          <b>Fixed</b> is what&apos;s already spoken for: repeating bills and savings moves, paid or still coming. <b>Plans</b> are the calendar plans still ahead this month, at their estimated cost. Income minus both is what you have to <b>live on</b>. Everyday spending so far comes out of that, and what&apos;s <b>left</b> is spread over the days remaining. <b>Today&apos;s limit</b> is the same number as on Today: a reasonable most to spend today, after bills, plans, card payments and your minimum until payday. <b>A usual day</b> is what everyday life typically costs you. Tap any part to see what&apos;s in it.
        </Info>
      </p>
      <div className="mt-3 flex h-3 overflow-hidden rounded-full bg-surface-3" aria-hidden>
        {parts.map((p) => <span key={p.k} className={`h-full ${p.color}`} style={{ width: pct(sum(p.list)) }} />)}
        <span className="h-full bg-brand" style={{ width: pct(Math.max(0, left)) }} />
      </div>
      <ul className="mt-2 grid grid-cols-4 gap-1.5 text-xs">
        {parts.map((p) => (
          <li key={p.k}>
            <button type="button" onClick={() => setDrill(p.k)} disabled={p.list.length === 0} className="w-full rounded-lg px-1 py-1 text-left transition hover:bg-surface-2 disabled:opacity-60">
              <span className="flex items-center gap-1 text-muted"><span className={`h-2 w-2 rounded-full ${p.color}`} />{p.k}{p.list.length > 0 && <span aria-hidden className="text-faint">›</span>}</span>
              <Money cents={sum(p.list)} whole className="font-semibold text-ink" />
            </button>
          </li>
        ))}
        <li className="px-1 py-1"><span className="flex items-center gap-1 text-muted"><span className="h-2 w-2 rounded-full bg-brand" />Left</span><Money cents={left} whole className={`font-semibold ${left < 0 ? "text-danger" : "text-ink"}`} /></li>
      </ul>
      {open && (
        <Modal open onClose={() => setDrill(null)} icon={open.k === "Plans" ? "plan" : open.k === "Spent" ? "spend" : "bill"} title={open.k} subtitle={<span className="font-num text-2xl text-display"><Money cents={sum(open.list)} whole /></span>}>
          <div className="space-y-3">
            <Group title={open.k === "Plans" ? "Still ahead" : "This month"} items={open.list}>{(i) => <Row key={i.key} i={i} sign={open.sign} />}</Group>
            {open.k === "Plans" && calendarHref && <a href={calendarHref} className="block text-center text-xs font-semibold text-brand">Open them in Calendar ›</a>}
          </div>
        </Modal>
      )}
      <p className="mt-1 text-[12px] text-faint">
        <Money cents={income} whole /> income − <Money cents={fixed} whole /> fixed &amp; plans = <Money cents={free} whole /> to live on
      </p>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <div className="rounded-xl bg-surface-2/60 px-3 py-2">
          <p className="text-[12px] text-faint">Today&apos;s limit</p>
          <p className={`font-num text-2xl leading-tight ${ok ? "text-display" : "text-warn"}`}><Money cents={perDay} whole /></p>
        </div>
        <div className="rounded-xl bg-surface-2/60 px-3 py-2">
          <p className="text-[12px] text-faint">A usual day</p>
          <p className="font-num text-2xl leading-tight text-muted"><Money cents={expectedPerDayCents} whole /></p>
        </div>
      </div>
      <p className={`mt-2 text-xs ${ok ? "text-brand" : "text-warn"}`}>
        {perDay <= 0 ? "Nothing to spare today." : gap < 500 ? "Right around a usual day." : ok ? <>On track: about <Money cents={gap} whole /> more than a usual day.</> : <>Tight: about <Money cents={gap} whole /> less than a usual day.</>}
      </p>
      {limit && <a href={limit.href} className="mt-1 block text-xs font-semibold text-brand">Every day to {limit.until} ›</a>}
    </div>
  );
}

/**
 * Everyday by category, the way a budget reads: each category's budget against what's spent
 * (this month or a past one), or, planning a month ahead, what each one is budgeted with the plans
 * and planned buys already inside it. Tap a category for what's in it.
 */
function CategoryBudgets({ budgets, spent, planned, mode }: { budgets: Array<{ category: string; budgetCents: number; spentCents: number }>; spent: FlowItem[]; planned: FlowItem[]; mode: "now" | "past" | "plan" }) {
  const items = mode === "plan" ? planned : spent;
  const by = new Map<string, FlowItem[]>();
  for (const i of items) by.set(i.category ?? "Other", [...(by.get(i.category ?? "Other") ?? []), i]);
  const names = [...new Set([...budgets.map((b) => b.category), ...by.keys()])];
  const rows = names
    .map((c) => {
      const b = budgets.find((x) => x.category === c);
      const list = by.get(c) ?? [];
      const inside = sum(list);
      return { c: b ? c : c, list, budget: Math.max(b?.budgetCents ?? 0, mode === "plan" ? inside : 0), used: mode === "plan" ? inside : (b?.spentCents ?? inside) };
    })
    .filter((r) => r.budget > 0 || r.used > 0)
    .sort((a, b) => b.budget - a.budget || b.used - a.used);
  const totalBudget = rows.reduce((t, r) => t + r.budget, 0);
  const totalUsed = rows.reduce((t, r) => t + r.used, 0);
  const tick = mode === "now" ? new Date().getDate() / new Date(new Date().getFullYear(), new Date().getMonth() + 1, 0).getDate() : null;
  return (
    <div className="space-y-2">
      <p className="flex justify-between text-xs text-muted">
        {mode === "plan" ? (
          <><span>Budgeted by category</span><span><Money cents={totalUsed} whole /> already planned</span></>
        ) : (
          <><span>Spent of budget</span><span><Money cents={totalUsed} whole /> of <Money cents={totalBudget} whole /></span></>
        )}
      </p>
      <ul className="divide-y divide-line rounded-2xl border border-line">
        {rows.map((r) => {
          const over = mode !== "plan" && r.used > r.budget;
          const pct = r.budget ? Math.min(100, (r.used / r.budget) * 100) : 100;
          return (
            <li key={r.c}>
              <details className="group">
                <summary className="flex cursor-pointer list-none items-center gap-3 px-3 py-2.5 [&::-webkit-details-marker]:hidden">
                  <Glyph name={r.c} size="sm" />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline justify-between gap-2 text-sm">
                      <span className="truncate font-medium text-ink">{r.c}</span>
                      {mode === "plan" ? (
                        <span className="shrink-0"><Money cents={r.budget} whole className="font-semibold text-ink" /></span>
                      ) : (
                        <span className="shrink-0 tabular"><Money cents={r.used} whole className={`font-semibold ${over ? "text-danger" : "text-ink"}`} /> <span className="text-xs text-faint">of <Money cents={r.budget} whole /></span></span>
                      )}
                    </span>
                    <span className="relative mt-1.5 block h-1.5 overflow-hidden rounded-full bg-surface-3">
                      <span className={`absolute inset-y-0 left-0 rounded-full ${mode === "plan" ? "bg-info/70" : over ? "bg-danger/80" : "bg-brand"}`} style={{ width: `${pct}%` }} />
                      {tick != null && r.budget > 0 && <span className="absolute -top-0.5 bottom-[-2px] border-l border-ink/40" style={{ left: `${tick * 100}%` }} />}
                    </span>
                    <span className="mt-1 block text-[12px] text-faint">
                      {mode === "plan"
                        ? r.used > 0 ? <>includes <Money cents={r.used} whole /> planned · {r.list.length} {r.list.length === 1 ? "item" : "items"}</> : "nothing planned yet"
                        : over ? <span className="text-danger"><Money cents={r.used - r.budget} whole /> over</span> : <><Money cents={r.budget - r.used} whole /> left</>}
                    </span>
                  </span>
                </summary>
                {r.list.length > 0 && <ul className="divide-y divide-line border-t border-line bg-surface-2/40">{r.list.map((i) => <Row key={i.key} i={i} sign={-1} />)}</ul>}
              </details>
            </li>
          );
        })}
      </ul>
      {mode === "plan" && <p className="text-[12px] text-faint">Set a category&apos;s budget under Everyday on this page.</p>}
    </div>
  );
}

type PlanAhead = { cats: Array<{ c: string; cents: number; inside: number; list: FlowItem[] }>; loose: FlowItem[]; total: number };

/** A month ahead, everyday life by category: your usual + that category's plans, and plans with no category on top. */
function planAhead(budgets: Array<{ category: string; budgetCents: number }>, planned: FlowItem[]): PlanAhead {
  const known = new Set(budgets.map((b) => b.category));
  const cats = budgets
    .map((b) => {
      const list = planned.filter((i) => i.category === b.category);
      const inside = sum(list);
      return { c: b.category, cents: Math.max(b.budgetCents, inside), inside, list };
    })
    .filter((x) => x.cents > 0)
    .sort((a, b) => b.cents - a.cents);
  const loose = planned.filter((i) => !i.category || !known.has(i.category));
  return { cats, loose, total: cats.reduce((t, x) => t + x.cents, 0) + sum(loose) };
}

/** "Left" for a month you're planning: in − bills − savings & debt − everyday (by category) − plans with no category. */
function PlanLeft({ income, bills, save, plan }: { income: number; bills: FlowItem[]; save: FlowItem[]; plan: PlanAhead }) {
  const net = income - sum(bills) - sum(save) - plan.total;
  const Part = ({ label, cents, children }: { label: string; cents: number; children: React.ReactNode }) => (
    <details className="group rounded-xl border border-line">
      <summary className="flex cursor-pointer list-none items-center justify-between px-3 py-2 text-sm [&::-webkit-details-marker]:hidden">
        <span className="font-medium text-ink">{label}</span>
        <span className="flex items-center gap-2"><Money cents={-cents} whole sign tone="auto" className="font-semibold" /><span aria-hidden className="text-faint transition group-open:rotate-180">▾</span></span>
      </summary>
      <div className="border-t border-line">{children}</div>
    </details>
  );
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between rounded-xl border border-line px-3 py-2 text-sm">
        <span className="font-medium text-ink">In</span>
        <Money cents={income} whole sign tone="in" className="font-semibold" />
      </div>
      {bills.length > 0 && <Part label="Bills" cents={sum(bills)}><ul className="divide-y divide-line">{bills.map((i) => <Row key={i.key} i={i} sign={-1} />)}</ul></Part>}
      {save.length > 0 && <Part label="Savings & debt" cents={sum(save)}><ul className="divide-y divide-line">{save.map((i) => <Row key={i.key} i={i} sign={-1} />)}</ul></Part>}
      <Part label="Everyday, by category" cents={plan.cats.reduce((t, x) => t + x.cents, 0)}>
        <ul className="divide-y divide-line">
          {plan.cats.map((x) => (
            <li key={x.c} className="flex items-center gap-3 px-3 py-2 text-sm">
              <Glyph name={x.c} size="sm" />
              <span className="min-w-0 flex-1">
                <span className="block text-ink">{x.c}</span>
                <span className="block text-[12px] text-faint">{x.inside > 0 ? <>usual, with <Money cents={x.inside} whole /> planned inside · {(() => { const names = [...new Set(x.list.map((i) => i.label.replace(/ \(planned\)$/, "")))]; return names.length === 1 ? `${names[0]} ×${x.list.length}` : names.slice(0, 2).join(", ") + (names.length > 2 ? "…" : ""); })()}</> : "your usual"}</span>
              </span>
              <Money cents={-x.cents} whole sign tone="auto" className="shrink-0 font-semibold" />
            </li>
          ))}
        </ul>
      </Part>
      {plan.loose.length > 0 && <Part label="Plans with no category" cents={sum(plan.loose)}><ul className="divide-y divide-line">{plan.loose.map((i) => <Row key={i.key} i={i} sign={-1} />)}</ul></Part>}
      <div className="flex items-center justify-between border-t-2 border-line px-3 pt-2 text-sm">
        <span className="font-bold text-ink">Left</span>
        <Money cents={net} whole sign tone="auto" className="font-num text-lg" />
      </div>
    </div>
  );
}
