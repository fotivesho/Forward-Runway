import { verdictWord } from "@/lib/engine/afford";
import Link from "next/link";
import { Plane, Sparkles } from "lucide-react";
import { formatShort } from "@/lib/dates";
import type { LandingData } from "@/lib/view/landing";
import { Glyph } from "@/components/icon";
import { readTitle } from "@/lib/view/estimate";

const usd = (c: number) => `$${Math.round(Math.abs(c) / 100).toLocaleString("en-US")}`;
const VERDICT = {
  yes: { label: "Fits", cls: "text-brand", dot: "bg-brand" },
  yes_with_plan: { label: "With a change", cls: "text-warn", dot: "bg-warn" },
  not_yet: { label: "Not yet", cls: "text-danger", dot: "bg-danger" },
} as const;

/**
 * The difference, said once: other apps look at the past, Runway at what's ahead. A single line
 * across time, not a grid of boxes.
 */
export function Difference() {
  return (
    <section className="reveal py-20 sm:py-32" aria-labelledby="diff-title">
      <h2 id="diff-title" className="font-display mx-auto max-w-4xl text-center text-4xl leading-[1.08] text-display sm:text-6xl">
        Most money apps tell you where your money <span className="text-faint">went</span>.
        <br className="hidden sm:block" /> Runway tells you where it&apos;s <span className="text-brand">going</span>.
      </h2>

      <div className="relative mx-auto mt-14 max-w-4xl sm:mt-20" aria-hidden>
        {/* The line: faded past, bright future. */}
        <div className="absolute left-0 right-0 top-[7px] h-[3px] rounded-full bg-gradient-to-r from-line via-line to-brand" />
        <div className="relative grid grid-cols-3">
          <div>
            <span className="block h-[17px] w-[17px] rounded-full border-[3px] border-line bg-bg" />
            <p className="mt-4 text-[12px] font-semibold uppercase tracking-[0.12em] sm:text-xs sm:tracking-[0.14em] text-faint">Last month</p>
            <p className="mt-1 max-w-[12rem] text-[13px] leading-snug text-faint sm:text-base">What you spent. Where every other budget starts.</p>
          </div>
          <div className="flex flex-col items-center text-center">
            <span className="block h-[17px] w-[17px] rounded-full bg-brand ring-[6px] ring-brand/20" />
            <p className="mt-4 text-[12px] font-semibold uppercase tracking-[0.12em] sm:text-xs sm:tracking-[0.14em] text-brand">Today</p>
            <p className="mt-1 max-w-[12rem] text-[13px] leading-snug text-ink sm:text-base">What&apos;s safe to spend, right now.</p>
          </div>
          <div className="flex flex-col items-end text-right">
            <span className="block h-[17px] w-[17px] rounded-full border-[3px] border-brand bg-bg" />
            <p className="mt-4 text-[12px] font-semibold uppercase tracking-[0.12em] sm:text-xs sm:tracking-[0.14em] text-brand">The next 30 days</p>
            <p className="mt-1 max-w-[12rem] text-[13px] leading-snug text-ink sm:text-base">Every bill, plan and habit, already counted.</p>
          </div>
        </div>
      </div>
    </section>
  );
}

/** One chapter: a big number and headline, a few words, and one picture of the real app on a soft stage. */
function Chapter({ n, title, body, flip, children }: { n: string; title: string; body: React.ReactNode; flip?: boolean; children: React.ReactNode }) {
  return (
    <li className="reveal grid grid-cols-[minmax(0,1fr)] items-center gap-8 py-16 sm:py-24 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] lg:gap-20">
      <div className={flip ? "lg:order-2" : ""}>
        <p className="font-display text-6xl leading-none text-brand/25 sm:text-7xl">{n}</p>
        <h3 className="font-display mt-4 text-4xl leading-[1.05] text-display sm:text-5xl">{title}</h3>
        <div className="mt-5 max-w-md space-y-3 text-base leading-relaxed text-muted sm:text-lg">{body}</div>
      </div>
      <div className={flip ? "lg:order-1" : ""}>
        <div className="stage rounded-[2rem] px-4 py-8 sm:px-10 sm:py-14" aria-hidden>
          <div className="mx-auto max-w-md rounded-3xl bg-surface p-5 shadow-[0_1px_2px_rgba(20,40,28,0.06),0_30px_60px_-30px_rgba(20,40,28,0.45)] sm:p-6">{children}</div>
        </div>
      </div>
    </li>
  );
}

const Label = ({ children }: { children: React.ReactNode }) => (
  <p className="text-[12px] font-semibold uppercase tracking-[0.12em] text-faint">{children}</p>
);

/**
 * The product in three chapters: your calendar, priced (down to the restaurant) → smart help that
 * knows a trip from a habit → one calm number every morning.
 */
