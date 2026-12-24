import { addDays, addMonths, daysInMonth, diffDays, endOfMonth, formatShort, parts, startOfMonth, type ISODate } from "../dates";
import type { Cents } from "../money";
import type { OneTimeTransaction } from "../engine";
import { isRefund, notSpendingTxn } from "../categories";
import type { Snapshot } from "../data/snapshot";
import type { HistBar } from "./history";
import { fixedCategories, insights as habitInsights, spendModel } from "./patterns";
import { cleanName } from "./recurring";
import { cashFlow, monthBuckets } from "./spend";
import { moneyChanges } from "./changes";

/**
 * "Noticed": the engine that reads your money and tells you the few things worth knowing, ranked
 * by the dollars at stake. Every insight carries its evidence (bars, the charges behind it) and what
 * you can do about it, and remembers what you thought of it, so it can get sharper over time (and
 * later hand an AI a clean, structured picture rather than raw transactions).
 */
export interface Noticed {
  id: string;
  /** What kind of thing it is (for learning which kinds you find useful). */
  kind: "hot" | "creep" | "pace" | "often" | "basket" | "mix" | "small" | "regular" | "win" | "unusual" | "spike" | "double" | "net" | "price" | "payday" | "lumpy" | "subs" | "weekday" | "renewal" | "season" | "pay" | "newcharge";
  icon: string;
  tone: "good" | "warn" | "info";
  /** A few words. */
  title: string;
  /** The number that matters. */
  stat: string;
  /** One or two plain sentences with the real numbers. */
  detail: string;
  /** Dollars a month at stake: what ranks it. */
  impactCents: Cents;
  category?: string;
  /** A merchant name, to list its charges. */
  merchant?: string;
  /** Evidence: months (or charges), with the average line. */
  bars?: HistBar[];
  avgCents?: Cents;
  /** The charges it's about. */
  txnIds?: string[];
  /** What to do next (paths are relative to /app or /demo). */
  actions: Array<{ label: string; path: string }>;
  /** One tap: set this category's monthly budget (the usual amount, rounded). */
  cap?: { category: string; cents: Cents };
  /** One-tap answers right on the insight (exclude a charge, add it as a plan, hide it). */
  quick?: Quick[];
  /** A subscription price rise: smart help can draft the "keep my old price" message. */
  price?: { name: string; cents: number; oldCents: number };
}

export type Quick =
  | { kind: "exclude"; label: string; txnId: string; primary?: boolean }
  | { kind: "snooze"; label: string; days: number; primary?: boolean }
  | { kind: "plan"; label: string; plan: { title: string; date: ISODate; cents: Cents; category: string | null }; primary?: boolean }
  | { kind: "link"; label: string; path: string; primary?: boolean };

const usd = (c: Cents) => `$${Math.round(Math.abs(c) / 100).toLocaleString("en-US")}`;
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTH = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const ordinal = (n: number) => `${n}${n % 10 === 1 && n !== 11 ? "st" : n % 10 === 2 && n !== 12 ? "nd" : n % 10 === 3 && n !== 13 ? "rd" : "th"}`;
const median = (xs: number[]) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};

