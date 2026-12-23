"use client";

import { useMemo } from "react";
import type { BudgetDays, BudgetPill } from "@/lib/view/category-days";
import { nudges } from "@/lib/view/card-room";
import type { Snapshot } from "@/lib/data/snapshot";
import type { ISODate } from "@/lib/dates";
import { Info } from "./info";

/**
 * Nudges as small coloured pills: red or yellow, a few words each. The amounts and what they mean sit
 * behind each pill's info button. Nothing when there's nothing to say.
 */
export function PillRow({ pills, className = "" }: { pills: BudgetPill[]; className?: string }) {
  if (!pills.length) return null;
  return (
    <p className={`flex flex-wrap gap-1.5 ${className}`}>
      {pills.map((pill) => {
        const red = pill.tone === "red";
        return (
          <span key={pill.label} className={`pop-in inline-flex items-center gap-1.5 rounded-full py-1 pl-2.5 pr-1.5 text-[12px] font-semibold ${red ? "bg-danger/15 text-danger" : "bg-warn/15 text-warn"}`}>
            <span aria-hidden className={`h-1.5 w-1.5 rounded-full ${red ? "bg-danger" : "bg-warn"}`} />
            {pill.label}
            <Info label={`About: ${pill.label}`}>
              <span className="block space-y-1">{pill.details.map((d) => <span key={d} className="block">{d}</span>)}</span>
            </Info>
          </span>
        );
      })}
    </p>
  );
}

/** The card bill and the month's budgets, as pills (card-room.ts nudges). */
export function BudgetPills({ days, today, snapshot, usualByDay, className = "" }: { days: BudgetDays | null; today: ISODate; snapshot: Snapshot; usualByDay?: Record<ISODate, number>; className?: string }) {
  const pills = useMemo(() => nudges(snapshot, today, days, usualByDay), [snapshot, today, days, usualByDay]);
  return <PillRow pills={pills} className={className} />;
}
