"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Glyph } from "@/components/icon";
import { laterTrip } from "@/app/app/actions";

/** trip: a likely trip (groceries, a haircut), not a bill: you can say "Not today". */
type Row = { cat: string; name: string; note?: string; cents?: number; trip?: boolean };

/** "Groceries $65 · due, usually every 4 days" → a row: its category, a short note, the amount. */
function parse(r: string): Row[] {
  let m = r.match(/^Usually: (.+)$/);
  if (m) return m[1]!.split(" · ").flatMap((x) => {
    const k = x.match(/^(.+?) \$([\d,]+)$/);
    return k ? [{ cat: k[1]!, name: k[1]!, note: "usually", cents: Number(k[2]!.replace(/,/g, "")) * 100 }] : [];
  });
  m = r.match(/^(.+?) \$([\d,]+) · usual for (\w+?)s$/);
  if (m) return [{ cat: m[1]!, name: m[1]!, note: `usual ${m[3]}`, cents: Number(m[2]!.replace(/,/g, "")) * 100 }];
  m = r.match(/^(.+?) \$([\d,]+) · (?:due, usually|likely, you go about) every (\d+) days$/);
  if (m) return [{ cat: m[1]!, name: m[1]!, note: `likely · about every ${m[3]} days`, cents: Number(m[2]!.replace(/,/g, "")) * 100, trip: true }];
  m = r.match(/^Small needs \$([\d,]+) · (.+)$/);
  if (m) return [{ cat: "Groceries", name: "Small needs", note: m[2], cents: Number(m[1]!.replace(/,/g, "")) * 100 }];
  m = r.match(/^(.+?) \$([\d,]+) · (.+)$/);
  if (m) return [{ cat: m[1]!, name: m[1]!, note: m[3], cents: Number(m[2]!.replace(/,/g, "")) * 100 }];
  m = r.match(/^(.+?) likely: last time was (\d+) days ago, usually every (\d+)$/);
  if (m) return [{ cat: m[1]!, name: `${m[1]} likely`, note: `it's been ${m[2]} days · usually every ${m[3]}`, trip: true }];
  m = r.match(/^(.+?) likely \(about every (\d+) days\)$/);
  if (m) return [{ cat: m[1]!, name: `${m[1]} likely`, note: `about every ${m[2]} days`, trip: true }];
  return [];
}

/**
 * Why a day's limit is what it is, as rows like the day's other items: each category with its own
 * symbol and color, a few words, the amount. A lean day says so once, as a small label.
 */
export function ReasonRows({ reasons, className = "", compact = false, date }: { reasons?: string[]; className?: string; compact?: boolean; /** The day: likely trips on it get "Not today". */ date?: string }) {
  const router = useRouter();
  const [moved, setMoved] = useState<string[]>([]);
  const [, start] = useTransition();
  if (!reasons?.length) return null;
  const later = (cat: string) => {
    if (!date) return;
    setMoved((m) => [...m, cat]);
    if (typeof window !== "undefined" && window.location.pathname.startsWith("/demo")) return;
    start(async () => {
      await laterTrip(cat, date);
      router.refresh();
    });
  };
  const lean = reasons.some((r) => r.startsWith("Lean: needs only"));
  const rest = reasons.filter((r) => !r.startsWith("Lean: needs only"));
  const rows = rest.flatMap((r) => parse(r).map((x) => ({ ...x, key: `${r}:${x.name}` }))).filter((x) => !(x.trip && moved.includes(x.cat)));
  const loose = rest.filter((r) => parse(r).length === 0);
  return (
    <div className={`space-y-1.5 ${className}`}>
      {lean && (
        <p className="flex items-center gap-2 text-xs text-muted">
          <span className="rounded-full bg-warn/15 px-2 py-0.5 text-[11px] font-bold text-warn">Lean day</span>
          {rows.length ? "needs only" : "needs only · nothing routine today"}
        </p>
      )}
      {rows.length > 0 && (
        <ul className="space-y-1">
          {rows.map((x) => (
            <li key={x.key} className="flex items-center justify-between gap-2 text-sm">
              <span className="flex min-w-0 items-center gap-2">
                <Glyph name={x.cat} size="xs" />
                <span className="text-ink">{x.name}</span>
                {x.note && (!compact || x.name === "Small needs") && <span className="truncate text-xs text-faint">{x.note}</span>}
              </span>
              <span className="flex shrink-0 items-center gap-2">
                {x.trip && date && (
                  <button type="button" onClick={() => later(x.cat)} title={`Not ${x.cat.toLowerCase()} today: move it to the next day`}
                    className="rounded-full border border-line px-2 py-0.5 text-[11px] font-semibold text-muted transition hover:border-brand/50 hover:text-ink">
                    Not today
                  </button>
                )}
                {x.cents != null && <span className="text-sm font-semibold tabular text-muted">${Math.round(x.cents / 100).toLocaleString("en-US")}</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
      {loose.map((r) => (
        <p key={r} className="flex items-center gap-2 text-xs text-muted"><span className="h-1 w-1 shrink-0 rounded-full bg-faint" aria-hidden />{r}</p>
      ))}
    </div>
  );
}
