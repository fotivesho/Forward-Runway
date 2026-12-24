"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Glyph } from "@/components/icon";
import { laterTrip } from "@/app/app/actions";
import { addDays, formatShort, type ISODate } from "@/lib/dates";

/** trip: a likely trip (groceries, a haircut), not a bill: you can say "Not today". */
type Row = { cat: string; name: string; note?: string; cents?: number; trip?: boolean; every?: number };

/** "Groceries $65 · due, usually every 4 days" → a row: its category, a short note, the amount. */
function parse(r: string): Row[] {
  let m = r.match(/^Usually: (.+)$/);
  if (m) return m[1]!.split(" · ").flatMap((x) => {
    const k = x.match(/^(.+?) \$([\d,]+)$/);
    return k ? [{ cat: k[1]!, name: k[1]!, note: "usual for this day", cents: Number(k[2]!.replace(/,/g, "")) * 100 }] : [];
  });
  m = r.match(/^(.+?) \$([\d,]+) · usual for (\w+?)s$/);
  if (m) return [{ cat: m[1]!, name: m[1]!, note: `usual ${m[3]}`, cents: Number(m[2]!.replace(/,/g, "")) * 100 }];
  m = r.match(/^(.+?) \$([\d,]+) · (?:due, usually|likely, you go about) every (\d+) days$/);
  if (m) return [{ cat: m[1]!, name: m[1]!, note: `likely · about every ${m[3]} days`, cents: Number(m[2]!.replace(/,/g, "")) * 100, trip: true, every: Number(m[3]) }];
  m = r.match(/^Small needs \$([\d,]+) · (.+)$/);
  if (m) return [{ cat: "Groceries", name: "Small needs", note: m[2], cents: Number(m[1]!.replace(/,/g, "")) * 100 }];
  m = r.match(/^(.+?) \$([\d,]+) · (.+)$/);
  if (m) return [{ cat: m[1]!, name: m[1]!, note: m[3], cents: Number(m[2]!.replace(/,/g, "")) * 100 }];
  m = r.match(/^(.+?) likely: last time was (\d+) days ago, usually every (\d+)$/);
  if (m) return [{ cat: m[1]!, name: `${m[1]} likely`, note: `it's been ${m[2]} days · usually every ${m[3]}`, trip: true, every: Number(m[3]) }];
  m = r.match(/^(.+?) likely \(about every (\d+) days\)$/);
  if (m) return [{ cat: m[1]!, name: `${m[1]} likely`, note: `about every ${m[2]} days`, trip: true, every: Number(m[2]) }];
  return [];
}

const MENU_ITEM = "flex w-full items-center gap-2 px-3.5 py-2.5 text-sm text-ink transition hover:bg-surface-2";

/**
 * Why a day's limit is what it is, as rows like the day's other items: each category with its own
 * symbol and color, a few words, the amount. A lean day says so once, as a small label.
 */
