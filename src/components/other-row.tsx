"use client";

import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { formatShort } from "@/lib/dates";
import type { FlowItem } from "@/lib/view/spend";
import { Glyph } from "@/components/icon";
import { Money } from "./privacy";

/** This month's items that aren't a repeating item, as one row that opens to list them. */
export function OtherRow({ label, items, sign }: { label: string; items: FlowItem[]; sign: 1 | -1 }) {
  const [open, setOpen] = useState(false);
  const total = items.reduce((t, i) => t + i.cents, 0);
  return (
    <div className="border-t border-line">
      <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="flex w-full items-center gap-3 py-2.5 text-left">
        <Glyph name={sign > 0 ? "income" : "bill"} size="md" />
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold text-ink">{label}</span>
          <span className="block text-xs text-faint">{items.length} this month, not set up as repeating</span>
        </span>
        <Money cents={sign * total} sign tone="auto" whole={total % 100 === 0} className="shrink-0 text-sm font-semibold" />
        <ChevronDown size={14} className={`shrink-0 text-faint transition ${open ? "rotate-180" : ""}`} aria-hidden />
      </button>
      {open && (
        <ul className="fade-up mb-2 space-y-1 rounded-xl bg-surface-2/60 p-2.5 text-[13px]">
          {items.map((i) => (
            <li key={i.key} className="flex items-center justify-between gap-2">
              <span className="min-w-0 truncate text-muted"><span className="text-faint">{formatShort(i.date)}</span> {i.label}</span>
              <Money cents={sign * i.cents} sign tone="auto" className="shrink-0" />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
