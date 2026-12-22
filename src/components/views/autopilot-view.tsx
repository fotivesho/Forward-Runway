import Link from "next/link";
import { ChevronRight } from "lucide-react";
import type { Account, RecurringRule } from "@/lib/engine";
import { addMonths, formatShort, startOfMonth, type ISODate } from "@/lib/dates";
import type { Snapshot } from "@/lib/data/snapshot";
import { budgetMonth, type MonthLine } from "@/lib/view/budget-month";
import { autopilot, needsLook, type AutoGroupKey, type Autopilot, type Look } from "@/lib/view/autopilot";
import { monthlyEquivalent } from "@/lib/view/dashboard";
import type { DuplicateRules } from "@/lib/view/repeats";
import type { RecurringSuggestion } from "@/lib/view/recurring";
import { CashFlowCard } from "@/components/spend-insights";
import type { FlowCardData } from "@/lib/view/flow-cards";
import { AutoHeader, AutoHero, CloseLink, FlowChart, GROUP_COLOR, GroupRow, ListHead, LookRow, Monogram, ShareBar, SortChips } from "@/components/autopilot";
import { AddButton, RecurringTiles, type RuleTile } from "@/components/spend-modals";
import { DuplicateRulesCard } from "@/components/recurring-suggestions";
import { FoundRow } from "@/components/budget-screen";
import { MerchantMatchLoader } from "@/components/smart-help";
import { QuickAction } from "@/components/form";
import { Money } from "@/components/privacy";
import { resolveLook } from "@/app/app/actions";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const monthName = (d: ISODate) => MONTHS[Number(d.slice(5, 7)) - 1]!;
const usd = (c: number) => `$${Math.round(c / 100).toLocaleString("en-US")}`;

type Part = AutoGroupKey | "in" | "moves" | "look" | "all";
const PARTS: Part[] = ["home", "bills", "subs", "save", "in", "moves", "look", "all"];
const PART_NAME: Record<Exclude<Part, "look" | "all">, string> = { home: "Housing", bills: "Bills", subs: "Subscriptions", save: "Savings & debt", in: "Money in", moves: "Moves between accounts" };
const PART_COLOR: Record<Exclude<Part, "look" | "all">, string> = { ...GROUP_COLOR, moves: "var(--color-grp-moves)" };

/** Which group a repeating item belongs in (the same rule autopilot.ts uses for this month's lines). */
function groupOf(r: RecurringRule): Exclude<Part, "look" | "all"> {
  if (r.kind === "income") return "in";
  if (r.kind === "card_payment" || r.kind === "transfer") return "moves";
  if (r.kind === "loan_payment" || r.kind === "savings_transfer") return "save";
  if (r.kind === "subscription" || r.category === "Subscriptions") return "subs";
  return r.category === "Housing" ? "home" : "bills";
}

const lookKey = (l: Look) => `${l.kind}:${l.ruleId}:${l.kind === "price_up" ? l.date : l.lastDate}`;

export interface AutoProps {
  /** In vs out, by month or pay period (shown under the bills card). */
  flow?: FlowCardData;
  snapshot: Snapshot;
  today: ISODate;
  base: string;
  part?: string;
  sort?: string;
  q?: string;
  accounts: Account[];
  hasAccounts: boolean;
  ai: boolean;
  dupes: DuplicateRules[];
  suggestions: RecurringSuggestion[];
  tile: (r: RecurringRule) => RuleTile;
  /** Everyday this month exactly as Budget counts it (your budgets, with plans). */
  everydayCents?: number;
}