export function Story({ d }: { d: LandingData }) {
  const { priced } = d.story;
  const life = d.budget.life;
  const lifeTotal = Math.max(1, life.billsCents + life.plansCents + life.everydayCents + life.setAsideCents);
  const result = d.results.find((r) => r.actual && r.diffCents! < 0) ?? d.results.find((r) => r.actual);
  const insight = d.insights[0];

  return (
    <ol>
      <Chapter
        n="01"
        title="Your calendar is your budget."
        body={
          <>
            <p>Dinners, a concert, a weekend away. Your calendar already knows what&apos;s coming, so every plan gets a real price and a verdict before you go.</p>
            <p>Name the place and it prices <em>that place</em>: the restaurant, the venue, how many of you. Afterwards it checks the real charge and gets sharper.</p>
          </>
        }
      >
        <Label>Coming up</Label>
        <ul className="mt-3 divide-y divide-line">
          <li className="flex items-center gap-3 py-3">
            <Glyph name="Dining" size="sm" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[15px] font-semibold text-ink">Dinner at Olive &amp; Ash for 2</span>
              <span className="mt-0.5 flex items-center gap-1 text-xs text-brand"><Sparkles size={12} /> Wine bar, about $70 a person</span>
            </span>
            <span className="text-right">
              <span className="block font-num text-lg leading-none text-ink">$140</span>
              <span className="mt-1 flex items-center justify-end gap-1 text-[12px] font-semibold text-brand"><span className="h-1.5 w-1.5 rounded-full bg-brand" />Fits</span>
            </span>
          </li>
          {priced.slice(0, 3).map((e) => (
            <li key={e.title + e.date} className="flex items-center gap-3 py-3">
              <Glyph name={readTitle(e.title).category} size="sm" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[15px] font-semibold text-ink">{e.title}</span>
                <span className="mt-0.5 block text-xs text-faint">{formatShort(e.date)}</span>
              </span>
              <span className="text-right">
                <span className="block font-num text-lg leading-none text-ink">{usd(e.cents)}</span>
                <span className={`mt-1 flex items-center justify-end gap-1 text-[12px] font-semibold ${VERDICT[e.verdict].cls}`}><span className={`h-1.5 w-1.5 rounded-full ${VERDICT[e.verdict].dot}`} />{VERDICT[e.verdict].label}</span>
              </span>
            </li>
          ))}
        </ul>
        {result?.actual && (
          <p className="mt-3 border-t border-line pt-3 text-xs text-muted">
            <b className="text-ink">{result.title}</b>: planned {usd(result.plannedCents)}, really {usd(result.actual.cents)}.{" "}
            <span className="font-semibold text-brand">{Math.abs(result.diffCents!) < Math.max(200, result.plannedCents * 0.03) ? "On plan" : result.diffCents! < 0 ? `${usd(-result.diffCents!)} under` : `${usd(result.diffCents!)} over`}</span>
          </p>
        )}
      </Chapter>

      {d.scenario && (
        <Chapter
          n="02"
          flip
          title="Ask before you spend."
          body={
            <>
              <p>&ldquo;Can I afford a weekend in Asheville?&rdquo; Ask it the way you&apos;d say it. Smart help prices the actual trip, then the forecast runs it against every bill, paycheck and plan you have.</p>
              <p>You get a straight answer, what it does to the weeks after, and your options if it&apos;s tight. Try a what-if before you book anything, not after.</p>
            </>
          }
        >
          <div className="ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-md bg-brand px-4 py-2.5 text-[15px] font-medium text-brand-ink">{d.scenario.ask}</div>
          <p className="mt-3 flex items-center gap-1.5 text-xs text-brand"><Sparkles size={12} /> Smart estimate: about {usd(d.scenario.cents)} for 2 nights, meals and gas</p>
          <p className={`font-display mt-4 text-4xl leading-none ${d.scenario.verdict === "yes" ? "text-brand" : d.scenario.verdict === "not_yet" ? "text-danger" : "text-warn"}`}>{verdictWord(d.scenario)}</p>
          <dl className="mt-5 divide-y divide-line border-y border-line">
            <div className="flex items-baseline justify-between gap-3 py-3">
              <dt className="text-sm text-muted">Spare cash until {formatShort(d.scenario.room.end)}</dt>
              <dd className="font-num text-lg text-ink"><span className="mr-1.5 text-sm text-faint line-through">{usd(d.scenario.room.before)}</span>{usd(d.scenario.room.after)}</dd>
            </div>
            <div className="flex items-baseline justify-between gap-3 py-3">
              <dt className="text-sm text-muted">Lowest in 90 days, {formatShort(d.scenario.lowest.date)}</dt>
              <dd className="font-num text-lg text-ink"><span className="mr-1.5 text-sm text-faint line-through">{usd(d.scenario.lowest.before)}</span>{usd(d.scenario.lowest.after)}</dd>
            </div>
          </dl>
          {d.scenario.options.length > 0 && (
            <>
              <div className="mt-5"><Label>Ways to make it work</Label></div>
              <ul className="mt-2 space-y-1.5">
                {d.scenario.options.map((o, i) => (
                  <li key={o} className={`flex items-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold text-ink ${i === 0 ? "bg-warn/10 ring-1 ring-warn/40" : "bg-surface-2/70"}`}>
                    {i === 0 && <span className="text-warn">★</span>}
                    <span className="min-w-0 flex-1 truncate">{o}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </Chapter>
      )}

      <Chapter
        n="03"
        title="It knows a trip from a habit."
        body={
          <>
            <p>Smart help reads your month the way a friend would. The Austin weekend was a one-off. The Tuesday lunches are a habit.</p>
            <p>One-offs stay out of your normal, so a single trip never throws off next month. What&apos;s left is a clear read on the life you actually live.</p>
          </>
        }
      >
        <Label>Not your usual</Label>
        <div className="mt-3 flex items-center gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-info/15 text-info"><Plane size={17} /></span>
          <span className="min-w-0 flex-1">
            <span className="block text-[15px] font-semibold text-ink">Austin trip</span>
            <span className="block text-xs text-faint">7 charges over 4 days</span>
          </span>
          <span className="text-right">
            <span className="block font-num text-lg leading-none text-ink">$684</span>
            <span className="mt-1 block text-[12px] font-semibold text-brand">One-off ✓</span>
          </span>
        </div>

        {d.habits.length > 0 && (
          <>
            <div className="mt-6"><Label>Your usual, next 7 days</Label></div>
            <ul className="mt-2 divide-y divide-line">
              {d.habits.slice(0, 3).map((h) => (
                <li key={h.category} className="flex items-center gap-3 py-2.5">
                  <Glyph name={h.category} size="xs" />
                  <span className="flex-1 text-sm text-ink">{h.category}</span>
                  <span className="text-xs text-faint">{h.perWeek < 1 ? "now and then" : `${Math.round(h.perWeek)}× a week`}</span>
                  <span className="w-14 text-right font-num text-[15px] text-ink">{usd(h.expectedCents)}</span>
                </li>
              ))}
            </ul>
          </>
        )}

        {insight && (
          <p className="mt-5 flex gap-2 rounded-2xl bg-surface-2/70 px-3.5 py-3 text-sm leading-snug text-ink">
            <Sparkles size={15} className="mt-0.5 shrink-0 text-brand" />
            <span><b>{insight.title.replace(/ every ~(\d+) mo\b/, ", every $1 months")}</b> <span className="text-muted">{insight.stat.replace(/^~/, "")}</span></span>
          </p>
        )}
      </Chapter>

      <Chapter
        n="04"
        flip
        title="One calm number, every morning."
        body={
          <>
            <p>Bills, plans, savings and your everyday habits, all counted. What&apos;s left is today&apos;s limit. Budgets are there if you want them, never required.</p>
          </>
        }
      >
        <Label>Left today</Label>
        <p className="mt-2 font-num text-7xl leading-none text-display sm:text-8xl">{usd(d.hero.safeTodayCents)}</p>
        <p className="mt-3 text-sm text-muted">Every bill, plan and savings move is already covered.</p>
        <div className="mt-7 flex h-2 overflow-hidden rounded-full bg-surface-3">
          <span className="bg-out" style={{ width: `${(life.billsCents / lifeTotal) * 100}%` }} />
          <span className="bg-info" style={{ width: `${(life.plansCents / lifeTotal) * 100}%` }} />
          <span className="bg-brand" style={{ width: `${(life.everydayCents / lifeTotal) * 100}%` }} />
          <span className="bg-warn" style={{ width: `${(life.setAsideCents / lifeTotal) * 100}%` }} />
        </div>
        <p className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[12px] text-muted">
          <span><span className="mr-1 inline-block h-1.5 w-1.5 rounded-full bg-out" />Bills</span>
          <span><span className="mr-1 inline-block h-1.5 w-1.5 rounded-full bg-info" />Plans</span>
          <span><span className="mr-1 inline-block h-1.5 w-1.5 rounded-full bg-brand" />Everyday, predicted</span>
          <span><span className="mr-1 inline-block h-1.5 w-1.5 rounded-full bg-warn" />Set aside</span>
        </p>
      </Chapter>

      <li className="reveal flex flex-col items-center gap-4 pb-8 pt-10 text-center sm:pt-16">
        <p className="font-display text-3xl text-display sm:text-4xl">See it with your own eyes.</p>
        <Link href="/demo" className="btn btn-primary px-7 text-base">Try the demo →</Link>
        <p className="text-sm text-faint">Sample money, nothing to connect. Takes a minute.</p>
      </li>
    </ol>
  );
}
