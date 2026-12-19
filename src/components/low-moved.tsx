"use client";

import { useEffect, useMemo, useState } from "react";
import { buildForecast } from "@/lib/engine";
import { toEngineInput, type Snapshot } from "@/lib/data/snapshot";
import { lowMoved, lowSoon, lowWhy, realLine, type LowSeen } from "@/lib/view/real-line";
import type { ISODate } from "@/lib/dates";
import { Glyph } from "./icon";

const KEY = "rt.lowSeen";

/**
 * "Your lowest point is $X lower than yesterday: bills −$Y." The lowest day and its breakdown are kept in this
 * browser once a day, so the next visit can say what moved (the app keeps its own, worked out the same way).
 * Not in the demo: its balances never change from day to day.
 */
export function LowMovedLine({ snapshot, today, demo }: { snapshot: Snapshot; today: ISODate; demo: boolean }) {
  const horizon = snapshot.settings.defaultHorizonDays;
  const now = useMemo<{ seen: LowSeen; at: (d: ISODate) => LowSeen["rows"] } | null>(() => {
    if (demo || snapshot.accounts.length === 0) return null;
    const input = toEngineInput(snapshot, today);
    const f = buildForecast(input, horizon);
    const life = realLine(snapshot, today, f, input);
    return {
      seen: { day: today, date: life.low.date, rows: lowWhy(input, f, life.byDay, life.low.date), soon: lowSoon(f) },
      at: (d) => lowWhy(input, f, life.byDay, d),
    };
  }, [snapshot, today, horizon, demo]);
  const [text, setText] = useState<{ up: boolean; text: string } | null>(null);

  useEffect(() => {
    if (!now) return;
    let store: { h: number; prev?: LowSeen; last?: LowSeen } = { h: horizon };
    try {
      const raw = JSON.parse(localStorage.getItem(KEY) ?? "null");
      if (raw && raw.h === horizon) store = raw;
    } catch {}
    // "prev" is the last day before today; "last" is today's latest look.
    if (store.last && store.last.day < today) store.prev = store.last;
    const prev = store.prev;
    if (prev && prev.day < today && prev.date >= today) {
      const m = lowMoved(prev, now.seen, prev.date === now.seen.date ? undefined : now.at(prev.date));
      setText(m ? { up: m.cents > 0, text: m.text } : null);
    }
    store.last = now.seen;
    try {
      localStorage.setItem(KEY, JSON.stringify(store));
    } catch {}
  }, [now, today, horizon]);

  if (!text) return null;
  return (
    <p className="mt-3 flex items-start gap-2 text-[13px] leading-snug text-muted" aria-live="polite">
      <Glyph name={text.up ? "income" : "spend"} size="sm" />
      <span>{text.text}</span>
    </p>
  );
}