/** The Autopilot tab: the month's repeating money as one picture, then groups you can open, then what needs a look. */
export function AutopilotView(p: AutoProps) {
  const { snapshot, today, base, accounts } = p;
  const here = `${base}/spend/bills`;
  const bm = budgetMonth(snapshot, today, startOfMonth(today), []);
  const a = autopilot(bm, snapshot.rules);
  const done = new Set(snapshot.corrections.filter((c) => c.kind === "preference" && c.matchKey.startsWith("look_done:")).map((c) => c.matchKey.slice("look_done:".length)));
  const looks = needsLook(snapshot.rules, snapshot.transactions, today).filter((l) => !done.has(lookKey(l)));
  const lookCount = looks.length + p.dupes.length;
  const badge = (id: string): RuleTile["badge"] => {
    const l = looks.find((x) => x.ruleId === id);
    if (!l) return undefined;
    return l.kind === "price_up" ? { text: `up ${usd(l.toCents - l.fromCents)}`, tone: "warn" } : { text: "may have stopped", tone: "warn" };
  };
  const autoTile = (r: RecurringRule): RuleTile => ({ ...p.tile(r), color: PART_COLOR[groupOf(r)], badge: badge(r.id) });
  const part = PARTS.includes(p.part as Part) ? (p.part as Part) : null;

  if (part === "look") return <LookScreen {...p} here={here} looks={looks} autoTile={autoTile} />;
  if (part === "all") return <SearchScreen {...p} here={here} autoTile={autoTile} />;
  if (part) return <GroupScreen {...p} here={here} part={part} a={a} incomeLines={bm.income.lines} autoTile={autoTile} />;

  const words = [
    looks.some((l) => l.kind === "price_up") && "price went up",
    p.dupes.length > 0 && "set up twice",
    looks.some((l) => l.kind === "stopped") && "may have stopped",
  ].filter(Boolean).join(", ");
  const nextOf = (lines: MonthLine[]) => [...lines].filter((l) => l.date).sort((x, y) => (x.date! < y.date! ? -1 : 1))[0];
  const sub = (lines: MonthLine[], noun = "next") => {
    const n = nextOf(lines);
    return `${lines.length} ${lines.length === 1 ? "item" : "items"}${n ? ` · ${noun} ${formatShort(n.date!)}` : " · all paid"}`;
  };
  // One paycheck: its own amount ("$2,500 each"), so it matches Today's paydays; the row's total is the month.
  const incomeSub = (lines: MonthLine[]) => {
    const rule = lines.length === 1 ? snapshot.rules.find((r) => r.id === lines[0]!.ruleId) : undefined;
    if (!rule || rule.amountCents === lines[0]!.cents) return sub(lines);
    const n = nextOf(lines);
    // Short enough for one line on a phone: the amount and the next date, the name is the row's own title.
    return `$${Math.round(rule.amountCents / 100).toLocaleString("en-US")} each${n ? ` · next ${formatShort(n.date!)}` : ""}`;
  };
  const moves = snapshot.rules.filter((r) => r.active !== false && groupOf(r) === "moves");
  const pay = Math.max(1, a.payCents);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      {p.ai && <MerchantMatchLoader />}
      {snapshot.rules.length === 0 ? (
        <p className="text-sm text-muted">Nothing repeats yet. Add your pay and bills, or tap a transaction and make it repeating.</p>
      ) : (
        <AutoHero a={a} monthName={monthName(bm.start)} flowHref={`${base}/spend/flow`} mode={bm.mode} budgetsCents={p.everydayCents ?? bm.everyday.cents} budgetHref={`${base}/spend`} />
      )}
      {/* In vs out: pay coming in against everything going out, by month or pay period. */}
      {p.flow && <CashFlowCard data={p.flow} />}
      <LookRow count={lookCount} href={`${here}?part=look`} words={words} />
      {a.count > 0 && (
        <div>
          <ListHead title={`${a.count} repeating`} searchHref={`${here}?part=all`} />
          <div className="mt-1">
            {bm.income.lines.length > 0 && <GroupRow href={`${here}?part=in`} name="Money in" color={GROUP_COLOR.in} sub={incomeSub(bm.income.lines)} cents={a.payCents} share={1} />}
            {a.groups.map((g) => <GroupRow key={g.key} href={`${here}?part=${g.key}`} name={g.name} color={GROUP_COLOR[g.key]} sub={sub(g.items)} cents={g.cents} share={g.cents / pay} />)}
            {moves.length > 0 && (
              <Link href={`${here}?part=moves`} className="press flex items-center gap-3 py-2.5">
                <Monogram name="Moves" color={PART_COLOR.moves} />
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] font-bold text-ink">Moves between accounts</span>
                  <span className="block text-[13px] text-muted">{moves.length} {moves.length === 1 ? "item" : "items"} · card payments and transfers, not counted twice</span>
                </span>
                <ChevronRight size={20} className="text-faint" aria-hidden />
              </Link>
            )}
          </div>
        </div>
      )}
      {p.hasAccounts && <AddButton soft what="rule" accounts={accounts} today={today} label="Add something that repeats" />}
      <FoundRow suggestions={p.suggestions} accounts={accounts} today={today} />
    </div>
  );
}

