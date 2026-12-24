"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { CalendarDays, Landmark, Settings, Sparkles, Sunrise, Wallet, type LucideIcon } from "lucide-react";
import { useSmart } from "./smart-ctx";

const LINKS: Array<{ href: string; label: string; Icon: LucideIcon }> = [
  { href: "/app", label: "Today", Icon: Sunrise },
  { href: "/app/spend", label: "Money", Icon: Wallet },
  { href: "/app/plan", label: "Plan", Icon: CalendarDays },
  { href: "/app/accounts", label: "Accounts", Icon: Landmark },
  { href: "/app/settings", label: "Settings", Icon: Settings },
];
/** Where a tab opens (each opens on its first view). */
const OPENS: Record<string, string> = {};
const MOBILE = ["/app", "/app/spend", "/app/plan", "/app/accounts"];

export function AppNav({ base = "/app" }: { base?: "/app" | "/demo" }) {
  const path = usePathname();
  const to = (href: string) => base + href.slice(4);
  const active = (href: string) => (href === "/app" ? path === base : path.startsWith(to(href)));
  // Ask sits in the tab bar on phones (it never floats over a number); the floating button is for wide screens.
  const ask = useSmart() || base === "/demo";
  return (
    <>
      <nav aria-label="Main" className="hidden lg:block">
        <ul className="sticky top-4 space-y-1">
          {LINKS.map(({ href, label, Icon }) => (
            <li key={href}>
              <Link
                href={to(OPENS[href] ?? href)}
                aria-current={active(href) ? "page" : undefined}
                className={`flex min-h-11 items-center gap-3 rounded-xl px-3 text-sm font-semibold transition ${active(href) ? "bg-surface-3 text-ink" : "text-muted hover:bg-surface-2 hover:text-ink"}`}
              >
                <Icon aria-hidden size={18} strokeWidth={2.2} />
                {label}
              </Link>
            </li>
          ))}
          {ask && (
            <li className="pt-2">
              <button type="button" onClick={() => window.dispatchEvent(new CustomEvent("runway:ask-open"))}
                className="flex min-h-11 w-full items-center gap-3 rounded-xl border border-brand/40 px-3 text-sm font-semibold text-brand transition hover:bg-brand/10">
                <Sparkles aria-hidden size={18} strokeWidth={2.2} />
                Ask about your money
              </button>
            </li>
          )}
        </ul>
      </nav>

      {/* Phones: the four tabs, docked to the bottom edge. A tab's views sit under its page title. */}
      <nav aria-label="Main" className="dock fixed inset-x-3 bottom-[calc(env(safe-area-inset-bottom)+0.5rem)] z-40 mx-auto max-w-md rounded-[28px] shadow-[0_0_0_1px_rgb(15_18_16/0.05),0_12px_32px_-12px_rgb(15_18_16/0.35)] lg:hidden">
        <ul className={`mx-auto grid max-w-md ${ask ? "grid-cols-5" : "grid-cols-4"} px-1.5 py-1.5`}>
          {LINKS.filter((l) => MOBILE.includes(l.href)).map(({ href, label, Icon }) => {
            const on = active(href);
            return (
              <li key={href}>
                <Link href={to(OPENS[href] ?? href)} aria-current={on ? "page" : undefined} className="group flex flex-col items-center gap-0.5 py-0.5">
                  <span className={`flex h-8 w-12 items-center justify-center rounded-full transition ${on ? "bg-ink text-bg" : "text-muted group-hover:text-ink"}`}>
                    <Icon aria-hidden size={20} strokeWidth={on ? 2.3 : 1.9} />
                  </span>
                  <span className={`text-[12px] leading-tight ${on ? "font-bold text-ink" : "font-medium text-muted"}`}>{label}</span>
                </Link>
              </li>
            );
          })}
          {ask && (
            <li>
              <button type="button" onClick={() => window.dispatchEvent(new CustomEvent("runway:ask-open"))} className="group flex w-full flex-col items-center gap-0.5 py-0.5" aria-label="Ask about your money">
                <span className="flex h-8 w-12 items-center justify-center rounded-full text-muted transition group-hover:text-ink">
                  <Sparkles aria-hidden size={20} strokeWidth={1.9} />
                </span>
                <span className="text-[12px] font-medium leading-tight text-muted">Ask</span>
              </button>
            </li>
          )}
        </ul>
      </nav>
    </>
  );
}
