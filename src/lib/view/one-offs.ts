import type { ISODate } from "../dates";
import type { Cents } from "../money";
import type { Snapshot } from "../data/snapshot";

export interface ConfirmedOneOff {
  label: string;
  ids: string[];
  from: ISODate;
  to: ISODate;
  /** Spent, less any refunds. */
  cents: Cents;
  count: number;
}

/** Trips and one-offs you've confirmed, newest first (to show them and undo). Ties keep the order first seen. */
export function confirmedOneOffs(s: Pick<Snapshot, "transactions">): ConfirmedOneOff[] {
  const by = new Map<string, Snapshot["transactions"]>();
  for (const t of s.transactions) if (t.oneOff) by.set(t.oneOff, [...(by.get(t.oneOff) ?? []), t]);
  return [...by]
    .map(([label, txns]) => {
      const dates = txns.map((t) => t.date).sort();
      return { label, ids: txns.map((t) => t.id), from: dates[0]!, to: dates.at(-1)!, cents: txns.reduce((a, t) => a + (t.direction === "out" ? t.amountCents : -t.amountCents), 0), count: txns.length };
    })
    .sort((a, b) => (a.to < b.to ? 1 : a.to > b.to ? -1 : 0));
}
