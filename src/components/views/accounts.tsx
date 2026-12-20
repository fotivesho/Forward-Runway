import { StaleBanks, UpdatedAgo } from "@/components/freshness";
import { ImportStatement } from "@/components/import-statement";
import { aiState } from "@/lib/ai/state";
import { CardBills } from "@/components/card-bills";
import { AccountForm, BalanceForm, GoalForm, StatementForm } from "@/components/entity-forms";
import { QuickAction } from "@/components/form";
import { CountUpMoney, Money } from "@/components/privacy";
import { Badge, Disclosure, EmptyState, PageHeader } from "@/components/ui";
import { AccountGrid, AddInModal, type AccountTile } from "@/components/account-grid";
import { Info } from "@/components/info";
import type { ViewProps } from "./types";
import { BankConnections, type BankConnectionView } from "@/components/bank-connect";
import { addDays, diffDays, formatShort } from "@/lib/dates";
import { archiveAccount, deleteAccount, deleteGoal, deleteStatement, markStatementPaid, raiseGoalSaving, setGoalDate } from "@/app/app/actions";
import { ReplaceWithBankForm } from "@/components/replace-with-bank";
import { BankAccountPanel } from "@/components/bank-account-panel";
import { buildForecast, goalFit, goalPace } from "@/lib/engine";
import { predict, spendModel } from "@/lib/view/patterns";
import { cardBills } from "@/lib/view/card-room";
import { toEngineInput } from "@/lib/data/snapshot";
import Link from "next/link";
import { Glyph } from "@/components/icon";
import { accountLines, goalLines, netWorth } from "@/lib/view/accounts";

const SOURCE = { manual: "Entered by you", statement: "from a statement", import: "imported", onboarding: "from setup", bank: "From your bank" } as const;