/** Everything you might want to know, most worth it first. Snoozed ones are left out. */
export function noticed(s: Snapshot, today: ISODate, limit = 8): Noticed[] {
  const out: Noticed[] = [];
  const thisMonth = startOfMonth(today);
  const { y, m, d } = parts(today);
  // Six full months back, then this one.
  const starts = [6, 5, 4, 3, 2, 1, 0].map((k) => addMonths(thisMonth, -k));
  const idx = (date: ISODate) => starts.findIndex((st) => date >= st && date <= endOfMonth(st));
  const spend = s.transactions.filter((t) => t.status === "posted" && !t.oneOff && !notSpendingTxn(t) && t.date >= starts[0]! && t.date <= today);
  const cat = (t: OneTimeTransaction) => t.category?.trim() || "Uncategorized";
  // Fixed costs (loans, rent, bills) and big rare costs (car repairs) aren't habits: no pace or trend for them.
  const model = spendModel(s, today);
  const fixed = fixedCategories(s, today);
  const rare = new Set(model?.lumpy.map((l) => l.category) ?? []);
  const habit = (c: string) => !fixed.has(c) && !rare.has(c);
  const by = new Map<string, number[]>();
  const counts = new Map<string, number[]>();
  // Spent by this day of the month, each month (to compare "so far" with like for like).
  const byNow = new Map<string, number[]>();
  for (const t of spend) {
    const i = idx(t.date);
    if (i < 0) continue;
    const sign = t.direction === "out" ? 1 : isRefund(t) ? -1 : 0;
    if (!sign) continue;
    const arr = by.get(cat(t)) ?? new Array(7).fill(0);
    arr[i] += sign * t.amountCents;
    by.set(cat(t), arr);
    if (parts(t.date).d <= d) {
      const e = byNow.get(cat(t)) ?? new Array(7).fill(0);
      e[i] += sign * t.amountCents;
      byNow.set(cat(t), e);
    }
    if (sign > 0) {
      const n = counts.get(cat(t)) ?? new Array(7).fill(0);
      n[i] += 1;
      counts.set(cat(t), n);
    }
  }
  const barsFor = (arr: number[], projected?: number): HistBar[] => {
    const first = arr.findIndex((v) => v > 0);
    return starts
      .map((st, i) => ({ st, i }))
      .filter(({ i }) => i >= Math.max(0, first) || i === 6)
      .map(({ st, i }) => {
        const mm = parts(st).m - 1;
        return i === 6
          ? { key: st, label: MON[mm]!, title: projected ? `${MONTH[mm]}, likely` : `${MONTH[mm]} so far`, cents: Math.max(0, projected ?? arr[6]!), doneCents: Math.max(0, arr[6]!), kind: "now" as const }
          : { key: st, label: MON[mm]!, title: MONTH[mm]!, cents: Math.max(0, arr[i]!), kind: "past" as const };
      });
  };
  const monthName = (i: number) => MONTH[parts(starts[i]!).m - 1]!;
  // No cap at or under what's already spent this month: it would be broken the moment you set it.
  const capAt = (c: string, avg: number, arr: number[]) => {
    const cents = Math.max(1_000, Math.round(avg / 1_000) * 1_000);
    return arr[6]! >= cents ? undefined : { category: c, cents };
  };
  const told = new Set<string>();

  for (const [c, arr] of by) {
    if (!habit(c)) continue;
    const n = counts.get(c)!;
    const first = arr.findIndex((v) => v > 0);
    if (first < 0 || first > 5) continue;
    const full = arr.slice(first, 6);
    const fullN = n.slice(first, 6);

    // Running hot: two or three months in a row well above what was usual before. Each of those months
    // has a few charges, so it's a change in habit, not one big shop.
    for (const run of [3, 2]) {
      const before = arr.slice(first, 6 - run);
      if (before.length < 2) continue;
      const usual = median(before);
      if (usual < 2_000) continue;
      const months = arr.slice(6 - run, 6);
      const high = months.every((v) => v >= Math.max(usual * 1.25, usual + 4_000)) && n.slice(6 - run, 6).every((k) => k >= 2);
      if (!high) continue;
      const extra = Math.round(months.reduce((a, b) => a + b, 0) / run - usual);
      out.push({
        id: `hot-${c}-${starts[5]}`, kind: "hot", icon: c, tone: "warn", category: c,
        title: `${c} has run high for ${run} months`,
        stat: `+${usd(extra)}/mo`,
        detail: `${(() => { const each = months.map((v, j) => `${monthName(6 - run + j)} ${usd(v)}`); return each.slice(0, -1).join(", ") + " and " + each[each.length - 1]; })()}, against about ${usd(usual)} a month from ${monthName(first)} to ${monthName(5 - run)}. That's about ${usd(extra)} more a month.`,
        impactCents: extra, bars: barsFor(arr), avgCents: Math.round(usual), actions: [], cap: capAt(c, usual, arr),
      });
      told.add(`hot-${c}`);
      break;
    }

    // Creeping up: three months in a row, each higher, from a real starting point.
    const [a, b, last] = [arr[3]!, arr[4]!, arr[5]!];
    if (!told.has(`hot-${c}`) && first <= 3 && a >= 5_000 && b >= a * 0.9 && last >= b && last >= a * 1.2 && last - a >= 3_000 && n.slice(3, 6).every((k) => k >= 2)) {
      out.push({
        id: `creep-${c}-${starts[5]}`, kind: "creep", icon: c, tone: "warn", category: c,
        title: `${c} keeps creeping up`,
        stat: `+${usd(Math.round(last / 100) * 100 - Math.round(a / 100) * 100)} since ${monthName(3).slice(0, 3)}`, // from the two rounded numbers in the detail
        detail: `It's climbed three months running, from about ${usd(a)} in ${monthName(3)} to ${usd(last)} last month.`,
        impactCents: last - a, bars: barsFor(arr), avgCents: Math.round(median(full)), actions: [], cap: capAt(c, median(full), arr),
      });
    }

    // This month against past months, like for like: what you'd spent by this same day. Only for things
    // you buy often, never because of one big charge, and only when it's beyond anything in recent months
    // (a real break from your trend, not a normal swing).
    const usualN = median(fullN);
    const monthEnd = daysInMonth(y, m);
    if (full.length >= 3 && usualN >= 4 && d >= 8 && d <= monthEnd - 2) {
      const pastByNow = byNow.get(c)?.slice(first, 6) ?? [0];
      const usualByNow = median(pastByNow);
      const highestByNow = Math.max(...pastByNow);
      const nowList = spend.filter((t) => t.direction === "out" && t.date >= thisMonth && cat(t) === c);
      const soFar = byNow.get(c)?.[6] ?? 0;
      const biggest = Math.max(0, ...nowList.map((t) => t.amountCents));
      const breaks = soFar > highestByNow && soFar >= usualByNow * 1.3 && soFar - usualByNow >= 5_000 && nowList.length >= 3 && biggest <= soFar * 0.5;
      if (breaks) {
        const usual = median(full);
        // Past the middle of the month: say where it's heading. What's left is what you usually spend in
        // the rest of a month (not today's pace stretched out), so one busy week doesn't inflate it.
        const rest = median(full.map((v, k) => Math.max(0, v - pastByNow[k]!)));
        const projected = Math.round(soFar + rest);
        const late = d * 2 >= monthEnd && projected >= usual * 1.25 && projected - usual >= 5_000;
        out.push({
          id: `pace-${c}-${thisMonth}`, kind: "pace", icon: c, tone: "warn", category: c,
          title: late ? `${c} is heading for a big month` : `${c} is ahead of usual`,
          stat: late ? `~${usd(projected)}` : `+${usd(soFar - usualByNow)}`,
          detail: late
            ? `${usd(soFar)} already, more than you'd normally spend by the ${ordinal(d)} (about ${usd(usualByNow)}). An ordinary rest of ${MONTH[m - 1]} puts it near ${usd(projected)}, against a usual ${usd(usual)}.`
            : `${usd(soFar)} already across ${nowList.length} charges. By now you'd usually be near ${usd(usualByNow)}.`,
          impactCents: late ? projected - Math.round(usual) : soFar - usualByNow,
          bars: barsFor(arr, late ? projected : undefined), avgCents: Math.round(usual), txnIds: nowList.map((t) => t.id), actions: [], cap: capAt(c, usual, arr),
        });
      }
    }

    // A win: last month well under usual.
    const usualBefore = median(arr.slice(first, 5));
    if (arr.slice(first, 5).length >= 2 && median(n.slice(first, 5)) >= 2 && last > 0 && last <= usualBefore * 0.75 && usualBefore - last >= 5_000) {
      out.push({
        id: `win-${c}-${starts[5]}`, kind: "win", icon: c, tone: "good", category: c,
        title: `${c} down last month`,
        stat: `${usd(usualBefore - last)} less`,
        detail: `${usd(last)} last month, against a usual ${usd(usualBefore)}. You kept ${usd(usualBefore - last)}.`,
        impactCents: usualBefore - last, bars: barsFor(arr), avgCents: Math.round(usualBefore), actions: [],
      });
    }
  }

  // Habits that changed: going more often, or each trip costing more. Last 30 days against the 90 before.
  const outs = spend.filter((t) => t.direction === "out" && habit(cat(t)));
  const longEnough = spend.some((t) => t.date <= addDays(today, -100));
  if (longEnough) {
    const recentFrom = addDays(today, -29);
    const priorFrom = addDays(today, -119);
    const stats = new Map<string, { now: number[]; before: number[] }>();
    for (const t of outs) {
      if (t.date < priorFrom) continue;
      const e = stats.get(cat(t)) ?? { now: [], before: [] };
      (t.date >= recentFrom ? e.now : e.before).push(t.amountCents);
      stats.set(cat(t), e);
    }
    for (const [c, e] of stats) {
      const usualN = e.before.length / 3;
      const nowN = e.now.length;
      const each = median(e.now);
      const was = median(e.before);
      // More often.
      if (usualN >= 2 && nowN >= usualN * 1.5 && nowN - usualN >= 4) {
        const extra = Math.round((nowN - usualN) * each);
        if (extra >= 3_000) {
          out.push({
            id: `often-${c}-${today.slice(0, 7)}`, kind: "often", icon: c, tone: "warn", category: c,
            title: `${c} more often`,
            stat: `${nowN}×`,
            detail: `${nowN} times in the last 30 days, against about ${Math.round(usualN)} usually. At about ${usd(each)} each, the extra ones came to ${usd(extra)}.`,
            impactCents: extra, actions: [],
          });
        }
      }
      // Each one costs more (the typical charge, so one big shop doesn't count).
      if (nowN >= 4 && e.before.length >= 6 && each >= was * 1.25 && each - was >= 1_000) {
        const same = nowN <= usualN * 1.25 && nowN >= usualN * 0.75;
        out.push({
          id: `basket-${c}-${today.slice(0, 7)}`, kind: "basket", icon: c, tone: "warn", category: c,
          title: `${c} costs more each time`,
          stat: `+${usd(each - was)}`,
          detail: `A typical one is ${usd(each)} lately, up from ${usd(was)}. ${same ? `You're going about as often (${nowN} in 30 days), so it's what's in each one that grew.` : `${nowN} in the last 30 days, against about ${Math.round(usualN)} before.`}`,
          impactCents: Math.round((each - was) * nowN), actions: [],
        });
      }
    }

    // Eating out vs cooking: the share of food money going to restaurants, last 60 days against the 120 before.
    const eatOut = /dining|restaurant|takeout|take-out|fast food|bars|nightlife|coffee|food & drink|food and drink/i;
    const cook = /grocer|supermarket/i;
    const share = (from: ISODate, to: ISODate) => {
      let o = 0;
      let g = 0;
      for (const t of outs) {
        if (t.date < from || t.date > to) continue;
        if (eatOut.test(cat(t))) o += t.amountCents;
        else if (cook.test(cat(t))) g += t.amountCents;
      }
      return { o, g, total: o + g, pct: o + g > 0 ? o / (o + g) : 0 };
    };
    const nowMix = share(addDays(today, -59), today);
    const wasMix = share(addDays(today, -179), addDays(today, -60));
    if (nowMix.g > 0 && wasMix.g > 0 && nowMix.total >= 20_000 && wasMix.total >= 40_000) {
      const shift = nowMix.pct - wasMix.pct;
      const monthly = nowMix.total / 2;
      // Eating out more says the same as an eating-out category already running high: that one card is enough.
      const said = shift > 0 && out.some((x) => (x.kind === "creep" || x.kind === "hot") && !!x.category && eatOut.test(x.category));
      if (Math.abs(shift) >= 0.1 && !said) {
        const more = shift > 0;
        out.push({
          id: `mix-${today.slice(0, 7)}`, kind: "mix", icon: more ? "Dining" : "Groceries", tone: more ? "warn" : "good",
          title: more ? "Eating out more, cooking less" : "Cooking more, eating out less",
          stat: `${more ? "+" : "−"}${usd(Math.abs(shift) * monthly)}/mo`,
          detail: `${Math.round(nowMix.pct * 100)}% of your food money went to eating out in the last two months, ${more ? "up" : "down"} from ${Math.round(wasMix.pct * 100)}% before. That's about ${usd(Math.abs(shift) * monthly)} a month ${more ? "more on restaurants than your old mix" : "kept compared with your old mix"}.`,
          impactCents: Math.round(Math.abs(shift) * monthly), actions: [],
        });
      }
    }
  }

  // Small things that add up: under $20 each, last 30 days.
  const small = outs.filter((t) => t.date > addDays(today, -30) && t.amountCents < 2_000);
  const smallCents = small.reduce((a, t) => a + t.amountCents, 0);
  if (small.length >= 15 && smallCents >= 15_000) {
    const tally = new Map<string, number>();
    for (const t of small) tally.set(cat(t), (tally.get(cat(t)) ?? 0) + 1);
    const top = [...tally].sort((p, q) => q[1] - p[1]).slice(0, 2).map(([k, v]) => `${k.toLowerCase()} (${v})`);
    const everyday = outs.filter((t) => t.date > addDays(today, -30)).reduce((a, t) => a + t.amountCents, 0);
    out.push({
      id: `small-${today.slice(0, 7)}`, kind: "small", icon: "spend", tone: "info",
      title: `${small.length} small buys added up`,
      stat: usd(smallCents),
      detail: `Under $20 each, ${small.length} of them in the last 30 days, mostly ${top.join(" and ")}. That's ${Math.round((smallCents / Math.max(1, everyday)) * 100)}% of your everyday spending, and easy to miss one at a time.`,
      impactCents: Math.round(smallCents / 4), txnIds: small.map((t) => t.id), actions: [],
    });
  }

  // A new regular: a place you'd never been before the last two months and now go to a lot.
  const firstSeen = new Map<string, ISODate>();
  for (const t of s.transactions) {
    if (t.status !== "posted" || t.direction !== "out") continue;
    const key = cleanName(t.description);
    if (key && (!firstSeen.has(key) || t.date < firstSeen.get(key)!)) firstSeen.set(key, t.date);
  }
  const regulars = new Map<string, OneTimeTransaction[]>();
  for (const t of outs) {
    const key = cleanName(t.description);
    if (!key || firstSeen.get(key)! < addDays(today, -60) || !longEnough) continue;
    regulars.set(key, [...(regulars.get(key) ?? []), t]);
  }
  for (const [key, list] of regulars) {
    const total = list.reduce((a, t) => a + t.amountCents, 0);
    if (list.length < 4 || total < 4_000) continue;
    out.push({
      id: `regular-${key}`, kind: "regular", icon: cat(list[0]!), tone: "info", merchant: list[0]!.description, category: cat(list[0]!),
      title: `New regular: ${list[0]!.description}`,
      stat: `${list.length} visits`,
      detail: `First on ${formatShort(firstSeen.get(key)!)}, and ${list.length} times since for ${usd(total)}.`,
      impactCents: Math.round(total / 2), txnIds: list.map((t) => t.id), actions: [],
    });
  }

  // An unusually big charge in the last 30 days, for its category.
  const recentOut = spend.filter((t) => t.direction === "out" && t.date > addDays(today, -30));
  for (const t of recentOut) {
    if (fixed.has(cat(t))) continue;
    const peers = spend.filter((x) => x.direction === "out" && cat(x) === cat(t) && x.id !== t.id).map((x) => x.amountCents);
    if (peers.length < 4) continue;
    const med = median(peers);
    if (t.amountCents >= Math.max(10_000, med * 3)) {
      out.push({
        id: `unusual-${t.id}`, kind: "unusual", icon: cat(t), tone: "info", category: cat(t),
        title: `Big one: ${t.description}`,
        stat: usd(t.amountCents),
        detail: `${formatShort(t.date)}, about ${Math.round(t.amountCents / Math.max(1, med))}× a typical ${cat(t)} charge (${usd(med)}). Work or reimbursed? Exclude it.`,
        impactCents: Math.round((t.amountCents - med) / 3), txnIds: [t.id], actions: [],
        quick: [{ kind: "exclude", label: "Exclude", txnId: t.id, primary: true }, { kind: "snooze", label: "Looks right", days: 3650 }],
      });
    }
  }

  // A merchant you're visiting a lot more than usual this month.
  const merchants = new Map<string, { name: string; now: OneTimeTransaction[]; before: number; beforeCents: number }>();
  for (const t of spend) {
    if (t.direction !== "out") continue;
    const key = cleanName(t.description);
    if (!key) continue;
    const e = merchants.get(key) ?? { name: t.description, now: [], before: 0, beforeCents: 0 };
    if (t.date >= thisMonth) e.now.push(t);
    else if (t.date >= starts[3]!) {
      e.before += 1;
      e.beforeCents += t.amountCents;
    }
    merchants.set(key, e);
  }
  for (const [key, e] of merchants) {
    const usualCount = e.before / 3;
    const nowCents = e.now.reduce((a, t) => a + t.amountCents, 0);
    // Already told as this category's pace or frequency.
    const cat0 = e.now[0] ? cat(e.now[0]) : "";
    if (out.some((n) => n.category === cat0 && (n.kind === "pace" || n.kind === "often"))) continue;
    if (e.now.length >= 4 && e.now.length >= usualCount * 2 && nowCents >= 5_000) {
      out.push({
        id: `spike-${key}-${thisMonth}`, kind: "spike", icon: e.now[0]!.category ?? "spend", tone: "warn", merchant: e.name, category: e.now[0]!.category ?? undefined,
        title: `${e.name}, ${e.now.length} times`,
        stat: usd(nowCents),
        detail: `${e.now.length} charges this month for ${usd(nowCents)}${usualCount >= 0.5 ? `, against about ${Math.round(usualCount)} a month before` : ", more than ever before"}.`,
        impactCents: nowCents - Math.round(e.beforeCents / 3), txnIds: e.now.map((t) => t.id), actions: [],
      });
    }
  }

  // The same charge twice within two days: worth checking it wasn't billed twice.
  const seen = new Set<string>();
  for (const t of recentOut) {
    if (t.amountCents < 500 || seen.has(t.id)) continue;
    const twin = recentOut.find((x) => x.id !== t.id && !seen.has(x.id) && x.amountCents === t.amountCents && cleanName(x.description) === cleanName(t.description) && Math.abs(diffDays(x.date, t.date)) <= 2);
    if (!twin) continue;
    // A habit at a set price (the same coffee most days) isn't a double charge.
    const same = spend.filter((x) => x.direction === "out" && x.amountCents === t.amountCents && cleanName(x.description) === cleanName(t.description) && x.date > addDays(today, -90));
    if (same.length > 3) continue;
    seen.add(t.id).add(twin.id);
    out.push({
      id: `double-${t.id}-${twin.id}`, kind: "double", icon: "card", tone: "warn",
      title: `Charged twice? ${t.description}`,
      stat: usd(t.amountCents),
      detail: `${usd(t.amountCents)} on ${formatShort(twin.date < t.date ? twin.date : t.date)} and again on ${formatShort(twin.date < t.date ? t.date : twin.date)}. Bought it once? Ask your bank to reverse one.`,
      impactCents: t.amountCents, txnIds: [t.id, twin.id], actions: [],
      quick: [{ kind: "snooze", label: "I'll check it", days: 14, primary: true }, { kind: "snooze", label: "Not a double", days: 3650 }],
    });
  }

  // Last month, money out beat money in.
  const flow = cashFlow(s, today, monthBuckets(today, 2))[0];
  if (flow && flow.inCents > 0 && flow.outCents - flow.savingsCents > flow.inCents) {
    const gap = flow.outCents - flow.savingsCents - flow.inCents;
    out.push({
      id: `net-${flow.start}`, kind: "net", icon: "cash", tone: "warn",
      title: `${MONTH[parts(flow.start).m - 1]} spent more than it earned`,
      stat: `−${usd(gap)}`,
      detail: `${usd(flow.inCents)} came in and ${usd(flow.outCents - flow.savingsCents)} went out, not counting savings.`,
      impactCents: gap, actions: [{ label: "See the month", path: "/spend" }],
    });
  }

  // Habits from the spending model: payday splurges, big rare costs, subscriptions and their prices.
  for (const h of habitInsights(s, today, model)) {
    const kind = h.id.startsWith("lumpy") ? "lumpy" : h.id.startsWith("price") ? "price" : h.id === "subs" ? "subs" : h.id === "payday" ? "payday" : h.id === "weekday" ? "weekday" : null;
    if (!kind) continue;
    const dollars = Number(h.stat.replace(/[^\d.]/g, "")) * 100 || 0;
    const impact = kind === "lumpy" ? dollars / 4 : kind === "price" ? dollars : kind === "subs" ? dollars / 12 / 6 : kind === "payday" ? 3_000 : 500;
    const lumpy = kind === "lumpy" ? model?.lumpy.find((l) => h.id === `lumpy-${l.category}`) : undefined;
    const when = lumpy ? (lumpy.nextAround > today ? lumpy.nextAround : addDays(today, 7)) : null;
    const quick: Quick[] =
      kind === "price" ? [{ kind: "link", label: "Review subscription", path: "/spend#bills", primary: true }, { kind: "snooze", label: "Hide", days: 3650 }]
      : lumpy && when ? [{ kind: "plan", label: `Plan for it · ${formatShort(when)}`, plan: { title: `${lumpy.category} (expected)`, date: when, cents: Math.round(lumpy.avgCents / 100) * 100, category: lumpy.category }, primary: true }]
      : [];
    out.push({
      id: h.id, kind, icon: kind === "price" || kind === "subs" ? "Subscriptions" : kind === "lumpy" ? (lumpy?.category ?? "save") : kind === "payday" ? "income" : "plan",
      tone: h.tone, title: h.title, stat: h.stat, detail: h.detail, impactCents: Math.round(impact),
      actions: kind === "subs" ? [{ label: "See your bills", path: "/spend#bills" }] : [], quick, ...(h.price ? { price: h.price } : {}),
    });
  }

  // Money in and out that changed: a paycheck off from usual or missing, a new monthly charge.
  for (const c of moneyChanges(s, today)) {
    const quick: Quick[] = c.kind === "pay"
      ? [{ kind: "link", label: "Update it", path: "/spend#bills", primary: true }, { kind: "snooze", label: "It's fine", days: 3650 }]
      : [{ kind: "link", label: "Add as a bill", path: "/spend#found", primary: true }, { kind: "snooze", label: "Hide", days: 3650 }];
    out.push({
      id: c.id, kind: c.kind, icon: c.kind === "pay" ? "income" : c.category ?? "Subscriptions", tone: c.tone, title: c.title, stat: c.stat, detail: c.detail,
      impactCents: c.impactCents, txnIds: c.txnIds, actions: [], quick, ...(c.merchant ? { merchant: c.merchant } : {}),
    });
  }

  // Bills that come once a year or every three months: too far apart for the repeating-bill finder.
  // Yearly from one charge 10–12 months back that reads like a renewal; quarterly from three or more, evenly apart.
  const far = new Map<string, OneTimeTransaction[]>();
  for (const t of s.transactions) {
    if (t.status !== "posted" || t.direction !== "out" || t.amountCents < 5_000 || t.date < addDays(today, -400) || t.date >= today || t.calendarEventId || notSpendingTxn(t)) continue;
    const k = cleanName(t.description);
    if (k) far.set(k, [...(far.get(k) ?? []), t]);
  }
  const ruleNames = s.rules.filter((r) => r.active !== false).map((r) => cleanName(r.name)).filter((r) => r.length > 0);
  // Money back from the same name (a refunded renewal) means there's nothing to expect.
  const refunded = new Set(s.transactions.filter((t) => t.direction === "in" && t.date >= addDays(today, -400)).map((t) => cleanName(t.description)));
  for (const [name, raw] of far) {
    if (ruleNames.some((r) => r.includes(name) || name.includes(r)) || refunded.has(name)) continue;
    if (raw.some((t) => NOT_BILLS.has(t.category ?? ""))) continue;
    // A repeating item in the same category at about the same amount already covers it, whatever it's called.
    const amt = raw[raw.length - 1]!.amountCents;
    if (s.rules.some((r) => r.active !== false && r.kind !== "income" && !!r.category && r.category === raw[0]!.category && Math.abs(r.amountCents - amt) <= amt * 0.1)) continue;
    const list = [...raw].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    const last = list[list.length - 1]!;
    const age = diffDays(last.date, today);
    const amounts = list.map((t) => t.amountCents);
    const yearly = list.length === 1 && age >= 300 && age <= 365 && YEARLY.test(`${last.description} ${last.category ?? ""}`);
    const quarterly = list.length >= 3 && age <= 100 && Math.max(...amounts) <= Math.min(...amounts) * 1.2 && list.slice(1).every((t, i) => { const g = diffDays(list[i]!.date, t.date); return g >= 80 && g <= 100; });
    const half = list.length === 2 && age <= 195 && Math.max(...amounts) <= Math.min(...amounts) * 1.2 && diffDays(list[0]!.date, last.date) >= 170 && diffDays(list[0]!.date, last.date) <= 195;
    if (!yearly && !quarterly && !half) continue;
    const next = yearly ? addMonths(last.date, 12) : half ? addMonths(last.date, 6) : addDays(last.date, 91);
    const when = next < today ? today : next;
    out.push({
      id: `far-${name}-${when}`, kind: "renewal", icon: last.category ?? "Subscriptions", tone: "info",
      title: yearly ? `${last.description} may renew soon` : half ? `${last.description} comes twice a year` : `${last.description} comes every 3 months`,
      stat: usd(last.amountCents),
      detail: yearly
        ? `You paid ${usd(last.amountCents)} about a year ago (${formatShort(last.date)}) and nothing since. If it's yearly, it comes again around ${formatShort(when)}.`
        : `${list.length} charges about ${half ? 6 : 3} months apart, around ${usd(last.amountCents)} each. The next is likely around ${formatShort(when)}.`,
      impactCents: Math.round(last.amountCents / 3), txnIds: list.map((t) => t.id), actions: [],
      quick: [
        { kind: "plan", label: `Plan for it · ${formatShort(when)}`, plan: { title: `${last.description} (expected)`, date: when, cents: Math.round(last.amountCents / 100) * 100, category: last.category ?? null }, primary: true },
        { kind: "snooze", label: "Not repeating", days: 3650 },
      ],
    });
  }

  // Yearly memory you can see: a category that ran well above its usual month this time last year
  // (December gifts). Said as a card, with a plan to tap, instead of quietly raising the forecast.
  const target = parts(today).d <= 20 ? startOfMonth(today) : startOfMonth(addMonths(startOfMonth(today), 1));
  const lastYear = startOfMonth(addMonths(target, -12));
  const since = Array.from({ length: 10 }, (_, k) => startOfMonth(addMonths(lastYear, k + 1))).filter((mm) => endOfMonth(mm) < today);
  if (since.length >= 8) {
    const ms = [lastYear, ...since];
    const totals = new Map<string, number[]>();
    for (const t of s.transactions) {
      if (t.status !== "posted" || t.direction !== "out" || t.oneOff || notSpendingTxn(t) || !t.category?.trim() || fixed.has(cat(t))) continue;
      const k = ms.findIndex((mm) => t.date >= mm && t.date <= endOfMonth(mm));
      if (k < 0) continue;
      const arr = totals.get(cat(t)) ?? new Array<number>(ms.length).fill(0);
      arr[k]! += t.amountCents;
      totals.set(cat(t), arr);
    }
    const name = MONTH[parts(target).m - 1]!;
    const high = [...totals.entries()]
      .map(([c, arr]) => ({ c, was: arr[0]!, usual: median(arr.slice(1)) }))
      // (Not a category a renewal card above already speaks for.)
      .filter((x) => x.was >= Math.max(x.usual * 1.75, x.usual + 10_000) && !out.some((n) => n.kind === "renewal" && n.icon === x.c))
      .sort((a, b) => b.was - b.usual - (a.was - a.usual))
      .slice(0, 2);
    for (const x of high) {
      const extra = Math.round((x.was - x.usual) / 1_000) * 1_000;
      const when = addDays(target, 9) < today ? today : addDays(target, 9);
      out.push({
        id: `season-${x.c}-${target}`, kind: "season", icon: x.c, tone: "info",
        title: `Last ${name} ran high on ${x.c}`,
        stat: usd(x.was),
        detail: `You spent ${usd(x.was)} on ${x.c} last ${name}, against ${x.usual < 1_000 ? "almost nothing" : `about ${usd(x.usual)}`} in a usual month. If it's coming again, planning ${usd(extra)} for it keeps the month on track.`,
        impactCents: Math.round((x.was - x.usual) / 3), actions: [],
        quick: [
          { kind: "plan", label: `Plan ${usd(extra)} for it`, plan: { title: `${x.c} (${name})`, date: when, cents: extra, category: x.c }, primary: true },
          { kind: "snooze", label: "Not this year", days: 330 },
        ],
      });
    }
  }

  // Snoozed ones stay away until their time is up; kinds you've said aren't useful rank lower.
  const snoozed = new Map<string, string>();
  const rating = new Map<string, number>();
  for (const c of s.corrections) {
    if (c.kind !== "preference") continue;
    if (c.matchKey.startsWith("insight_snooze:")) snoozed.set(c.matchKey.slice(15), String((c.value as { until?: string }).until ?? "9999-12-31"));
    if (c.matchKey.startsWith("insight_rating:")) {
      const v = c.value as { kind?: string; useful?: boolean };
      if (v.kind) rating.set(v.kind, (rating.get(v.kind) ?? 0) + (v.useful ? 1 : -1));
    }
  }
  const weight = { warn: 1, info: 0.6, good: 0.55 } as const;
  // One story per category: the strongest one.
  const storied = new Set<string>();
  return out
    .filter((n) => !(snoozed.get(n.id) && snoozed.get(n.id)! >= today))
    .map((n) => ({ n, score: n.impactCents * weight[n.tone] * Math.pow(1.4, Math.max(-3, Math.min(3, rating.get(n.kind) ?? 0))) }))
    .sort((a, b) => b.score - a.score)
    .filter(({ n }) => {
      if (!n.category || n.kind === "unusual" || n.kind === "double") return true;
      if (storied.has(n.category)) return false;
      storied.add(n.category);
      return true;
    })
    .slice(0, limit)
    .map(({ n }) => n);
}