/** One group: its total, each item's share, sort, and every item (tap one for its history, to change, skip or stop it). */
function GroupScreen(p: AutoProps & { here: string; part: Exclude<Part, "look" | "all">; a: Autopilot; incomeLines: MonthLine[]; autoTile: (r: RecurringRule) => RuleTile }) {
  const { part, a, snapshot } = p;
  const lines = part === "in" ? p.incomeLines : part === "moves" ? [] : a.groups.find((g) => g.key === part)?.items ?? [];
  const inMonth = new Set(lines.map((l) => l.ruleId).filter(Boolean));
  const rules = snapshot.rules.filter((r) => r.kind !== "expense" && groupOf(r) === part);
  const tiles = rules.map(p.autoTile);
  const monthCents = (t: RuleTile) => lines.find((l) => l.ruleId === t.rule.id)?.cents ?? 0;
  const sort = ["next", "changed", "card", "az"].includes(p.sort ?? "") ? p.sort! : "big";
  const by: Record<string, (x: RuleTile, y: RuleTile) => number> = {
    big: (x, y) => monthCents(y) - monthCents(x) || y.rule.amountCents - x.rule.amountCents,
    next: (x, y) => (x.next ?? "9999") < (y.next ?? "9999") ? -1 : (x.next ?? "9999") > (y.next ?? "9999") ? 1 : 0,
    changed: (x, y) => Number(!!y.badge) - Number(!!x.badge) || monthCents(y) - monthCents(x),
    card: (x, y) => x.from.localeCompare(y.from) || monthCents(y) - monthCents(x),
    az: (x, y) => x.rule.name.localeCompare(y.rule.name),
  };
  const live = tiles.filter((t) => t.rule.active !== false && (inMonth.has(t.rule.id) || part === "moves")).sort(by[sort]);
  const later = tiles.filter((t) => t.rule.active !== false && !inMonth.has(t.rule.id) && part !== "moves").sort(by.az);
  const paused = tiles.filter((t) => t.rule.active === false).sort(by.az);
  const oneOffs = lines.filter((l) => !l.ruleId);
  const total = lines.reduce((t, l) => t + l.cents, 0);
  // A year counts each repeat by how often it comes (every 2 weeks is 26 a year, not 24); one-offs count once.
  const yearCents = lines.reduce((t, l) => {
    const r = l.ruleId ? snapshot.rules.find((x) => x.id === l.ruleId) : undefined;
    return t + (r && r.schedule.frequency !== "once" ? monthlyEquivalent(r) * 12 : l.cents);
  }, 0);
  const share = [...lines].sort((x, y) => y.cents - x.cents);
  const top3 = share.slice(0, 3).reduce((t, l) => t + l.cents, 0);
  const color = PART_COLOR[part];
  const chip = (key: string, label: string) => ({ href: `${p.here}?part=${part}${key === "big" ? "" : `&sort=${key}`}`, label, on: sort === key });
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <AutoHeader back={p.here} title={PART_NAME[part]} line={part === "moves" ? "Card payments and transfers. They move money you already counted, so they aren't added again." : <><Money cents={total} whole className="font-bold text-ink" /> this month · about <Money cents={yearCents} whole className="font-bold text-ink" /> a year · {lines.length} {lines.length === 1 ? "item" : "items"}</>} />
      {share.length > 1 && (
        <div>
          <ShareBar items={share.map((l) => ({ key: l.key, label: l.label, cents: l.cents }))} color={color} />
          <p className="mt-1.5 text-[13px] text-muted">
            {share.length > 3 ? <>Your top 3 are <b className="text-ink"><Money cents={top3} whole /></b> of <Money cents={total} whole />. </> : null}
            {share[0]!.label} alone is <Money cents={share[0]!.cents} whole />{share.length > 3 ? "" : <> of <Money cents={total} whole /></>}.
          </p>
        </div>
      )}
      {live.length > 1 && <SortChips items={[chip("big", "Biggest"), chip("next", "Next up"), chip("changed", "Changed"), chip("card", "By card"), chip("az", "A–Z")]} />}
      <RecurringTiles layout="auto" tiles={live} accounts={p.accounts} today={p.today} />
      {oneOffs.length > 0 && (
        <ul>
          {oneOffs.map((l) => (
            <li key={l.key} className="flex items-center gap-3 border-b border-line py-2.5 last:border-0">
              <Monogram name={l.label} color={color} />
              <span className="min-w-0 flex-1"><span className="block truncate text-[15px] font-bold text-ink">{l.label}</span><span className="block text-[13px] text-muted">Just this month{l.date ? ` · ${formatShort(l.date)}` : ""}</span></span>
              <Money cents={l.cents} whole className="text-[15px] font-bold text-ink" />
            </li>
          ))}
        </ul>
      )}
      {later.length > 0 && <div><p className="list-label">Not this month</p><RecurringTiles layout="auto" tiles={later} accounts={p.accounts} today={p.today} /></div>}
      {paused.length > 0 && <div><p className="list-label">Paused</p><RecurringTiles layout="auto" tiles={paused} accounts={p.accounts} today={p.today} /></div>}
    </div>
  );
}

