"use client";

import { useEffect, useRef } from "react";

/**
 * A settings section that folds away, so Settings reads as a short list. Opens on its own when the
 * page is linked to it (#calendars, #privacy), so links from other screens still land on it.
 */
export function Fold({ id, title, sub, about, children, open = false }: { id?: string; title: React.ReactNode; /** One short line under the title. */ sub?: React.ReactNode; /** What this is, said once at the top when it opens (instead of an ⓘ). */ about?: React.ReactNode; children: React.ReactNode; open?: boolean }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const check = () => {
      if (id && ref.current && window.location.hash === `#${id}`) {
        ref.current.open = true;
        ref.current.scrollIntoView({ block: "start" });
      }
    };
    check();
    window.addEventListener("hashchange", check);
    return () => window.removeEventListener("hashchange", check);
  }, [id]);
  return (
    <details ref={ref} id={id} open={open} className="panel group p-0">
      <summary className="press flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 sm:px-5 [&::-webkit-details-marker]:hidden">
        <span className="min-w-0">
          <h2 className="text-[15px] font-semibold tracking-[-0.005em] text-ink">{title}</h2>
          {sub && <span className="mt-0.5 block text-[13px] text-muted">{sub}</span>}
        </span>
        <span aria-hidden className="text-faint transition group-open:rotate-90">›</span>
      </summary>
      <div className="px-4 pb-4 sm:px-5 sm:pb-5">{about && <p className="mb-3 text-[13px] leading-snug text-muted">{about}</p>}{children}</div>
    </details>
  );
}
