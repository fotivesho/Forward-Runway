"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { CalendarDays, Landmark, Settings, Sunrise, Wallet, type LucideIcon } from "lucide-react";

const LINKS: Array<{ href: string; label: string; Icon: LucideIcon }> = [
  { href: "/app", label: "Today", Icon: Sunrise },
  { href: "/app/plan", label: "Plan", Icon: CalendarDays },
  { href: "/app/spend", label: "Money", Icon: Wallet },
  { href: "/app/accounts", label: "Accounts", Icon: Landmark },
  { href: "/app/settings", label: "Settings", Icon: Settings },
];
/** Where a tab opens: Money opens on what we noticed. */
const OPENS: Record<string, string> = { "/app/spend": "/app/spend/trends" };
const MOBILE = ["/app", "/app/plan", "/app/spend", "/app/accounts"];

export function AppNav({ base = "/app" }: { base?: "/app" | "/demo" }) {
  const path = usePathname();
  const to = (href: string) => base + href.slice(4);
  const active = (href: string) => (href === "/app" ? path === base : path.startsWith(to(href)));
  return (
    <>
      <nav aria-label="Main" className="hidden lg:block">
        <ul className="sticky top-4 space-y-1">
          {LINKS.map(({ href, label, Icon }) => (
            <li key={href}>
              <Link
                href={to(OPENS[href] ?? href)}
                aria-current={active(href) ? "page" : undefined}
                className={`flex min-h-11 items-center gap-3 rounded-xl px-3 text-sm font-semibold transition ${active(href) ? "bg-brand text-brand-ink shadow-sm" : "text-muted hover:bg-surface-2 hover:text-ink"}`}
              >
                <Icon aria-hidden size={18} strokeWidth={2.2} />
                {label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>

      {/* Phones: the four tabs, docked to the bottom edge. A tab's views sit under its page title. */}
      <nav aria-label="Main" className="dock fixed inset-x-0 bottom-0 z-40 border-t border-line pb-[env(safe-area-inset-bottom)] shadow-[0_-8px_24px_-12px_rgba(0,0,0,0.35)] lg:hidden">
        <ul className="mx-auto grid max-w-md grid-cols-4 px-1 pb-1.5 pt-1.5">
          {LINKS.filter((l) => MOBILE.includes(l.href)).map(({ href, label, Icon }) => {
            const on = active(href);
            return (
              <li key={href}>
                <Link href={to(OPENS[href] ?? href)} aria-current={on ? "page" : undefined} className="group flex flex-col items-center gap-0.5 py-0.5">
                  <span className={`flex h-8 w-12 items-center justify-center rounded-full transition ${on ? "bg-brand/20 text-brand" : "text-faint group-hover:text-ink"}`}>
                    <Icon aria-hidden size={20} strokeWidth={on ? 2.3 : 1.9} />
                  </span>
                  <span className={`text-[10.5px] leading-tight ${on ? "font-bold text-brand" : "text-faint"}`}>{label}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </>
  );
}
