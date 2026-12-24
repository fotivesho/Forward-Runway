import Link from "next/link";
import { ThemeToggle } from "@/components/theme";
import { Logo } from "@/components/logo";
import { HeroAfford } from "@/components/landing/hero-afford";
import { StickyDemo } from "@/components/landing/showcase";
import { Difference, Story } from "@/components/landing/story";
import { Ask } from "@/components/landing/ask";
import { UpdatesForm } from "@/components/landing/updates-form";
import { RevealRoot } from "@/components/landing/motion";
import { APP_NAME, APP_TAGLINE } from "@/lib/brand";
import { todayInZone } from "@/lib/dates";
import { Glyph } from "@/components/icon";
import { buildLanding } from "@/lib/view/landing";

export const dynamic = "force-dynamic";


const PRIMARY = "btn bg-[#7fd39a] px-6 text-base text-[#182d26] hover:bg-white";
const SECONDARY = "btn border border-white/25 px-6 text-base text-[#f1f6ea] hover:bg-white/10";

export default async function Landing({ searchParams }: { searchParams: Promise<{ deleted?: string }> }) {
  const { deleted } = await searchParams;
  const now = new Date();
  // Fictional sample data only, computed by the real engine.
  const d = buildLanding(todayInZone("America/New_York", now), now.toISOString());

  return (
    <>
      <RevealRoot />
      <StickyDemo />
      {/* ------------------------------------------------------------ hero */}
      <div className="brand-band">
        <header className="mx-auto flex max-w-6xl items-center justify-between px-4 py-4 sm:px-6 sm:py-5">
          <Logo size="lg" inverse />
          <nav aria-label="Site" className="flex items-center gap-2">
            <ThemeToggle inverse />
            <Link href="/login" className="btn btn-sm border border-white/20 text-[#f1f6ea] hover:bg-white/10">Sign in</Link>
          </nav>
        </header>
        {deleted && (
          <p role="status" className="mx-auto max-w-6xl px-4 text-sm text-[#7fd39a] sm:px-6">Your account and all of its data have been deleted.</p>
        )}
        {/* Mobile order: headline, live card, buttons. Desktop: text + buttons left, card right. */}
        <main id="main" className="mx-auto grid max-w-6xl grid-cols-[minmax(0,1fr)] gap-x-12 gap-y-8 px-4 pb-10 pt-4 sm:px-6 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)] lg:pb-24 lg:pt-12">
          <div className="lg:col-start-1 lg:row-start-1 lg:self-end">
            <p className="fade-up text-xs font-semibold uppercase tracking-[0.2em] text-[#7fd39a] sm:text-sm">{APP_TAGLINE}</p>
            <h1 className="font-display font-classic fade-up mt-3 text-[2.6rem] leading-[1.04] sm:text-6xl lg:text-7xl" style={{ animationDelay: "120ms" }}>
              Budgets look back. <span className="text-[#7fd39a]">Runway looks ahead.</span>
            </h1>
            <p className="fade-up mt-4 max-w-xl text-base leading-relaxed text-[#b9cbb4] sm:mt-6 sm:text-xl" style={{ animationDelay: "240ms" }}>
              {APP_NAME} turns the life you&apos;ve planned and the habits you haven&apos;t into a budget for the month ahead. Ask &ldquo;can I afford it?&rdquo; about anything, down to the restaurant, and know before you spend.
            </p>
          </div>
          <div className="fade-up lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:self-center" style={{ animationDelay: "200ms" }}>
            <HeroAfford hero={d.hero} snapshot={d.snapshot} today={d.today} events={d.afford.events} calendarIncomplete={d.afford.calendarIncomplete} usualByDay={d.afford.usualByDay} />
          </div>
          <div className="fade-up lg:col-start-1 lg:row-start-2 lg:self-start" style={{ animationDelay: "360ms" }}>
            <div className="grid grid-cols-[1.3fr_1fr] gap-2 sm:flex sm:gap-3">
              <Link href="/demo" className={`${PRIMARY} justify-center px-3 sm:px-6`}>Try the demo →</Link>
              <Link href="/login?mode=signup" className={`${SECONDARY} justify-center px-3 sm:px-6`}>Sign up free</Link>
            </div>
            <p className="mt-3 flex items-center gap-2 whitespace-nowrap text-xs text-[#b9cbb4] sm:text-sm">
              <span className="rounded-full bg-[#7fd39a]/15 px-2 py-0.5 font-semibold text-[#7fd39a]">Free beta</span>
              <span>Connect your bank, cards and calendar once.</span>
            </p>
          </div>
        </main>
      </div>

      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        {/* ---------------------------------------------- why it's different, said once */}
        <Difference />

        {/* ---------------------------------------------- the product, in three chapters */}
        <section id="showcase" className="border-t border-line pt-6" aria-label="How it works">
          <Story d={d} />
        </section>

        {/* ---------------------------------------------- connect once */}
        <section className="reveal border-t border-line py-20 sm:py-28" aria-labelledby="once-title">
          <h2 id="once-title" className="font-display max-w-3xl text-4xl leading-[1.05] text-display sm:text-6xl">Connect once.<br /><span className="text-faint">Then it runs itself.</span></h2>
          <p className="mt-5 max-w-xl text-base leading-relaxed text-muted sm:text-lg">No spreadsheets, no categorizing, no logging every coffee.</p>
          <ol className="mt-12 grid grid-cols-[minmax(0,1fr)] gap-10 sm:grid-cols-3 sm:gap-12">
            {[
              { g: "bank", t: "Your bank and cards", b: "Read-only, through Plaid. Your login never reaches us and nothing can move your money." },
              { g: "plan", t: "Your calendars", b: "Google, iCloud or Outlook, shared ones too. Every plan gets a price and a verdict." },
              { g: "💸", t: "Every morning", b: "What's safe today, what's coming, and what your habits say you'll spend. Ask anything, anytime." },
            ].map((x) => (
              <li key={x.t} className="border-t-2 border-brand/60 pt-5">
                <Glyph name={x.g} size="md" />
                <span className="mt-4 block text-lg font-semibold text-ink">{x.t}</span>
                <span className="mt-1.5 block text-[15px] leading-relaxed text-muted">{x.b}</span>
              </li>
            ))}
          </ol>
        </section>

        {/* ---------------------------------------------- questions, answered like a chat */}
        <section className="reveal border-t border-line py-20 sm:py-28" aria-labelledby="ask-title">
          <h2 id="ask-title" className="font-display text-center text-4xl leading-tight text-display sm:text-5xl">Good questions.</h2>
          <p className="mt-3 text-center text-base text-muted">Tap one.</p>
          <div className="mt-10"><Ask /></div>
        </section>
      </div>

      {/* ------------------------------------------------ final call to action */}
      <section className="brand-band" aria-labelledby="cta-title">
        <div className="reveal mx-auto max-w-6xl px-4 py-16 text-center sm:px-6 sm:py-24">
          <h2 id="cta-title" className="font-display text-5xl leading-tight sm:text-6xl">Clear for takeoff.</h2>
          <p className="mx-auto mt-4 max-w-xl text-lg text-[#b9cbb4]">Free while in beta. Connect once, and every morning you&apos;ll know what&apos;s safe to spend.</p>
          <div className="mt-8 flex flex-wrap justify-center gap-3">
            <Link href="/login?mode=signup" className={PRIMARY}>Create your runway →</Link>
            <Link href="/demo" className={SECONDARY}>See it with sample money</Link>
          </div>
          <div className="mt-10"><UpdatesForm /></div>
        </div>
        <footer className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 border-t border-white/10 px-4 py-6 text-xs text-[#b9cbb4] sm:px-6">
          <span>© {now.getFullYear()} {APP_NAME}. Examples on this page use made-up sample data.</span>
          <span className="flex gap-4">
            <Link href="/privacy" className="underline">Privacy</Link>
            <Link href="/terms" className="underline">Terms</Link>
            <Link href="/login" className="underline">Sign in</Link>
          </span>
        </footer>
      </section>
    </>
  );
}
