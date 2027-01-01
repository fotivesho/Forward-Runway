/**
 * Golden fixtures for the native iPhone app (ios/RunwayKit).
 *
 * The Swift port of the forecast engine is tested against the exact results this engine gives on
 * the same inputs. This file builds those inputs, runs the forecast, and keeps the fixtures in
 * ios/RunwayKit/Tests/RunwayKitTests/Fixtures in sync:
 *
 *   UPDATE_IOS_FIXTURES=1 npx vitest run src/lib/engine/ios-golden.test.ts   # rewrite them
 *   npx vitest run src/lib/engine/ios-golden.test.ts                         # fail if they drift
 */
import { duplicateRules, repeatsOf } from "@/lib/view/repeats";
import { autopilot, needsLook } from "@/lib/view/autopilot";
import { activityMonth, plannedCharges, whyMoved } from "@/lib/view/activity";
import { buildBudget as budgetFor, oneOffsOf } from "@/lib/view/budget";
import { budgetDays, budgetPill, categoryRhythms, emptyDayNote } from "@/lib/view/category-days";
import { isNeedCategory } from "@/lib/view/day-shape";
import { moneyProfile, protectedGoalAccounts } from "@/lib/view/profile";
import type { RecurringRule } from "@/lib/engine";
import { describe, expect, test } from "vitest";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildForecast } from "./forecast";
import { lowestRecentPay, withPayFloors } from "./pay-varies";
import { goalFit, goalPace, goalSlowdown } from "./goal-fit";
import { compareScenario, type Adjustment } from "./scenario";
import { planPurchase, type PurchaseRequest } from "./purchase";
import { checkAffordability, previewOption, type AffordContext, type AffordRequest } from "./afford";
import { answerLine, daysLine, explain, goalSlowText, todayLine, yesEyebrow } from "@/lib/view/afford-text";
import { cardRoomFor } from "./card-room";
import { everydayPaySplit } from "./everyday-cash";
import { computeAllowance, planDailySpending, type PlannedEvent, type PlanOptions } from "./advisor";
import { rawOccurrences } from "./schedule";
import type { EngineInput, Forecast, OneTimeTransaction, Schedule } from "./types";
import { addDays, eachDay, isBankHoliday, nextBusinessDay, type ISODate } from "../dates";
import { allocate, formatCents, friendlyRoundDown, friendlyRoundUp } from "../money";
import { demoSnapshot } from "../data/demo";
import { toEngineInput, type Snapshot } from "../data/snapshot";
import { predict, spendModel } from "../view/patterns";
import { lowMoved, lowSoon, lowWhy, realLine, type LowSeen } from "../view/real-line";
import { budgetMonth, planBudgetRoom, planPutsOver, type BudgetMonth } from "../view/budget-month";
import { paceLimit, spendToday } from "../view/spend-today";
import { categoryHistory } from "../view/category-history";
import { itemStats, txnHistory, howOften, ruleHistory, type StatPeriod } from "../view/history";
import { ruleOccurrences } from "../engine";
import { cleanName } from "../view/recurring";
import { categoryItems, spendingReport } from "../view/budget";
import { categoryRows, periodFrac } from "../view/category-history";
import { shortfallWays } from "../view/shortfall";
import { buildDashboard, capDays, pickQuestion } from "../view/dashboard";
import { DEMO_SOMEDAY, somedayFits, somedaySlows, somedaySorted, somedayWays } from "../view/someday";
import { dayShape, dueTrips, leanDays } from "../view/day-shape";
import { daySpendOf, limitLogs, streakHistoryOf, streakOf, weekRecapOf } from "../view/streak";
import { noticed, noticedFrame, digest } from "../view/noticed";
import { cashFlow, flowDetail, flowItems, monthBuckets, payPeriodBuckets } from "../view/spend";
import { fixedCosts, weekdayShape } from "../view/insights";
import { confirmedOneOffs } from "../view/one-offs";
import { pastWeekdays, planDays, roomSuggestion } from "../view/plan-days";
import { billAtBudgets, cardBills, cardGuard, cardPill, nudges, plansOnBill, roomWithCushion } from "../view/card-room";
import { accountLines, goalDelays, goalLines, goalTime, netWorth } from "../view/accounts";
import { buildEventViews, categoryAverages, eventCorrections } from "../view/dashboard";
import { estimatePlan, planCategory, readTitle, trimNote, typicalAmount } from "../view/estimate";
import { categoryList, exploreData, profileCategory } from "../view/explore";
import { biasByCategory, learnedCost, likeLastTime, pairOptions, planResults, type PlanResult } from "../view/actuals";
import { estimateEventCost, normalizeTitle, similarity } from "../calendar/estimate";
import { findDuplicates } from "../calendar/duplicates";
import { autoPosted, looksLike, planLinks } from "../data/match";
import { checkInText, forecastGrade, gradeLine, weekCheck } from "../view/patterns";
import { niceName } from "../names";

const DIR = join(process.cwd(), "ios/RunwayKit/Tests/RunwayKitTests/Fixtures");
const UPDATE = process.env.UPDATE_IOS_FIXTURES === "1";

function expected(f: Forecast) {
  return {
    startDate: f.startDate,
    endDate: f.endDate,
    horizonDays: f.horizonDays,
    cashAccountIds: f.cashAccountIds,
    startingCashCents: f.startingCashCents,
    endingCashCents: f.endingCashCents,
    totalInflowsCents: f.totalInflowsCents,
    totalOutflowsCents: f.totalOutflowsCents,
    lowest: f.lowest,
    firstBelowFloor: f.firstBelowFloor,
    firstNegative: f.firstNegative,
    openingByAccount: f.openingByAccount,
    closingByAccount: f.closingByAccount,
    days: f.days.map((d) => ({
      date: d.date,
      openingCents: d.openingCents,
      inflowsCents: d.inflowsCents,
      outflowsCents: d.outflowsCents,
      closingCents: d.closingCents,
      items: d.items.map((i) => ({ id: i.id, label: i.label, kind: i.kind, cashEffectCents: i.cashEffectCents, isEstimate: i.isEstimate })),
      nonCashItems: d.nonCashItems.map((i) => i.id),
    })),
    cards: f.cards.map((c) => ({
      accountId: c.accountId,
      currentOwedCents: c.currentOwedCents,
      projectedChargesCents: c.projectedChargesCents,
      statements: c.statements.map((s) => ({
        closingDate: s.closingDate,
        dueDate: s.dueDate,
        payDate: s.payDate ?? null,
        balanceCents: s.balanceCents,
        paidOrScheduledCents: s.paidOrScheduledCents,
        autoPaymentCents: s.autoPaymentCents,
        isProjected: s.isProjected,
        status: s.status,
      })),
    })),
    issues: f.issues.map((i) => ({ code: i.code, severity: i.severity, makesIncomplete: i.makesIncomplete, message: i.message, accountId: i.accountId ?? null })),
    complete: f.complete,
  };
}

const settings = { cashFloorCents: 100_000, defaultHorizonDays: 90 as const, staleAfterDays: 3, autoPayStatements: true, unseenPlansBufferPct: 15 };
const acct = (o: Record<string, unknown>) => ({ balanceSource: "manual", balanceUpdatedAt: null, isSpendable: false, ...o });

/** Every awkward case the engine handles, in one household. */
function edgeInput(): EngineInput {
  const today = "2026-01-29";
  return {
    today,
    settings,
    accounts: [
      acct({ id: "chk", name: "Checking", kind: "checking", balanceCents: 150_000, balanceAsOf: "2026-01-26", isSpendable: true }),
      acct({ id: "chk2", name: "Joint", kind: "checking", balanceCents: 20_000, balanceAsOf: today, isSpendable: true }),
      acct({ id: "sav", name: "Savings", kind: "savings", balanceCents: 500_000, balanceAsOf: today }),
      acct({ id: "trip", name: "Trip fund", kind: "savings", balanceCents: 0, balanceAsOf: today }),
      acct({ id: "card1", name: "Rewards Card", kind: "credit_card", balanceCents: 80_000, balanceAsOf: today, statementCloseDay: 31, paymentDueDay: 25, paymentAccountId: "chk", payInFull: false, aprBps: 2299 }),
      acct({ id: "card2", name: "Store Card", kind: "credit_card", balanceCents: 30_000, balanceAsOf: today }),
      acct({ id: "card3", name: "Travel Card", kind: "credit_card", balanceCents: 45_000, balanceAsOf: today, statementCloseDay: 10, paymentDueDay: 5, paymentAccountId: "chk2", payInFull: true }),
      acct({ id: "loan", name: "Car loan", kind: "loan", balanceCents: 900_000, balanceAsOf: today }),
      acct({ id: "old", name: "Old checking", kind: "checking", balanceCents: 999_999, balanceAsOf: today, isSpendable: true, archived: true }),
    ] as EngineInput["accounts"],
    rules: [
      { id: "pay", name: "Paycheck", kind: "income", amountCents: 210_000, accountId: "chk", schedule: { frequency: "semimonthly", startDate: "2025-06-01", dayOfMonth: 15, secondDayOfMonth: -1, weekendAdjust: "before" } },
      { id: "rent", name: "Rent", kind: "bill", amountCents: 140_000, accountId: "chk", category: "Housing", schedule: { frequency: "monthly", startDate: "2025-01-31", dayOfMonth: 31, weekendAdjust: "after" } },
      { id: "gym", name: "Gym", kind: "subscription", amountCents: 4_500, accountId: "card1", schedule: { frequency: "monthly", startDate: "2025-01-30", dayOfMonth: 30 } },
      { id: "coffee", name: "Coffee", kind: "expense", amountCents: 2_500, accountId: "card3", isEstimate: true, schedule: { frequency: "weekly", startDate: "2026-01-02" } },
      { id: "side", name: "Side gig", kind: "income", amountCents: 30_000, accountId: "chk2", schedule: { frequency: "biweekly", startDate: "2026-01-09", endDate: "2026-03-20" } },
      { id: "tax", name: "Tax refund", kind: "income", amountCents: 55_000, accountId: "chk", isEstimate: true, schedule: { frequency: "once", startDate: "2026-03-10" } },
      { id: "save", name: "Savings", kind: "savings_transfer", amountCents: 25_000, accountId: "chk", toAccountId: "sav", schedule: { frequency: "monthly", startDate: "2025-01-05", dayOfMonth: 5, weekendAdjust: "after" } },
      { id: "cardpay", name: "Card payment", kind: "card_payment", amountCents: 10_000, accountId: "chk", toAccountId: "card1", schedule: { frequency: "monthly", startDate: "2026-02-01", dayOfMonth: 22 } },
      { id: "loanpay", name: "Car payment", kind: "loan_payment", amountCents: 32_000, accountId: "chk", toAccountId: "loan", schedule: { frequency: "monthly", startDate: "2025-01-12", dayOfMonth: 12 } },
      { id: "paused", name: "Paused", kind: "bill", amountCents: 99_900, accountId: "chk", active: false, schedule: { frequency: "monthly", startDate: "2025-01-01", dayOfMonth: 1 } },
      { id: "ghost", name: "Old bill", kind: "bill", amountCents: 7_700, accountId: "old", schedule: { frequency: "monthly", startDate: "2025-01-01", dayOfMonth: 3 } },
    ],
    overrides: [
      { id: "o1", ruleId: "pay", originalDate: "2026-02-15", action: "modify", newDate: "2026-02-13", amountCents: 215_000 },
      { id: "o2", ruleId: "rent", originalDate: "2026-02-28", action: "skip" },
      { id: "o3", ruleId: "gym", originalDate: "2026-01-30", action: "posted" },
      { id: "o4", ruleId: "rent", originalDate: "2026-03-31", action: "modify", amountCents: 145_000, note: "Rent goes up" },
    ],
    transactions: [
      { id: "t1", date: "2026-02-07", amountCents: 80_000, direction: "out", accountId: "chk", description: "New laptop", status: "planned" },
      { id: "t2", date: "2026-01-27", amountCents: 5_000, direction: "out", accountId: "chk", description: "Already in balance", status: "posted", cleared: true },
      { id: "t3", date: "2026-01-27", amountCents: 3_000, direction: "out", accountId: "chk", description: "Lunch", status: "posted" },
      { id: "t4", date: "2026-02-03", amountCents: 4_000, direction: "in", accountId: "card3", description: "Return", status: "planned" },
      { id: "t5", date: "2026-01-27", amountCents: 15_000, direction: "in", accountId: "card3", description: "AUTOPAY PAYMENT - THANK YOU", status: "posted", cleared: true },
      { id: "t6", date: "2026-01-28", amountCents: 7_000, direction: "in", accountId: "card1", description: "Payment received", status: "posted", cleared: true },
      { id: "t7", date: "2026-01-28", amountCents: 7_000, direction: "out", accountId: "chk", description: "CARD PAYMENT", status: "posted" },
    ],
    transfers: [
      { id: "x1", date: "2026-02-01", fromAccountId: "chk", toAccountId: "card3", amountCents: 20_000, note: "" },
      { id: "x2", date: "2026-02-10", fromAccountId: "chk", toAccountId: "chk2", amountCents: 10_000, status: "planned" },
      { id: "x3", date: "2026-03-02", fromAccountId: "sav", toAccountId: "chk", amountCents: 30_000, note: "Top up" },
    ],
    statements: [
      { id: "s1", accountId: "card1", closingDate: "2025-12-31", statementBalanceCents: 60_000, minimumDueCents: 2_500, dueDate: "2026-01-25", paidCents: 10_000, status: "partial" },
    ],
    goals: [
      { id: "g1", name: "Emergency", kind: "emergency", accountId: "sav", targetCents: 1_000_000, monthlyContributionCents: 20_000 },
      { id: "g2", name: "Trip", kind: "other", accountId: "trip", targetCents: 300_000, monthlyContributionCents: 15_000 },
      { id: "g3", name: "Someday", kind: "other", accountId: null, targetCents: 100_000 },
    ],
  };
}

/** A first-day user: nothing to spend from yet. */
function emptyInput(): EngineInput {
  return {
    today: "2026-05-20",
    settings,
    accounts: [
      acct({ id: "s", name: "Savings", kind: "savings", balanceCents: 10_000, balanceAsOf: "2026-05-20" }),
      acct({ id: "c", name: "Card", kind: "credit_card", balanceCents: null, balanceAsOf: null }),
    ] as EngineInput["accounts"],
    rules: [],
    overrides: [],
    transactions: [],
    transfers: [],
    statements: [],
    goals: [],
  };
}

function demoInput(today: string): EngineInput {
  const input = toEngineInput(demoSnapshot(today, `${today}T15:00:00.000Z`), today);
  // Plans and how everyday spending is paid don't change the forecast: leave them out of the fixture.
  return { ...input, plans: undefined, everydayPay: undefined };
}

const CASES: Array<{ name: string; input: () => EngineInput; horizon: number }> = [
  { name: "demo-2026-12-03-90", input: () => demoInput("2026-12-03"), horizon: 90 },
  { name: "demo-2026-12-03-30", input: () => demoInput("2026-12-03"), horizon: 30 },
  { name: "demo-2027-02-26-60", input: () => demoInput("2027-02-26"), horizon: 60 },
  { name: "demo-2027-07-02-90", input: () => demoInput("2027-07-02"), horizon: 90 },
  { name: "edge-2026-01-29-90", input: edgeInput, horizon: 90 },
  { name: "edge-2026-01-29-30", input: edgeInput, horizon: 30 },
  { name: "empty-2026-05-20-30", input: emptyInput, horizon: 30 },
];

/** The demo household with a big purchase that pushes cash under the cushion: the shortfall path. */
function shortInput(): EngineInput {
  const input = demoInput("2026-12-03");
  const checking = input.accounts.find((a) => a.kind === "checking")!;
  return {
    ...input,
    transactions: [
      ...input.transactions,
      { id: "golden-big", date: "2026-12-10", amountCents: 450_000, direction: "out", accountId: checking.id, description: "New laptop and phone", status: "planned" },
    ],
  };
}

/** A move from savings planned before the card bills: not counted in the max card bill. */
function savingsMoveInput(): EngineInput {
  const input = demoInput("2026-12-03");
  const checking = input.accounts.find((a) => a.kind === "checking")!;
  const savings = input.accounts.find((a) => a.kind === "savings")!;
  return {
    ...input,
    transfers: [...input.transfers, { id: "golden-move", date: "2026-12-10", fromAccountId: savings.id, toAccountId: checking.id, amountCents: 50_000, note: "Top up", status: "planned" }],
  };
}

