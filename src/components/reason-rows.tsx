import { Glyph } from "@/components/icon";

type Row = { cat: string; name: string; note?: string; cents?: number };

/** "Groceries $65 · due, usually every 4 days" → a row: its category, a short note, the amount. */
function parse(r: string): Row[] {
  let m = r.match(/^Usually: (.+)$/);
  if (m) return m[1]!.split(" · ").flatMap((x) => {
    const k = x.match(/^(.+?) \$([\d,]+)$/);
    return k ? [{ cat: k[1]!, name: k[1]!, note: "usually", cents: Number(k[2]!.replace(/,/g, "")) * 100 }] : [];
  });
  m = r.match(/^(.+?) \$([\d,]+) · usual for (\w+?)s$/);
  if (m) return [{ cat: m[1]!, name: m[1]!, note: `usual ${m[3]}`, cents: Number(m[2]!.replace(/,/g, "")) * 100 }];
  m = r.match(/^(.+?) \$([\d,]+) · due, usually every (\d+) days$/);
  if (m) return [{ cat: m[1]!, name: m[1]!, note: `due · usually every ${m[3]} days`, cents: Number(m[2]!.replace(/,/g, "")) * 100 }];
  m = r.match(/^(.+?) \$([\d,]+) · (.+)$/);
  if (m) return [{ cat: m[1]!, name: m[1]!, note: m[3], cents: Number(m[2]!.replace(/,/g, "")) * 100 }];
  m = r.match(/^(.+?) likely: last time was (\d+) days ago, usually every (\d+)$/);
  if (m) return [{ cat: m[1]!, name: `${m[1]} likely`, note: `it's been ${m[2]} days · usually every ${m[3]}` }];
  m = r.match(/^(.+?) likely \(about every (\d+) days\)$/);
  if (m) return [{ cat: m[1]!, name: `${m[1]} likely`, note: `about every ${m[2]} days` }];
  return [];
}

/**
 * Why a day's limit is what it is, as rows like the day's other items: each category with its own
 * symbol and color, a few words, the amount. A lean day says so once, as a small label.
 */
export function ReasonRows({ reasons, className = "", compact = false }: { reasons?: string[]; className?: string; compact?: boolean }) {
  if (!reasons?.length) return null;
  const lean = reasons.some((r) => r.startsWith("Lean: needs only"));
  const rest = reasons.filter((r) => !r.startsWith("Lean: needs only"));
  const rows = rest.flatMap((r) => parse(r).map((x) => ({ ...x, key: `${r}:${x.name}` })));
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
                {x.note && !compact && <span className="truncate text-xs text-faint">{x.note}</span>}
              </span>
              {x.cents != null && <span className="shrink-0 text-sm font-semibold tabular text-muted">${Math.round(x.cents / 100).toLocaleString("en-US")}</span>}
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
