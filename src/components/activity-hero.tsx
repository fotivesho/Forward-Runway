import type { ActivityMonth } from "@/lib/view/activity";
import type { ISODate } from "@/lib/dates";
import { Money } from "./privacy";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** Activity's top card: spent so far, one bar per day, and a dashed line for a usual day. */
export function ActivityHero({ m, today }: { m: ActivityMonth; today: ISODate }) {
  const month = MONTHS[Number(today.slice(5, 7)) - 1] ?? "";
  const max = Math.max(1, m.usualDayCents * 1.15, ...m.days);
  const n = m.days.length;
  const wd = WEEKDAY[new Date(`${today}T12:00:00Z`).getUTCDay()];
  const tick = (i: number) => (i === n - 1 ? wd : i === 0 || (i + 1) % 5 === 0 ? String(i + 1) : "");
  const H = 60;
  return (
    <section className="mb-4 rounded-[24px] bg-[#12271a] px-4 pb-3 pt-3.5 text-[#f6f1e4] sm:px-5" aria-label={`Spending in ${month}`}>
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-[13px] text-[#b4bcaa]">Spent in {month} so far</p>
        {m.usualDayCents > 0 && (
          <p className={`text-[13px] font-bold ${m.vsUsualCents >= 0 ? "text-[#7fd39a]" : "text-[#ff8a7a]"}`}>
            <Money cents={Math.abs(m.vsUsualCents)} whole /> {m.vsUsualCents >= 0 ? "under" : "over"} usual
          </p>
        )}
      </div>
      <div className="mt-0.5 flex items-end justify-between gap-2">
        <p className="font-display text-[34px] leading-none"><Money cents={m.spentCents} whole /></p>
        {m.usualDayCents > 0 && (
          <span className="mb-0.5 inline-flex items-center gap-1.5 text-[11px] text-[#b4bcaa]">
            <span aria-hidden className="w-3.5 border-t-[1.5px] border-dashed border-[#b4bcaa]" />usual day <Money cents={m.usualDayCents} whole />
          </span>
        )}
      </div>
      <div className="relative mt-3" style={{ height: H }}>
        <div role="img" aria-label={`Spending each day this month. Today ${Math.round((m.days[n - 1] ?? 0) / 100)} dollars.`} className="flex h-full items-end gap-[3px]">
          {m.days.map((c, i) => (
            <span key={i} title={`${month.slice(0, 3)} ${i + 1}`} className="flex-1 rounded-t-[3px]" style={{ height: `${c > 0 ? Math.max(4, (c / max) * 100) : 2}%`, background: i === n - 1 ? "#7fd39a" : c > 0 ? "#4d7a5b" : "#264a33" }} />
          ))}
        </div>
        {m.usualDayCents > 0 && <span aria-hidden className="pointer-events-none absolute inset-x-0 border-t-[1.5px] border-dashed border-[#b4bcaa]/70" style={{ bottom: (m.usualDayCents / max) * H }} />}
      </div>
      <div aria-hidden className="mt-1 flex gap-[3px] text-[10.5px] text-[#b4bcaa]">
        {m.days.map((_, i) => <span key={i} className="flex-1 overflow-visible whitespace-nowrap text-center">{tick(i)}</span>)}
      </div>
    </section>
  );
}
