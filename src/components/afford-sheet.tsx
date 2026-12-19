"use client";

import Link from "next/link";
import { useDeferredValue, useMemo, useState } from "react";
import { formatShort, isISODate, type ISODate } from "@/lib/dates";
import { parseDollars } from "@/lib/money";
import { checkAffordability } from "@/lib/engine";
import { toEngineInput, type Snapshot } from "@/lib/data/snapshot";
import type { buildDashboard } from "@/lib/view/dashboard";
import { LOOK, explain } from "./afford-result";
import { verdictWord } from "@/lib/engine/afford";
import { Modal } from "./modal";

const QUICK = [50, 100, 250, 500, 1_000];

/**
 * "Can I afford it?" as a pop-up: an amount, a day, and one answer. The same check as
 * the app's sheet and Plan › What if; the full detail (best day to buy, card or debit) is one tap away.
 */
export function AffordSheet({ snapshot, today, m, base }: { snapshot: Snapshot; today: ISODate; m: ReturnType<typeof buildDashboard>; base: string }) {
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState<ISODate>(today);
  const input = useMemo(() => (open ? toEngineInput(snapshot, today) : null), [open, snapshot, today]);
  const cents = parseDollars(useDeferredValue(amount));
  const valid = !!cents && cents > 0 && cents <= 5_000_000 && isISODate(date) && date >= today;
  const hasAccounts = snapshot.accounts.some((a) => !a.archived && a.isSpendable);
  const check = useMemo(
    () =>
      input && valid && hasAccounts
        ? checkAffordability({ input, events: m.planned, calendarIncomplete: m.coverage.incomplete, nextPayday: m.nextPayday, usualByDay: m.usualByDay }, { amountCents: cents!, date, paymentAccountId: null, reservedCents: 0 })
        : null,
    [input, valid, hasAccounts, m, cents, date],
  );
  const said = check ? explain(check) : null;

  return (
    <>
      <button type="button" className="btn btn-primary" onClick={() => setOpen(true)}>Can I afford it?</button>
      <Modal open={open} onClose={() => setOpen(false)} title="Can I afford it?">
        <div className="space-y-4">
          <label className="block text-center">
            <span className="text-xs font-semibold uppercase tracking-wide text-faint">How much?</span>
            <span className="mt-1 flex items-baseline justify-center font-display text-[44px] leading-none text-ink">
              $<input
                autoFocus
                inputMode="decimal"
                aria-label="Amount in dollars"
                value={amount}
                onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ""))}
                placeholder="0"
                className="w-[5.5ch] bg-transparent text-center outline-none placeholder:text-faint"
              />
            </span>
          </label>
          <div className="grid grid-cols-5 gap-1.5">
            {QUICK.map((d) => (
              <button key={d} type="button" onClick={() => setAmount(String(d))} aria-pressed={amount === String(d)}
                className={`min-h-9 rounded-full text-[13px] font-semibold tabular-nums transition ${amount === String(d) ? "bg-brand text-brand-ink" : "border border-line bg-surface-2/70 text-ink"}`}>
                {d >= 1_000 ? `$${d / 1_000}k` : `$${d}`}
              </button>
            ))}
          </div>
          <label className="flex items-center justify-between gap-3 text-sm">
            <span className="text-muted">When</span>
            <input type="date" className="input min-h-9 w-auto py-1 text-[13px]" min={today} value={date} onChange={(e) => e.target.value && setDate(e.target.value as ISODate)} />
          </label>

          <div aria-live="polite" className="min-h-[92px]">
            {check && said ? (
              <div className={`rounded-2xl border !border-transparent p-4 ${LOOK[check.verdict].panel}`}>
                <p className={`text-xs font-bold uppercase tracking-[0.1em] ${LOOK[check.verdict].word}`}>{LOOK[check.verdict].icon} {verdictWord(check)}</p>
                <p className="mt-1 text-lg font-bold leading-snug text-ink">{said.title}</p>
                <p className="mt-1 text-sm text-muted">{said.why}</p>
              </div>
            ) : (
              <p className="pt-6 text-center text-sm text-faint">
                {hasAccounts ? `Type an amount to see if it fits${date === today ? " today" : ` on ${formatShort(date)}`}.` : "Add a checking account first."}
              </p>
            )}
          </div>

          <Link href={base + "/plan/what-if#afford"} className="block text-center text-[13px] font-semibold text-brand">
            Best day to buy, card or debit, and other options →
          </Link>
        </div>
      </Modal>
    </>
  );
}
