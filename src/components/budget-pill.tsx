"use client";

import { budgetPill, type BudgetDays } from "@/lib/view/category-days";
import type { ISODate } from "@/lib/dates";
import { Info } from "./info";

/**
 * The month's budgets in one small pill: red when the whole month is over, yellow when only a
 * category is. Nothing when all is well. The amounts and what it means sit behind the info button.
 */
export function BudgetPills({ days, today, className = "" }: { days: BudgetDays | null; today: ISODate; className?: string }) {
  if (!days) return null;
  const month = `${today.slice(0, 7)}-01` as ISODate;
  const pill = budgetPill(days, month, new Date(`${month}T12:00:00`).toLocaleString("en-US", { month: "long" }));
  if (!pill) return null;
  const red = pill.tone === "red";
  return (
    <p className={`flex ${className}`}>
      <span className={`pop-in inline-flex items-center gap-1.5 rounded-full py-1 pl-2.5 pr-1.5 text-[12px] font-semibold ${red ? "bg-danger/15 text-danger" : "bg-warn/15 text-warn"}`}>
        <span aria-hidden className={`h-1.5 w-1.5 rounded-full ${red ? "bg-danger" : "bg-warn"}`} />
        {pill.label}
        <Info label={`About: ${pill.label}`}>
          <span className="block space-y-1">{pill.details.map((d) => <span key={d} className="block">{d}</span>)}</span>
        </Info>
      </span>
    </p>
  );
}
