import { PlanResults } from "@/components/plan-results";
import { accuracy, pairOptions, planResults } from "@/lib/view/actuals";
import { typicalDays } from "@/lib/view/patterns";
import { EventCard } from "@/components/advisor";
import { AddPlanButton, PlanProvider, SyncButton } from "@/components/calendar-forms";
import { Someday } from "@/components/someday";
import { DEMO_SOMEDAY } from "@/lib/view/someday";
import { CalendarsLine } from "@/components/calendar-settings";
import { Card, Disclosure, Notice, PageHeader } from "@/components/ui";
import { PlanTabs } from "@/components/plan-tabs";
import type { ViewProps } from "./types";
import { GuessCosts, PlanMatchReview } from "@/components/smart-help";
import { plansToPrice, plansTried } from "@/lib/ai/plans";
import { aiState } from "@/lib/ai/state";
import { buildDashboard } from "@/lib/view/dashboard";
import { PlanCalendar, type DayMark } from "@/components/plan-calendar";

export function CalendarView({ snapshot, today, nowIso, demo = false }: ViewProps) {
  const m = buildDashboard(snapshot, today, 30, new Date(nowIso));
  // Paydays and bills, so the calendar gives a sense of the whole month.
  const marks: DayMark[] = m.forecast90.days.flatMap((d) =>
    d.items
      .filter((i) => i.kind === "income" || i.kind === "bill" || i.kind === "subscription" || i.kind === "loan_payment" || i.kind === "card_payment" || (i.kind === "transfer" && i.cashEffectCents > 0))
      .map((i) => ({
        date: d.date,
        kind: i.kind === "income" ? ("income" as const) : i.kind === "transfer" ? ("move" as const) : ("bill" as const),
        label: i.kind === "transfer" ? `From savings${i.label ? ` · ${i.label}` : ""}` : i.label,
        cents: i.cashEffectCents,
      })),
  );
  const ics = snapshot.calendarSources.some((s) => s.kind === "ics_url" && s.enabled);
  return (
    <>
      <PageHeader title="Plan" subtitle="Your plans, priced. Tap a day or a plan." action={ics ? <span className="max-lg:hidden"><SyncButton label="Sync all" /></span> : undefined} />
      <PlanTabs />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        <div className="flex flex-col gap-4">
          {m.coverage.incomplete && (
            <a href={`${demo ? "/demo" : "/app"}/settings#calendars`} className="press flex items-center justify-between rounded-3xl bg-warn/10 px-4 py-3 text-[15px]">
              <span className="font-semibold text-ink">{m.coverage.status === "none" ? "Connect your calendar" : "A calendar can't be read"}</span>
              <span className="text-warn">›</span>
            </a>
          )}
          {aiState(snapshot, demo).on && <GuessCosts count={plansToPrice(m.allEvents, today, plansTried(snapshot, today)).length} />}
          <Card
            title="Your plans"
            action={<AddPlanButton className="press inline-flex h-9 items-center rounded-full bg-surface-2 px-3.5 text-[14px] font-semibold text-ink" openFromUrl snapshot={snapshot} today={today} nextPayday={m.nextPayday} events={m.planned} calendarIncomplete={m.coverage.incomplete} />}
          >
            <PlanProvider value={{ snapshot, today, nextPayday: m.nextPayday, events: m.planned, calendarIncomplete: m.coverage.incomplete, usualByDay: m.usualByDay }}>
              <PlanCalendar views={m.allEvents} marks={marks} baseline={m.baselineByDay} periods={m.payPeriods} today={today} end={m.forecast90.endDate} accounts={snapshot.accounts} typical={typicalDays(snapshot, today, m.forecast90.endDate)} st={m.spendToday} budget={m.budgetMonth} />
              <Someday
                paydays={m.payPeriods.map((p) => p.start)}
                items={snapshot.corrections.filter((c) => c.kind === "preference" && c.matchKey.startsWith("someday:")).map((c) => {
                  const v = c.value as { title?: string; cents?: number; category?: string | null };
                  return { id: c.matchKey.slice(8), title: String(v.title ?? ""), cents: Number(v.cents ?? 0), category: v.category ?? null };
                }).filter((x) => x.title && x.cents > 0).concat(demo && !snapshot.corrections.some((c) => c.matchKey.startsWith("someday:")) ? DEMO_SOMEDAY : [])}
              />
            </PlanProvider>
            {!demo && m.duplicates.length > 0 && (
              <div className="mt-4">
                <Disclosure summary={`${m.duplicates.length} hidden duplicate${m.duplicates.length === 1 ? "" : "s"} (counted once)`}>
                  <ul className="space-y-2">
                    {m.duplicates.map((v) => <EventCard key={v.event.id} view={v} accounts={snapshot.accounts} />)}
                  </ul>
                </Disclosure>
              </div>
            )}
          </Card>
        </div>
        <div className="flex flex-col gap-4">
          {aiState(snapshot, demo).on && <PlanMatchReview />}
          {(() => {
            const r = planResults(snapshot, today);
            const options = Object.fromEntries(r.map((x) => [x.eventId, pairOptions(snapshot, x.date, x.plannedCents)]));
            return <PlanResults results={r} acc={accuracy(r)} options={options} />;
          })()}
          <CalendarsLine snapshot={snapshot} base={demo ? "/demo" : "/app"} />
        </div>
      </div>
    </>
  );
}
