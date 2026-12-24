import { ScreenFade, ScrollTitle } from "@/components/screen-motion";
import Link from "next/link";
import type { Metadata } from "next";
import { AppNav } from "@/components/app-nav";
import { DemoProvider } from "@/components/form";
import { PrivacyProvider } from "@/components/privacy";
import { CategoryStylesProvider } from "@/components/custom-glyph";
import { ThemeToggle } from "@/components/theme";
import { DemoNudge } from "@/components/demo-nudge";
import { AskFab } from "@/components/ask-fab";
import { aiConfigured } from "@/lib/ai/claude";
import { formatLong, todayInZone } from "@/lib/dates";
import { APP_NAME } from "@/lib/brand";
import { Logo } from "@/components/logo";

export const metadata: Metadata = { title: { default: "Demo", template: `%s · Demo · ${APP_NAME}` } };
export const dynamic = "force-dynamic";

/** Public demo shell. Every page under /demo uses ONLY fictional data generated in code. */
export default function DemoLayout({ children }: { children: React.ReactNode }) {
  return (
    <PrivacyProvider hide={false}>
     <CategoryStylesProvider styles={{}}>
      <DemoProvider demo>
        <div className="mx-auto min-h-dvh max-w-7xl px-4 pb-44 pt-4 sm:px-6 lg:pb-28">
          <div role="note" className="mb-3 flex items-center justify-between gap-3 rounded-full bg-surface-2 py-1.5 pl-4 pr-1.5 text-[13px]">
            <p className="min-w-0 truncate">
              <strong className="font-semibold text-ink">Demo</strong>
              <span className="text-muted"> · fictional data</span>
            </p>
            <Link href="/login?mode=signup" className="btn btn-sm shrink-0 bg-ink text-bg !min-h-8 tap !px-3">Create yours</Link>
          </div>
          <header data-demo className="pointer-events-none relative z-10 -mb-11 flex h-11 items-center justify-end gap-3 lg:pointer-events-auto lg:mb-4 lg:h-auto lg:flex-wrap lg:justify-between [&>*]:pointer-events-auto">
            <Link href="/" className="hidden items-center lg:flex">
              <Logo />
            </Link>
            <div className="flex items-center gap-3">
              <span className="hidden text-sm text-muted sm:inline">{formatLong(todayInZone("America/New_York"))}</span>
              <span className="max-lg:hidden"><ThemeToggle /></span>
            </div>
          </header>
          <div className="lg:grid lg:grid-cols-[13rem_minmax(0,1fr)] lg:gap-6">
            <AppNav base="/demo" />
            <ScrollTitle />
            <main id="main"><ScreenFade>{children}</ScreenFade></main>
          </div>
          <AskFab demo builtinOnly={!aiConfigured()} />
          <DemoNudge />
        </div>
      </DemoProvider>
     </CategoryStylesProvider>
    </PrivacyProvider>
  );
}
