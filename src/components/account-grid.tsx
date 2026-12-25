"use client";

import { useState } from "react";
import { Modal } from "./modal";
import { Glyph } from "@/components/icon";
import { Money } from "./privacy";

export interface AccountTile {
  id: string;
  name: string;
  icon: string;
  /** Signed: assets positive, what you owe negative. */
  cents: number | null;
  sub: React.ReactNode;
  /** Optional 0–100 bar (card: used of limit; goal: progress). */
  bar?: { pct: number; tone: "good" | "warn" | "bad" | "info" };
  tag?: string;
  warn?: boolean;
  /** What opens when you tap it. */
  detail: React.ReactNode;
}

const BAR = { good: "bg-brand", warn: "bg-warn", bad: "bg-danger", info: "bg-info" };

/** Accounts as tiles: the number first, one line under it, tap for everything else. */
export function AccountGrid({ tiles }: { tiles: AccountTile[] }) {
  const [open, setOpen] = useState<string | null>(null);
  const cur = tiles.find((t) => t.id === open);
  return (
    <>
      <ul className="list-group">
        {tiles.map((t) => (
          <li key={t.id}>
            <button type="button" onClick={() => setOpen(t.id)} className="press flex w-full items-center gap-3 px-4 py-3 text-left">
              <Glyph name={t.icon} size="md" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[16px] font-semibold text-ink">{t.name}</span>
                {t.bar && (
                  <span className="mt-1.5 block h-1 rounded-full bg-surface-2">
                    <span className={`block h-1 rounded-full ${BAR[t.bar.tone]}`} style={{ width: `${Math.max(2, Math.min(100, t.bar.pct))}%` }} />
                  </span>
                )}
                <span className={`mt-0.5 line-clamp-2 block text-[13px] leading-snug ${t.warn ? "text-warn" : "text-faint"}`}>{t.tag && <span className="font-medium text-muted">{t.tag} · </span>}{t.sub}</span>
              </span>
              <span className="shrink-0 text-[16px] font-semibold tabular text-ink">
                {t.cents == null ? <span className="text-sm text-danger">No balance</span> : <Money cents={t.cents} whole sign={t.cents < 0} />}
              </span>
              <span aria-hidden className="-mr-1 text-xl text-faint/70">›</span>
            </button>
          </li>
        ))}
      </ul>
      {cur && (
        <Modal open onClose={() => setOpen(null)} icon={cur.icon} title={cur.name}>
          {cur.detail}
        </Modal>
      )}
    </>
  );
}

/** "+ Add" that opens its form in a pop-up. */
export function AddInModal({ label, title, icon, children, quiet = false }: { label: string; title: string; icon: string; children: React.ReactNode; /** A text button for a section heading (still a 44px tap area). */ quiet?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={quiet ? "press tap inline-flex min-h-11 items-center" : "press min-h-11 rounded-full bg-brand/15 px-4 text-sm font-semibold text-brand-strong"} onClick={() => setOpen(true)}>{quiet ? <span className="inline-flex h-9 items-center rounded-full bg-surface-2 px-3.5 text-[14px] font-semibold text-ink">{label}</span> : label}</button>
      <Modal open={open} onClose={() => setOpen(false)} icon={icon} title={title}>
        {children}
      </Modal>
    </>
  );
}
