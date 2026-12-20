/**
 * FICTIONAL demo data for the public /demo page. Nothing here comes from a
 * real person or a connected account. Dates are generated relative to
 * "today" so the demo always looks current; amounts are deterministic.
 */
import { addDays, addMonths, parts, type ISODate } from "../dates";
import type { OneTimeTransaction } from "../engine/types";
import { DEFAULT_SETTINGS, type Snapshot } from "./snapshot";

const ID = {
  checking: "00000000-0000-4000-8000-000000000001",
  savings: "00000000-0000-4000-8000-000000000002",
  wedding: "00000000-0000-4000-8000-000000000003",
  visa: "00000000-0000-4000-8000-000000000004",
  carLoan: "00000000-0000-4000-8000-000000000005",
  calPersonal: "00000000-0000-4000-8000-0000000000c1",
  calShared: "00000000-0000-4000-8000-0000000000c2",
};

function lcg(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

export function demoSnapshot(today: ISODate, nowIso: string): Snapshot {
  const { d } = parts(today);
  const rand = lcg(42);
  const daysAgo = (n: number) => addDays(today, -n);
  const inDays = (n: number) => addDays(today, n);
  const hoursAgo = (h: number) => new Date(Date.parse(nowIso) - h * 3_600_000).toISOString();

  // Visa closes on the 20th, due on the 15th of the next month.
  const thisMonth20 = `${today.slice(0, 8)}20`;
  const lastCloseFixed = d > 20 ? thisMonth20 : addMonths(thisMonth20, -1);
  const lastDue = addMonths(`${lastCloseFixed.slice(0, 8)}15`, 1);
  const lastPaid = lastDue < today; // already past due date → the demo user paid it

  const categories: Array<[string, number, number]> = [
    ["Groceries", 4_500, 9_000],
    ["Dining", 1_800, 6_500],
    ["Coffee", 450, 900],
    ["Transport", 1_200, 3_500],
    ["Shopping", 2_000, 7_000],
  ];
  // Fictional shops, so a row reads "Pho Garden · Dining", not "Dining · Dining". Picked by date, not at random,
  // so the amounts and dates stay exactly as they were.
  const MERCHANTS: Record<string, string[]> = {
    Groceries: ["Green Basket", "Harbor Market", "Fresh Fields"],
    Dining: ["Pho Garden", "Luna Tacos", "Basil & Rye"],
    Coffee: ["Bean There", "Morning Cup"],
    Transport: ["Metro Fare", "City Rideshare"],
    Shopping: ["Corner Goods", "Nova Home", "Thread & Co"],
  };
  const shop = (cat: string, n: number) => MERCHANTS[cat]?.[n % MERCHANTS[cat]!.length] ?? cat;
  const transactions: OneTimeTransaction[] = [];
  for (let i = 40; i >= 1; i--) {
    const count = rand() < 0.35 ? 0 : rand() < 0.6 ? 1 : 2;
    for (let k = 0; k < count; k++) {
      const [cat, lo, hi] = categories[Math.floor(rand() * categories.length)]!;
      const amount = Math.round((lo + rand() * (hi - lo)) / 25) * 25;
      transactions.push({
        id: `00000000-0000-4000-9000-${String(i * 10 + k).padStart(12, "0")}`,
        date: daysAgo(i),
        amountCents: amount,
        direction: "out",
        accountId: rand() < 0.55 ? ID.visa : ID.checking,
        description: shop(cat, i + k),
        category: cat,
        status: "posted",
        cleared: true, // already in the demo balances
        flexible: true,
      });
    }
  }
  // Older history (a separate sequence, so the recent 40 days stay exactly as they were):
  // enough months for spending trends and cash flow by month.
  const older = lcg(7);
  for (let i = 180; i >= 41; i--) {
    const count = older() < 0.35 ? 0 : older() < 0.6 ? 1 : 2;
    for (let k = 0; k < count; k++) {
      const [cat, lo, hi] = categories[Math.floor(older() * categories.length)]!;
      const amount = Math.round((lo + older() * (hi - lo)) / 25) * 25;
      transactions.push({
        id: `00000000-0000-4000-9100-${String(i * 10 + k).padStart(12, "0")}`,
        date: daysAgo(i),
        amountCents: amount,
        direction: "out",
        accountId: older() < 0.55 ? ID.visa : ID.checking,
        description: shop(cat, i + k),
        category: cat,
        status: "posted",
        cleared: true,
        flexible: true,
      });
    }
  }
  // Habits, so Patterns has something real to find: a payday splurge, Saturday dinners, dining
  // creeping up, a car cost every few months and a music app that quietly went up.
  const life = lcg(11);
  const add = (n: number, cents: number, category: string, description = category, accountId: string = ID.visa) =>
    transactions.push({
      id: `00000000-0000-4000-9200-${String(transactions.length).padStart(12, "0")}`,
      date: daysAgo(n), amountCents: Math.round(cents / 25) * 25, direction: "out", accountId, description, category, status: "posted", cleared: true, flexible: true,
    });
  for (let k = 0; k < 13; k++) {
    const payday = 10 + 14 * k; // paydays were 10, 24, 38… days ago
    add(payday, 4_000 + life() * 4_000, "Shopping", "Nova Home");
    if (payday - 1 >= 1) add(payday - 1, 2_500 + life() * 2_500, "Dining", "Basil & Rye");
  }
  for (let i = 180; i >= 1; i--) {
    const day = daysAgo(i);
    if (new Date(`${day}T12:00:00Z`).getUTCDay() === 6) add(i, 3_000 + life() * 2_500, "Dining", "Dinner out");
    if (i % 7 === 0) add(i, 1_500 + (180 - i) * 25, "Dining", "Takeout");
  }
  add(152, 26_000, "Car", "Tire shop");
  add(63, 31_000, "Car", "Auto service");
  for (let k = 0; k < 6; k++) add(9 + 30 * k, k < 2 ? 1_199 : 1_099, "Subscriptions", "Music app");
  // Weekday lunches, so tapping today's lunch shows a real history.
  const lunch = lcg(23);
  for (let i = 150; i >= 1; i--) {
    const wd = new Date(`${daysAgo(i)}T12:00:00Z`).getUTCDay();
    if (wd >= 1 && wd <= 5 && lunch() < 0.25) add(i, 1_050 + lunch() * 550, "Dining", "Lunch", ID.checking);
  }
  // What those finished plans really cost.
  for (const [n, ago, cents, description, category] of [
    [1, 4, 9_120, "Osteria Nove", "Dining"],
    [2, 11, 3_850, "Cineplex", "Entertainment"],
    [3, 18, 5_640, "Brunch Club", "Dining"],
    [4, 25, 4_500, "Salon Verde", "Personal care"],
    [5, 33, 7_480, "The Tap Room", "Dining"],
    [6, 46, 11_200, "Harbor Lounge", "Dining"],
  ] as const) {
    transactions.push({ id: `00000000-0000-4000-9300-${String(n).padStart(12, "0")}`, date: daysAgo(ago), amountCents: cents, direction: "out", accountId: ID.visa, description, category, status: "posted", cleared: true, flexible: true, ...(n === 1 ? { note: "Jordan's birthday dinner, split the wine" } : {}) });
  }
  // The last few days always have a little everyday spending, so recent days never look empty.
  for (const [n, ago, cents, description, category, acct] of [
    [1, 3, 2_340, "Corner Market", "Groceries", ID.checking],
    [2, 2, 575, "Bean There", "Coffee", ID.visa],
    [3, 1, 1_860, "Corner Market", "Groceries", ID.visa],
  ] as const) {
    transactions.push({ id: `00000000-0000-4000-9400-${String(n).padStart(12, "0")}`, date: daysAgo(ago), amountCents: cents, direction: "out", accountId: acct, description, category, status: "posted", cleared: true, flexible: true });
  }
  transactions.push({
    id: "00000000-0000-4000-9000-999999999999",
    date: today,
    amountCents: 1_250,
    direction: "out",
    accountId: ID.checking,
    description: "Lunch",
    category: "Dining",
    status: "posted",
    flexible: true,
  });

  return {
    profile: { displayName: "Alex (demo)", timezone: "America/New_York", onboardedAt: nowIso, hideAmounts: false, theme: "system" },
    settings: { ...DEFAULT_SETTINGS, cashFloorCents: 50_000 },
    accounts: [
      { id: ID.checking, name: "Everyday Checking", kind: "checking", balanceCents: 284_000, balanceAsOf: today, balanceSource: "manual", balanceUpdatedAt: hoursAgo(3), isSpendable: true },
      { id: ID.savings, name: "Emergency fund", kind: "savings", balanceCents: 420_000, balanceAsOf: daysAgo(2), balanceSource: "manual", balanceUpdatedAt: hoursAgo(50), isSpendable: false },
      { id: ID.wedding, name: "Wedding Fund", kind: "savings", balanceCents: 960_000, balanceAsOf: daysAgo(2), balanceSource: "manual", balanceUpdatedAt: hoursAgo(50), isSpendable: false },
      {
        id: ID.visa, name: "Visa Rewards", kind: "credit_card", balanceCents: 124_000, balanceAsOf: today, balanceSource: "statement",
        balanceUpdatedAt: hoursAgo(3), isSpendable: false, creditLimitCents: 800_000, statementCloseDay: 20, paymentDueDay: 15,
        paymentAccountId: ID.checking, payInFull: true, aprBps: 2499,
      },
      { id: ID.carLoan, name: "Car Loan", kind: "loan", balanceCents: 1_087_500, balanceAsOf: daysAgo(5), balanceSource: "statement", balanceUpdatedAt: hoursAgo(120), isSpendable: false, aprBps: 690, minimumPaymentCents: 32_000 },
    ],
    rules: [
      { id: "00000000-0000-4000-a000-000000000001", name: "Paycheck", kind: "income", amountCents: 250_000, accountId: ID.checking, category: "Salary", schedule: { frequency: "biweekly", startDate: inDays(4 - 14 * 13) } },
      { id: "00000000-0000-4000-a000-000000000002", name: "Rent", kind: "bill", amountCents: 165_000, accountId: ID.checking, category: "Housing", schedule: { frequency: "monthly", startDate: daysAgo(200), dayOfMonth: 1, weekendAdjust: "before" } },
      { id: "00000000-0000-4000-a000-000000000003", name: "Electric & gas", kind: "bill", amountCents: 14_000, accountId: ID.checking, category: "Utilities", isEstimate: true, schedule: { frequency: "monthly", startDate: daysAgo(200), dayOfMonth: 18 } },
      { id: "00000000-0000-4000-a000-000000000004", name: "Phone", kind: "bill", amountCents: 6_500, accountId: ID.visa, category: "Utilities", schedule: { frequency: "monthly", startDate: daysAgo(200), dayOfMonth: 8 } },
      { id: "00000000-0000-4000-a000-000000000005", name: "Streaming", kind: "subscription", amountCents: 1_799, accountId: ID.visa, category: "Subscriptions", schedule: { frequency: "monthly", startDate: daysAgo(200), dayOfMonth: 22 } },
      { id: "00000000-0000-4000-a000-000000000016", name: "Music app", kind: "subscription", amountCents: 1_199, accountId: ID.visa, category: "Subscriptions", schedule: { frequency: "monthly", startDate: addDays(daysAgo(9), 30), dayOfMonth: Number(addDays(daysAgo(9), 30).slice(8)) } },
      { id: "00000000-0000-4000-a000-000000000006", name: "Gym", kind: "subscription", amountCents: 4_000, accountId: ID.visa, category: "Fitness", schedule: { frequency: "monthly", startDate: daysAgo(200), dayOfMonth: 3 } },
      { id: "00000000-0000-4000-a000-000000000007", name: "Car loan payment", kind: "loan_payment", amountCents: 32_000, accountId: ID.checking, toAccountId: ID.carLoan, category: "Debt", schedule: { frequency: "monthly", startDate: daysAgo(200), dayOfMonth: 12 } },
      { id: "00000000-0000-4000-a000-000000000008", name: "Wedding savings", kind: "savings_transfer", amountCents: 30_000, accountId: ID.checking, toAccountId: ID.wedding, category: "Savings", schedule: { frequency: "semimonthly", startDate: daysAgo(200), dayOfMonth: 15, secondDayOfMonth: -1 } },
      { id: "00000000-0000-4000-a000-000000000009", name: "Weekly groceries", kind: "expense", amountCents: 10_000, accountId: ID.visa, category: "Groceries", isEstimate: true, schedule: { frequency: "weekly", startDate: inDays(2) } },
    ],
    // Past paychecks vary (commission and overtime), so "My pay varies" has a real range to show. Only past
    // dates: the forecast plans the usual $2,500 until you say your pay varies.
    overrides: [314_000, 186_000, 241_000, 268_000, 222_000, 259_000].map((amountCents, k) => ({
      id: `00000000-0000-4000-f000-${String(k + 1).padStart(12, "0")}`,
      ruleId: "00000000-0000-4000-a000-000000000001",
      originalDate: inDays(4 - 14 * (k + 1)),
      action: "modify" as const,
      amountCents,
    })),
    transactions,
    transfers: [],
    statements: [
      { id: "00000000-0000-4000-b000-000000000001", accountId: ID.visa, closingDate: lastCloseFixed, statementBalanceCents: 86_000, minimumDueCents: 3_500, dueDate: lastDue, paidCents: lastPaid ? 86_000 : 0, status: lastPaid ? "paid" : "unpaid" },
    ],
    goals: [
      { id: "00000000-0000-4000-c000-000000000001", name: "Wedding", kind: "wedding", accountId: ID.wedding, targetCents: 2_500_000, targetDate: addDays(today, 300), monthlyContributionCents: 80_000, protected: true },
      { id: "00000000-0000-4000-c000-000000000002", name: "Emergency fund", kind: "emergency", accountId: ID.savings, targetCents: 600_000, protected: false },
    ],
    calendarSources: [
      { id: ID.calPersonal, name: "Personal", kind: "ics_url", enabled: true, lastStatus: "ok", lastSyncedAt: hoursAgo(1), lastAttemptAt: hoursAgo(1), lastError: null, eventCount: 6, urlHint: "calendar.example.com" },
      { id: ID.calShared, name: "Shared with Jordan", kind: "ics_url", enabled: true, lastStatus: "ok", lastSyncedAt: hoursAgo(2), lastAttemptAt: hoursAgo(2), lastError: null, eventCount: 3, urlHint: "calendar.example.com" },
    ],
    calendarEvents: [
      demoEvent("e1", ID.calPersonal, inDays(1), "Dinner with Sam"),
      demoEvent("e2", ID.calPersonal, inDays(2), "Team sync"),
      demoEvent("e3", ID.calShared, inDays(5), "Bridal shower for Priya"),
      demoEvent("e4", ID.calPersonal, inDays(8), "Concert: The Midnight Owls"),
      demoEvent("e6", ID.calShared, inDays(11), "Cake tasting"),
      demoEvent("e7", ID.calPersonal, inDays(44), "Weekend trip to the lake"),
      demoEvent("e8", ID.calPersonal, inDays(16), "Pottery workshop"),
      // Further-out plans, so "skip a plan" has something real to suggest for later purchases.
      demoEvent("e9", ID.calShared, inDays(48), "Birthday dinner for Maya"),
      demoEvent("e10", ID.calPersonal, inDays(51), "Weekend getaway to the coast"),
      // A bigger plan that doesn't simply fit, so the demo shows what "with a plan" looks like.
      { ...demoEvent("e11", ID.calShared, inDays(38), "Flights to Mia's wedding"), estimateCents: 180_000, estimateConfirmed: true, estimateSource: "user" as const },
      // Finished plans, so "How your plans went" can match them to real charges.
      ...([
        ["e20", 4, "Dinner with Jordan at Osteria Nove", 8_500, "Dining"],
        ["e21", 11, "Movie night", 4_000, "Entertainment"],
        ["e22", 18, "Brunch with Sam", 6_000, "Dining"],
        ["e23", 25, "Haircut", 4_500, "Personal care"],
        ["e24", 33, "Birthday drinks for Lee", 7_000, "Dining"],
        // A second plan with Sam that ran over, so the next one shows "Like last time".
        ["e25", 46, "Drinks with Sam", 6_000, "Dining"],
      ] as const).map(([k, ago, title, cents, category]) => ({
        ...demoEvent(k, ID.calPersonal, daysAgo(ago), title), estimateCents: cents, estimateConfirmed: true, estimateSource: "user" as const, category,
      })),
    ],
    corrections: [
      { id: "00000000-0000-4000-d000-000000000001", kind: "event_estimate", matchKey: "dinner sam", value: { estimateCents: 7_000 }, updatedAt: hoursAgo(240) },
      { id: "00000000-0000-4000-d000-000000000002", kind: "event_estimate", matchKey: "cake tasting", value: { estimateCents: 0, notSpending: true }, updatedAt: hoursAgo(300) },
      // Each day's limit, as written down that morning (for the streak): one day over, two lean days kept.
      // Oldest first, so a day under carries into the next ones (spend less, and tomorrow's limit goes up).
      ...(() => {
        let carry = 0;
        return Array.from({ length: 14 }, (_, i) => {
          const k = 14 - i;
          const date = daysAgo(k);
          const spent = transactions.filter((t) => t.date === date && t.direction === "out" && t.flexible !== false && t.status === "posted").reduce((a, t) => a + t.amountCents, 0);
          const cents = k === 9 ? Math.max(0, spent - 2_400) : Math.max(spent + 600 + ((k * 1_700) % 2_900), 3_000 + Math.min(3_000, Math.round(carry / 4)));
          carry = Math.max(0, carry + cents - spent);
          return { id: `00000000-0000-4000-d100-${String(k).padStart(12, "0")}`, kind: "preference" as const, matchKey: `limit_log:${date}`, value: { cents, lean: k === 4 || k === 11 }, updatedAt: hoursAgo(k * 24) };
        });
      })(),
    ],
    decisions: [],
    scenarios: [],
  };
}

function demoEvent(key: string, sourceId: string, date: ISODate, title: string) {
  return {
    id: `00000000-0000-4000-e000-0000000000${key.slice(1).padStart(2, "0")}`,
    sourceId,
    externalUid: key,
    date,
    title,
    location: null,
    cancelled: false,
    estimateCents: null,
    estimateSource: null,
    estimateConfirmed: false,
    category: null,
    capCents: null,
    decision: null,
    essential: false,
    paymentAccountId: null,
    duplicateOf: null,
    duplicateConfirmed: false,
    notDuplicateOf: [],
    missingFromFeed: false,
    userCorrected: false,
  };
}