export function AccountsView({
  snapshot,
  today,
  demo = false,
  bank,
  bankSetupMissing,
}: ViewProps & { bank?: { mode: "mock" | "sandbox" | "production"; connections: BankConnectionView[]; redirectReady?: boolean }; bankSetupMissing?: string[] }) {
  const accounts = snapshot.accounts;
  // Smart help reads PDF and photo statements too.
  const smartOn = aiState(snapshot, demo).on;
  const active = accounts.filter((a) => !a.archived);
  const archived = accounts.filter((a) => a.archived);
  const input = toEngineInput(snapshot, today);
  const forecast = buildForecast(input, 90);
  // Your usual everyday spending by day, so "can we afford to save more?" uses the same line as Plan.
  const usualModel = spendModel(snapshot, today);
  const usualByDay = usualModel ? predict(usualModel, today, forecast.endDate).byDay : undefined;
  const nowMs = Date.now();
  const fam = (k: string) => (k === "credit_card" ? "card" : k === "loan" ? "loan" : "cash");
  const ago = (iso: string | null) => {
    if (!iso) return "never";
    const h = Math.round((nowMs - Date.parse(iso)) / 3_600_000);
    return h < 1 ? "just now" : h < 48 ? `${h}h ago` : `${Math.round(h / 24)}d ago`;
  };
  // Totals for the picture at the top, and the lowest your cash gets in the next month.
  const worth = netWorth(snapshot, today, forecast);
  const { cash, saved, cardsOwed, loans, assets, owed } = worth;
  const scale = Math.max(1, assets, owed);


  const detailFor = (a: (typeof active)[number]) => {
    const statements = snapshot.statements.filter((st) => st.accountId === a.id).sort((x, y) => (x.closingDate < y.closingDate ? 1 : -1));
    if (a.bankConnectionId) {
      const projection = forecast.cards.find((c) => c.accountId === a.id);
      const next = projection?.statements.find((st) => st.isProjected);
      // The next bill: the same one number as the card's bill above it (and What if).
      const nextBill = a.kind === "credit_card" && next ? cardBills(snapshot, today, a.id).find((r) => r.due === next.dueDate)?.billCents ?? null : null;
      return (
        <div className="grid gap-4">
          {a.kind === "credit_card" && <CardBills snapshot={snapshot} today={today} accountId={a.id} inSheet />}
          <BankAccountPanel account={a} statements={statements} transactions={snapshot.transactions} projection={projection} nextBillCents={nextBill} today={today} nowMs={nowMs} />
        </div>
      );
    }
    const options = active.filter((b) => b.bankConnectionId && fam(b.kind) === fam(a.kind));
    return (
      <div className="grid gap-4">
        {a.kind === "credit_card" && <CardBills snapshot={snapshot} today={today} accountId={a.id} inSheet />}
        <p className="text-xs text-muted">
          {SOURCE[a.balanceSource]} · {a.balanceAsOf ? `as of ${formatShort(a.balanceAsOf)}` : "no date"}
          {a.kind === "credit_card" && <> · closes day {a.statementCloseDay ?? "?"} · due day {a.paymentDueDay ?? "?"}</>}
        </p>
        {!demo && options.length > 0 && (
          <div className="rounded-xl bg-warn/10 p-3 text-sm">
            <p className="font-medium text-ink">
              Same as a bank account?
              <Info label="Replace with a bank account">Swap this hand-entered account for the matching one from your bank. Your paydays, bills, card payments, goals and plans move over to the bank account, and this one is archived, so nothing gets counted twice.</Info>
            </p>
            <div className="mt-2"><ReplaceWithBankForm from={a.id} options={options.map((b) => ({ id: b.id, name: b.name }))} /></div>
          </div>
        )}
        {/* The overview stays on top; updating the balance, statements and editing are one tap away. */}
        <Disclosure summary={a.kind === "credit_card" ? "Update or edit this card" : "Update or edit this account"}>
          <div className="grid gap-4">
          {(a.kind === "credit_card" || a.kind === "checking" || a.kind === "savings") && <ImportStatement accountId={a.id} accountName={a.name} card={a.kind === "credit_card"} smart={smartOn} />}
          <BalanceForm account={a} today={today} />
          {a.kind === "credit_card" && (
            <section>
              <h3 className="mb-1 text-sm font-bold text-ink">Statements</h3>
              <ul className="divide-y divide-line text-sm">
                {statements.slice(0, 6).map((st) => (
                  <li key={st.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <span>
                      <Money cents={st.statementBalanceCents} whole /> · due {formatShort(st.dueDate)}{" "}
                      {st.status === "paid" ? <Badge tone="good">Paid</Badge> : st.status === "partial" ? <Badge tone="warn">Part paid</Badge> : st.dueDate < today ? <Badge tone="bad">Past due</Badge> : <Badge tone="info">Unpaid</Badge>}
                    </span>
                    <span className="flex gap-1">
                      {st.status !== "paid" && <QuickAction action={markStatementPaid} fields={{ id: st.id }} variant="secondary">Paid</QuickAction>}
                      <QuickAction action={deleteStatement} fields={{ id: st.id }} confirm="Delete this statement?" label="Delete statement">✕</QuickAction>
                    </span>
                  </li>
                ))}
              </ul>
              <div className="mt-2"><Disclosure summary="Add a statement"><StatementForm card={a} /></Disclosure></div>
            </section>
          )}
          <Disclosure summary="Edit details"><AccountForm account={a} accounts={accounts} today={today} /></Disclosure>
          <div className="flex flex-wrap gap-2">
            <QuickAction action={archiveAccount} fields={{ id: a.id, archived: "true" }} variant="secondary">Archive</QuickAction>
            <QuickAction action={deleteAccount} fields={{ id: a.id }} variant="danger" confirm={`Delete ${a.name} and everything linked to it? This can't be undone.`}>Delete</QuickAction>
          </div>
          </div>
        </Disclosure>
      </div>
    );
  };

  const ICON = { checking: "💳", savings: "🛟", cash: "💵", credit_card: "💳", loan: "🏦" } as const;
  // Accounts that hold a goal show once, as the goal.
  const goalAccounts = new Set(snapshot.goals.map((g) => g.accountId).filter(Boolean));
  const lineOf = new Map(accountLines(snapshot, today).map((l) => [l.id, l]));
  const tiles: AccountTile[] = active.filter((a) => !goalAccounts.has(a.id)).map((a) => {
    const { stale, usedPct: used, room, unpaid, loanNext } = lineOf.get(a.id)!;
    return {
      id: a.id,
      name: a.name,
      icon: a.kind === "checking" ? "🏦" : a.kind === "loan" ? "Debt" : ICON[a.kind],
      cents: lineOf.get(a.id)!.cents,
      tag: a.isSpendable && a.kind !== "credit_card" ? "Daily spending" : a.bankConnectionId ? "Bank" : undefined,
      warn: stale && !a.bankConnectionId,
      bar: used != null ? { pct: used, tone: used > 70 ? "bad" : used > 30 ? "warn" : "good" } : undefined,
      sub:
        a.kind === "credit_card" && room
          ? <>Bill {room.projected ? "~" : ""}<Money cents={room.billCents} whole /> · {formatShort(room.due)} · {room.maxCents >= room.billCents ? <span className="text-brand">✓ Fits</span> : <span className="text-warn"><Money cents={room.billCents - room.maxCents} whole /> over</span>}</>
          : unpaid
          ? <>bill <Money cents={unpaid.cents} whole /> · {formatShort(unpaid.due)}</>
          : a.kind === "loan" && loanNext
            ? <>next <Money cents={loanNext.cents} whole /> · {formatShort(loanNext.date)}</>
          : stale && !a.bankConnectionId
            ? "Update balance"
            : ago(a.balanceUpdatedAt),
      detail: detailFor(a),
    };
  });

  const goalLine = new Map(goalLines(snapshot, today, forecast).map((l) => [l.id, l]));
  const goalTiles: AccountTile[] = snapshot.goals.map((g) => {
    const { balance: bal, pct, reach, next: occ } = goalLine.get(g.id)!;
    return {
      id: `goal-${g.id}`,
      name: g.name,
      icon: g.protected !== false ? "🔒" : "🎯",
      cents: bal,
      bar: { pct, tone: "good" },
      sub: (() => {
        // Its pace: the next move into it, and whether the moves get there by the target date.
        const pace = reach == null ? null : reach >= g.targetCents ? <span className="text-brand">on track</span> : <span className="text-warn">on pace for <Money cents={Math.round(reach)} whole />{g.targetDate ? ` by ${formatShort(g.targetDate)}` : ""}, <Money cents={g.targetCents - Math.round(reach)} whole /> short</span>;
        return (
          <>
            <Money cents={bal} whole /> saved of <Money cents={g.targetCents} whole />
            {pace ? <> · <span className="font-semibold">{pace}</span></> : g.targetDate ? ` · by ${formatShort(g.targetDate)}` : occ ? <> · next <Money cents={occ.cents} whole /> {formatShort(occ.date)}</> : null}
          </>
        );
      })(),
      detail: (
        <div className="grid gap-3">
          {/* Progress first: saved, what's going in, and what it takes to get there on time. */}
          {(() => {
            const left = Math.max(0, g.targetCents - bal);
            // What it takes a month, today's pace, and the extra past it (the same helper Can I afford it? uses).
            const gp = goalPace(g, bal, reach, today);
            const need = gp?.needCents ?? null;
            // Keep today's pace instead: roughly when it gets there, so short isn't the only answer.
            const pace = gp?.paceCents ?? 0;
            const at = pace > 0 && left / pace <= 120 ? addDays(today, Math.ceil((left / pace) * 30.4)) : null;
            const atLabel = at ? `${formatShort(at).split(" ")[0]} ${at.slice(0, 4)}` : null;
            // Can you afford the monthly amount? The extra past today's pace, with your usual line in it.
            const extra = gp?.extraCents ?? 0;
            const fit = extra > 0 ? goalFit(input, g, extra, usualByDay) : null;
            return (
              <div className="rounded-xl bg-surface-2/60 p-3 text-[13px] text-muted">
                <p><Money cents={bal} whole className="font-semibold text-ink" /> saved of <Money cents={g.targetCents} whole /> · <Money cents={left} whole /> to go</p>
                {occ && <p className="mt-1">Next in: <Money cents={occ.cents} whole className="font-semibold text-ink" /> on {formatShort(occ.date)}</p>}
                {need != null && left > 0 && (reach != null && reach >= g.targetCents
                  ? <p className="mt-1">On track for {formatShort(g.targetDate!)} at your current pace.</p>
                  : <p className="mt-1">{reach != null && <>At your current pace{pace >= 100 ? <> (about <Money cents={Math.round(pace / 100) * 100} whole className="font-semibold text-ink" /> a month)</> : null} you&apos;ll be <Money cents={g.targetCents - Math.round(reach)} whole className="font-semibold text-warn" /> short by {formatShort(g.targetDate!)}. </>}Save about <Money cents={need} whole className="font-semibold text-ink" /> a month to make it{atLabel && g.kind !== "wedding" ? <>, or keep your pace and aim for <span className="font-semibold text-ink">{atLabel}</span></> : ""}.</p>)}
                {fit && (
                  <p className="mt-1">
                    {fit.fits ? (
                      <><span className="font-semibold text-brand">That fits.</span> Saving <Money cents={fit.extraCents} whole /> more a month keeps your balance at least <Money cents={fit.low.cents - fit.floorCents} whole /> above your <Money cents={fit.floorCents} whole /> minimum. It&apos;s about <Money cents={fit.perDayCents} whole /> a day less to spend.</>
                    ) : (
                      <><span className="font-semibold text-warn">That doesn&apos;t fit yet.</span> Saving <Money cents={fit.extraCents} whole /> more a month would take your balance to <Money cents={fit.low.cents} whole /> on {formatShort(fit.low.date)}, under your <Money cents={fit.floorCents} whole /> minimum.{fit.mostCents ? <> The most that fits right now is <Money cents={fit.mostCents} whole className="font-semibold text-ink" /> more a month.</> : null}</>
                    )}
                  </p>
                )}
                {/* The next step, one tap: save what fits (all of it, or the most that fits right now). */}
                {fit && (fit.fits ? fit.extraCents : fit.mostCents ?? 0) > 0 && (
                  <div className="mt-2"><QuickAction action={raiseGoalSaving} fields={{ id: g.id, cents: String(fit.fits ? fit.extraCents : fit.mostCents) }}>{`Save $${Math.round((fit.fits ? fit.extraCents : fit.mostCents!) / 100).toLocaleString("en-US")} more a month`}</QuickAction>{demo && <p className="mt-1 text-xs text-faint">Off in the demo. In your own account, one tap raises your monthly move into this goal.</p>}</div>
                )}
                {/* A wedding's date is fixed: no moving it. */}
                {g.kind !== "wedding" && need != null && left > 0 && at && atLabel && !(reach != null && reach >= g.targetCents) && (
                  <div className="mt-2"><QuickAction action={setGoalDate} fields={{ id: g.id, date: at }}>Move the date to {atLabel}</QuickAction></div>
                )}
              </div>
            );
          })()}
          {(() => {
            const acct = active.find((x) => x.id === g.accountId);
            return acct ? (acct.bankConnectionId ? <p className="text-xs text-muted">Held in {acct.name}, kept up to date by your bank.</p> : <BalanceForm account={acct} today={today} />) : null;
          })()}
          <Disclosure summary="Edit goal"><GoalForm goal={g} accounts={accounts} /></Disclosure>
          <QuickAction action={deleteGoal} fields={{ id: g.id }} variant="danger" confirm="Delete this goal? The account and its money stay.">Delete goal</QuickAction>
        </div>
      ),
    };
  });

  return (
    <>
      <PageHeader title="Accounts" action={<span className="flex items-center gap-2"><AddInModal label="+ Add" title="Add an account" icon="🏦"><AccountForm accounts={accounts} today={today} /></AddInModal><a href={(demo ? "/demo" : "/app") + "/settings"} aria-label="Settings" className="flex h-10 w-10 items-center justify-center rounded-full border border-line text-muted transition hover:text-ink">⚙︎</a></span>} />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
        {!bank && !demo && bankSetupMissing && (
          <section className="rounded-[20px] bg-warn/10 p-4 text-sm">
            <p className="font-semibold text-ink">Bank connections: settings missing <Info>Vercel → Settings → Environment Variables (Production), then redeploy.</Info></p>
            <ul className="mt-1 list-disc pl-5 font-mono text-xs text-ink">{bankSetupMissing.map((m) => <li key={m}>{m}</li>)}</ul>
          </section>
        )}

        <StaleBanks snapshot={snapshot} base={demo ? "/demo" : "/app"} />

        {/* The whole picture: what you have vs what you owe */}
        <section className="hero-dark overflow-hidden" aria-label="Net worth">
          <div className="p-4 sm:p-5">
          <h2 className="text-base font-bold text-ink">Net worth <Info label="Net worth">Everything you own minus everything you owe. Add up your cash and savings, then subtract what&apos;s on your credit cards and loans. Watching it grow over time is one of the simplest signs of progress.</Info></h2>
          <p className={`mt-1 font-num text-6xl leading-none tracking-tight tabular ${assets - owed < 0 ? "text-danger" : "text-display"}`}><CountUpMoney cents={assets - owed} whole sign={assets - owed < 0} /></p>
          <p className="mt-1 text-sm text-muted">
            Everything you have minus what you owe · Have <Money cents={assets} whole className="font-semibold text-ink" /> · Owe <Money cents={owed} whole className="font-semibold text-ink" />
          </p>
          <UpdatedAgo snapshot={snapshot} className="mt-1" />
          <div className="mt-3 space-y-1.5">
            <div className="flex h-3 gap-0.5 overflow-hidden rounded-full bg-surface-3" aria-hidden>
              <span className="bg-[#7fd39a]" style={{ width: `${(cash / scale) * 100}%` }} />
              <span className="bg-[#6fa3d6]" style={{ width: `${(saved / scale) * 100}%` }} />
            </div>
            <div className="flex h-3 gap-0.5 overflow-hidden rounded-full bg-surface-3" aria-hidden>
              <span className="bg-[#d9a441]" style={{ width: `${(cardsOwed / scale) * 100}%` }} />
              <span className="bg-[#c8653a]" style={{ width: `${(loans / scale) * 100}%` }} />
            </div>
          </div>
          <ul className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-xs sm:grid-cols-4">
            {[
              ["bg-[#7fd39a]", "Cash", cash],
              ["bg-[#6fa3d6]", "Savings", saved],
              ["bg-[#d9a441]", "Cards", -cardsOwed],
              ["bg-[#c8653a]", "Loans", -loans],
            ].map(([cls, label, v]) => (
              <li key={label as string} className="flex items-center justify-between gap-1">
                <span className="text-muted"><span className={`mr-1 inline-block h-2 w-2 rounded-full ${cls}`} />{label}</span>
                <Money cents={v as number} whole sign={(v as number) < 0} className="font-semibold tabular text-ink" />
              </li>
            ))}
          </ul>
          </div>
          {worth.lowAhead && (() => {
            // The same "lowest ahead" Plan leads with: over Plan's range, with your usual everyday spending.
            const { cents: low, date: lowDate } = worth.lowAhead;
            const under = low < snapshot.settings.cashFloorCents;
            return (
              <Link href={`${demo ? "/demo" : "/app"}/plan`} className="flex items-center justify-between gap-3 border-t border-line px-4 py-3 text-sm transition hover:bg-surface-2/50 sm:px-5">
                <span className="text-muted">Lowest in {snapshot.settings.defaultHorizonDays} days <Money cents={low} whole className={`font-semibold ${under ? "text-warn" : "text-ink"}`} /> <span className="text-faint">· {formatShort(lowDate)}</span></span>
                <span className="text-xs font-semibold text-brand">Plan ›</span>
              </Link>
            );
          })()}
        </section>

        {active.length === 0 ? (
          <EmptyState icon="bank" title="Add your first account">Your checking account is enough to start. Cards and savings make the forecast sharper. Connect a bank below, or use + Add. Read-only: we never move money.</EmptyState>
        ) : (
          <AccountGrid tiles={tiles} />
        )}

        <section aria-labelledby="goals-h">
          <div className="mb-2 flex items-center justify-between">
            <h2 id="goals-h" className="text-sm font-bold text-ink">Goals <Info label="Goals">Money you&apos;re setting aside for something specific, like a trip or an emergency fund. Goals with a lock (<Glyph name="🔒" size="xs" />) are protected: the app will never suggest using them to pay for something else.</Info></h2>
            <AddInModal label="+ Goal" title="Add a goal" icon="🎯"><GoalForm accounts={accounts} /></AddInModal>
          </div>
          {goalTiles.length > 0 ? <AccountGrid tiles={goalTiles} /> : <p className="text-sm text-muted">No goals yet.</p>}
        </section>

        {bank && !demo && <div id="bank" className="scroll-mt-20"><BankConnections mode={bank.mode} connections={bank.connections} redirectReady={bank.redirectReady} /></div>}

        {archived.length > 0 && (
          <Disclosure summary={`Archived (${archived.length})`}>
            <ul className="space-y-2 text-sm">
              {archived.map((a) => (
                <li key={a.id} className="flex items-center justify-between">
                  <span>{a.name}</span>
                  <QuickAction action={archiveAccount} fields={{ id: a.id, archived: "false" }} variant="secondary">Restore</QuickAction>
                </li>
              ))}
            </ul>
          </Disclosure>
        )}
      </div>
    </>
  );
}
