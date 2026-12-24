"use client";

import { useContext, useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { DemoCtx } from "./form";
import { Money } from "./privacy";
import { useEdited } from "./budget-edits";

/**
 * A budget amount you change in place: tap it, type, and choose whether it's for this month only
 * or from this month on. Saves straight away (the demo keeps it on screen only).
 */
export function AmountBox({
  cents,
  month,
  onSave,
  label,
  tone = "ink",
  editKey,
  of = false,
  boxed = false,
}: {
  /** Shown as "of $400" under what's spent: small, muted, still tap to change. */
  of?: boolean;
  /** Edit mode: looks like a field you can type in. */
  boxed?: boolean;
  cents: number;
  /** "December": names the two choices. */
  month: string;
  onSave: (cents: number, scope: "month" | "on") => Promise<{ ok: boolean }>;
  label: string;
  tone?: "ink" | "danger" | "warn";
  /** Budget: shares the new amount with the month's totals while it saves. */
  editKey?: string;
}) {
  const router = useRouter();
  const demo = useContext(DemoCtx);
  const edited = useEdited(editKey, cents);
  const [own, setOwn] = useState(cents);
  const shown = edited.set ? edited.cents : own;
  const setShown = edited.set ?? setOwn;
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState("");
  const [choice, setChoice] = useState<number | null>(null);
  const [busy, start] = useTransition();
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => setOwn(cents), [cents]);
  useEffect(() => {
    if (editing) input.current?.select();
  }, [editing]);

  const commit = () => {
    const v = Math.round(Number(text.replace(/[^0-9.]/g, "")) * 100);
    setEditing(false);
    if (!Number.isFinite(v) || text.trim() === "" || v === shown) return;
    setChoice(v);
  };
  const save = (scope: "month" | "on") => {
    const v = choice!;
    setChoice(null);
    const before = shown;
    setShown(v);
    if (demo) return;
    start(async () => {
      const r = await onSave(v, scope);
      if (!r.ok) setShown(before);
      else router.refresh();
    });
  };

  return (
    <span className="relative shrink-0" onClick={(e) => e.stopPropagation()}>
      {editing ? (
        <span className="flex h-9 w-24 items-center rounded-xl border border-brand bg-brand/10 px-2.5">
          <span className="text-sm text-brand">$</span>
          <input
            ref={input}
            aria-label={`New amount for ${label}`}
            inputMode="decimal"
            autoFocus
            value={text}
            onChange={(e) => setText(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === "Enter") input.current?.blur();
              if (e.key === "Escape") { setText(""); setEditing(false); }
            }}
            className="pill-input w-full min-w-0 border-0 bg-transparent p-0 text-right text-[15px] font-semibold tabular text-brand outline-none ring-0 focus:outline-none focus:ring-0"
          />
        </span>
      ) : (
        <button
          type="button"
          aria-label={`${label}: ${Math.round(shown / 100)} dollars, tap to change`}
          disabled={busy}
          onClick={() => { setText(String(Math.round(shown / 100))); setEditing(true); }}
          className={boxed
            ? `flex h-8 min-w-[76px] items-center justify-end rounded-lg border border-line bg-surface-2 px-2.5 text-[15px] font-semibold tabular text-ink transition active:scale-95 ${busy ? "opacity-60" : ""}`
            : of
            ? `-mr-1 flex items-center justify-end gap-0.5 rounded-md px-1 py-0.5 text-[13px] tabular text-faint transition active:bg-surface-2 ${busy ? "opacity-60" : ""}`
            : `-mr-1.5 flex h-9 items-center justify-end rounded-lg px-1.5 text-[16px] font-semibold tabular transition active:bg-surface-2 ${tone === "danger" ? "text-danger" : tone === "warn" ? "text-warn" : "text-ink"} ${busy ? "opacity-60" : ""}`}
        >
          {of && <span>of</span>}
          <Money cents={shown} whole className={of ? "font-semibold text-muted underline decoration-dotted decoration-faint/60 underline-offset-[3px]" : ""} />
        </button>
      )}
      {choice != null && (
        <span className="pop-in absolute right-0 top-11 z-30 flex w-max flex-col gap-1 rounded-2xl border border-line bg-surface p-1.5 shadow-xl">
          <span className="px-2 pt-0.5 text-[12px] text-faint">Change to <Money cents={choice} whole className="font-semibold text-ink" /></span>
          <button type="button" onClick={() => save("month")} className="rounded-xl px-3 py-2 text-left text-sm font-semibold text-ink hover:bg-surface-2">Just {month}</button>
          <button type="button" onClick={() => save("on")} className="rounded-xl px-3 py-2 text-left text-sm font-semibold text-ink hover:bg-surface-2">{month} on</button>
          <button type="button" onClick={() => setChoice(null)} className="rounded-xl px-3 py-1.5 text-left text-xs text-muted hover:bg-surface-2">Cancel</button>
        </span>
      )}
    </span>
  );
}