/** A bill that's already set takes nearly all the cash before payday (cash flow), while the card still has room. */
function crunchInput(amountCents: number): () => EngineInput {
  return () => {
    const input = demoInput("2026-12-03");
    const checking = input.accounts.find((a) => a.kind === "checking")!;
    return {
      ...input,
      transactions: [
        ...input.transactions,
        { id: "golden-crunch", date: "2026-12-12", amountCents, direction: "out", accountId: checking.id, description: "Card statement (last month)", status: "planned" },
      ],
    };
  };
}

const ALLOWANCE_CASES: Array<{ name: string; input: () => EngineInput; horizon: number }> = [
  ...CASES,
  { name: "short-2026-12-03-60", input: shortInput, horizon: 60 },
  { name: "crunch-card-room", input: crunchInput(250_000), horizon: 90 },
  { name: "crunch-card-first", input: crunchInput(320_000), horizon: 90 },
];

/** Planned events that walk every branch of planDailySpending (fit, cheaper, postpone, skip, decided, essential, card…). */
function eventsFor(input: EngineInput, start: string): PlannedEvent[] {
  const card = input.accounts.find((a) => a.kind === "credit_card");
  const day = (n: number) => addDays(start, n);
  return [
    { id: "ev-dinner", title: "Dinner out", date: day(2), estimateCents: 6_000, estimateConfirmed: true },
    { id: "ev-concert", title: "Concert", date: day(3), estimateCents: 25_000, estimateConfirmed: false },
    { id: "ev-gifts", title: "Holiday gifts", date: day(5), estimateCents: 90_000, estimateConfirmed: false },
    { id: "ev-trip", title: "Weekend trip", date: day(9), estimateCents: 300_000, estimateConfirmed: false },
    { id: "ev-skip", title: "Spa day", date: day(4), estimateCents: 20_000, estimateConfirmed: true, decision: "skip" },
    { id: "ev-capped", title: "Birthday drinks", date: day(1), estimateCents: 8_000, estimateConfirmed: true, decision: "proceed", userCapCents: 3_000 },
    { id: "ev-cheaper", title: "New coat", date: day(6), estimateCents: 30_000, estimateConfirmed: true, decision: "cheaper", userCapCents: 15_000 },
    { id: "ev-vet", title: "Vet visit", date: day(7), estimateCents: 40_000, estimateConfirmed: true, essential: true },
    { id: "ev-tbd", title: "Team lunch", date: day(2), estimateCents: 0, estimateConfirmed: false, needsEstimate: true },
    { id: "ev-free", title: "Park walk", date: day(3), estimateCents: 0, estimateConfirmed: true },
    { id: "ev-dupe", title: "Dinner out", date: day(2), estimateCents: 6_000, estimateConfirmed: true, duplicateOf: "ev-dinner" },
    { id: "ev-card", title: "Headphones", date: day(8), estimateCents: 15_000, estimateConfirmed: true, paymentAccountId: card?.id ?? null },
    { id: "ev-late", title: "Ski week", date: day(40), estimateCents: 120_000, estimateConfirmed: false },
    { id: "ev-out", title: "After the window", date: day(200), estimateCents: 10_000, estimateConfirmed: false },
  ];
}

const PLAN_CASES: Array<{ name: string; input: () => EngineInput; horizon: number; withEvents: boolean; options: (start: string) => PlanOptions }> = [
  {
    name: "demo-2026-12-03-incomplete",
    input: () => demoInput("2026-12-03"),
    horizon: 90,
    withEvents: true,
    options: (start) => ({
      calendarIncomplete: true,
      dayWeights: { [addDays(start, 0)]: 1.4, [addDays(start, 1)]: 0.6, [addDays(start, 2)]: 0, [addDays(start, 5)]: 2.25 },
      dayReasons: { [addDays(start, 0)]: ["Payday treat"], [addDays(start, 5)]: ["Grocery run due", "Busy Tuesday"] },
    }),
  },
  { name: "demo-2027-02-26-plain", input: () => demoInput("2027-02-26"), horizon: 90, withEvents: true, options: () => ({ calendarIncomplete: false }) },
  { name: "short-2026-12-03", input: shortInput, horizon: 90, withEvents: true, options: () => ({ calendarIncomplete: false }) },
  { name: "edge-2026-01-29", input: edgeInput, horizon: 90, withEvents: false, options: () => ({ calendarIncomplete: true }) },
  { name: "empty-2026-05-20", input: emptyInput, horizon: 30, withEvents: false, options: () => ({ calendarIncomplete: false }) },
];

function sync(file: string, data: unknown) {
  const path = join(DIR, file);
  const text = JSON.stringify(data, null, 1) + "\n";
  if (UPDATE) {
    mkdirSync(DIR, { recursive: true });
    writeFileSync(path, text);
    return;
  }
  if (!existsSync(path)) return; // fixtures not generated yet in this checkout
  expect(JSON.parse(readFileSync(path, "utf8"))).toEqual(JSON.parse(text));
}

/** Demo data with a confirmed trip and a one-time buy, as the website loads them (labelled, not day-to-day). */
function withTrips(s: Snapshot): Snapshot {
  const out = s.transactions.filter((t) => t.status === "posted" && t.direction === "out" && t.date.startsWith("2026-11"));
  const big = out.reduce<(typeof out)[number] | null>((m, t) => (!m || t.amountCents > m.amountCents ? t : m), null);
  return {
    ...s,
    transactions: s.transactions.map((t) =>
      t.status === "posted" && t.date >= "2026-10-10" && t.date <= "2026-10-13"
        ? { ...t, oneOff: "Weekend away", flexible: false }
        : big && t.id === big.id
          ? { ...t, oneOff: "New laptop", flexible: false }
          : t,
    ),
  };
}

