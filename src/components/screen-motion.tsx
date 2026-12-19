"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";

/** Each screen eases in when you switch tabs or sections (instant when motion is reduced). */
export function ScreenFade({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  return (
    <div key={path} className="screen-in">
      {children}
    </div>
  );
}

/**
 * On phones, once the page title scrolls away, it rides along in a slim bar at the top, so you
 * always know where you are.
 */
export function ScrollTitle() {
  const [title, setTitle] = useState<string | null>(null);
  const path = usePathname();
  useEffect(() => {
    const h1 = document.querySelector("main h1");
    if (!h1) return setTitle(null);
    // The title's own words only: not the ⓘ button or other controls beside it.
    const copy = h1.cloneNode(true) as HTMLElement;
    copy.querySelectorAll("button, a, svg, [aria-hidden], .sr-only").forEach((n) => n.remove());
    const name = ((h1 as HTMLElement).dataset.title ?? copy.textContent ?? "").replace(/\s+/g, " ").trim().split(",")[0] ?? "";
    const io = new IntersectionObserver(([e]) => setTitle(e && !e.isIntersecting && e.boundingClientRect.top < 0 ? name : null), { threshold: 0 });
    io.observe(h1);
    return () => io.disconnect();
  }, [path]);
  return (
    <div aria-hidden className={`fixed inset-x-0 top-0 z-30 border-b border-line/60 bg-bg/[0.97] pt-[env(safe-area-inset-top)] backdrop-blur-md transition-all duration-200 lg:hidden ${title ? "translate-y-0 opacity-100" : "-translate-y-full opacity-0"}`}>
      <p className="py-2.5 text-center text-sm font-semibold text-ink">{title}</p>
    </div>
  );
}