/** Words that mark a charge as the kind that comes once a year. */
const YEARLY = /\b(annual|yearly|renew(al)?|membership|insurance|registration|licen[cs]e|domain|tuition|dues)\b/i;
/** Outings and shopping are never a bill, however evenly they fall. */
const NOT_BILLS = new Set(["Dining", "Coffee", "Groceries", "Shopping", "Entertainment", "Travel", "Transport", "Personal care", "Gifts"]);

/** Each kind's time frame, so a card always says which window its number is about. */
const FRAME: Record<Noticed["kind"], string> = {
  hot: "Last few months", creep: "Last few months", pace: "This month", often: "This month", basket: "This month",
  mix: "This month", small: "This month", regular: "New pattern", win: "Last month", unusual: "This month",
  spike: "This month", double: "Check this", net: "In vs out", price: "Price change", payday: "Around payday",
  lumpy: "Coming up", renewal: "Coming up", season: "This time last year", subs: "Subscriptions", weekday: "Your week", pay: "Your pay", newcharge: "New charge",
};

/** The card's eyebrow: its time frame, and the category when there is one ("This month · Dining"). */
export function noticedFrame(n: Pick<Noticed, "kind" | "category">): string {
  const when = FRAME[n.kind];
  return n.category && !when.toLowerCase().includes(n.category.toLowerCase()) ? `${when} · ${n.category}` : when;
}

/** The weekly digest: the top few insights as cards (the full list stays below). */
export function digest<T extends Noticed>(items: T[], max = 6): T[] {
  return items.slice(0, max);
}

/**
 * One answer per category: where Insights already says how a category is running ("run high for 3 months,
 * +$225/mo"), the habit list says the same thing in the same numbers instead of its own "creeping up".
 */
export function sameAsNoticed<T extends { id: string; title: string; stat: string; detail: string }>(items: T[], s: Snapshot, today: ISODate): T[] {
  const told = noticed(s, today, 50).filter((n) => (n.kind === "hot" || n.kind === "creep") && n.category);
  return items.map((it) => {
    const n = it.id.startsWith("creep-") ? told.find((x) => x.category === it.id.slice(6)) : undefined;
    return n ? { ...it, title: n.title, stat: n.stat, detail: n.detail } : it;
  });
}
