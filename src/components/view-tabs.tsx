"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

/**
 * A tab's views (Plan: Days · Calendar · What if; Money: Insights · Budget · Activity) as one
 * segmented control under the page title. On phones it pins under the small title bar as you
 * scroll, so you can switch views from anywhere on the page.
 */
export function ViewTabs({ label, items, root }: { label: string; items: Array<{ href: string; label: string }>; root: string }) {
  const path = usePathname() ?? "";
  const base = path.startsWith("/demo") ? "/demo" : "/app";
  return (
    <div className="sticky top-[calc(env(safe-area-inset-top)+2.6rem)] z-20 -mx-4 mb-4 bg-bg/[0.97] px-4 py-2 backdrop-blur-md sm:-mx-6 sm:px-6 lg:static lg:top-auto lg:mx-0 lg:bg-transparent lg:px-0 lg:py-0 lg:backdrop-blur-none">
      <nav aria-label={label} className="flex rounded-xl bg-surface-2 p-1 lg:border lg:border-line lg:bg-surface">
        {items.map((t) => {
          const href = base + t.href;
          const on = t.href === root ? path === href : path.startsWith(href);
          return (
            <Link
              key={t.href}
              href={href}
              aria-current={on ? "page" : undefined}
              className={`flex min-h-9 tap flex-1 items-center justify-center whitespace-nowrap rounded-lg px-2 text-[14px] font-semibold transition lg:min-h-10 ${on ? "bg-surface text-ink shadow-sm lg:bg-brand lg:text-brand-ink" : "text-muted hover:text-ink"}`}
            >
              {t.label}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
