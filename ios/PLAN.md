# Runway Tomorrow for iPhone — plan

A native SwiftUI app with the same engine as the web app, so the numbers are identical on every device.

## Principles

- **One engine, two languages.** `RunwayKit` is a line-for-line Swift port of `src/lib/engine`. Golden fixtures produced by the web engine (`src/lib/engine/ios-golden.test.ts`) are checked into `RunwayKit/Tests/.../Fixtures`, and the Swift tests must reproduce them exactly. If the web engine changes, that test fails until the fixtures are refreshed (`UPDATE_IOS_FIXTURES=1 npx vitest run src/lib/engine/ios-golden.test.ts`) and the Swift port is brought in line.
- **Native, not wrapped.** SwiftUI, Swift Charts, SF Symbols, Liquid Glass, haptics, Dynamic Type, VoiceOver, Dark Mode.
- **Same logic as the website, always.** Every number the app shows comes from a Swift port of the web's own code (engine and view logic), checked against the web's results with golden fixtures. The app may present things differently (and more beautifully), but it never calculates its own way. Where a web module isn't ported yet, the app says so in code and in this plan, and porting it comes before building new screens on top of it.
- **Same product rules as the web.** Protected funds are never suggested, budgets are never trimmed automatically, Needs/Wants groups appear only if the user created them, and demo data stays fictional.

## Architecture

```
ios/
  project.yml              XcodeGen spec (iOS 26, bundle com.runwaytomorrow.app)
  RunwayKit/               Swift package: pure logic, no UI, no storage
    Sources/RunwayKit      Day, Money, Models, Schedule, Forecast, Runway, SampleHousehold
    Tests/RunwayKitTests   golden tests against the web engine + unit tests
  RunwayTomorrow/          the app
    App/                   entry point, root view, SwiftData container
    Persistence/           @Model records, record → engine mapping, sample seeding
    DesignSystem/          colours, formatting, item icons
    Features/Forecast/     view model + views for the forecast screen
  RunwayTomorrowTests/     view-model and storage tests
```

- **MVVM.** Views are thin; `@Observable` view models own derived state; the engine is pure value types.
- **SwiftData** stores what the user owns (accounts, rules, transactions, statements, goals, settings). Records keep defaults on every property and no unique constraints, so iCloud sync via CloudKit can be turned on later without a migration.
- **RunwayKit has no UI dependencies**, so widgets, an App Intent, or a watch app can use it directly.

## Data models (ported)

| Web (`src/lib/engine/types.ts`) | Swift (`RunwayKit`) | Stored as |
|---|---|---|
| Account | `Account` | `AccountRecord` |
| RecurringRule + Schedule | `RecurringRule`, `Schedule` | `RuleRecord` |
| OccurrenceOverride | `OccurrenceOverride` | (later) |
| OneTimeTransaction | `OneTimeTransaction` | `TransactionRecord` |
| Transfer | `Transfer` | (later) |
| CardStatement | `CardStatement` | `StatementRecord` |
| SavingsGoal | `SavingsGoal` | `GoalRecord` |
| ForecastSettings | `ForecastSettings` | `SettingsRecord` |
| ForecastResult / ForecastDay / Item / Issue | `Forecast`, `ForecastDay`, `ForecastItem`, `ForecastIssue` | computed |

Dates are a `Day` (whole days, no time zones), money is `Cents` (`Int`), matching the web exactly.

## Logic

Ported in v1 (matched by golden tests):
- `schedule.ts`: recurrence (weekly, biweekly, semimonthly, monthly, yearly, once), month-end clamping, weekend and bank-holiday adjustment.
- `forecast.ts`: daily balances, opening balances and gaps, overrides, transfers, credit-card projection (statements, autopay, payments in transit), goal reserves, low point, first day below the cushion, completeness issues.
- `money.ts` formatting and `dates.ts` helpers.
- `advisor.ts` computeAllowance and planDailySpending: safe to spend, pay periods, today's limit, daily caps, plan advice and impacts.
- `spending.ts` spending baseline; `money.ts` allocate and friendly rounding.
- `scenario.ts` What-if (apply adjustments, compareScenario) and `purchase.ts` Can I afford it (verdict, funding sources, protected savings only when allowed, rebuild options, card notes, steps).
- `afford.ts` Can I afford it, as the website asks it: free spending money in the pay period when the cash leaves (the day for debit, the due date for a card), the max card bill (`card-room.ts`), when everyday spending and plans leave cash (`everyday-cash.ts`, `avgDailyCardSpend`), options with trade-offs and their previews. Protected savings are never suggested.
- `patterns.ts` spendModel and predict (everyday spending learned from your history: a daily rate, weekday and payday lifts, big rare costs kept apart) and `real-line.ts` (the forecast less usual everyday life, the line Plan draws). The Forecast tab uses it.
- Money · Activity (`transaction-list.tsx`): search, account and time filters, category chips with totals, days newest first. Not yet: select several, quick category, repeating marks.
- `data/demo.ts`: the sample household is the website's demo, with the same ids and six months of history.