/** Needs a look: one card per thing that changed, one tap each. */
function LookScreen(p: AutoProps & { here: string; looks: Look[]; autoTile: (r: RecurringRule) => RuleTile }) {
  const rule = (id: string) => p.snapshot.rules.find((r) => r.id === id);
  const n = p.looks.length + p.dupes.length;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <AutoHeader back={p.here} title="Needs a look" line={n === 0 ? "All clear. Nothing changed." : `${n} ${n === 1 ? "thing" : "things"} changed. One tap each.`} />
      {p.looks.map((l) => {
        const r = rule(l.ruleId);
        if (!r) return null;
        const date = l.kind === "price_up" ? l.date : l.lastDate;
        const fields = { id: l.ruleId, kind: l.kind, date };
        return (
          <section key={lookKey(l)} className="rounded-[20px] border border-line bg-surface p-3.5">
            <p className="text-[13px] font-bold uppercase tracking-wide text-out">{l.kind === "price_up" ? "Price went up" : "May have stopped"}</p>
            <RecurringTiles layout="auto" tiles={[p.autoTile(r)]} accounts={p.accounts} today={p.today} />
            <p className="mt-1 text-[15px] leading-snug text-muted">
              {l.kind === "price_up"
                ? <><Money cents={l.fromCents} /> → <Money cents={l.toCents} /> on {formatShort(l.date)}. That&apos;s about <Money cents={(l.toCents - l.fromCents) * 12} whole /> more a year.</>
                : <>No charge since {formatShort(l.lastDate)}. If you cancelled it, we&apos;ll stop planning for it.</>}
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              {l.kind === "price_up" ? (<>
                <QuickAction action={resolveLook} fields={{ ...fields, choice: "keep", cents: String(l.toCents) }} variant="primary">Keep the new price</QuickAction>
                <QuickAction action={resolveLook} fields={{ ...fields, choice: "dismiss" }} variant="secondary">Just once</QuickAction>
              </>) : (<>
                <QuickAction action={resolveLook} fields={{ ...fields, choice: "stop" }} variant="primary">I stopped it</QuickAction>
                <QuickAction action={resolveLook} fields={{ ...fields, choice: "dismiss" }} variant="secondary">Still have it</QuickAction>
              </>)}
            </div>
          </section>
        );
      })}
      <DuplicateRulesCard dupes={p.dupes} accounts={p.accounts} />
    </div>
  );
}

/** Search every repeating item by name. */
function SearchScreen(p: AutoProps & { here: string; autoTile: (r: RecurringRule) => RuleTile }) {
  const q = (p.q ?? "").trim().toLowerCase();
  const tiles = p.snapshot.rules.filter((r) => !q || r.name.toLowerCase().includes(q) || (r.category ?? "").toLowerCase().includes(q)).sort((x, y) => x.name.localeCompare(y.name)).map(p.autoTile);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <AutoHeader back={p.here} title="Everything that repeats" line={`${tiles.length} ${tiles.length === 1 ? "item" : "items"}`} />
      <form action={p.here} className="flex gap-2">
        <input type="hidden" name="part" value="all" />
        <input name="q" defaultValue={p.q ?? ""} placeholder="Search by name or category" aria-label="Search" className="field flex-1" autoFocus />
        <button type="submit" className="btn btn-secondary">Search</button>
      </form>
      <RecurringTiles layout="auto" tiles={tiles} accounts={p.accounts} today={p.today} />
    </div>
  );
}

