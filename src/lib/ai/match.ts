/**
 * Smart plan matching: after a plan's date the app looks for its charge by name and category, but a
 * charge often doesn't look like the plan ("Mia's wedding" paid as "DELTA AIR 0062…", "Sam's birthday"
 * as "TST* LA PIAZZA"). For plans it couldn't match, smart help reads the nearby charges and says which
 * one it most likely was, and why. Nothing is matched until you say "That's it".
 */
import { addDays, diffDays, type ISODate } from "../dates";
import type { Snapshot } from "../data/snapshot";
import { notSpendingTxn } from "../categories";
import { planResults } from "../view/actuals";

export interface MatchCandidate { ref: string; txnId: string; date: ISODate; cents: number; description: string; category: string | null }
export interface MatchPlan { ref: string; eventId: string; title: string; date: ISODate; location: string | null; category: string; plannedCents: number; candidates: MatchCandidate[] }
export interface PlanMatch { eventId: string; title: string; date: ISODate; plannedCents: number; txnId: string; description: string; cents: number; txnDate: ISODate; why: string }

const TRAVEL = new Set(["Travel", "Flights", "Hotels", "Vacation"]);

/** Finished plans the app couldn't match, each with the charges around it that it could have been. */
export function matchCandidates(s: Snapshot, today: ISODate, perPlan = 6): MatchPlan[] {
  const results = planResults(s, today);
  const used = new Set(results.filter((r) => r.actual).map((r) => r.actual!.txnId));
  const ruledOut = new Map<string, Set<string>>();
  for (const c of s.corrections) {
    if (c.kind !== "preference" || !c.matchKey.startsWith("plan_check:")) continue;
    const v = c.value as { txnId?: string | null; not?: string[]; ok?: boolean };
    ruledOut.set(c.matchKey.slice(11), new Set([...(v.not ?? []), ...(v.ok === false && v.txnId ? [v.txnId] : [])]));
  }
  const events = new Map(s.calendarEvents.map((e) => [e.id, e]));
  const out: MatchPlan[] = [];
  let p = 0;
  let c = 0;
  for (const r of results) {
    if (r.actual) continue;
    const e = events.get(r.eventId);
    const no = ruledOut.get(r.eventId) ?? new Set<string>();
    // Trips are often paid well before (flights, hotels); everything else around the day, or a few days after.
    const early = TRAVEL.has(r.category) ? -60 : -3;
    const cands = s.transactions
      .filter((t) => t.status === "posted" && t.direction === "out" && !notSpendingTxn(t) && !used.has(t.id) && !no.has(t.id))
      .filter((t) => {
        const gap = diffDays(r.date, t.date);
        const ratio = t.amountCents / r.plannedCents;
        return gap >= early && gap <= 7 && t.date <= today && ratio >= 0.25 && ratio <= 4;
      })
      .sort((a, b) => Math.abs(Math.log(a.amountCents / r.plannedCents)) - Math.abs(Math.log(b.amountCents / r.plannedCents)))
      .slice(0, perPlan);
    if (!cands.length) continue;
    out.push({
      ref: `p${++p}`, eventId: r.eventId, title: r.title, date: r.date, location: e?.location ?? null, category: r.category, plannedCents: r.plannedCents,
      candidates: cands.map((t) => ({ ref: `c${++c}`, txnId: t.id, date: t.date, cents: t.amountCents, description: t.description, category: t.category ?? null })),
    });
    if (out.length >= 15) break;
  }
  return out;
}

/** What smart help reads: each plan, then its candidate charges. */
export function matchFacts(plans: MatchPlan[]): string {
  const usd = (cents: number) => `$${(cents / 100).toFixed(2)}`;
  return plans
    .map((p) => [
      `${p.ref} | ${p.title}${p.location ? ` @ ${p.location}` : ""} | ${p.date} | planned ${usd(p.plannedCents)} | ${p.category}`,
      ...p.candidates.map((c) => `  ${c.ref} | ${c.date} | ${c.description} | ${c.category ?? ""} | ${usd(c.cents)}`),
    ].join("\n"))
    .join("\n");
}

/** Smart help's picks, kept only for a plan and one of its own candidates, one charge per plan and per charge. */
export function checkMatches(picks: Array<{ plan: string; charge: string; why: string }>, plans: MatchPlan[]): PlanMatch[] {
  const byRef = new Map(plans.map((p) => [p.ref, p]));
  const seenPlan = new Set<string>();
  const seenTxn = new Set<string>();
  const out: PlanMatch[] = [];
  for (const k of picks) {
    const p = byRef.get(k.plan.trim());
    const cand = p?.candidates.find((c) => c.ref === k.charge.trim());
    if (!p || !cand || seenPlan.has(p.ref) || seenTxn.has(cand.txnId)) continue;
    seenPlan.add(p.ref);
    seenTxn.add(cand.txnId);
    out.push({ eventId: p.eventId, title: p.title, date: p.date, plannedCents: p.plannedCents, txnId: cand.txnId, description: cand.description, cents: cand.cents, txnDate: cand.date, why: k.why.trim().slice(0, 120) });
  }
  return out;
}

/** Still worth asking: the plan is still unmatched and the charge hasn't been ruled out or used. */
export function openMatches(saved: PlanMatch[], s: Snapshot, today: ISODate): PlanMatch[] {
  const open = new Map(matchCandidates(s, today, 50).map((p) => [p.eventId, new Set(p.candidates.map((c) => c.txnId))]));
  return saved.filter((m) => open.get(m.eventId)?.has(m.txnId) && m.date >= addDays(today, -60));
}
