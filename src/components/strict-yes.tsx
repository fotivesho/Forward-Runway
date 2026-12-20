"use client";

import { useState, useTransition } from "react";
import { saveAffordStrict } from "@/app/app/actions";

/** In Settings: "Only say yes from spare cash". On, a purchase past spare cash needs savings or a change. */
export function StrictYes({ on, demo = false }: { on: boolean; demo?: boolean }) {
  const [v, setV] = useState(on);
  const [, start] = useTransition();
  const flip = () =>
    start(async () => {
      const next = !v;
      setV(next);
      if (!demo) {
        const r = await saveAffordStrict(next);
        if (!r.ok) setV(!next);
      }
    });
  return (
    <div className="mt-2 border-t border-line">
      <label className="flex items-center justify-between gap-3 py-2 text-sm">
        <span>
          <span className="block font-medium text-ink">Only say yes from spare cash</span>
          <span className="block text-xs text-muted">Off: past your spare cash, a purchase can still be a yes when the extra money already in checking keeps you above your minimum. On: it needs savings or a change.</span>
        </span>
        <button type="button" role="switch" aria-checked={v} aria-label="Only say yes from spare cash" onClick={flip} className={`relative h-6 w-11 shrink-0 rounded-full transition ${v ? "bg-brand" : "bg-surface-3"}`}>
          <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-surface transition-all ${v ? "left-[22px]" : "left-0.5"}`} />
        </button>
      </label>
      {demo && <span className="block text-xs text-faint">Demo: not saved.</span>}
    </div>
  );
}