/** See the flow: where a month's pay goes, with months to flip through and what changed since the month before. */
export function FlowView({ snapshot, today, base, month, hide }: { snapshot: Snapshot; today: ISODate; base: string; month?: string; hide: boolean }) {
  const now = startOfMonth(today);
  const pick = /^\d{4}-\d{2}$/.test(month ?? "") ? `${month}-01` : now;
  const sel = pick < addMonths(now, -3) ? addMonths(now, -3) : pick > addMonths(now, 1) ? addMonths(now, 1) : pick;
  const bm = budgetMonth(snapshot, today, sel, []);
  const a = autopilot(bm, snapshot.rules);
  const prev = autopilot(budgetMonth(snapshot, today, addMonths(sel, -1), []), snapshot.rules);
  const tabs = [-3, -2, -1, 0, 1].map((i) => addMonths(now, i));
  // What changed since the month before: each group up or down, with the item that moved most.
  // Only items in both months count, so a price change shows (not a bill that simply wasn't due last month).
  const changes = a.groups.flatMap((g) => {
    const before = prev.groups.find((x) => x.key === g.key);
    const moved = g.items.flatMap((i) => {
      const was = before?.items.find((x) => x.key === i.key);
      return was ? [{ label: i.label, d: i.cents - was.cents }] : [];
    }).sort((x, y) => Math.abs(y.d) - Math.abs(x.d));
    const d = moved.reduce((t, m) => t + m.d, 0);
    if (Math.abs(d) < 100) return [];
    return [{ name: g.name, d, why: Math.abs(moved[0]!.d) >= 100 ? moved[0]!.label : null }];
  }).sort((x, y) => Math.abs(y.d) - Math.abs(x.d)).slice(0, 3);
  const keep = -changes.reduce((t, c) => t + c.d, 0);
  const signed = (c: number) => (hide ? "$•••" : `${c > 0 ? "+" : "−"}${usd(Math.abs(c))}`);
  const name = monthName(sel);
  return (
    <section className="-mx-4 grid min-h-[85dvh] content-start gap-4 bg-pine-950 px-5 pb-28 pt-5 text-flow-ink sm:mx-0 sm:rounded-[28px] sm:pb-8">
      <div className="flex items-start justify-between gap-3">
        <h1 className="font-display text-[28px] leading-tight">Where {name} goes</h1>
        <CloseLink href={`${base}/spend/bills`} />
      </div>
      <nav aria-label="Month" className="flex rounded-full bg-flow-panel p-[3px]">
        {tabs.map((m) => (
          <Link key={m} href={m === now ? `${base}/spend/flow` : `${base}/spend/flow?month=${m.slice(0, 7)}`} aria-current={m === sel ? "page" : undefined} className={`flex-1 rounded-full py-2 text-center text-[13px] font-bold ${m === sel ? "bg-[#f6f1e4] text-[#12271a]" : "text-flow-soft"}`}>
            {monthName(m).slice(0, 3)}{m > now && <span className="font-medium"> est.</span>}
          </Link>
        ))}
      </nav>
      <p className="text-[13px] leading-snug text-flow-soft">Your income on the left flows into what leaves on its own. What&apos;s left is yours{bm.mode === "now" ? <>, and on the right, what you&apos;ve spent of it so far</> : null}.</p>
      <FlowChart a={a} mode={bm.mode} hide={hide} />
      {a.yoursCents < 0 && (
        <p className="rounded-[14px] bg-[#3a1f1c] px-3.5 py-2.5 text-[15px] text-[#ffb4a8]">What leaves on its own is <Money cents={-a.yoursCents} whole className="font-bold" /> more than your income this month.</p>
      )}
      {bm.mode === "now" && (
        <p className="flex flex-wrap gap-x-3.5 text-[13px] text-flow-soft">
          <span>Paid <Money cents={a.doneCents} whole className="text-flow-ink" /></span>
          <span>Still to come <Money cents={a.outCents - a.doneCents} whole className="text-flow-ink" /> (striped)</span>
          <span>Today {formatShort(today)}</span>
        </p>
      )}
      {changes.length > 0 && (
        <section className="rounded-[18px] bg-flow-panel px-3.5 py-3 text-[15px] leading-relaxed">
          <b>Compared with {monthName(addMonths(sel, -1))}</b>
          <br />
          {changes.map((c, i) => (
            <span key={c.name}>{i > 0 && " · "}<span className={c.d > 0 ? "text-[#f0b98d]" : "text-pine-300"}>{c.name} {signed(c.d)}</span>{c.why && <span className="text-flow-soft"> ({c.why})</span>}</span>
          ))}
          {Math.abs(keep) >= 100 && <><br /><span className="text-pine-300">That leaves you {hide ? "$•••" : usd(Math.abs(keep))} {keep < 0 ? "less" : "more"} a month.</span></>}
        </section>
      )}
      <div className="flex flex-wrap gap-2">
        {a.groups.map((g) => (
          <Link key={g.key} href={`${base}/spend/bills?part=${g.key}`} className="press inline-flex items-center gap-2 rounded-full bg-flow-panel px-3 py-1.5 text-[13px] font-semibold">
            <span aria-hidden className="size-2.5 rounded-[3px]" style={{ background: GROUP_COLOR[g.key] }} />{g.name}<ChevronRight size={14} aria-hidden />
          </Link>
        ))}
      </div>
    </section>
  );
}