Known gaps (the app differs from the web until these are ported):
- RunwayKit tests also run on Linux: install the Swift toolchain into /opt/swift and `swift test` in ios/RunwayKit.
- Today tab: today's limit, status, pay period and daily caps are the web's. Not yet: lean mode, streaks, day weights from your habits (`day-shape.ts`), plans/calendar events, quick log, noticed lines.

To port next, each with golden tests:
- `day-shape.ts`, lean and streaks (Today), then the rest of `patterns.ts` (insights, rhythm, habits).
- Budget and categories.
- Card room (statements and payoff).
- Plans and calendar.

## Screens

1. **Forecast (v1, built).** Days-of-runway headline, an animated Swift Charts runway you can scrub (haptic ticks, a firmer tap on days money moves, a warning when crossing the cushion), 1M/2M/3M range, three stat tiles, and Coming up.
2. **Accounts.** Balances, freshness, add or edit, mark as cash.
3. **Bills and pay.** Recurring rules: add, edit, skip or move one occurrence.
4. **Activity.** Transactions, categories, multi-select actions, statement import (CSV/OFX via the Files app).
5. **Plans.** Can I afford it, What-if, savings goals.
6. **Budget.** Categories and spending vs plan.
7. **Settings.** Cushion, iCloud sync, Face ID lock, export.

## Build order

- **v1 — Forecast** (this commit): engine port + golden tests, SwiftData storage seeded with a sample household, the forecast screen.
- **v1.1 — Your own numbers:** tabs (Forecast, Bills & pay, Accounts), editors for accounts and recurring items, clear-the-sample fresh start (done); next: one-off items, Face ID lock.
- **v1.2 — Activity and import:** transaction list, CSV/OFX import, categories, card statements.
- **v1.3 — Plans:** afford/what-if (Can I afford it on Today, live What-if in editors: done), goals, everyday spending learned from history (`patterns.ts`: done).
- **v1.4 — Budget:** Money opens on Budget, as on the website: the free number and one bar of the month (gone, still planned, free), then Bills, Savings & debt and Everyday as sections that open and close, with Edit to change or add category budgets. The math is `budget-month.ts` ported line for line (`Budget.swift`), checked against `budget-month.json` Done: builds, golden tests pass on the Mac.
- **v1.5 — Widgets and Shortcuts:** App Group store shared with a WidgetKit extension (runway days on the Home and Lock Screen), App Intents ("How many days of runway?").
- **v2 — Sync and bank connections:** iCloud (CloudKit) sync, then sign-in, bank connections and subscriptions. Login, payments and bank links are deliberately out of v1.

## Parity with the website (audit, Dec 2026)

The app should have everything the website has (same numbers, native look), except login, payments, bank links and smart help. Remaining, in order:

