"use client";

import { createContext, useCallback, useContext, useMemo, useState } from "react";

/**
 * Amounts changed on Budget, held on screen so the month's line, section totals and bars move
 * at once (the demo never saves, and a real save takes a moment to come back).
 *
 * Each editable amount registers how it counts toward its section:
 * - a category counts as the larger of its budget and what's spent + planned;
 * - a bill or transfer counts as its amount × how many times it lands this month.
 */
export type BudgetSectionId = "bills" | "save" | "everyday";
export type BudgetLine =
  | { key: string; section: "everyday"; cents: number; used: number }
  | { key: string; section: "bills" | "save"; cents: number; count: number };

type Ctx = { edits: Record<string, number>; set: (key: string, cents: number) => void; lines: BudgetLine[]; month?: { income: number; planned: number } };
const EditsCtx = createContext<Ctx | null>(null);

export function BudgetEditsProvider({ lines, month, children }: { lines: BudgetLine[]; /** Income and everything planned this month, before changes on screen. */ month?: { income: number; planned: number }; children: React.ReactNode }) {
  const [edits, setEdits] = useState<Record<string, number>>({});
  const set = useCallback((key: string, cents: number) => setEdits((e) => ({ ...e, [key]: cents })), []);
  const value = useMemo(() => ({ edits, set, lines, month }), [edits, set, lines, month]);
  return <EditsCtx.Provider value={value}>{children}</EditsCtx.Provider>;
}

/** The amount to show for a line: what you just typed, else what came from the server. */
export function useEdited(key: string | undefined, cents: number) {
  const ctx = useContext(EditsCtx);
  const v = key && ctx ? ctx.edits[key] : undefined;
  return { cents: v ?? cents, set: key && ctx ? (c: number) => ctx.set(key, c) : undefined };
}

const counts = (l: BudgetLine, c: number) => (l.section === "everyday" ? Math.max(c, l.used) : c * l.count);

/** How much a section's total moves with what's been changed on screen. */
export function useSectionShift(section: BudgetSectionId) {
  const ctx = useContext(EditsCtx);
  if (!ctx) return 0;
  return ctx.lines
    .filter((l) => l.section === section && ctx.edits[l.key] != null)
    .reduce((t, l) => t + counts(l, ctx.edits[l.key]!) - counts(l, l.cents), 0);
}

/** Everything changed on screen so far, by key. */
export function useEdits() {
  return useContext(EditsCtx)?.edits ?? {};
}

/** What's left of the month's income after everything planned (negative: over), live as you change amounts. */
export function useMonthLeft() {
  const ctx = useContext(EditsCtx);
  if (!ctx?.month) return null;
  const moved = ctx.lines.filter((l) => ctx.edits[l.key] != null).reduce((t, l) => t + counts(l, ctx.edits[l.key]!) - counts(l, l.cents), 0);
  return ctx.month.income - ctx.month.planned - moved;
}