const WEEKDAY = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export function ReasonRows({ reasons, className = "", compact = false, date, capCents }: { reasons?: string[]; className?: string; compact?: boolean; /** The day: likely trips on it get "Not today". */ date?: string; /** The day's limit: when its usual spending is more, say by how much. */ capCents?: number }) {
  const router = useRouter();
  const [moved, setMoved] = useState<Record<string, string>>({});
  const [menu, setMenu] = useState<string | null>(null);
  const [, start] = useTransition();
  if (!reasons?.length) return null;
  const later = (cat: string, until: ISODate, said: string) => {
    if (!date) return;
    setMenu(null);
    setMoved((m) => ({ ...m, [cat]: said }));
    if (typeof window !== "undefined" && window.location.pathname.startsWith("/demo")) return;
    start(async () => {
      await laterTrip(cat, until);
      router.refresh();
    });
  };
  const lean = reasons.some((r) => r.startsWith("Lean: needs only"));
  const rest = reasons.filter((r) => !r.startsWith("Lean: needs only"));
  const rows = rest.flatMap((r) => parse(r).map((x) => ({ ...x, key: `${r}:${x.name}` }))).filter((x) => !(x.trip && moved[x.cat] === "gone"));
  const usualCents = rows.filter((x) => x.note === "usual for this day").reduce((t, x) => t + (x.cents ?? 0), 0);
  const usualOver = capCents != null && date ? usualCents - capCents : 0;
  // When the line below says the day runs over, "Saturdays run high" says it twice.
  const loose = rest.filter((r) => parse(r).length === 0 && !(usualOver > 500 && /run high$/.test(r)));
  return (
    <div className={`space-y-1.5 ${className}`}>
      {lean && (
        <p className="flex items-center gap-2 text-xs text-muted">
          <span className="rounded-full bg-warn/15 px-2 py-0.5 text-[12px] font-bold text-warn">Tight day</span>
          {rows.length ? "needs only" : "needs only · nothing routine today"}
        </p>
      )}
      {rows.length > 0 && (
        <ul className="space-y-1">
          {rows.map((x) => (
            <li key={x.key} className="flex items-center justify-between gap-2 text-sm">
              <span className="flex min-w-0 items-center gap-2">
                <Glyph name={x.cat} size="xs" />
                <span className="min-w-0">
                  <span className="block text-ink">{x.name}</span>
                  {moved[x.cat] && moved[x.cat] !== "gone"
                    ? <span className="block text-xs text-brand">{moved[x.cat]}</span>
                    : x.note && (!compact || x.name === "Small needs" || x.note === "usual for this day") && <span className="block text-xs text-faint">{x.note === "usual for this day" && date ? `usual on ${WEEKDAY[new Date(`${date}T12:00:00Z`).getUTCDay()]}s` : x.note}</span>}
                </span>
              </span>
              <span className="relative flex shrink-0 items-center gap-2">
                {x.trip && date && !moved[x.cat] && (
                  <button type="button" onClick={() => setMenu(menu === x.cat ? null : x.cat)} aria-haspopup="menu" aria-expanded={menu === x.cat}
                    className="rounded-full border border-line px-2 py-0.5 text-[12px] font-semibold text-muted transition hover:border-brand/50 hover:text-ink">
                    Not today ▾
                  </button>
                )}
                {menu === x.cat && date && (
                  <span role="menu" className="pop-in absolute right-0 top-full z-30 mt-1 w-56 overflow-hidden rounded-2xl border border-line bg-surface text-left shadow-[0_18px_40px_-12px_rgba(0,0,0,0.55)]">
                    <button type="button" role="menuitem" className={MENU_ITEM} onClick={() => later(x.cat, addDays(date as ISODate, 1), `Moved to ${formatShort(addDays(date as ISODate, 1))}`)}>Tomorrow</button>
                    <label className={`${MENU_ITEM} cursor-pointer`}>
                      Pick a day
                      <input type="date" min={addDays(date as ISODate, 1)} className="ml-auto w-[7.5rem] bg-transparent text-xs text-muted"
                        onChange={(e) => e.target.value && later(x.cat, e.target.value as ISODate, `Moved to ${formatShort(e.target.value as ISODate)}`)} />
                    </label>
                    {x.every && (
                      <button type="button" role="menuitem" className={`${MENU_ITEM} border-t border-line`} onClick={() => later(x.cat, addDays(date as ISODate, x.every!), "gone")}>
                        Skip this time <span className="ml-auto text-[12px] text-faint">next around {formatShort(addDays(date as ISODate, x.every))}</span>
                      </button>
                    )}
                  </span>
                )}
                {x.cents != null && <span className="text-sm font-semibold tabular text-muted">${Math.round(x.cents / 100).toLocaleString("en-US")}</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
      {(() => {
        if (usualOver <= 500 || !date) return null;
        const day = WEEKDAY[new Date(`${date}T12:00:00Z`).getUTCDay()];
        return <p className="text-xs font-semibold text-warn">Expected this {day}, from your habits: about ${Math.round(usualCents / 100).toLocaleString("en-US")}, ${Math.round(usualOver / 100).toLocaleString("en-US")} more than this limit.</p>;
      })()}
      {loose.map((r) => (
        <p key={r} className="flex items-center gap-2 text-xs text-muted"><span className="h-1 w-1 shrink-0 rounded-full bg-faint" aria-hidden />{r}</p>
      ))}
    </div>
  );
}