1. **Transaction detail** (tap a purchase) — done: history bars, stats by period, next estimate, merchant drill, quick category (this one / all like it), rename, note, make repeating. Port `history.ts` (`txnHistory`, `itemStats`).
2. **Bill & paycheck detail** — done: history chart of past and coming dates; skip, move or change one date; change from a date on. Port `ruleHistory`; store occurrence overrides.
3. **Today** (in progress): ~~tap a day for its card~~ done; ~~ways to cover a shortfall (`shortfall.ts`, planned transfers)~~ done; ~~streaks, weekly recap, limit log (`streak.ts`)~~ done (recap has its "win" line; next week's tightest day still needs everyday-cash.ts); ~~question card~~ done (`Question.pick`); found repeats (`recurring.ts`) waits for bank import (nothing to find in hand-entered data); ~~noticed line~~ done (`Noticed.of`, with its full list, detail, cap/exclude/plan/hide and "Useful?"). Today's parity is complete apart from found repeats.
4. **Insights** (Money, done): ~~noticed~~, ~~your week (`insights.ts weekdayShape`)~~, ~~where fixed money goes (`fixedCosts`)~~, ~~net cash flow by month and pay period (`cashFlow`, `payPeriodBuckets`)~~, ~~categories this month vs average, with each category's pop-up (`categoryRows`, `periodFrac`, `categoryItems`)~~ done; ~~trips and one-offs you kept out, with undo, and the Day-to-day switch on a charge (`one-offs.ts confirmedOneOffs`; budget ignores them for "usual")~~ done. Insights parity is complete apart from the smart-help parts (spotting trips, the month story, ask), which wait for sign-in.
5. **Plan › Days** (done): ~~day by day with tap to open (`plan-days.ts planDays, pastWeekdays`), below-cushion move with Plan it, low point slipping~~; ~~daily limits shaped by habits with later pay periods and lean days (`day-shape.ts`, dashboard's limits as `DayLimits`; Today uses them too)~~. The card bill forecast isn't on the website's Days page any more (`CardBillForecast` is unused there); it goes with Accounts' card room (#6).
6. **Accounts** (done): ~~overview: net worth with lowest ahead, card room / bill / loan / update-balance lines, usage bars, goal pace (`accounts.ts netWorth, accountLines, goalLines`)~~; ~~account detail: card bills (`card-room.ts cardBills`), statements (add, edit, paid, delete), balance update, archive, delete, restore~~; ~~add, edit and delete goals (GoalForm)~~.
7. **Calendar plans** (done, checked on the phone): ~~events model, estimates, duplicates, results~~; ~~plans in daily limits, each plan's advice and "Can I afford it?", pay periods~~; ~~screens: guided add-a-plan (paycheck, kind, day and amount, live answer), Plan › Calendar (month with each day's limit, plan dots, paydays and bills; plans list; costs-nothing and duplicates; how your plans went), plan pop-up (cost, debit or credit answer, other ways, move, skip, change, delete, undo), plans on Today (day card and next month) and Day by day~~; plans kept on the phone (`PlanStore`, settings JSON, no new model) with the demo's sample plans. ~~the category profile line in add-a-plan (`explore.ts profileCategory`), select-several (bulk category / not spending / delete), Someday list (`someday.ts`), applying a plan's other ways (savings moves as planned transfers, skip others, cap, new date; Undo removes the moves)~~ done; Today's day by day shows later days as estimates (`capDays`).
8. ~~What-if scenario builder~~ done (Plan › What if: Can I afford it, then bigger what-ifs with 90-day before/after, chart, saved what-ifs kept on the phone), ~~Budget month navigation and drill pages~~ done (month bar 12 back / 3 ahead; Income, Bills, Savings & debt pages with the month line and savings by month), ~~transfers~~ done (Money › Activity: Transfers & card payments list, add / change / delete), ~~bulk categorize~~ done (Activity › Select: category, exclude / count, delete), Settings extras, onboarding.
9. **Everything else the website has, smart help (AI) included.** The goal is full parity. Order: plans in Budget's numbers; sign-in and sync with the website's account (Supabase); then smart help through the website's own server (the AI key never ships in the app): clean names, explain the month, ask, afford-it in words, trips and one-offs spotting, smart insights, smart budget notes, photo of a receipt, subscription helper, plan estimates; then bank connections and payments.
10. **Day limits fine-tunes (Dec 2026, web first, then ported)** — done: likely trips read as "likely" with Not today (`trip_later`, kept on the phone as `TripLaterStore`), small needs grouped on lean days, home-cooked plans at $0 (`homeCooked`) and No cost on a plan, why lean with a one-tap move (`DayLimits.lean`), streak box detail, card bills at your limits in Day by day and the card's bills (`PlanDays.cardAtLimits`, `cardBillToCome`).

Done: Today hero/afford/why, pay period and caps, Budget with category history, Activity list and filters, Bills & pay editors, Plan chart, Accounts list and editors.

## Later (noted, not started)

- **Name the "ask about your money" assistant** (working name: *Tower*, as in "ask Tower" / cleared for takeoff; check the name is free first). Make it stand out: always one tap away on every screen, an "Ask Tower" bar on Today with situational starter questions, merge with "Can I afford it?", and its own landing-page section. Website first, then iPhone (needs login/AI there).
