"use client";

import { useEffect, useRef } from "react";
import { addDays, type ISODate } from "@/lib/dates";

const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MO = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * Any day in the next few months, as a row of day tiles you swipe through: the app's own picker
 * instead of the browser's date box. The picked day scrolls into view.
 */
export function DayStrip({ today, value, onChange, days = 90 }: { today: ISODate; value: ISODate; onChange: (d: ISODate) => void; days?: number }) {
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = row.current?.querySelector<HTMLElement>("[aria-pressed='true']");
    el?.scrollIntoView({ block: "nearest", inline: "center" });
  }, [value]);
  const list = Array.from({ length: days }, (_, i) => addDays(today, i));
  return (
    <div ref={row} role="group" aria-label="Pick a day" className="-mx-1 flex w-full snap-x gap-1.5 overflow-x-auto px-1 pb-1 [scrollbar-width:none]">
      {list.map((d) => {
        const dt = new Date(`${d}T12:00:00`);
        const on = d === value;
        const first = d === today || dt.getDate() === 1;
        return (
          <button key={d} type="button" aria-pressed={on} aria-label={d} onClick={() => onChange(d)}
            className={`flex min-w-[46px] shrink-0 snap-start flex-col items-center rounded-2xl px-1.5 py-1.5 leading-tight transition active:scale-95 ${on ? "bg-brand text-brand-ink" : "bg-surface-2/80 text-ink"}`}>
            <span className={`text-[11px] font-semibold uppercase ${on ? "" : "text-faint"}`}>{WD[dt.getDay()]}</span>
            <span className="text-[15px] font-bold tabular-nums">{dt.getDate()}</span>
            {/* The month under the number on the first day shown and each 1st. */}
            <span className={`text-[11px] font-semibold uppercase ${on ? "" : "text-faint"} ${first ? "" : "invisible"}`}>{MO[dt.getMonth()]}</span>
          </button>
        );
      })}
    </div>
  );
}
