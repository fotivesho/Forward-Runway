import { AutoSync } from "@/components/auto-sync";
import { ScreenFade, ScrollTitle } from "@/components/screen-motion";
import Link from "next/link";
import type { Metadata } from "next";
import { AppNav } from "@/components/app-nav";
import { PrivacyProvider } from "@/components/privacy";
import { ThemeToggle } from "@/components/theme";
import { getAppSession } from "@/lib/data/session";
import { formatLong } from "@/lib/dates";
import { setHideAmounts, signOut } from "./actions";
import { Eye, EyeOff, LogOut, Settings } from "lucide-react";
import { Logo } from "@/components/logo";
import { BankAutoSync } from "@/components/bank-auto-sync";
import { CategoryStylesProvider } from "@/components/custom-glyph";
import { plaidMode } from "@/lib/plaid/config";
import { SmartProvider } from "@/components/smart-ctx";
import { aiState } from "@/lib/ai/state";
import { AliasProvider } from "@/components/aliases";
import { aliasesFrom } from "@/lib/view/series";
import { AskFab } from "@/components/ask-fab";

const iconBtn = "flex h-8 w-8 items-center justify-center rounded-full text-muted transition hover:bg-surface-2 hover:text-ink";

export const metadata: Metadata = { title: "Today", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { snapshot, today, user } = await getAppSession();
  const hide = snapshot.profile.hideAmounts;
  return (
    <PrivacyProvider hide={hide}>
     <SmartProvider on={aiState(snapshot).on}>
     <AliasProvider aliases={Object.fromEntries(aliasesFrom(snapshot.corrections))}>
     <CategoryStylesProvider hidden={snapshot.hiddenCategories ?? []} styles={Object.fromEntries((snapshot.categorySettings ?? []).filter((c) => c.icon || c.color).map((c) => [c.name, { icon: c.icon, color: c.color }]))}>
      {plaidMode() !== "off" && <BankAutoSync />}
      <div className="mx-auto min-h-dvh max-w-7xl px-4 pb-44 pt-4 sm:px-6 lg:pb-28">
        <header className="pointer-events-none relative z-10 -mb-11 flex h-11 items-center justify-end gap-3 lg:pointer-events-auto lg:mb-4 lg:h-auto lg:flex-wrap lg:justify-between [&>*]:pointer-events-auto">
          <Link href="/app" className="hidden items-center lg:flex">
            <Logo />
          </Link>
          <div className="flex items-center gap-0.5 text-sm">
            <span className="mr-2 hidden text-muted sm:inline">{formatLong(today)}</span>
            <span className="max-lg:hidden"><ThemeToggle saved={snapshot.profile.theme} persist /></span>
            <form action={setHideAmounts}>
              <input type="hidden" name="hide" value={hide ? "false" : "true"} />
              <button aria-pressed={hide} aria-label={hide ? "Show amounts" : "Hide amounts"} title={hide ? "Show amounts" : "Hide amounts (for when someone is looking over your shoulder)"} className={iconBtn}>
                {hide ? <EyeOff size={16} strokeWidth={2} aria-hidden /> : <Eye size={16} strokeWidth={2} aria-hidden />}
              </button>
            </form>
            <Link href="/app/settings" className={`${iconBtn} lg:hidden`} aria-label="Settings" title="Settings"><Settings size={16} strokeWidth={2} aria-hidden /></Link>
            <form action={signOut}>
              <button className={iconBtn} aria-label="Sign out" title={`Sign out${user.email ? ` (${user.email})` : ""}`}><LogOut size={16} strokeWidth={2} aria-hidden /></button>
            </form>
          </div>
        </header>
        <div className="lg:grid lg:grid-cols-[13rem_minmax(0,1fr)] lg:gap-6">
          <AppNav />
          <ScrollTitle />
          <AutoSync />
          <main id="main"><ScreenFade>{children}</ScreenFade></main>
          <AskFab />
        </div>
      </div>
     </CategoryStylesProvider>
     </AliasProvider>
     </SmartProvider>
    </PrivacyProvider>
  );
}