describe("iOS golden fixtures", () => {
  for (const c of CASES) {
    test(c.name, () => {
      const input = JSON.parse(JSON.stringify(c.input())) as EngineInput;
      sync(`forecast-${c.name}.json`, { horizon: c.horizon, input, expected: expected(buildForecast(input, c.horizon)) });
    });
  }

  test("allowance", () => {
    sync(
      "allowance.json",
      ALLOWANCE_CASES.map((c) => {
        const input = JSON.parse(JSON.stringify(c.input())) as EngineInput;
        return { name: c.name, horizon: c.horizon, input, expected: computeAllowance(buildForecast(input, c.horizon), everydayPaySplit(input)) };
      }),
    );
  });

  test("daily plan", () => {
    sync(
      "daily-plan.json",
      PLAN_CASES.map((c) => {
        const input = JSON.parse(JSON.stringify(c.input())) as EngineInput;
        const events = c.withEvents ? eventsFor(input, input.today) : [];
        const options = c.options(input.today);
        return { name: c.name, horizon: c.horizon, input, events, options, expected: planDailySpending(input, buildForecast(input, c.horizon), events, options) };
      }),
    );
  });

  test("what-if scenarios", () => {
    const cases = [
      { name: "demo", input: demoInput("2026-12-03") },
      { name: "short", input: shortInput() },
      { name: "edge", input: edgeInput() },
    ];
    const inputs: Record<string, EngineInput> = {};
    const out = cases.flatMap(({ name, input: raw }) => {
        const input = JSON.parse(JSON.stringify(raw)) as EngineInput;
        inputs[name] = input;
        const cash = input.accounts.find((a) => a.kind === "checking") ?? input.accounts[0]!;
        const card = input.accounts.find((a) => a.kind === "credit_card");
        const rule = input.rules.find((r) => r.kind === "bill") ?? input.rules[0];
        const income = input.rules.find((r) => r.kind === "income");
        const sets: Array<{ label: string; adjustments: Adjustment[] }> = [
          { label: "nothing", adjustments: [] },
          { label: "big buy", adjustments: [{ type: "add_one_time", date: addDays(input.today, 6), amountCents: 180_000, direction: "out", accountId: cash.id, label: "Sofa" }] },
          { label: "bonus", adjustments: [{ type: "add_one_time", date: addDays(input.today, 3), amountCents: 50_000, direction: "in", accountId: cash.id, label: "Bonus" }] },
          { label: "floor", adjustments: [{ type: "set_floor", cents: 150_000 }] },
          { label: "balance", adjustments: [{ type: "set_balance", accountId: cash.id, balanceCents: 90_000 }] },
          ...(card ? [{ label: "on card", adjustments: [{ type: "add_one_time", date: addDays(input.today, 2), amountCents: 60_000, direction: "out", accountId: card.id, label: "TV" } as Adjustment] }] : []),
          ...(rule
            ? [
                { label: "cheaper bill", adjustments: [{ type: "change_rule_amount", ruleId: rule.id, amountCents: Math.round(rule.amountCents / 2) } as Adjustment] },
                { label: "pause bill", adjustments: [{ type: "pause_rule", ruleId: rule.id } as Adjustment] },
              ]
            : []),
          ...(income
            ? [{ label: "skip pay", adjustments: [{ type: "skip_occurrence", ruleId: income.id, date: income.schedule.startDate } as Adjustment, { type: "skip_occurrence", ruleId: income.id, date: income.schedule.startDate } as Adjustment] }]
            : []),
          { label: "mixed", adjustments: [{ type: "set_floor", cents: 20_000 }, { type: "add_one_time", date: addDays(input.today, 1), amountCents: 12_345, direction: "out", accountId: cash.id, label: "Repairs" }, { type: "pause_rule", ruleId: "no-such-rule" }] },
        ];
        return sets.map(({ label, adjustments }) => {
          const r = compareScenario(input, adjustments, 90);
          return {
            name: `${name}: ${label}`,
            input: name,
            adjustments,
            horizon: 90,
            expected: {
              lowestDeltaCents: r.lowestDeltaCents,
              endingDeltaCents: r.endingDeltaCents,
              dailyAllowanceDeltaCents: r.dailyAllowanceDeltaCents,
              baseDailyAllowanceCents: r.baseDailyAllowanceCents,
              scenarioDailyAllowanceCents: r.scenarioDailyAllowanceCents,
              scenarioLowest: r.scenario.lowest,
              scenarioClosing: r.scenario.days.map((d) => d.closingCents),
            },
          };
        });
      });
    sync("scenarios.json", { inputs, cases: out });
  });

  test("can I afford it", () => {
    const cases = [
      { name: "demo", input: demoInput("2026-12-03") },
      { name: "short", input: shortInput() },
      { name: "later", input: demoInput("2027-07-02") },
    ];
    const inputs: Record<string, EngineInput> = {};
    const out = cases.flatMap(({ name, input: raw }) => {
        const input = JSON.parse(JSON.stringify(raw)) as EngineInput;
        inputs[name] = input;
        const card = input.accounts.find((a) => a.kind === "credit_card");
        const reqs: PurchaseRequest[] = [
          { label: "Headphones", amountCents: 9_900, date: addDays(input.today, 2) },
          { label: "Laptop", amountCents: 240_000, date: addDays(input.today, 5) },
          { label: "Used car", amountCents: 1_200_000, date: addDays(input.today, 20) },
          { label: "Sofa", amountCents: 90_000, date: addDays(input.today, 8) },
          { label: "Roof repair", amountCents: 6_000_000, date: addDays(input.today, 30) },
          { label: "", amountCents: 75_000, date: addDays(input.today, 1), paymentAccountId: card?.id ?? null },
          { label: "Flights", amountCents: 300_000, date: addDays(input.today, 12), paymentAccountId: card?.id ?? null },
        ];
        return reqs.map((req, i) => ({
          name: `${name} #${i}`,
          input: name,
          request: req,
          horizon: 90,
          expected: planPurchase(input, req, 90),
        }));
      });
    sync("purchases.json", { inputs, cases: out });
  });

  test("can I afford it (pay periods, card max, options)", () => {
    // The full demo, with its calendar plans and how everyday spending is paid (they matter here).
    const full = (today: string) => toEngineInput(demoSnapshot(today, `${today}T15:00:00.000Z`), today);
    const withPlans = (today: string, everydayPay?: string): EngineInput => {
      const input = full(today);
      const card = input.accounts.find((a) => a.kind === "credit_card");
      return {
        ...input,
        everydayPay: everydayPay ?? input.everydayPay,
        plans: [
          ...(input.plans ?? []),
          { date: addDays(today, 4), cents: 8_000, paymentAccountId: card?.id ?? null },
          { date: addDays(today, 9), cents: 4_000, paymentAccountId: null },
        ],
      };
    };
    const contexts: Array<{ name: string; input: EngineInput; withEvents: boolean; calendarIncomplete: boolean }> = [
      { name: "demo", input: full("2026-12-03"), withEvents: true, calendarIncomplete: true },
      { name: "demo-quiet", input: demoInput("2026-12-03"), withEvents: false, calendarIncomplete: false },
      { name: "plans-debit", input: withPlans("2026-12-03", "debit"), withEvents: true, calendarIncomplete: false },
      { name: "short", input: shortInput(), withEvents: true, calendarIncomplete: false },
      { name: "later", input: full("2027-02-26"), withEvents: true, calendarIncomplete: true },
      { name: "savings-move", input: savingsMoveInput(), withEvents: false, calendarIncomplete: false },
      // "Only say yes from spare cash": no plain yes from the extra money already in checking.
      { name: "strict", input: { ...full("2026-12-03"), strictYes: true }, withEvents: true, calendarIncomplete: true },
    ];
    const inputs: Record<string, { input: EngineInput; events: PlannedEvent[]; calendarIncomplete: boolean }> = {};
    const cases = contexts.flatMap(({ name, input: raw, withEvents, calendarIncomplete }) => {
      const input = JSON.parse(JSON.stringify(raw)) as EngineInput;
      const events = withEvents ? eventsFor(input, input.today) : [];
      inputs[name] = { input, events, calendarIncomplete };
      const ctx: AffordContext = { input, events, calendarIncomplete, nextPayday: null };
      const card = input.accounts.find((a) => a.kind === "credit_card");
      const reqs: AffordRequest[] = [];
      for (const amountCents of [2_500, 30_000, 120_000, 400_000, 1_500_000]) {
        for (const days of [1, 12, 30]) {
          reqs.push({ amountCents, date: addDays(input.today, days) });
          if (card) reqs.push({ amountCents, date: addDays(input.today, days), paymentAccountId: card.id });
        }
      }
      reqs.push({ amountCents: 25_000, date: addDays(input.today, 3), reservedCents: 25_000 });
      reqs.push({ amountCents: 90_000, date: addDays(input.today, 5), reservedCents: 40_000 });
      reqs.push({ amountCents: 60_000, date: addDays(input.today, 80), paymentAccountId: card?.id ?? null });
      return reqs.map((req, i) => {
        const check = checkAffordability(ctx, req);
        const previews = [check.action, ...check.alternatives].map((option) => previewOption(ctx, req, option));
        return { name: `${name} #${i}`, context: name, request: req, expected: check, previews, said: explain(check, req.reservedCents ?? 0), todayLine: todayLine(check, req.amountCents, 5_700), todayBudget: todayLine(check, req.amountCents, 5_700, { daysLeft: 13 }), answer: answerLine(check), answerToday: answerLine(check, { amountCents: req.amountCents, leftTodayCents: 5_700 }), daysLine: daysLine(check), eyebrow: yesEyebrow(check) };
      });
    });
    const rooms = Object.entries(inputs).flatMap(([name, { input }]) =>
      input.accounts.filter((a) => a.kind === "credit_card").map((a) => ({ name, accountId: a.id, expected: cardRoomFor(input, a.id) })),
    );
    sync("afford.json", { inputs, cases, rooms });
  });

  test("load steps", () => {
    // What the website does as it loads your data: bank names in capitals read nicely, and a repeating
    // item's real charge marks that date as done so it isn't counted twice.
    const names = ["TOTAL CHECKING ••5468", "TD SIMPLE SAVINGS", "My card", "CREDIT CARD", "USAA HYSA", "CHASE  SAPPHIRE  PREFERRED", "ab", "BOA 401K", "N.A. CHECKING", "Wedding Fund"];
    const cases = ["2026-12-05", "2026-12-20", "2027-02-26"].flatMap((today) => {
      const input = toEngineInput(demoSnapshot(today, `${today}T15:00:00.000Z`), today);
      // Bank-like charges near each bill's next dates, a little off in amount and day, some in capitals.
      const extra = input.rules
        .filter((r) => r.kind !== "income" && !r.toAccountId)
        .flatMap((r, i) =>
          ruleOccurrences(r, input.overrides, addDays(today, -20), addDays(today, 8)).slice(0, 2).map((o, j) => ({
            id: `bank-${r.id}-${j}`,
            accountId: r.accountId,
            direction: "out" as const,
            amountCents: Math.round(r.amountCents * (1 + ((i % 5) - 2) * 0.04)),
            description: i % 2 ? r.name.toUpperCase() + " PAYMENT" : r.name,
            date: addDays(o.date, (i % 4) - 2),
            status: "posted" as const,
            category: r.category ?? undefined,
          })),
        );
      const plain = { today, rules: input.rules, transactions: input.transactions, overrides: input.overrides };
      const bank = { ...plain, transactions: [...input.transactions, ...extra] };
      return [plain, bank].map((c) => ({ ...c, expected: autoPosted(c.rules, c.transactions, c.overrides, c.today) }));
    });
    expect(cases.some((c) => c.expected.length > 0)).toBe(true);
    // Charges paired with a plan by hand carry their plan; one said "not it" and one already linked don't change.
    const linkTxns = demoSnapshot("2026-12-12", "2026-12-12T15:00:00.000Z").transactions.filter((t) => t.status === "posted" && t.direction === "out").slice(0, 6);
    const linkRows = [
      { id: "c1", kind: "preference", matchKey: "plan_check:11111111-1111-4111-8111-111111111111", value: { ok: true, txnId: linkTxns[0]!.id } },
      { id: "c2", kind: "preference", matchKey: "plan_check:22222222-2222-4222-8222-222222222222", value: { ok: false, txnId: linkTxns[1]!.id } },
      { id: "c3", kind: "preference", matchKey: "plan_check:33333333-3333-4333-8333-333333333333", value: { ok: true, txnId: linkTxns[2]!.id } },
      { id: "c4", kind: "event_estimate", matchKey: "dinner", value: { estimateCents: 5_000 } },
    ];
    const linkIn = linkTxns.map((t, i) => (i === 2 ? { ...t, calendarEventId: "44444444-4444-4444-8444-444444444444" } : t));
    const linked = planLinks(linkIn, linkRows);
    expect(linked.filter((t) => t.calendarEventId).length).toBe(linkIn.filter((t) => t.calendarEventId).length + 1);
    sync("load-steps.json", { names: names.map((name) => ({ name, nice: niceName(name) })), autoPosted: JSON.parse(JSON.stringify(cases)), planLinks: JSON.parse(JSON.stringify({ transactions: linkIn, corrections: linkRows, expected: linked })) });
  });

  test("compare with website", () => {
    // What /api/mobile/check sends, for the demo: the phone reads it and should agree with it.
    const today = "2026-12-05";
    const snap = demoSnapshot(today, `${today}T15:00:00.000Z`);
    const input = toEngineInput(snap, today);
    const forecast = buildForecast(input, 90);
    sync("check.json", JSON.parse(JSON.stringify({
      today,
      input,
      days: forecast.days.slice(0, 31).map((d) => ({ date: d.date, closingCents: d.closingCents })),
      lowAhead: netWorth(snap, today, forecast).lowAhead,
      budget: { own: {}, prefs: { groups: {}, named: [], excluded: [], monthly: [] }, plans: [], month: budgetMonth({ ...snap, calendarEvents: [], corrections: [], categorySettings: [] }, today, today, []) },
    })));
  });

  test("budget month", () => {
    // Budget as the app has it: no saved preferences yet, only the budgets you set, and plans in some cases.
    const cases: Array<{ today: string; month: string; own: Record<string, number>; trips?: boolean; plans?: boolean }> = [
      { today: "2026-12-05", month: "2026-12-01", own: {} },
      { today: "2026-12-05", month: "2026-12-01", own: { Dining: 50_000, Pets: 2_500 } },
      { today: "2026-12-05", month: "2026-11-01", own: {} },
      { today: "2026-12-05", month: "2027-01-01", own: { Groceries: 60_000 } },
      { today: "2026-12-20", month: "2026-12-01", own: {} },
      { today: "2027-02-26", month: "2027-02-01", own: {} },
      { today: "2026-12-05", month: "2026-12-01", own: {}, trips: true },
      // With calendar plans: everyday ones inside their category (or Other), bills and savings with those.
      { today: "2026-12-05", month: "2026-12-01", own: {}, plans: true },
      { today: "2026-12-05", month: "2026-12-01", own: { Dining: 50_000 }, plans: true },
      { today: "2026-12-05", month: "2027-01-01", own: {}, plans: true },
      { today: "2026-12-20", month: "2026-12-01", own: {}, plans: true },
    ];
    const monthPlans = [
      { id: "pl-sam", title: "Dinner with Sam", date: "2026-12-12", cents: 12_000, category: "Dining" },
      { id: "pl-show", title: "Concert", date: "2026-12-18", cents: 9_000, category: null },
      { id: "pl-ins", title: "Insurance renewal", date: "2026-12-21", cents: 40_000, category: "Insurance" },
      { id: "pl-save", title: "Holiday fund", date: "2026-12-22", cents: 20_000, category: "Savings" },
      { id: "pl-past", title: "Brunch", date: "2026-12-02", cents: 5_000, category: "Dining" },
      { id: "pl-move", title: "Move to savings", date: "2026-12-15", cents: 10_000, category: "Transfer" },
      { id: "pl-gift", title: "Gifts for the family", date: "2026-12-19", cents: 15_000, category: "Gifts" },
      { id: "pl-trip", title: "Ski weekend", date: "2027-01-10", cents: 80_000, category: "Travel" },
      { id: "pl-zero", title: "Team sync", date: "2026-12-09", cents: 0, category: null },
      { id: "pl-tix", title: "Theatre tickets", date: "2026-12-27", cents: 60_000, category: "Entertainment" },
    ];
    // With what you set up on the website: groups, month-by-month budgets, a category not counted, one with only a symbol.
    type Prefs = { groups: Record<string, "needs" | "wants" | "savings">; named: string[]; excluded: string[]; monthly: Array<{ kind: "for" | "from"; month: string; category: string; cents: number }> };
    const prefs: Prefs = {
      groups: { Dining: "savings", Shopping: "needs", Groceries: "wants" },
      named: ["Hobbies"],
      excluded: ["Pets"],
      monthly: [
        { kind: "for", month: "2026-12", category: "Groceries", cents: 41_000 },
        { kind: "from", month: "2026-11", category: "Shopping", cents: 15_000 },
        { kind: "from", month: "2027-01", category: "Shopping", cents: 9_000 },
        { kind: "from", month: "2027-03", category: "Dining", cents: 1_000 },
      ],
    };
    const noPrefs: Prefs = { groups: {}, named: [], excluded: [], monthly: [] };
    const withPrefs: Array<{ today: string; month: string; own: Record<string, number>; plans?: boolean; prefs: Prefs; more?: boolean; gym?: boolean }> = [
      // A repeating bill inside an everyday category (a gym beside dining out): counted once, with bills.
      { today: "2026-12-20", month: "2026-12-01", own: {}, prefs: noPrefs, gym: true },
      // One-offs the hard way: a budget set by hand with a purchase you marked a one-off, a gift in a category
      // with no budget, and a big purchase that was refunded.
      { today: "2026-12-16", month: "2026-12-01", own: { Dining: 80_000 }, prefs: noPrefs, more: true },
      { today: "2026-12-05", month: "2026-12-01", own: {}, prefs },
      { today: "2026-12-05", month: "2026-12-01", own: { Shopping: 30_000, Groceries: 50_000 }, prefs, plans: true },
      { today: "2026-12-05", month: "2027-01-01", own: { Groceries: 50_000 }, prefs },
      { today: "2026-12-20", month: "2026-11-01", own: {}, prefs },
    ];
    const prefCases = withPrefs.map(({ today, month, own, prefs: p, plans: withPlans, more, gym }) => {
      const firstDemo = demoSnapshot(today, `${today}T15:00:00.000Z`);
      const gymLike = firstDemo.transactions.find((t) => t.direction === "out" && t.status === "posted" && t.category === "Dining" && !t.calendarEventId)!;
      const plainDemo: Snapshot = !gym ? firstDemo : {
        ...firstDemo,
        rules: [...firstDemo.rules, { id: "gym-bill", name: "City Fitness", kind: "bill" as const, amountCents: 10_609, accountId: gymLike.accountId, category: "Dining", schedule: { frequency: "biweekly" as const, startDate: "2026-09-03" } }],
        transactions: [...firstDemo.transactions, ...["2026-09-03", "2026-09-17", "2026-10-01", "2026-10-15", "2026-10-29", "2026-11-12", "2026-11-26", "2026-12-10"].map((date, i) => (
          { ...gymLike, id: `gym-${i}`, date, amountCents: 10_609, description: "City Fitness" }
        ))],
      };
      const card = plainDemo.accounts.find((a) => a.kind === "credit_card")!;
      const like = plainDemo.transactions.find((t) => t.direction === "out" && t.status === "posted" && t.category === "Dining" && !t.calendarEventId)!;
      const demo: Snapshot = !more ? plainDemo : { ...plainDemo, transactions: [...plainDemo.transactions,
        { ...like, id: "more-1", date: "2026-12-10", amountCents: 40_000, oneOff: "Birthday dinner" },
        { ...like, id: "more-2", date: "2026-12-09", amountCents: 40_000, category: "Gifts", description: "Jewellery" },
        { ...like, id: "more-3", date: "2026-12-08", amountCents: 30_000, category: "Shopping", description: "Coat", accountId: card.id },
        { ...like, id: "more-4", date: "2026-12-12", amountCents: 30_000, category: "Shopping", description: "Coat", accountId: card.id, direction: "in" as const },
      ] };
      const names = [...new Set([...Object.keys(own), ...Object.keys(p.groups), ...p.named])];
      const snap: Snapshot = {
        ...demo,
        transactions: demo.transactions.map((t) => (t.category && p.excluded.includes(t.category) ? { ...t, excluded: true } : t)),
        calendarEvents: [],
        excludedCategories: p.excluded,
        corrections: p.monthly.map((b, i) => ({ id: `b${i}`, kind: "preference" as const, matchKey: `budget_${b.kind}:${b.month}:${b.category}`, value: { cents: b.cents }, updatedAt: "" })),
        categorySettings: names.map((name) => ({ name, group: p.groups[name] ?? ("wants" as const), monthlyBudgetCents: own[name] ?? null, icon: p.named.includes(name) ? "star" : null })),
      };
      const input = JSON.parse(JSON.stringify({ ...toEngineInput(snap, today), plans: undefined, everydayPay: undefined })) as EngineInput;
      const plans = withPlans ? monthPlans : [];
      // The phone keeps the groups of every category you set one for (the website stores "wants" when you didn't choose).
      const groups = Object.fromEntries(names.map((n) => [n, p.groups[n] ?? "wants"]));
      const expected = budgetMonth(snap, today, month, plans);
      if (gym) {
        const without = budgetMonth({ ...snap, rules: snap.rules.filter((r) => r.id !== "gym-bill"), transactions: snap.transactions.filter((t) => !t.id.startsWith("gym-")) }, today, month, plans);
        const dining = (b: typeof expected) => b.everyday.categories.find((c) => c.category === "Dining")!;
        expect(expected.bills.lines.some((l) => l.label === "City Fitness")).toBe(true);
        expect(dining(expected).spentCents).toBe(dining(without).spentCents);
      }
      if (more) {
        expect(expected.everyday.categories.find((c) => c.category === "Dining")?.oneOffCents).toBe(40_000);
        expect(expected.everyday.categories.find((c) => c.category === "Gifts")?.oneOffCents).toBe(40_000);
        expect(expected.everyday.categories.find((c) => c.category === "Shopping")?.oneOffCents ?? 0).toBe(0);
      }
      return { today, month, ownBudgets: own, plans, prefs: { ...p, groups }, input: { ...input, accounts: input.accounts.map(({ balanceUpdatedAt: _, ...a }) => a) }, expected };
    });
    sync(
      "budget-month.json",
      [...cases.map(({ today, month, own, trips, plans: withPlans }) => {
        const plain = demoSnapshot(today, `${today}T15:00:00.000Z`);
        const demo = trips ? withTrips(plain) : plain;
        const snap: Snapshot = {
          ...demo,
          calendarEvents: [],
          corrections: [],
          categorySettings: Object.entries(own).map(([name, cents]) => ({ name, group: "wants" as const, monthlyBudgetCents: cents })),
        };
        const input = JSON.parse(JSON.stringify({ ...toEngineInput(snap, today), plans: undefined, everydayPay: undefined })) as EngineInput;
        const plans = withPlans ? monthPlans : [];
        return { today, month, ownBudgets: own, plans, input: { ...input, accounts: input.accounts.map(({ balanceUpdatedAt: _, ...a }) => a) }, expected: budgetMonth(snap, today, month, plans), overs: Object.fromEntries(plans.map((pl) => [pl.id, planPutsOver(budgetMonth(snap, today, month, plans), pl.id)])), rooms: Object.fromEntries(plans.map((pl) => [pl.id, planBudgetRoom(budgetMonth(snap, today, month, plans), pl.id)])) };
      }), ...prefCases],
    );
  });

  test("category history", () => {
    // A category's pop-up: six months of spending, the average, this month against it, the trend.
    const cases = ["2026-12-05", "2026-12-20", "2027-02-26"].map((today) => {
      const demo = demoSnapshot(today, `${today}T15:00:00.000Z`);
      const snap: Snapshot = { ...demo, calendarEvents: [], corrections: [], categorySettings: [] };
      const input = JSON.parse(JSON.stringify({ ...toEngineInput(snap, today), plans: undefined, everydayPay: undefined })) as EngineInput;
      const report = spendingReport(snap, today, 6);
      const cats = [...new Set(report.flatMap((m) => Object.keys(m.categories)))].sort();
      const frac = 0.4;
      return {
        today,
        frac,
        input: { ...input, accounts: input.accounts.map(({ balanceUpdatedAt: _, ...a }) => a) },
        report: report.map((m) => ({ month: m.month, label: m.label, current: m.current, categories: m.categories })),
        histories: cats.map((cat) => ({ category: cat, expected: categoryHistory(report, cat, frac) })),
      };
    });
    sync("category-history.json", cases);
  });

  test("category trends", () => {
    // Trends' Categories list (each category this month against its average) and a category's items.
    const cases = ["2026-12-05", "2026-12-20", "2027-02-26", "2027-07-02"].map((today) => {
      const demo = demoSnapshot(today, `${today}T15:00:00.000Z`);
      const snap: Snapshot = { ...demo, calendarEvents: [], corrections: [], categorySettings: [] };
      const input = JSON.parse(JSON.stringify({ ...toEngineInput(snap, today), plans: undefined, everydayPay: undefined })) as EngineInput;
      const report = spendingReport(snap, today, 6);
      const last = report[report.length - 1]!;
      return {
        today,
        input: { ...input, accounts: input.accounts.map(({ balanceUpdatedAt: _, ...a }) => a) },
        frac: periodFrac(last, today),
        rows: categoryRows(report, last),
        pickedRows: categoryRows(report, report[1]!),
        items: JSON.parse(JSON.stringify(categoryItems(snap, today, report[0]!.month))),
      };
    });
    sync("category-trends.json", cases);
  });

  test("day limits", () => {
    // Daily limits as Today and Plan show them, with no calendars yet: shaped by your weekday habits and
    // due trips, the pay periods after this one, and lean days (needs only) when nothing is free.
    const lowCash = (s: Snapshot): Snapshot => ({ ...s, accounts: s.accounts.map((a) => (a.kind === "checking" ? { ...a, balanceCents: 30_000 } : a)) });
    const cases = [
      { today: "2026-12-05", low: false },
      { today: "2026-12-20", low: false },
      { today: "2027-02-26", low: false },
      { today: "2027-07-02", low: false },
      { today: "2026-12-05", low: true },
      { today: "2027-02-26", low: true },
      // "Not today" on the first likely trip: it moves two days on.
      { today: "2026-12-05", low: true, later: true },
      { today: "2026-12-20", low: false, later: true },
      // "More room on Saturdays" (and a no on Sundays).
      { today: "2026-12-05", low: false, room: { "6": 1.6, "0": 1 } as Record<string, number> },
      { today: "2026-12-20", low: false, room: { "5": 2 } as Record<string, number> },
    ].map(({ today, low, later, room }: { today: string; low: boolean; later?: boolean; room?: Record<string, number> }) => {
      const demo = demoSnapshot(today, `${today}T15:00:00.000Z`);
      const plain: Snapshot = { ...demo, calendarEvents: [], calendarSources: [], corrections: [], categorySettings: [] };
      const trip = later ? dueTrips(plain, today, addDays(today, 30))[0] : undefined;
      const moved: Record<string, string> = trip ? { [trip.category]: addDays(trip.date, 2) } : {};
      const withLater: Snapshot = {
        ...plain,
        corrections: [
          ...Object.entries(moved).map(([cat, until], k) => ({ id: `00000000-0000-4000-e000-${String(k).padStart(12, "0")}`, kind: "preference" as const, matchKey: `trip_later:${cat}`, value: { until }, updatedAt: `${today}T15:00:00.000Z` })),
          ...Object.entries(room ?? {}).map(([wd, mult], k) => ({ id: `00000000-0000-4000-e100-${String(k).padStart(12, "0")}`, kind: "preference" as const, matchKey: `day_room:${wd}`, value: { mult }, updatedAt: `${today}T15:00:00.000Z` })),
        ],
      };
      const snap = low ? lowCash(withLater) : withLater;
      const input = JSON.parse(JSON.stringify({ ...toEngineInput(snap, today), plans: undefined, everydayPay: undefined })) as EngineInput;
      const m = buildDashboard(snap, today, 30, new Date(`${today}T15:00:00.000Z`));
      const until = m.forecast90.endDate;
      return {
        name: `${today}${low ? " low" : ""}${later ? " later" : ""}${room ? " room" : ""}`,
        input: { ...input, accounts: input.accounts.map(({ balanceUpdatedAt: _, ...a }) => a) },
        later: moved,
        room: room ?? {},
        leanWhy: m.lean,
        shape: dayShape(snap, today, until),
        lean: leanDays(snap, today, until),
        days: m.plan.days,
        todayCap: m.plan.todayCap,
        baselineByDay: m.baselineByDay,
        leanDates: m.leanDates,
        leanReasons: m.leanReasons,
        rhythms: Object.fromEntries(categoryRhythms(snap, today)),
        budgetDays: m.budgetDays,
        pill: m.budgetDays ? budgetPill(m.budgetDays, `${today.slice(0, 7)}-01`, new Date(`${today}T12:00:00`).toLocaleString("en-US", { month: "long" })) : null,
        monthName: new Date(`${today}T12:00:00`).toLocaleString("en-US", { month: "long" }),
        nudges: nudges(snap, today, m.budgetDays, m.usualByDay),
        spend: m.spendToday,
      };
    });
    sync("day-limits.json", cases);
  });

  test("plan days", () => {
    // Plan › Days: each day's limit and where you land, the lowest day, the move below your cushion,
    // and how each weekday usually went.
    const lowCash = (s: Snapshot): Snapshot => ({ ...s, accounts: s.accounts.map((a) => (a.kind === "checking" ? { ...a, balanceCents: 30_000 } : a)) });
    const cases = [
      { today: "2026-12-05", low: false, horizon: 30 },
      { today: "2026-12-05", low: false, horizon: 90 },
      { today: "2026-12-20", low: false, horizon: 60 },
      { today: "2027-02-26", low: false, horizon: 30 },
      { today: "2026-12-05", low: true, horizon: 30 },
      { today: "2027-02-26", low: true, horizon: 90 },
      // You gave Saturdays more room (and said no for Fridays): limits follow, and Saturday isn't offered again.
      { today: "2026-12-05", low: false, horizon: 30, room: { "6": 2, "5": 1 } as Record<string, number> },
      { today: "2026-12-21", low: false, horizon: 30, room: { "6": 1.3 } as Record<string, number> },
    ].map(({ today, low, horizon, room }: { today: string; low: boolean; horizon: number; room?: Record<string, number> }) => {
      const demo = demoSnapshot(today, `${today}T15:00:00.000Z`);
      const roomRows = Object.entries(room ?? {}).map(([wd, mult], k) => ({ id: `00000000-0000-4000-e100-${String(k).padStart(12, "0")}`, kind: "preference" as const, matchKey: `day_room:${wd}`, value: { mult }, updatedAt: `${today}T15:00:00.000Z` }));
      const plain: Snapshot = { ...demo, calendarEvents: [], calendarSources: [], corrections: roomRows, categorySettings: [] };
      const snap = low ? lowCash(plain) : plain;
      const input = toEngineInput(snap, today);
      const f = buildForecast(input, horizon);
      const life = realLine(snap, today, f, input);
      const m = buildDashboard(snap, today, 30, new Date(`${today}T15:00:00.000Z`));
      const pd = planDays(snap, input, f, life.real, m, [], m.spendToday);
      const clean = JSON.parse(JSON.stringify({ ...input, plans: undefined, everydayPay: undefined })) as EngineInput;
      return {
        name: `${today} ${horizon}d${low ? " low" : ""}${room ? " room" : ""}`,
        horizon,
        room: room ?? {},
        suggest: roomSuggestion(snap, today, pd.rows),
        input: { ...clean, accounts: clean.accounts.map(({ balanceUpdatedAt: _, ...a }) => a) },
        spend: m.spendToday,
        expected: pd,
        weekdays: pd.rows.filter((r) => r.limit).slice(0, 10).map((r) => ({ date: r.date, everydayLimit: r.everydayLimit, expected: pastWeekdays(snap, today, r.date, r.everydayLimit) })),
      };
    });
    sync("plan-days.json", cases);
  });

  test("accounts", () => {
    // Accounts at a glance: net worth, the lowest ahead, a line per account (card bill vs what fits,
    // loan's next payment, stale balance) and each goal's pace.
    const variant = (s: Snapshot, today: string, kind: string): Snapshot => {
      if (kind === "low") return { ...s, accounts: s.accounts.map((a) => (a.kind === "checking" ? { ...a, balanceCents: 30_000 } : a)) };
      if (kind === "goals")
        return {
          ...s,
          // A goal with a date it reaches, one it falls short of, and an unprotected one; a card with a limit; an old balance.
          // …and one with only a planned monthly amount, held nowhere yet.
          goals: [
            ...s.goals.map((g, i) => ({ ...g, targetDate: addDays(today, i === 0 ? 400 : 60), targetCents: i === 0 ? g.targetCents : g.targetCents * 3, protected: i === 1 ? false : g.protected })),
            { id: "00000000-0000-4000-c000-0000000000aa", name: "Down payment", kind: "other", accountId: null, targetCents: 4_000_000, targetDate: addDays(today, 240), monthlyContributionCents: 150_000, protected: true },
          ],
          accounts: s.accounts.map((a) => (a.kind === "credit_card" ? { ...a, creditLimitCents: 500_000 } : a.kind === "savings" ? { ...a, balanceAsOf: addDays(today, -45) } : a)),
        };
      return s;
    };
    const cases = [
      { today: "2026-12-05", kind: "plain" },
      { today: "2026-12-20", kind: "plain" },
      { today: "2027-02-26", kind: "plain" },
      { today: "2026-12-05", kind: "low" },
      { today: "2026-12-05", kind: "goals" },
      { today: "2027-07-02", kind: "goals" },
    ].map(({ today, kind }) => {
      const demo = demoSnapshot(today, `${today}T15:00:00.000Z`);
      const snap = variant({ ...demo, calendarEvents: [], calendarSources: [], corrections: [], categorySettings: [] }, today, kind);
      const input = toEngineInput(snap, today);
      const f = buildForecast(input, 90);
      const clean = JSON.parse(JSON.stringify({ ...input, plans: undefined, everydayPay: undefined })) as EngineInput;
      return {
        name: `${today} ${kind}`,
        input: { ...clean, accounts: clean.accounts.map(({ balanceUpdatedAt: _, ...a }) => a) },
        events: demo.calendarEvents,
        netWorth: netWorth(snap, today, f),
        accounts: JSON.parse(JSON.stringify(accountLines(snap, today))),
        goals: goalLines(snap, today, f),
        bills: snap.accounts.filter((a) => a.kind === "credit_card").map((a) => ({
          accountId: a.id,
          bills: cardBills(snap, today, a.id),
          guard: cardGuard(cardBills(snap, today, a.id), today),
          // The card bill as a pill: as it is, at budgets that run past it, and when it's over what cash can pay.
          pills: ((g) => {
            if (!g) return null;
            const flat = (cents: number) => Object.fromEntries(Array.from({ length: 61 }, (_, k) => [addDays(today, k), cents]));
            const at = billAtBudgets(g, today, Object.fromEntries(Object.entries(flat(9_000)).map(([d, cents]) => [d, { cents }])), flat(5_000));
            const over = { ...g, billCents: g.maxCents + 12_345, gapCents: -12_345, perDayCents: g.daysLeft ? Math.floor(12_345 / g.daysLeft) : null };
            return { atBudgets: at, asIs: cardPill(a.name, g, null), budgets: cardPill(a.name, g, g.maxCents + 5_000), over: cardPill(a.name, over, null), overGuard: over };
          })(cardGuard(cardBills(snap, today, a.id), today)),
          // Room counting the extra money already in checking (the same input the phone decodes, no plans).
          // The demo's plans that land on each bill, by name.
          planNames: cardBills(snap, today, a.id).map((b) => plansOnBill({ ...snap, calendarEvents: demo.calendarEvents }, today, a.id, b)),
          withCushion: cardBills(snap, today, a.id).map((b) => roomWithCushion({ input: { ...clean, accounts: clean.accounts.map(({ balanceUpdatedAt: _, ...x }) => x) } as EngineInput, events: [], calendarIncomplete: false, nextPayday: null }, a.id, b)),
        })),
      };
    });
    sync("accounts.json", cases);
  });


  test("plan estimates", () => {
    // What a plan will cost: reading its title, the smart estimate from your history, the simple
    // estimate from corrections and typical amounts, duplicates, and how finished plans went.
    const today = "2026-12-05";
    const snap = demoSnapshot(today, `${today}T15:00:00.000Z`);
    const x = exploreData(snap, today);
    const titles: Array<[string, string | null]> = [
      ["Dinner with Sam", null], ["Dinner w/ Sam and Priya at Lucia's", null], ["Lunch w Jo", null], ["Coffee with Bobby", "Dining"],
      ["Brunch for 4", null], ["Drinks (confirmed, 3)", null], ["Team sync", null], ["Bridal shower for Priya", null],
      ["Concert: The Midnight Owls", null], ["Weekend trip to the lake", null], ["Flights to Mia's wedding", null],
      ["Hotel 3 nights in Denver", null], ["Pottery workshop", null], ["Pottery workshop", "Entertainment"], ["Haircut", null],
      ["Oil change", null], ["Dentist 9:30am", null], ["Gift for mom", null], ["Dinner with friends at Osteria Nove", null],
      ["Birthday dinner for Maya", null], ["Sushi party of 6", null], ["Movie night", null], ["Groceries at Costco", null],
      ["Vet appointment", null], ["Happy hour w/ the team", null], ["Getaway weekend", null], ["Dinner at Osteria Nove", null],
      ["Dessert x2", null], ["Gym class", null], ["", null],
    ];
    const corrections = [
      ...eventCorrections(snap),
      { matchKey: "pottery workshop", estimateCents: 9_000, category: "Entertainment" },
      { matchKey: "wine bar", ai: true, estimateCents: 14_000, category: "Dining", basis: "Grand Vin is a wine bar: about $70 a person, 2 people" },
      { matchKey: "yoga retreat", ai: true, notSpending: true },
      { matchKey: "board meeting", notSpending: true },
      { matchKey: "dinner two chicken broccoli rice", ai: true, estimateCents: 1_000, category: "Groceries" },
    ];
    const averages = categoryAverages(snap, today);
    const reads = titles.map(([title, fb]) => {
      const facts = readTitle(title, fb);
      return {
        title, fallback: fb, normalized: normalizeTitle(title), facts,
        estimate: estimatePlan(facts, x), biased: estimatePlan(facts, x, 1.12), starter: estimatePlan(facts, null),
        simple: estimateEventCost(title, corrections, averages),
        category: planCategory({ event: { title, category: fb } }),
      };
    });
    const pairs = [["Dinner with Sam", "dinner sam 7pm"], ["Brunch with Sam", "Dinner with Sam"], ["Wine bar with Jo", "wine bar"], ["Q3 board meeting", "board meeting"], ["", "x"]].map(([a, b]) => ({ a, b, s: similarity(a!, b!) }));
    const extra = ["Grand Vin wine bar", "Yoga retreat", "Board meeting", "Pottery workshop!", "Dinner for two: chicken, broccoli & rice", "Cook dinner", "Meal prep Sunday", "Steak dinner at Keens", "Sushi delivery", "Chicken fried rice: Foti dinner + Jordyn portion", "Salmon and rice at home", "Tacos @ Los Mariscos"].map((title) => ({ title, simple: estimateEventCost(title, corrections, averages) }));
    // Duplicates: same day, similar title, a day apart on two calendars, and a pair you said are different.
    const dupInput = [
      { id: "a", title: "Dinner with Sam", date: "2026-12-10", sourceId: "p" },
      { id: "b", title: "Dinner w/ Sam 7pm", date: "2026-12-10", sourceId: "s" },
      { id: "c", title: "Flight to Denver", date: "2026-12-12", sourceId: "p" },
      { id: "d", title: "Flight to Denver", date: "2026-12-13", sourceId: "s" },
      { id: "e", title: "Flight to Denver", date: "2026-12-14", sourceId: "s" },
      { id: "f", title: "Lunch", date: "2026-12-15", sourceId: "p", userCorrected: true },
      { id: "g", title: "Lunch", date: "2026-12-15", sourceId: "p" },
      { id: "h", title: "Yoga", date: "2026-12-16", sourceId: "p" },
      { id: "i", title: "Yoga", date: "2026-12-16", sourceId: "s" },
    ];
    const duplicates = { events: dupInput, blocked: [["h", "i"]], expected: findDuplicates(dupInput, [["h", "i"]]) };
    // Event views on the demo, plus a duplicate, a cancelled plan, a remembered category and an exact correction.
    const ev = (id: string, date: string, title: string, more: Partial<Snapshot["calendarEvents"][number]> = {}) => ({
      ...snap.calendarEvents[0]!, id, date, title, sourceId: snap.calendarEvents[0]!.sourceId, estimateCents: null, estimateSource: null, estimateConfirmed: false, category: null, capCents: null, decision: null, duplicateOf: null, duplicateConfirmed: false, notDuplicateOf: [], cancelled: false, userCorrected: false, ...more,
    });
    const views = (s: Snapshot) => ({
      input: (() => {
        const clean = JSON.parse(JSON.stringify({ ...toEngineInput(s, today), plans: undefined, everydayPay: undefined })) as EngineInput;
        return { ...clean, accounts: clean.accounts.map(({ balanceUpdatedAt: _, ...a }) => a) };
      })(),
      events: s.calendarEvents,
      corrections: s.corrections.filter((c) => c.kind !== "preference" || c.matchKey.startsWith("plan_")),
      sources: s.calendarSources.map((c) => ({ id: c.id, name: c.name })),
      expected: buildEventViews(s, today, addDays(today, -60), addDays(today, 90)).map((v) => ({ id: v.event.id, category: v.event.category, estimate: v.estimate, plannedCents: v.plannedCents, duplicate: v.duplicate, sourceName: v.sourceName })),
      results: planResults(s, today),
      pairs: planResults(s, today).map((r) => pairOptions(s, r.date, r.plannedCents)),
      // "Like last time": each finished plan against the others, planned 30% low, and with every plan seen twice.
      like: (() => {
        const rs = planResults(s, today);
        const twice = [...rs, ...rs.map((r) => ({ ...r, eventId: `${r.eventId}-again` }))];
        return rs.flatMap((r) => [likeLastTime(rs, r.title, null, Math.round(r.plannedCents * 0.7), r.eventId), likeLastTime(twice, r.title, null, Math.round(r.plannedCents * 0.7), r.eventId)]);
      })(),
      bias: biasByCategory(s, today),
    });
    const busy: Snapshot = {
      ...snap,
      calendarEvents: [
        ...snap.calendarEvents,
        ev("x1", addDays(today, 1), "Dinner w/ Sam 7pm", { sourceId: snap.calendarSources[1]!.id }),
        ev("x2", addDays(today, 3), "Drinks with Lee", { cancelled: true }),
        ev("x3", addDays(today, 6), "Pottery class", {}),
        ev("x4", addDays(today, 9), "Pottery workshop", { capCents: 5_000 }),
        ev("x5", addDays(today, 12), "Coffee with Bobby", { sourceId: null }),
        ev("x6", addDays(today, 14), "Lunch with Jo", { estimateCents: 2_500, estimateConfirmed: true }),
        // Finished plans that ran over, so estimates for this kind are adjusted.
        ev("x7", addDays(today, -6), "Dinner at Bistro Lune", { estimateCents: 6_000, estimateConfirmed: true, category: "Dining" }),
        ev("x8", addDays(today, -13), "Dinner at Bistro Lune", { estimateCents: 6_000, estimateConfirmed: true, category: "Dining" }),
        // Two charges you said weren't it: the third one matches.
        ev("x9", addDays(today, -3), "Dinner at Casa Verde", { estimateCents: 8_000, estimateConfirmed: true, category: "Dining" }),
        // Paired by hand: a charge the matcher would never pick (other name, days earlier, a different amount).
        ev("x10", addDays(today, -5), "Birthday gift for Mom", { estimateCents: 5_000, estimateConfirmed: true, category: "Gifts" }),
      ],
      transactions: [
        ...snap.transactions,
        { id: "bl1", date: addDays(today, -6), amountCents: 7_900, direction: "out", accountId: snap.accounts[0]!.id, description: "BISTRO LUNE", category: "Dining", status: "posted" },
        { id: "bl2", date: addDays(today, -12), amountCents: 7_400, direction: "out", accountId: snap.accounts[0]!.id, description: "Bistro Lune", category: "Dining", status: "posted" },
        { id: "cv1", date: addDays(today, -3), amountCents: 8_200, direction: "out", accountId: snap.accounts[0]!.id, description: "CASA VERDE", category: "Dining", status: "posted" },
        { id: "cv2", date: addDays(today, -3), amountCents: 7_000, direction: "out", accountId: snap.accounts[0]!.id, description: "Casa Verde NYC", category: "Dining", status: "posted" },
        { id: "cv3", date: addDays(today, -2), amountCents: 9_100, direction: "out", accountId: snap.accounts[0]!.id, description: "Corner Bar", category: "Dining", status: "posted" },
        { id: "gm1", date: addDays(today, -9), amountCents: 3_100, direction: "out", accountId: snap.accounts[0]!.id, description: "AMAZON MKTPLACE", category: "Shopping", status: "posted" },
      ] as Snapshot["transactions"],
      corrections: [
        ...snap.corrections,
        { id: "c-pref", kind: "preference", matchKey: "plan_category:pottery class", value: { category: "Hobbies" }, updatedAt: `${today}T00:00:00.000Z` },
        { id: "c-check", kind: "preference", matchKey: "plan_check:e21", value: { ok: false }, updatedAt: `${today}T00:00:00.000Z` },
        { id: "c-not", kind: "preference", matchKey: "plan_check:x9", value: { ok: false, txnId: "cv2", not: ["cv1", "cv2"] }, updatedAt: `${today}T00:00:00.000Z` },
        { id: "c-pin", kind: "preference", matchKey: "plan_check:x10", value: { ok: true, txnId: "gm1" }, updatedAt: `${today}T00:00:00.000Z` },
      ],
    };
    sync("plan-estimates.json", {
      today,
      explore: x.txns,
      profiles: [...categoryList(x).map((c) => c.cat), "Nope"].map((cat) => {
        const p = profileCategory(x, cat);
        if (!p) return { cat, profile: null };
        const { paydayShare: _, ...rest } = p;
        return { cat, profile: rest };
      }),
      reads, pairs, extra, corrections, averages, duplicates,
      // A place is its own charges of the same kind (whole bills), and an occasion isn't priced from everyday charges.
      places: (() => {
        const txns = [
          ...["2026-09-01", "2026-10-03", "2026-11-07"].map((d, i) => ({ d, c: 17_600 + i * 700, cat: "Dining", desc: "SORELLINA BOSTON" })),
          { d: "2026-09-10", c: 24_000, cat: "Home", desc: "THE HOME DEPOT" },
          ...["2026-10-03", "2026-11-03"].map((d) => ({ d, c: 49_000, cat: "Debt", desc: "CAPITAL ONE AUTOPAY" })),
          ...["2026-09-05", "2026-10-05", "2026-11-05", "2026-12-05"].map((d) => ({ d, c: 1_600, cat: "Entertainment", desc: "NETFLIX" })),
          ...["2026-10-01", "2026-10-09", "2026-11-02", "2026-11-20"].map((d, i) => ({ d, c: 4_200 + i * 900, cat: "Dining", desc: "TACO SHOP" })),
        ];
        return {
          txns,
          cases: ["Dinner at Sorellina with Sam", "Dinner at The Capital Grille", "Concert", "Hamilton tickets for 2", "Dinner with Sam", "Weekend trip"].map((title) => {
            const facts = readTitle(title);
            return { title, estimate: estimatePlan(facts, { ...x, txns } as typeof x) };
          }),
        };
      })(),
      views: [views(snap), views(busy)],
    });
  });

  test("plan limits", () => {
    // Daily limits with your plans: each plan set aside at what you plan to spend, the rest of the everyday
    // money reshaped around them, later pay periods with plans reserved, and each plan's "Can I afford it?".
    const today = "2026-12-05";
    const now = new Date(`${today}T15:00:00.000Z`);
    const snap = demoSnapshot(today, `${today}T15:00:00.000Z`);
    const card = snap.accounts.find((a) => a.kind === "credit_card")!;
    const ev = (id: string, date: string, title: string, more: Partial<Snapshot["calendarEvents"][number]> = {}) => ({
      ...snap.calendarEvents[0]!, id, date, title, sourceId: snap.calendarEvents[0]!.sourceId, estimateCents: null, estimateSource: null, estimateConfirmed: false, category: null, capCents: null, decision: null, duplicateOf: null, duplicateConfirmed: false, notDuplicateOf: [], cancelled: false, userCorrected: false, paymentAccountId: null, ...more,
    });
    const busy: Snapshot = {
      ...snap,
      calendarEvents: [
        ...snap.calendarEvents,
        ev("y1", addDays(today, 1), "Dinner w/ Sam 7pm", { sourceId: snap.calendarSources[1]!.id }),
        ev("y2", addDays(today, 2), "Concert: The Midnight Owls", { capCents: 12_000, paymentAccountId: card.id }),
        ev("y3", addDays(today, 4), "Brunch for 4", { decision: "skip" }),
        ev("y4", addDays(today, 8), "Weekend trip to the lake", { decision: "postpone" }),
        ev("y5", addDays(today, 20), "Flights to Mia's wedding", { estimateCents: 60_000, estimateConfirmed: true }),
        ev("y6", addDays(today, 40), "Hotel 3 nights in Denver", { estimateCents: 45_000, estimateConfirmed: true }),
        ev("y7", addDays(today, 3), "Board meeting", { estimateSource: "not_spending", estimateCents: 0 }),
        ev("y8", addDays(today, 0), "Lunch with Jo", { estimateCents: 2_500, estimateConfirmed: true, decision: "proceed" }),
      ],
    };
    const lowCash = (s: Snapshot): Snapshot => ({ ...s, accounts: s.accounts.map((a) => (a.kind === "checking" ? { ...a, balanceCents: 30_000 } : a)) });
    const noCals = (s: Snapshot): Snapshot => ({ ...s, calendarSources: [] });
    const cases = [["demo", snap], ["busy", busy], ["busy low", lowCash(busy)], ["busy no calendars", noCals(busy)]] as const;
    sync("plan-limits.json", cases.map(([name, s]) => {
      const clean = JSON.parse(JSON.stringify({ ...toEngineInput(s, today), plans: undefined, everydayPay: undefined })) as EngineInput;
      const m = buildDashboard(s, today, 30, now);
      return {
        name,
        input: { ...clean, accounts: clean.accounts.map(({ balanceUpdatedAt: _, ...a }) => a) },
        events: s.calendarEvents,
        corrections: s.corrections.filter((c) => c.kind !== "preference" || c.matchKey.startsWith("plan_")),
        sources: s.calendarSources.map((c) => ({ id: c.id, name: c.name })),
        calendarIncomplete: m.coverage.incomplete,
        plans: toEngineInput(s, today).plans,
        days: m.plan.days,
        todayCap: m.plan.todayCap,
        advice: m.plan.advice,
        baselineByDay: m.baselineByDay,
        leanDates: m.leanDates,
        payPeriods: m.payPeriods,
        own: Object.fromEntries((s.categorySettings ?? []).filter((c) => c.monthlyBudgetCents != null).map((c) => [c.name, c.monthlyBudgetCents])),
        budgetDays: m.budgetDays,
        spend: m.spendToday,
        capDays: capDays(m, today),
        nextPayday: m.nextPayday,
        planned: m.planned,
        someday: (() => {
          const items = [...DEMO_SOMEDAY, { id: "x1", title: "Book", cents: 2_000, category: null }, { id: "x2", title: "Laptop", cents: 250_000, category: "Shopping" }];
          const sctx = { input: toEngineInput(s, today), events: m.planned, calendarIncomplete: m.coverage.incomplete, nextPayday: m.nextPayday };
          const fits = somedayFits(sctx, items, m.payPeriods.map((p) => p.start), today);
          return { items, paydays: m.payPeriods.map((p) => p.start), fits, sorted: somedaySorted(items, fits).map((i) => i.id), ways: somedayWays(sctx, items, fits, today), slows: somedaySlows(sctx, items, fits) };
        })(),
        views: [...m.allEvents, ...m.duplicates].map((v) => ({ id: v.event.id, duplicate: !!v.duplicate, advice: v.advice ?? null, check: v.check ?? null, checkDebit: v.checkDebit ?? null, checkCredit: v.checkCredit ?? null, creditCardId: v.creditCardId ?? null })),
      };
    }));
  });

  test("one-offs", () => {
    // Trips and one-offs you kept out of your usual, newest first, each with an undo.
    const demo = (today: string) => withTrips(demoSnapshot(today, `${today}T15:00:00.000Z`)).transactions;
    const tie = (id: string, date: string, cents: number, label: string, direction: "out" | "in" = "out") =>
      ({ id, date, amountCents: cents, direction, accountId: "a", description: id, status: "posted", oneOff: label }) as Snapshot["transactions"][number];
    const cases = [
      { name: "demo", transactions: demo("2026-12-05") },
      { name: "none", transactions: demoSnapshot("2026-12-05", "2026-12-05T15:00:00.000Z").transactions },
      { name: "ties and refunds", transactions: [tie("x1", "2026-05-02", 9_000, "Gift"), tie("y1", "2026-05-01", 40_000, "Trip"), tie("y2", "2026-05-02", 3_000, "Trip", "in"), tie("z1", "2026-04-20", 12_500, "Couch")] },
    ].map(({ name, transactions }) => ({ name, transactions: JSON.parse(JSON.stringify(transactions.map(({ monthEstimateCents: _, ...t }) => t))), expected: confirmedOneOffs({ transactions }) }));
    sync("one-offs.json", cases);
  });

  test("transaction history", () => {
    // Tapping a purchase: everything with its name, by month or charge by charge, and the stats over a period.
    const periods: StatPeriod[] = ["all", "90d", "year", "lastYear"];
    const cases = ["2026-12-05", "2026-12-20", "2027-02-26"].map((today) => {
      const txns = demoSnapshot(today, `${today}T15:00:00.000Z`).transactions;
      const seen = new Set<string>();
      const anchors = txns.filter((t) => {
        const k = `${t.direction}:${cleanName(t.description) || t.description.toLowerCase()}`;
        if (t.status !== "posted" || seen.has(k)) return false;
        seen.add(k);
        return true;
      });
      return {
        today,
        transactions: JSON.parse(JSON.stringify(txns.map(({ monthEstimateCents: _, ...t }) => t))),
        histories: anchors.map((t) => {
          const h = txnHistory(t, txns, today);
          return { txnId: t.id, expected: h, stats: h ? periods.map((period) => ({ period, expected: itemStats(h.items ?? [], period, today) })) : [] };
        }),
      };
    });
    // One merchant at two amounts side by side, a bill that wanders, a loan paid from two accounts.
    const mk = (id: string, date: string, cents: number, description: string, accountId: string) =>
      ({ id, date, amountCents: cents, direction: "out" as const, accountId, description, category: "Subscriptions", status: "posted" as const });
    const ms = ["2026-07", "2026-08", "2026-09", "2026-10", "2026-11"];
    const series = [
      ...ms.flatMap((m, i) => [mk(`yt${i}`, `${m}-28`, 8_299, "YouTube", "acct-card"), mk(`yp${i}`, `${m}-03`, 1_099, "YOUTUBE PREMIUM*", "acct-card")]),
      ...ms.map((m, i) => mk(`pse${i}`, `${m}-20`, [9_000, 14_500, 12_000, 8_800, 16_000][i]!, "PSE&G", "acct-checking")),
      mk("ed1", "2026-09-29", 16_310, "Department Education", "acct-td"), mk("ed2", "2026-10-29", 16_310, "DEPARTMENT EDUCATION", "acct-td"), mk("ed3", "2026-12-01", 16_310, "Department Education", "acct-checking"),
      ...[300, 450, 2_000, 700, 5_500, 900].map((c, i) => mk(`amz${i}`, `2026-${["09", "09", "10", "10", "11", "11"][i]}-${10 + i}`, c, "AMAZON MKTPLACE", "acct-card")),
    ] as OneTimeTransaction[];
    const seriesToday = "2026-12-11";
    // Renamed by hand ("YouTubeTV"), but it belongs to the YouTube repeating item: its history is that item's.
    series.find((t) => t.id === "yt4")!.description = "YouTubeTV";
    const seriesRules = [{ id: "r-yt", name: "YouTube", kind: "bill", amountCents: 8_299, accountId: "acct-card", active: true, category: "Subscriptions", schedule: { frequency: "monthly", startDate: "2026-01-28", dayOfMonth: 28 } }] as unknown as RecurringRule[];
    (cases as Array<Record<string, unknown>>).push({
      today: seriesToday,
      transactions: JSON.parse(JSON.stringify(series)),
      rules: JSON.parse(JSON.stringify(seriesRules)),
      histories: series.map((t) => {
        const h = txnHistory(t, series, seriesToday, undefined, seriesRules);
        return { txnId: t.id, expected: h, stats: h ? periods.map((period) => ({ period, expected: itemStats(h.items ?? [], period, seriesToday) })) : [] };
      }),
    });
    sync("txn-history.json", { cases, often: [1, 2, 3.5, 5, 7, 9, 14, 20, 30, 45, 90, 365, 500].map((d) => ({ days: d, expected: howOften(d) })) });
  });

  test("repeats", () => {
    // Every transaction pop-up: the repeating item it belongs to, a suggestion, a way to make it repeating, or nothing.
    const mk = (id: string, date: string, cents: number, description: string, accountId: string, category = "Subscriptions") =>
      ({ id, date, amountCents: cents, direction: "out" as const, accountId, description, category, status: "posted" as const });
    const ms = ["2026-07", "2026-08", "2026-09", "2026-10", "2026-11"];
    const series = [
      ...ms.flatMap((m, i) => [mk(`yt${i}`, `${m}-28`, 8_299, "YouTube", "acct-card"), mk(`yp${i}`, `${m}-03`, 1_099, "YOUTUBE PREMIUM*", "acct-card")]),
      ...ms.map((m, i) => mk(`pse${i}`, `${m}-20`, [9_000, 14_500, 12_000, 8_800, 16_000][i]!, "PSE&G", "acct-checking", "Utilities")),
      mk("ed1", "2026-09-29", 16_310, "Department Education", "acct-td"), mk("ed2", "2026-10-29", 16_310, "DEPARTMENT EDUCATION", "acct-td"), mk("ed3", "2026-12-01", 16_310, "Department Education", "acct-checking"),
      ...[300, 450, 2_000, 700, 5_500, 900].map((c, i) => mk(`amz${i}`, `2026-${["09", "09", "10", "10", "11", "11"][i]}-${10 + i}`, c, "AMAZON MKTPLACE", "acct-card", "Shopping")),
      ...[1, 2, 3].map((i) => mk(`gym${i}`, `2026-1${i - 1}-0${i + 2}`, 4_000, "Gym", "acct-checking", "Health")),
      mk("pay1", "2026-12-02", 50_000, "AMEX EPAYMENT", "acct-checking", "Card payment"),
      mk("one1", "2026-12-04", 12_500, "Couch", "acct-card", "Home"),
    ] as OneTimeTransaction[];
    const rule = (id: string, name: string, cents: number, accountId: string) =>
      ({ id, name, kind: "bill", amountCents: cents, accountId, active: true, category: null, schedule: { frequency: "monthly", startDate: "2026-01-01", dayOfMonth: 1 } }) as unknown as RecurringRule;
    const extra = [rule("r-ed", "U.S. Department of Education", 16_310, "acct-checking"), rule("r-ytp", "YouTube Premium", 1_099, "acct-card")];
    const cases = [
      ...["2026-12-05", "2027-02-26"].map((today) => {
        const snap = demoSnapshot(today, `${today}T15:00:00.000Z`);
        return { today, transactions: snap.transactions.map(({ monthEstimateCents: _, ...t }) => t), rules: snap.rules };
      }),
      { today: "2026-12-11", transactions: series, rules: extra },
    ].map(({ today, transactions, rules }) => ({
      today,
      transactions: JSON.parse(JSON.stringify(transactions)),
      rules: JSON.parse(JSON.stringify(rules)),
      expected: transactions.filter((t) => t.status === "posted").map((t) => ({ txnId: t.id, repeats: repeatsOf(t as OneTimeTransaction, transactions as OneTimeTransaction[], rules, today) })),
    }));
    sync("repeats.json", cases);
    // The same bill set up twice: a loan on two accounts, one said to be different, two subscriptions from one merchant.
    const two = [
      rule("r-ed-td", "U.S. Department of Education", 16_310, "acct-td"), rule("r-ed-chk", "U.S. Department of Education", 16_310, "acct-checking"),
      rule("r-yt1", "YouTube", 1_099, "acct-card"), rule("r-yt2", "YouTube", 8_299, "acct-card"),
      rule("r-gym1", "Gym", 4_000, "acct-checking"), rule("r-gym2", "Gym", 4_200, "acct-card"),
      rule("r-pse1", "PSE&G", 12_000, "acct-checking"), rule("r-pse2", "PSE&G", 13_000, "acct-checking"),
    ];
    const dupeCases = [new Set<string>(), new Set(["r-gym1+r-gym2"])].map((dismissed) => ({
      today: "2026-12-11",
      transactions: JSON.parse(JSON.stringify(series)),
      rules: JSON.parse(JSON.stringify(two)),
      dismissed: [...dismissed],
      expected: duplicateRules(two, series, "2026-12-11", dismissed),
    }));
    sync("duplicate-rules.json", dupeCases);
    // Autopilot: the month's repeating money grouped (from the month budget), and what needs a look.
    const autoMonths = ["2026-12-05", "2027-02-26"].map((today) => {
      const snap = demoSnapshot(today, `${today}T15:00:00.000Z`);
      const month = budgetMonth({ ...snap, calendarEvents: [], corrections: [], categorySettings: [] }, today, today, []);
      return { today, month, rules: JSON.parse(JSON.stringify(snap.rules)), expected: autopilot(month, snap.rules) };
    });
    const subs = (id: string, name: string, cents: number) =>
      ({ id, name, kind: "subscription", amountCents: cents, accountId: "acct-card", active: true, category: "Subscriptions", schedule: { frequency: "monthly", startDate: "2026-01-01", dayOfMonth: 1 } }) as unknown as RecurringRule;
    const lookRules = [subs("r-yt", "YouTube", 6_799), subs("r-gym", "Gym", 4_000), subs("r-pse", "PSE&G", 12_000), extra[0]!, { ...subs("r-off", "Off", 999), active: false }];
    const lookTxns = [
      ...["2026-08-28", "2026-09-28", "2026-10-28"].map((d, i) => mk(`ytl${i}`, d, 6_799, "YouTube", "acct-card")),
      mk("ytl3", "2026-11-28", 8_299, "YouTube", "acct-card"),
      ...series.filter((t) => !t.id.startsWith("yt")),
    ] as OneTimeTransaction[];
    const looks = ["2026-12-11", "2027-01-20"].map((today) => ({ today, transactions: JSON.parse(JSON.stringify(lookTxns)), rules: JSON.parse(JSON.stringify(lookRules)), expected: needsLook(lookRules, lookTxns, today) }));
    sync("autopilot.json", { months: autoMonths, looks });
    // Today's number: cash is the ceiling, the budget sets the pace (on track, hot, over, tight, and no budget).
    const st: Array<{ today: string; month: BudgetMonth; cash: number; tight: boolean; spent?: number; room?: Record<string, number> }> = [];
    for (const { today, month } of autoMonths) {
      for (const cash of [0, 2_000, 50_000]) st.push({ today, month, cash, tight: false });
      st.push({ today, month, cash: 9_000, tight: true });
      // Budgets cut to 60% (a hot or over month), with a plan today inside the first category.
      const cut: BudgetMonth = JSON.parse(JSON.stringify(month));
      cut.everyday.categories = cut.everyday.categories.map((c, i) => ({ ...c, budgetCents: Math.round(c.budgetCents * 0.6), planned: i === 0 ? [...c.planned, { key: "p-x", label: "Dinner", cents: 4_500, date: today }] : c.planned }));
      st.push({ today, month: cut, cash: 50_000, tight: false });
      // Budgets raised a lot (on track).
      const big: BudgetMonth = JSON.parse(JSON.stringify(month));
      big.everyday.categories = big.everyday.categories.map((c) => ({ ...c, budgetCents: c.budgetCents * 3 }));
      st.push({ today, month: big, cash: 50_000, tight: false });
      // Budgets just above what's spent and planned (a hot month: under budget, ahead of pace).
      const hot: BudgetMonth = JSON.parse(JSON.stringify(month));
      hot.everyday.categories = [{ category: "Dining", budgetCents: 100_000, spentCents: Math.round(100_000 * month.pace) + 20_000, planned: [] }];
      st.push({ today, month: hot, cash: 50_000, tight: false });
      // No budgets, and a month that's over.
      st.push({ today, month: { ...month, everyday: { ...month.everyday, categories: [] } }, cash: 7_000, tight: false });
      st.push({ today, month: { ...month, mode: "past" }, cash: 7_000, tight: false });
      // Spent today already: under today's allowance, and over it.
      st.push({ today, month, cash: 50_000, tight: false, spent: 1_250 });
      st.push({ today, month, cash: 50_000, tight: false, spent: 20_000 });
      // More room on Saturdays (and a no on Mondays).
      st.push({ today, month, cash: 50_000, tight: false, room: { "6": 1.5, "1": 1 } });
    }
    sync(
      "spend-today.json",
      st.map((c) => {
        const expected = spendToday(c.month, c.today as ISODate, c.cash, c.tight, c.spent ?? 0, c.room);
        const t = c.today as ISODate;
        // Each day's limit with both rules in it: today, tomorrow (with a plan), the month's last day, next month, yesterday.
        const days: Array<[ISODate, number, number]> = [[t, 6_000, 0], [addDays(t, 1), 6_000, 2_500], [addDays(t, 1), 900, 0], ...[2, 3, 4, 5, 6, 7].map((k): [ISODate, number, number] => [addDays(t, k), 12_000, 0]), [c.month.end, 12_000, 0], [addDays(c.month.end, 1), 6_000, 0], [addDays(t, -1), 6_000, 0]];
        return { ...c, expected, limits: days.map(([date, base, event]) => ({ date, base, event, expected: paceLimit(expected, t, date, base, event) })) };
      }),
    );
    // Activity: this month's spending by day against a usual day (one date with no history before it).
    const acts: Array<{ today: string; transactions: unknown; rules: unknown; oneOff?: Record<string, number>; expected: ReturnType<typeof activityMonth> }> = ["2026-12-12", "2027-02-26", "2026-09-03"].map((today) => {
      const snap = demoSnapshot(today, `${today}T15:00:00.000Z`);
      let txns = today === "2026-09-03" ? snap.transactions.filter((t) => t.date >= "2026-09-01") : snap.transactions;
      // One confirmed one-off in the history, which a usual month leaves out.
      if (today === "2027-02-26") {
        const big = txns.filter((t) => t.direction === "out" && t.date < "2027-02-01" && t.date >= "2026-11-01").sort((a, b) => b.amountCents - a.amountCents)[0];
        txns = txns.map((t) => (t.id === big?.id ? { ...t, oneOff: "Ski trip" } : t));
      }
      return { today, transactions: JSON.parse(JSON.stringify(txns)), rules: JSON.parse(JSON.stringify(snap.rules)), expected: activityMonth(txns, today, snap.rules) };
    });
    // A trip in October and a confirmed one-off in November: kept out of usual, shown as trips & big buys.
    {
      const today = "2026-12-12";
      const snap = demoSnapshot(today, `${today}T15:00:00.000Z`);
      const trip = [
        { ...snap.transactions[0]!, id: "trip-1", date: "2026-10-04", amountCents: 182_000, direction: "out", status: "posted", category: "Travel", description: "Hotel", excluded: false, flexible: true, oneOff: undefined },
        { ...snap.transactions[0]!, id: "trip-2", date: "2026-11-20", amountCents: 95_000, direction: "out", status: "posted", category: "Shopping", description: "New laptop", excluded: false, flexible: true, oneOff: "Laptop" },
      ] as OneTimeTransaction[];
      const txns = [...snap.transactions, ...trip];
      acts.push({ today, transactions: JSON.parse(JSON.stringify(txns)), rules: JSON.parse(JSON.stringify(snap.rules)), expected: activityMonth(txns, today, snap.rules) });
      // A gift this month, measured aside the way the budget does it.
      const gift = [...txns, { ...trip[0]!, id: "gift-1", date: "2026-12-08", amountCents: 120_000, category: "Gifts", description: "Jewellery" }] as OneTimeTransaction[];
      const oneOff = oneOffsOf(budgetFor({ ...snap, transactions: gift }, today));
      expect(oneOff.Gifts).toBeGreaterThan(90_000);
      acts.push({ today, transactions: JSON.parse(JSON.stringify(gift)), rules: JSON.parse(JSON.stringify(snap.rules)), oneOff, expected: activityMonth(gift, today, snap.rules, oneOff) });
    }
    sync("activity.json", acts);
    // Why the month went this way: the demo on a few dates, plus a big dining buy and an extra coffee habit.
    const whys = ["2026-12-12", "2026-12-23", "2027-02-26"].map((today, i) => {
      const snap = demoSnapshot(today, `${today}T15:00:00.000Z`);
      const extra = i === 0 ? [
        { ...snap.transactions[0]!, id: "why-big", date: "2026-12-06", amountCents: 31_000, direction: "out", status: "posted", category: "Dining", description: "Anniversary dinner", excluded: false, flexible: true, oneOff: undefined },
        ...[2, 3, 5, 8, 9, 10, 11].map((d) => ({ ...snap.transactions[0]!, id: `why-c${d}`, date: `2026-12-${String(d).padStart(2, "0")}`, amountCents: 650, direction: "out", status: "posted", category: "Coffee", description: "Blue Bottle", excluded: false, flexible: true, oneOff: undefined })),
      ] as OneTimeTransaction[] : [];
      const txns = [...snap.transactions, ...extra];
      const s2 = { ...snap, transactions: txns };
      const planned = plannedCharges(planResults(s2, today, 125));
      const m = activityMonth(txns, today, snap.rules);
      return { today, transactions: JSON.parse(JSON.stringify(txns)), rules: JSON.parse(JSON.stringify(snap.rules)), moved: m.moved, planned: Object.fromEntries(planned), expected: whyMoved(txns, today, snap.rules, m.moved, planned) };
    });
    sync("why-month.json", whys);
    // Insights' money profile: when you spend, traits, best move, every $100, runway (one date with little history).
    const profiles = ["2026-12-12", "2027-02-26", "2026-09-03"].map((today) => {
      const snap = demoSnapshot(today, `${today}T15:00:00.000Z`);
      const txns = today === "2026-09-03" ? snap.transactions.filter((t) => t.date >= "2026-09-01") : snap.transactions;
      const month = budgetMonth({ ...snap, calendarEvents: [], corrections: [], categorySettings: [] }, today, today, []);
      const auto = autopilot(month, snap.rules);
      return {
        today, month,
        transactions: JSON.parse(JSON.stringify(txns)), rules: JSON.parse(JSON.stringify(snap.rules)), accounts: JSON.parse(JSON.stringify(snap.accounts)),
        protectedIds: [...protectedGoalAccounts(snap.goals)],
        expected: moneyProfile(txns, snap.rules, snap.accounts, today, month, auto, protectedGoalAccounts(snap.goals)),
      };
    });
    sync("profile.json", profiles);
  });

  test("rule history", () => {
    // Tapping a bill or paycheck: its last few dates and the next few, with one date skipped and one changed.
    const cases = ["2026-12-05", "2026-12-20", "2027-02-26"].map((today) => {
      const snap = demoSnapshot(today, `${today}T15:00:00.000Z`);
      const rules = snap.rules.filter((r) => r.active !== false);
      // Skip the second rule's next date, change the third's amount and move it two days.
      const next = (i: number) => ruleOccurrences(rules[i]!, [], today, addDays(today, 60))[0]!;
      const overrides = [
        ...snap.overrides,
        { id: "ov-skip", ruleId: rules[1]!.id, originalDate: next(1).originalDate, action: "skip" as const },
        { id: "ov-mod", ruleId: rules[2]!.id, originalDate: next(2).originalDate, action: "modify" as const, newDate: addDays(next(2).date, 2), amountCents: 12_345 },
      ];
      return {
        today,
        rules: JSON.parse(JSON.stringify(rules)),
        overrides: JSON.parse(JSON.stringify(overrides)),
        transactions: JSON.parse(JSON.stringify(snap.transactions.map(({ monthEstimateCents: _, ...t }) => t))),
        histories: rules.map((r) => {
          const h = ruleHistory(r, snap.transactions, overrides, today, ruleOccurrences(r, overrides, addDays(today, -7), addDays(today, 60)));
          return {
            ruleId: r.id,
            expected: { ...h, bars: h.bars.map(({ occurrence: o, ...b }) => (o ? { ...b, occurrence: { originalDate: o.originalDate, date: o.date, amountCents: o.amountCents, overridden: o.overridden } } : b)) },
          };
        }),
      };
    });
    sync("rule-history.json", cases);
  });

  test("shortfall ways", () => {
    // "Ways to cover it": the amount rounded up, savings that can help (never a protected goal's), and when.
    const plans = [
      { id: "p1", title: "Concert", date: "2026-12-06", capCents: 25_000 },
      { id: "p2", title: "Dinner out", date: "2026-12-07", capCents: 6_000 },
    ];
    const inputs: Array<{ name: string; input: EngineInput }> = [
      { name: "short", input: shortInput() },
      { name: "demo", input: demoInput("2026-12-03") },
      { name: "edge", input: edgeInput() },
    ];
    // The demo again, with its first savings account behind a protected goal and another archived.
    const guarded = demoInput("2026-12-03");
    const sav = guarded.accounts.filter((a) => a.kind === "savings");
    if (sav[0]) guarded.goals = [...guarded.goals, { id: "g-guard", name: "Emergency", kind: "emergency", accountId: sav[0].id, targetCents: 100_000, protected: true }];
    guarded.accounts = [...guarded.accounts, { id: "a-old", name: "Old savings", kind: "savings", balanceCents: 500_000, balanceAsOf: guarded.today, balanceSource: "manual", balanceUpdatedAt: null, isSpendable: false, archived: true }];
    inputs.push({ name: "guarded", input: guarded });
    const cases = inputs.flatMap(({ name, input: raw }) => {
      const input = JSON.parse(JSON.stringify({ ...raw, accounts: raw.accounts.map(({ balanceUpdatedAt: _, ...a }) => a), plans: undefined, everydayPay: undefined })) as EngineInput;
      return [1_234, 50_000, 10_000_000].flatMap((cents) =>
        [0, 1, 6].map((ahead) => {
          const date = addDays(input.today, ahead);
          const p = ahead === 6 ? plans : [];
          return { name, cents, date, plans: p, input, expected: shortfallWays(input, cents, date, p) };
        }),
      );
    });
    sync("shortfall-ways.json", cases);
  });

  test("streaks and the weekly recap", () => {
    // Each morning's limit against what was spent: the run, the last days, the best, and the week so far.
    const cases = ["2026-11-25", "2026-11-29", "2026-12-06", "2026-12-20"].flatMap((today) => {
      const demo = demoSnapshot(today, `${today}T15:00:00.000Z`);
      const snap: Snapshot = { ...demo, calendarEvents: [] };
      const input = JSON.parse(JSON.stringify({ ...toEngineInput(snap, today), plans: undefined, everydayPay: undefined })) as EngineInput;
      const clean = { ...input, accounts: input.accounts.map(({ balanceUpdatedAt: _, ...a }) => a) } as unknown as EngineInput;
      const all = limitLogs(snap);
      // The same days with one morning missing (the app wasn't opened), which ends a run.
      const gap = new Map(all);
      gap.delete(addDays(today, -3));
      return [
        { name: "all", logs: all },
        { name: "gap", logs: gap },
      ].map(({ name, logs }) => ({
        name,
        today,
        input: clean,
        logs: [...logs].sort(([a], [b]) => (a < b ? -1 : 1)).map(([date, v]) => ({ date, cents: v.cents, lean: v.lean })),
        streak: streakOf(clean, logs),
        week: weekRecapOf(clean, logs),
        history: streakHistoryOf(clean, logs),
        spend: [1, 2, 3, 4, 5, 6, 7].map((k) => ({ date: addDays(today, -k), parts: daySpendOf(clean, addDays(today, -k)) })),
      }));
    });
    sync("streaks.json", cases);
  });

  test("one question", () => {
    // Today's "one question": the most important thing missing, asked once.
    const today = "2026-12-03";
    const demo = () => demoInput(today);
    const variants: Array<{ name: string; input: EngineInput }> = [
      { name: "demo", input: demo() },
      { name: "stale", input: (() => { const i = demo(); i.accounts = i.accounts.map((a) => ({ ...a, balanceAsOf: addDays(today, -12) })); return i; })() },
      { name: "no-income", input: (() => { const i = demo(); i.rules = i.rules.filter((r) => r.kind !== "income"); return i; })() },
      { name: "missing-balance", input: (() => { const i = demo(); i.accounts = i.accounts.map((a, k) => (k === 0 ? { ...a, balanceCents: null } : a)); return i; })() },
      { name: "card-dates", input: (() => { const i = demo(); i.accounts = i.accounts.map((a) => (a.kind === "credit_card" ? { ...a, statementCloseDay: null, paymentDueDay: null } : a)); return i; })() },
      { name: "no-accounts", input: (() => { const i = demo(); i.accounts = []; return i; })() },
      { name: "edge", input: edgeInput() },
      { name: "empty", input: emptyInput() },
      { name: "short", input: shortInput() },
    ];
    sync(
      "question.json",
      variants.map(({ name, input: raw }) => {
        const input = JSON.parse(JSON.stringify({ ...raw, accounts: raw.accounts.map(({ balanceUpdatedAt: _, ...a }) => a), plans: undefined, everydayPay: undefined })) as EngineInput;
        return { name, input, expected: pickQuestion(buildForecast(input, 90).issues, [], input.today) };
      }),
    );
  });

  test("noticed", () => {
    // "Noticed": the few things worth knowing about your spending, ranked by the dollars at stake.
    const busy = (): EngineInput => {
      const input = demoInput("2026-12-21");
      const t0 = input.today;
      const acct = input.accounts.find((a) => a.kind === "checking")!.id;
      const extra: Array<{ id: string; date: string; amountCents: number; category: string; description: string; oneOff?: string }> = [];
      // Coffee: about five a month before, then twenty this month (pace, small buys, a new regular).
      for (let k = 0; k < 3; k++) for (let j = 0; j < 5; j++) extra.push({ id: `cof-old-${k}-${j}`, date: addDays("2026-09-03", k * 30 + j * 5), amountCents: 500, category: "Coffee", description: "Old Cafe" });
      for (let j = 0; j < 20; j++) extra.push({ id: `cof-${j}`, date: addDays("2026-12-01", j), amountCents: 900, category: "Coffee", description: `Bean There #${100 + j}` });
      // Pet: same visits, each one costs more (basket).
      for (let k = 0; k < 3; k++) for (let j = 0; j < 2; j++) extra.push({ id: `pet-old-${k}-${j}`, date: addDays("2026-08-28", k * 30 + j * 10), amountCents: 3_000, category: "Pet", description: "Pet Shop" });
      for (let j = 0; j < 4; j++) extra.push({ id: `pet-${j}`, date: addDays(t0, -4 - j * 6), amountCents: 5_000 + j * 100, category: "Pet", description: "Pet Shop" });
      // An unusually big dinner, and the same charge twice.
      extra.push({ id: "big-dinner", date: addDays(t0, -5), amountCents: 40_000, category: "Dining", description: "Chez Fancy" });
      extra.push({ id: "dbl-1", date: addDays(t0, -3), amountCents: 8_900, category: "Shopping", description: "Electronics Hub" });
      extra.push({ id: "dbl-2", date: addDays(t0, -2), amountCents: 8_900, category: "Shopping", description: "Electronics Hub" });
      // A new regular (somewhere you'd never been), and an old shop you're suddenly in a lot.
      for (let j = 0; j < 4; j++) extra.push({ id: `gym-${j}`, date: addDays("2026-10-28", j * 9), amountCents: 2_000, category: "Hobbies", description: "Clay Studio" });
      extra.push({ id: "book-old", date: "2026-10-05", amountCents: 1_500, category: "Books", description: "Book Nook" });
      for (let j = 0; j < 5; j++) extra.push({ id: `book-${j}`, date: addDays("2026-12-02", j * 3), amountCents: 1_500 + j * 10, category: "Books", description: "Book Nook" });
      // Last month spent more than it earned; a trip that never shapes what's usual.
      extra.push({ id: "sofa", date: "2026-11-05", amountCents: 900_000, category: "Furniture", description: "Sofa World" });
      for (let j = 0; j < 6; j++) extra.push({ id: `trip-${j}`, date: addDays(t0, -10 - j), amountCents: 2_500 + j, category: "Dining", description: "Trattoria", oneOff: "Italy trip" });
      const txns = extra.map((t) => ({ ...t, direction: "out" as const, status: "posted" as const, accountId: acct }));
      return { ...input, transactions: [...input.transactions, ...txns] };
    };
    // Money that changed: paychecks that land (the last one smaller, larger or missing), and a new monthly charge.
    const changes = (last: "less" | "more" | "missing"): EngineInput => {
      // Paychecks as set up (no per-date amounts), so the bank's paychecks are compared with $2,500.
      const input = { ...demoInput("2026-12-21"), overrides: [] };
      const t0 = input.today;
      const acct = input.accounts.find((a) => a.kind === "checking")!.id;
      const pay = input.rules.find((r) => r.kind === "income")!;
      const dates = rawOccurrences(pay.schedule, addDays(t0, -100), addDays(t0, -4));
      const ins = dates.flatMap((d, i) => {
        const lastOne = i === dates.length - 1;
        if (lastOne && last === "missing") return [];
        const cents = lastOne ? (last === "less" ? 210_000 : 290_000) : 250_000;
        return [{ id: `pay-${i}`, date: addDays(d, i % 2), amountCents: cents, direction: "in" as const, category: "Salary", description: "ACME CORP PAYROLL", status: "posted" as const, accountId: acct }];
      });
      const outs = [
        { id: "cloud-1", date: addDays(t0, -58), amountCents: 999, description: "Cloud Storage Plus" },
        { id: "cloud-2", date: addDays(t0, -28), amountCents: 999, description: "Cloud Storage Plus" },
        { id: "late-groc", date: addDays(t0, -1), amountCents: 4_200, description: "Corner Market" },
        { id: "gift-1", date: addDays(t0, -60), amountCents: 2_000, description: "Gift Shop" },
        { id: "gift-2", date: addDays(t0, -15), amountCents: 2_000, description: "Gift Shop" },
      ].map((t) => ({ ...t, direction: "out" as const, category: t.id.startsWith("cloud") ? "Subscriptions" : "Shopping", status: "posted" as const, accountId: acct }));
      return { ...input, transactions: [...input.transactions, ...ins, ...outs] };
    };
    // Bills too far apart for the repeating finder: a yearly renewal (one charge 11 months back), a quarterly
    // one (three, 91 days apart), and two that must not show (a one-off sofa; a yearly one that already has a rule).
    const farApart = (): EngineInput => {
      const input = demoInput("2026-12-03");
      const extra = [
        { id: "far-y", date: addDays(input.today, -340), amountCents: 61_200, description: "Harbor Insurance annual", category: "Insurance" },
        { id: "far-q1", date: addDays(input.today, -222), amountCents: 18_000, description: "City Water", category: "Utilities" },
        { id: "far-q2", date: addDays(input.today, -131), amountCents: 18_600, description: "City Water", category: "Utilities" },
        { id: "far-q3", date: addDays(input.today, -40), amountCents: 17_900, description: "City Water", category: "Utilities" },
        { id: "far-sofa", date: addDays(input.today, -330), amountCents: 90_000, description: "Oak Home Sofa", category: "Shopping" },
        { id: "far-old", date: addDays(input.today, -390), amountCents: 30_000, description: "Club membership", category: "Entertainment" },
        // Not bills: a dinner at a place with "membership" in its name; three hotel stays 90 days apart; a refunded renewal.
        { id: "far-grill", date: addDays(input.today, -320), amountCents: 14_000, description: "Membership Grill", category: "Dining" },
        ...[220, 130, 40].map((n, i) => ({ id: `far-h${i}`, date: addDays(input.today, -n), amountCents: 24_000, description: "Harbor Hotel", category: "Travel" })),
        // Twice a year (two, about six months apart), and a heavy December for gifts last year.
        { id: "far-s1", date: addDays(input.today, -200), amountCents: 42_000, description: "Northside Auto Cover", category: "Car" },
        { id: "far-s2", date: addDays(input.today, -18), amountCents: 43_500, description: "Northside Auto Cover", category: "Car" },
        { id: "far-gift1", date: addDays(input.today, -353), amountCents: 26_000, description: "Toy Lantern", category: "Presents" },
        { id: "far-gift2", date: addDays(input.today, -348), amountCents: 19_500, description: "Paper & Bow", category: "Presents" },
        { id: "far-back", date: addDays(input.today, -335), amountCents: 12_000, description: "Mapbook annual", category: "Software" },
      ].map((t) => ({ ...t, direction: "out" as const, status: "posted" as const, accountId: input.accounts[0]!.id }));
      const back = { id: "far-back-in", date: addDays(input.today, -330), amountCents: 12_000, description: "Mapbook annual", category: "Software", direction: "in" as const, status: "posted" as const, accountId: input.accounts[0]!.id };
      return { ...input, transactions: [...input.transactions, ...extra, back] };
    };
    const variants: Array<{ name: string; input: EngineInput; snoozed?: Record<string, string>; rating?: Record<string, number>; limit?: number }> = [
      ...["2026-12-03", "2026-12-15", "2026-12-21", "2027-01-20", "2027-02-26", "2027-04-12", "2027-07-02", "2028-02-29"].map((today) => ({ name: `demo-${today}`, input: demoInput(today) })),
      { name: "changes-less", input: changes("less"), limit: 30 },
      { name: "changes-more", input: changes("more"), limit: 30 },
      { name: "changes-missing", input: changes("missing"), limit: 30 },
      { name: "busy", input: busy(), limit: 30 },
      { name: "busy-8", input: busy() },
      { name: "far-apart", input: farApart(), limit: 40 },
      { name: "tuned", input: demoInput("2026-12-03"), snoozed: { "mix-2026-12": "2026-12-31", "subs": "2026-11-30" }, rating: { win: 2, lumpy: -4, payday: 1 }, limit: 30 },
      { name: "edge", input: edgeInput() },
      { name: "empty", input: emptyInput() },
    ];
    sync(
      "noticed.json",
      variants.map(({ name, input: raw, snoozed = {}, rating = {}, limit = 8 }) => {
        const input = JSON.parse(JSON.stringify({ ...raw, accounts: raw.accounts.map(({ balanceUpdatedAt: _, ...a }) => a), plans: undefined, everydayPay: undefined })) as EngineInput;
        const corrections = [
          ...Object.entries(snoozed).map(([id, until]) => ({ kind: "preference", matchKey: `insight_snooze:${id}`, value: { until } })),
          ...Object.entries(rating).flatMap(([kind, n]) => Array.from({ length: Math.abs(n) }, () => ({ kind: "preference", matchKey: `insight_rating:${kind}`, value: { kind, useful: n > 0 } }))),
        ];
        const expected = noticed({ ...input, corrections } as unknown as Snapshot, input.today, limit);
        return { name, input, snoozed, rating, limit, expected: JSON.parse(JSON.stringify(expected)), frames: expected.map(noticedFrame), digest: digest(expected).map((n) => n.id) };
      }),
    );
  });

  test("insights cards", () => {
    // Trends: money in vs out (by month and pay period), your week, and where fixed money goes.
    const variants: Array<{ name: string; input: EngineInput }> = [
      ...["2026-12-03", "2026-12-21", "2027-02-26", "2027-07-02"].map((today) => ({ name: `demo-${today}`, input: demoInput(today) })),
      { name: "edge", input: edgeInput() },
      { name: "empty", input: emptyInput() },
    ];
    sync(
      "insights.json",
      variants.map(({ name, input: raw }) => {
        const input = JSON.parse(JSON.stringify({ ...raw, accounts: raw.accounts.map(({ balanceUpdatedAt: _, ...a }) => a), plans: undefined, everydayPay: undefined })) as EngineInput;
        const s = input as unknown as Snapshot;
        const periods = payPeriodBuckets(s, input.today);
        return JSON.parse(JSON.stringify({
          name,
          input,
          months: cashFlow(s, input.today, monthBuckets(input.today)),
          periods: periods ? cashFlow(s, input.today, periods) : null,
          // Each period grouped, so far and expected (this month with $250 of everyday budget still to spend).
          monthDetail: monthBuckets(input.today).map((b) => flowDetail(flowItems(s, input.today, b), b.current ? 25_000 : 0)),
          periodDetail: periods ? periods.map((b) => flowDetail(flowItems(s, input.today, b))) : null,
          weekday: weekdayShape(input.transactions, input.today),
          fixed: fixedCosts(s, input.today),
        }));
      }),
    );
  });

  test("demo household", () => {
    // The app's sample household is a port of the web demo: same people, same history, same ids.
    const todays = ["2026-12-03", "2026-12-20", "2026-12-21", "2027-01-31", "2027-02-26", "2028-02-29", "2027-07-01"];
    sync(
      "demo-household.json",
      todays.map((today) => {
        const input = JSON.parse(JSON.stringify(demoInput(today))) as EngineInput;
        // When a balance was typed in is a clock time, not part of the household: left out.
        return { today, input: { ...input, accounts: input.accounts.map(({ balanceUpdatedAt: _, ...a }) => a) } };
      }),
    );
  });

  test("everyday patterns (spend model, prediction)", () => {
    const withLumpy = (): EngineInput => {
      const input = demoInput("2026-12-03");
      const extra = [
        // A big rare cost every ~2 months: kept out of the daily rate, predicted on its own.
        ...[300, 240, 180, 120, 60, 3].map((n, i) => ({ id: `lumpy-${i}`, date: addDays(input.today, -n), amountCents: 42_000 + i * 1_000, category: "Car repair" })),
        // One-off big cost (rare, but no rhythm).
        { id: "vet", date: addDays(input.today, -50), amountCents: 30_000, category: "Vet" },
        // Kept out: a plan's actual cost, a transfer, an excluded charge.
        { id: "plan", date: addDays(input.today, -4), amountCents: 9_000, category: "Dining", calendarEventId: "evt-1" },
        { id: "xfer", date: addDays(input.today, -6), amountCents: 50_000, category: "Transfer" },
        { id: "excl", date: addDays(input.today, -7), amountCents: 7_500, category: "Shopping", excluded: true },
        { id: "nocat", date: addDays(input.today, -8), amountCents: 1_234, category: null },
      ].map((t) => ({ ...t, direction: "out" as const, status: "posted" as const, accountId: input.accounts[0]!.id, description: t.category ?? "Thing" }));
      return { ...input, transactions: [...input.transactions, ...extra] };
    };
    // Fourteen months of weekly shops, with a heavy December and a quiet February: the yearly memory.
    const withYear = (): EngineInput => {
      const input = demoInput("2026-11-20");
      const extra = Array.from({ length: 62 }, (_, i) => addDays(input.today, -(i * 7 + 3))).map((date, i) => ({
        id: `yr-${i}`, date, amountCents: date.slice(5, 7) === "12" ? 21_000 : date.slice(5, 7) === "02" ? 3_000 : 8_000 + (i % 5) * 700, category: "Market runs",
        direction: "out" as const, status: "posted" as const, accountId: input.accounts[0]!.id, description: "Market",
      }));
      return { ...input, transactions: [...input.transactions.filter((t) => t.direction !== "out"), ...extra] };
    };
    const cases = [
      ...["2026-12-03", "2026-12-21", "2027-02-26", "2028-02-29"].map((today) => ({ name: `demo-${today}`, input: demoInput(today) })),
      { name: "lumpy", input: withLumpy() },
      { name: "seasonal", input: withYear() },
      { name: "short", input: shortInput() },
      { name: "edge", input: edgeInput() },
    ];
    sync(
      "patterns.json",
      cases.map(({ name, input: raw }) => {
        const input = JSON.parse(JSON.stringify(raw)) as EngineInput;
        const model = spendModel(input as unknown as Snapshot, input.today);
        const windows = model
          ? [
              [input.today, addDays(input.today, 13)],
              [addDays(input.today, 1), addDays(input.today, 90)],
              [input.today, input.today],
            ].map(([start, end]) => ({ start, end, expected: predict(model, start!, end!) }))
          : [];
        const f = buildForecast(input, 90);
        const line = realLine(input as unknown as Snapshot, input.today, f, input);
        return { name, input, model, windows, line: { horizon: 90, real: line.real, everyday: line.everyday, low: line.low, hasModel: line.hasModel, why: lowWhy(input, f, line.byDay, line.low.date) } };
      }),
    );
    // What moved the lowest point since the day before: consecutive demo days, plus a big swing.
    const seen = (input: EngineInput, day = input.today): LowSeen & { input: EngineInput } => {
      const f = buildForecast(input, 90);
      const line = realLine(input as unknown as Snapshot, input.today, f, input);
      return { day, date: line.low.date, rows: lowWhy(input, f, line.byDay, line.low.date), soon: lowSoon(f), input };
    };
    const at = (x: { input: EngineInput }, date: string) => {
      const f = buildForecast(x.input, 90);
      return lowWhy(x.input, f, realLine(x.input as unknown as Snapshot, x.input.today, f, x.input).byDay, date);
    };
    const pairs = [
      ...[["2026-12-18", "2026-12-19"], ["2026-12-22", "2026-12-23"], ["2027-02-26", "2027-02-27"], ["2026-12-03", "2026-12-10"]].map(([a, b]) => ({ name: `demo ${a} → ${b}`, prev: seen(demoInput(a!)), now: seen(demoInput(b!)) })),
      { name: "short swing", prev: seen(demoInput("2026-12-03")), now: seen(shortInput(), "2026-12-04") },
      { name: "same day", prev: seen(demoInput("2026-12-19")), now: seen(demoInput("2026-12-19")) },
    ];
    sync(
      "low-moved.json",
      pairs.map(({ name, prev: { input: _a, ...prev }, now: n }) => {
        const nowAtPrev = at(n, prev.date);
        const { input: _b, ...now } = n;
        return { name, prev, now, nowAtPrev, moved: lowMoved(prev, now, nowAtPrev) };
      }),
    );
  });

  test("can we afford to save more for a goal", () => {
    const today = "2026-12-19";
    const snap = demoSnapshot(today, "2026-12-19T15:00:00.000Z");
    const input = toEngineInput(snap, today);
    const f = buildForecast(input, 90);
    const model = spendModel(snap, today);
    const byDay = model ? predict(model, today, f.endDate).byDay : {};
    const goal = snap.goals.find((g) => g.kind === "wedding")!;
    sync(
      "goal-fit.json",
      { input, byDay, accountId: goal.accountId, targetDate: goal.targetDate ?? null, cases: [50_000, 96_100, 156_100, 0].map((extra) => ({ extra, out: goalFit(input, goal, extra, byDay) })) },
    );
  });

  test("a purchase slows a goal that's behind", () => {
    const today = "2026-12-19";
    const snap = demoSnapshot(today, "2026-12-19T15:00:00.000Z");
    const input = toEngineInput(snap, today);
    const f = buildForecast(input, 90);
    const model = spendModel(snap, today);
    const byDay = model ? predict(model, today, f.endDate).byDay : {};
    const lines = goalLines(snap, today, f);
    const paces = snap.goals.map((g) => {
      const l = lines.find((x) => x.id === g.id)!;
      return { targetCents: g.targetCents, targetDate: g.targetDate ?? null, balance: l.balance, reach: l.reach, out: goalPace(g, l.balance, l.reach, today) };
    });
    const cases = [5_000, 60_000, 120_000, 250_000].flatMap((amount) => [today, "2027-01-05"].map((date) => {
      const out = goalSlowdown(input, lines, { amountCents: amount, date }, byDay);
      return { amount, date, out, text: out ? goalSlowText(out) : null };
    }));
    sync("goal-slowdown.json", { input, byDay, lines, today, paces, cases });
  });

  test("a purchase in goal time", () => {
    const today = "2026-12-19";
    const snap = demoSnapshot(today, "2026-12-19T15:00:00.000Z");
    const input = toEngineInput(snap, today);
    const balances = buildForecast(input, 90).openingByAccount;
    const cases = [0, 5_000, 60_000, 250_000, 1_500_000].map((amount) => ({ amount, out: goalDelays(snap, balances, amount) }));
    const times = [1, 5, 13, 14, 30, 59, 60, 200].map((d) => ({ days: d, text: goalTime(d) }));
    sync("goal-delay.json", { input, balances, cases, times });
  });

  test("my pay varies", () => {
    const input = toEngineInput(demoSnapshot("2026-12-19", "2026-12-19T15:00:00.000Z"), "2026-12-19");
    const income = input.rules.filter((r) => r.kind === "income");
    // A paycheck with a few smaller checks lately, and one with too little history to suggest anything.
    const txns = [...input.transactions, ...[180_000, 210_000, 260_000].map((c, i) => ({ id: `pv${i}`, date: `2026-1${i}-0${i + 1}`, amountCents: c, direction: "in" as const, status: "posted" as const, accountId: income[0]!.accountId, description: "Paycheck" }))];
    const floors: Record<string, number> = { [income[0]!.id]: 180_000, missing: 5_000 };
    sync("pay-varies.json", {
      rules: input.rules,
      transactions: txns,
      today: input.today,
      floors,
      out: withPayFloors(input.rules, floors),
      lowest: income.map((r) => ({ id: r.id, plain: lowestRecentPay(input, r), withMore: lowestRecentPay({ transactions: txns, today: input.today }, r) })),
    });
  });

  test("allocate and friendly rounding", () => {
    const splits: Array<[number, number[]]> = [
      [10_000, [1, 1, 1]],
      [10_001, [1.4, 0.6, 0.1, 2.25, 1, 1, 1]],
      [-999, [1, 2]],
      [500, [0, 0, 0]],
      [7, [0.1, 0.1, 0.1, 0.1]],
      [123_457, [1.1, 0.9, 1.3, 1, 0.7]],
      [0, [1, 2, 3]],
    ];
    const amounts = [0, -5, 1, 499, 500, 501, 9_999, 10_000, 10_001, 123_456];
    sync("money-helpers.json", {
      allocate: splits.map(([total, weights]) => ({ total, weights, result: allocate(total, weights) })),
      friendly: amounts.map((cents) => ({ cents, up: friendlyRoundUp(cents), down: friendlyRoundDown(cents) })),
    });
  });

  test("schedules", () => {
    const schedules: Array<{ schedule: Schedule; from: string; to: string }> = [
      { schedule: { frequency: "monthly", startDate: "2025-01-31" }, from: "2025-01-01", to: "2025-12-31" },
      { schedule: { frequency: "monthly", startDate: "2024-01-15", dayOfMonth: -1 }, from: "2024-01-01", to: "2024-12-31" },
      { schedule: { frequency: "semimonthly", startDate: "2025-01-01", dayOfMonth: 30, secondDayOfMonth: 31 }, from: "2025-01-01", to: "2025-06-30" },
      { schedule: { frequency: "semimonthly", startDate: "2025-03-10" }, from: "2025-01-01", to: "2025-06-30" },
      { schedule: { frequency: "weekly", startDate: "2025-01-03", endDate: "2025-03-01" }, from: "2025-02-10", to: "2025-04-01" },
      { schedule: { frequency: "biweekly", startDate: "2024-12-27" }, from: "2025-01-01", to: "2025-04-01" },
      { schedule: { frequency: "biweekly", startDate: "2025-05-02" }, from: "2025-01-01", to: "2025-06-01" },
      { schedule: { frequency: "once", startDate: "2025-04-01" }, from: "2025-01-01", to: "2025-06-01" },
      { schedule: { frequency: "once", startDate: "2025-04-01" }, from: "2025-04-02", to: "2025-06-01" },
    ];
    sync("schedules.json", schedules.map((s) => ({ ...s, dates: rawOccurrences(s.schedule, s.from, s.to) })));
  });

  test("dates and money", () => {
    const days = eachDay("2025-01-01", "2030-12-31");
    const amounts = [0, 1, 99, 100, 123_456, -5, -100_000, 100_000_000, 999_999_999];
    sync("dates-money.json", {
      bankHolidays: days.filter(isBankHoliday),
      nextBusinessDay: days.filter((_, i) => i % 3 === 0).slice(0, 400).map((day) => ({ day, next: nextBusinessDay(day) })),
      addDays: ([["2024-02-28", 1], ["2024-12-31", 1], ["2025-03-01", -1], ["2000-02-28", 1], ["2100-02-28", 1], ["2026-01-29", 365], ["1969-12-31", 1]] as const).map(([from, n]) => ({ from, days: n, result: addDays(from, n) })),
      formatCents: amounts.map((cents) => ({ cents, plain: formatCents(cents), signed: formatCents(cents, { sign: true }) })),
    });
  });

  test("a repeating item's charges, and a store's other purchases", () => {
    const rule: RecurringRule = { id: "prime", name: "Amazon Prime", kind: "expense", amountCents: 1_598, accountId: "card", category: "Subscriptions", schedule: { frequency: "monthly", startDate: "2026-01-19", dayOfMonth: 19 } };
    const t = (id: string, description: string, amountCents: number, category?: string, accountId = "card") => ({ id, date: "2026-12-10", amountCents, direction: "out" as const, status: "posted" as const, accountId, description, category });
    const txns = [
      t("a", "Amazon Prime", 1_598, "Subscriptions"), t("b", "AMAZON PRIME*1A2B3", 1_699), t("c", "Amazon", 1_598, "Subscriptions"),
      t("d", "Amazon", 3_166, "Gifts"), t("e", "Amazon", 1_339, "Gifts"), t("f", "Amazon", 1_290, "Everyday Things"), t("g", "Amazon", 1_650),
      t("h", "Amazon Prime Video", 899, "Subscriptions", "checking"), t("i", "Netflix", 1_598, "Subscriptions"),
    ];
    sync("looks-like.json", { rule, cases: txns.map((x) => ({ txn: x, expected: looksLike(rule, x) })) });
  });

  test("how close last week's forecast was", () => {
    const days = ["2026-12-19", "2026-12-08", "2026-11-03", "2026-09-30"];
    const cases = days.map((today) => {
      const snap = demoSnapshot(today, `${today}T15:00:00.000Z`);
      const g = forecastGrade(snap, today);
      return { today, input: toEngineInput(snap, today), grade: g, line: g ? gradeLine(g) : null };
    });
    sync("forecast-grade.json", { cases });
  });

  test("typical amounts and what past plans really cost", () => {
    // Typical amounts: few, many, a big outlier, a small one, all the same, evenly spread.
    const lists = [[], [5_000], [4_000, 6_000], [3_000, 9_000, 4_000], [2_000, 2_500, 3_000, 40_000], [2_000, 2_200, 2_500, 2_400, 2_600, 30_000],
      [5_000, 5_000, 5_000, 5_000, 5_200], [100, 5_000, 5_200, 5_100, 4_900, 5_050], [1_000, 2_000, 3_000, 4_000, 5_000, 6_000, 7_000], [800, 9_000, 9_100, 9_500, 8_800, 30_000, 9_200]];
    const typical = lists.map((xs) => ({ xs, t: typicalAmount(xs), note: trimNote(typicalAmount(xs)) }));
    // Finished plans: dinners with Sam (one blowout), a party of 4 at Osteria, a haircut (one purchase), coffee.
    const r = (eventId: string, title: string, category: string, planned: number, actual: number | null): PlanResult =>
      ({ eventId, title, date: "2026-11-20", category, plannedCents: planned, actual: actual == null ? null : { cents: actual, description: title, date: "2026-11-20", txnId: `t-${eventId}` }, confirmed: false, diffCents: actual == null ? null : actual - planned });
    const results = [
      r("a", "Dinner with Sam", "Dining", 7_000, 9_100), r("b", "Dinner with Sam", "Dining", 7_000, 8_800), r("c", "Dinner w/ Sam", "Dining", 8_000, 9_500),
      r("d", "Dinner with Sam", "Dining", 8_000, 31_000), r("e", "Drinks with Sam", "Dining", 4_000, 6_200), r("f", "Dinner with Sam", "Dining", 7_000, null),
      r("g", "Dinner at Osteria Nove for 4", "Dining", 20_000, 26_000), r("h", "Lunch at Osteria Nove", "Dining", 4_000, 3_600),
      r("i", "Haircut at Supercuts", "Personal care", 3_000, 3_500), r("j", "Haircut at Supercuts", "Personal care", 3_000, 3_300),
      r("k", "Coffee", "Coffee", 600, 550), r("l", "Coffee", "Coffee", 600, 700),
    ];
    const asks: Array<[string, string | null]> = [["Dinner with Sam", null], ["Dinner with Sam and Priya", null], ["Brunch", "Osteria Nove"], ["Haircut at Supercuts", null], ["Coffee with Bobby", null], ["Concert", null]];
    const learned = asks.map(([title, location]) => {
      const l = learnedCost(results, title, location, "a");
      const f = readTitle(title);
      return { title, location, learned: l, facts: f, estimate: estimatePlan(f, null, 1.2, l) };
    });
    sync("learned-costs.json", { typical, results, learned });
  });

  test("the weekly check-in: the day that ran over, and why", () => {
    const today = "2026-12-23";
    const base = demoSnapshot(today, `${today}T15:00:00.000Z`);
    const buy = (id: string, cents: number, description: string, category: string) =>
      ({ id, date: "2026-12-21", amountCents: cents, direction: "out" as const, accountId: base.accounts[0]!.id, description, category, status: "posted" as const, cleared: true, flexible: true });
    // As it is (a plan ran over), plus one big buy that wasn't a plan, plus a day of many small ones.
    const variants: Array<[string, typeof base]> = [
      ["plan", base],
      ["unplanned", { ...base, transactions: [...base.transactions, buy("wc-big", 21_500, "Target", "Shopping")] }],
      ["spread", { ...base, transactions: [...base.transactions, ...[0, 1, 2, 3, 4].map((k) => buy(`wc-${k}`, 3_400 + k * 50, `Corner shop ${k}`, "Shopping"))] }],
    ];
    const cases = variants.map(([name, snap]) => {
      const g = forecastGrade(snap, today)!;
      const plans = planResults(snap, today, 14);
      const check = weekCheck(snap, g, plans)!;
      return { name, input: toEngineInput(snap, today), grade: g, plans, check, text: checkInText(g, check) };
    });
    expect(cases.map((c) => c.check.miss?.reason.kind)).toEqual(["plan", "unplanned", "spread"]);
    sync("week-check.json", { cases });
  });

  test("over budget: extras give way, needs keep their days, one pill", () => {
    const today = "2026-12-23";
    const snap = demoSnapshot(today, `${today}T15:00:00.000Z`);
    const m = buildDashboard(snap, today, 30, new Date(`${today}T15:00:00.000Z`));
    const rhythms = categoryRhythms(snap, today);
    const cats = m.budgetMonth.everyday.categories;
    const needs = cats.filter((c) => isNeedCategory(c.category)).map((c) => c.category);
    const extras = cats.filter((c) => !isNeedCategory(c.category)).map((c) => c.category);
    const withSpent = (more: Record<string, number>) => ({ ...m.budgetMonth, everyday: { ...m.budgetMonth.everyday, categories: cats.map((c) => ({ ...c, spentCents: c.spentCents + (more[c.category] ?? 0) })) } });
    const variants: Array<[string, Record<string, number>, Record<string, number>]> = [
      ["as it is", {}, {}],
      // One big purchase in an extra: the whole month is over.
      ["a big gift", { [extras[0]!]: 250_000 }, {}],
      // The same, and a need has used its own budget too (some of it today).
      ["gift, and groceries used up", { [extras[0]!]: 250_000, [needs[0]!]: 90_000 }, { [needs[0]!]: 1_500 }],
      // One extra a little over; the month still has room.
      ["one category over", { [extras[0]!]: (cats.find((c) => c.category === extras[0])!.budgetCents - cats.find((c) => c.category === extras[0])!.spentCents) + 4_000 }, {}],
    ];
    const cases = variants.map(([name, more, spentToday]) => {
      const months = [withSpent(more)];
      const until = addDays(today, 20);
      const days = budgetDays(months, rhythms, today, until, { spentToday });
      return {
        name, months, rhythms: Object.fromEntries(rhythms), today, until, spentToday, days,
        pill: budgetPill(days, m.budgetMonth.start, "December"),
        notes: Object.keys(days.days).sort().map((d) => emptyDayNote(days, d, new Date(`${d}T12:00:00`).toLocaleString("en-US", { month: "long" }))),
      };
    });
    expect(cases.map((c) => c.pill?.tone ?? null)).toEqual(["yellow", "red", "red", "yellow"]);
    expect(cases[2]!.days.monthOver.length).toBe(1);
    expect(Object.values(cases[2]!.days.days).some((v) => v.parts.some((p) => p.needOnly))).toBe(true);
    sync("budget-over.json", { cases });
  });
});
