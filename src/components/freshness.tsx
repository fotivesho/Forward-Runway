"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { RefreshCw } from "lucide-react";
import type { Snapshot } from "@/lib/data/snapshot";
import { SyncButton } from "./sync-button";

/** Bank accounts that haven't updated in this long are called out (banks sync a few times a day). */
const STALE_HOURS = 12;

export function agoText(iso: string | null | undefined, nowMs: number): string | null {
  if (!iso) return null;
  const mins = Math.max(0, Math.round((nowMs - Date.parse(iso)) / 60_000));
  if (mins < 2) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const h = Math.round(mins / 60);
  return h < 48 ? `${h} h ago` : `${Math.round(h / 24)} days ago`;
}

/** Re-render once a minute so "2 min ago" stays true while the app is open. */
function useNow() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(t);
  }, []);
  return now;
}

const bankAccounts = (s: Snapshot) => s.accounts.filter((a) => !a.archived && a.bankConnectionId && a.balanceSource === "bank");

/** "Updated 2 min ago": when your bank last told us your balances. A green dot when fresh, coral when not. */
export function UpdatedAgo({ snapshot, className = "" }: { snapshot: Snapshot; className?: string }) {
  const now = useNow();
  const banks = bankAccounts(snapshot);
  if (!banks.length) return null;
  const newest = banks.map((a) => a.balanceUpdatedAt).filter((x): x is string => !!x).sort().at(-1);
  const oldest = banks.map((a) => a.balanceUpdatedAt ?? "").sort()[0];
  const stale = !oldest || now - Date.parse(oldest) > STALE_HOURS * 3_600_000;
  const text = agoText(newest, now);
  if (!text) return null;
  return (
    <span className={`inline-flex items-center gap-1.5 text-[11px] text-faint ${className}`}>
      <span aria-hidden className={`h-1.5 w-1.5 rounded-full ${stale ? "bg-out" : "bg-brand"}`} />
      Updated {text}
    </span>
  );
}

/** A dot and "3 h ago" for one account. */
export function AccountFresh({ iso, bank }: { iso: string | null | undefined; bank: boolean }) {
  const now = useNow();
  const text = agoText(iso, now);
  if (!text) return null;
  const stale = bank && now - Date.parse(iso!) > STALE_HOURS * 3_600_000;
  return (
    <span className="inline-flex items-center gap-1 text-[11px] text-faint">
      <span aria-hidden className={`h-1.5 w-1.5 rounded-full ${stale ? "bg-out" : bank ? "bg-brand" : "bg-faint"}`} />
      {text}
    </span>
  );
}

/**
 * When a bank hasn't updated in a while: say which one, that everything else is current, and offer
 * a retry. Never a red wall: the app keeps working with the last numbers, clearly dated.
 */
export function StaleBanks({ snapshot, base }: { snapshot: Snapshot; base: string }) {
  const now = useNow();
  const stale = bankAccounts(snapshot).filter((a) => !a.balanceUpdatedAt || now - Date.parse(a.balanceUpdatedAt) > STALE_HOURS * 3_600_000);
  if (!stale.length) return null;
  // One line per connection (a bank with several accounts is one sign-in).
  const byConn = new Map<string, typeof stale>();
  for (const a of stale) byConn.set(a.bankConnectionId!, [...(byConn.get(a.bankConnectionId!) ?? []), a]);
  const others = bankAccounts(snapshot).length > stale.length;
  return (
    <div className="space-y-2">
      {[...byConn.entries()].map(([conn, accts]) => {
        const name = accts[0]!.name.split(/\s+/).slice(0, 2).join(" ");
        return (
          <div key={conn} className="flex items-center gap-3 rounded-2xl border border-out/40 bg-out/[0.06] px-3.5 py-3">
            <RefreshCw size={16} className="shrink-0 text-out" aria-hidden />
            <div className="min-w-0 flex-1 text-sm">
              <p className="font-semibold text-ink">{name} hasn&apos;t updated</p>
              <p className="text-xs text-muted">
                Showing it from {agoText(accts[0]!.balanceUpdatedAt, now) ?? "a while ago"}.{others ? " Your other accounts are up to date." : ""}{" "}
                <Link href={base + "/accounts"} className="underline">If it keeps happening, sign in again</Link>.
              </p>
            </div>
            <div className="shrink-0"><SyncButton connectionId={conn} /></div>
          </div>
        );
      })}
    </div>
  );
}
