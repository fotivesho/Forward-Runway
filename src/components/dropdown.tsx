"use client";

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown } from "lucide-react";
import { Glyph } from "@/components/icon";

export type DropdownOption = { value: string; label: React.ReactNode; hint?: React.ReactNode; /** A glyph name (category, "bank", "card", "plan"…), shown with its colour. */ icon?: string };

/**
 * The app's own dropdown, in place of the phone's native picker: a pill that opens a small card
 * of choices with a check on the chosen one. Opens below (or above when there's no room), closes
 * on a tap outside or Escape, and works with the arrow keys. Inside a pop-up it renders into that
 * pop-up, so it always sits on top.
 */
export function Dropdown({
  value,
  onChange,
  options,
  label,
  className = "",
  buttonClassName,
  id: buttonId,
  active,
  disabled = false,
  align = "start",
}: {
  value: string;
  onChange: (v: string) => void;
  options: DropdownOption[];
  /** For screen readers: what this chooses. */
  label: string;
  className?: string;
  /** Replaces the default pill styling. */
  buttonClassName?: string;
  /** For a <label htmlFor>. */
  id?: string;
  /** Highlight the pill (a filter that's on). */
  active?: boolean;
  disabled?: boolean;
  align?: "start" | "end";
}) {
  const [open, setOpen] = useState(false);
  const [focus, setFocus] = useState(0);
  const [pos, setPos] = useState<{ top?: number; bottom?: number; left: number; width: number; maxH: number } | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [host, setHost] = useState<Element | null>(null);
  const id = useId();
  const current = options.find((o) => o.value === value) ?? options[0];

  const place = useCallback(() => {
    const b = btn.current?.getBoundingClientRect();
    if (!b) return;
    const vh = window.innerHeight;
    const vw = window.innerWidth;
    const width = Math.min(Math.max(b.width, 260), vw - 24);
    let left = align === "end" ? b.right - width : b.left;
    left = Math.max(12, Math.min(left, vw - width - 12));
    const below = vh - b.bottom - 16;
    const above = b.top - 16;
    if (below >= 240 || below >= above) setPos({ top: b.bottom + 6, left, width, maxH: Math.max(160, below) });
    else setPos({ bottom: vh - b.top + 6, left, width, maxH: Math.max(160, above) });
  }, [align]);

  useLayoutEffect(() => {
    if (!open) return;
    setHost(btn.current?.closest("dialog") ?? document.body);
    place();
    setFocus(Math.max(0, options.findIndex((o) => o.value === value)));
  }, [open, place, options, value]);

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!btn.current?.contains(t) && !list.current?.contains(t)) setOpen(false);
    };
    const move = () => place();
    document.addEventListener("pointerdown", away, true);
    window.addEventListener("resize", move);
    window.addEventListener("scroll", move, true);
    return () => {
      document.removeEventListener("pointerdown", away, true);
      window.removeEventListener("resize", move);
      window.removeEventListener("scroll", move, true);
    };
  }, [open, place]);

  useEffect(() => {
    if (open) list.current?.querySelectorAll<HTMLElement>("[role=option]")[focus]?.focus();
  }, [open, focus, pos]);

  const pick = (v: string) => {
    onChange(v);
    setOpen(false);
    btn.current?.focus();
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      btn.current?.focus();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setFocus((f) => Math.min(options.length - 1, f + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setFocus((f) => Math.max(0, f - 1));
    } else if (e.key === "Tab") setOpen(false);
  };

  const on = active ?? false;
  return (
    <div className={`relative min-w-0 ${className}`}>
      <button
        ref={btn}
        id={buttonId}
        type="button"
        disabled={disabled}
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => {
          if (!open && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
            e.preventDefault();
            setOpen(true);
          }
        }}
        className={
          buttonClassName ??
          `flex w-full min-w-0 items-center justify-between gap-1.5 rounded-full border py-1.5 pl-3 pr-2.5 text-left text-xs font-semibold transition active:scale-[0.98] disabled:opacity-60 ${on ? "border-brand bg-brand/10 text-ink" : "border-line bg-surface text-muted hover:border-brand/60"}`
        }
      >
        <span className="flex min-w-0 items-center gap-2">{current?.icon && <Glyph name={current.icon} size="xs" bare />}<span className="min-w-0 truncate">{current?.label}</span></span>
        <ChevronDown size={14} strokeWidth={2.4} aria-hidden className={`shrink-0 text-faint transition ${open ? "rotate-180" : ""}`} />
      </button>
      {open && pos && host &&
        createPortal(
          <ul
            ref={list}
            id={id}
            role="listbox"
            aria-label={label}
            onKeyDown={onKey}
            className="pop-in fixed z-[70] overflow-y-auto overscroll-contain rounded-2xl border border-line bg-surface p-1.5 shadow-2xl"
            style={{ top: pos.top, bottom: pos.bottom, left: pos.left, width: pos.width, maxHeight: Math.min(pos.maxH, 380) }}
          >
            {options.map((o, i) => {
              const sel = o.value === value;
              return (
                <li
                  key={o.value}
                  role="option"
                  aria-selected={sel}
                  tabIndex={i === focus ? 0 : -1}
                  onClick={() => pick(o.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      pick(o.value);
                    }
                  }}
                  onMouseEnter={() => setFocus(i)}
                  className={`flex cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm outline-none transition ${sel ? "bg-brand/10 font-semibold text-ink" : "text-ink"} ${i === focus ? "bg-surface-2" : ""}`}
                >
                  {o.icon && <Glyph name={o.icon} size="sm" />}
                  <span className="min-w-0 flex-1">
                    <span className="block [overflow-wrap:anywhere]">{o.label}</span>
                    {o.hint && <span className="block truncate text-xs font-normal text-faint">{o.hint}</span>}
                  </span>
                  {sel && <Check size={16} strokeWidth={2.6} className="shrink-0 text-brand" aria-hidden />}
                </li>
              );
            })}
          </ul>,
          host,
        )}
    </div>
  );
}


/** The glyph for an account: card, savings or bank. */
export const accountGlyph = (kind: string) => (kind === "credit_card" || kind === "loan" ? "card" : kind === "savings" ? "save" : kind === "cash" ? "cash" : "bank");
