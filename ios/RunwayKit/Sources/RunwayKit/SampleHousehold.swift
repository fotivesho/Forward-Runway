import Foundation

/// A fictional household for first launch, previews and tests: a line-for-line port of the web's demo
/// (src/lib/data/demo.ts, as the engine sees it), including its six months of made-up spending history, so
/// patterns, the everyday-spending estimate and every screen look like the website's demo. Dates are relative
/// to `today`; amounts come from the same seeded random sequences. Nothing here is a real person's data.
public enum SampleHousehold {
    public enum ID {
        public static let checking = "00000000-0000-4000-8000-000000000001"
        public static let savings = "00000000-0000-4000-8000-000000000002"
        public static let wedding = "00000000-0000-4000-8000-000000000003"
        public static let visa = "00000000-0000-4000-8000-000000000004"
        public static let carLoan = "00000000-0000-4000-8000-000000000005"
        /// Every sample id starts with this.
        public static let prefix = "00000000-0000-4000-"
    }

    /// The web's `lcg`: a 32-bit linear congruential generator, so the demo's amounts match exactly.
    struct LCG {
        var s: UInt32
        init(_ seed: UInt32) { s = seed }
        mutating func next() -> Double {
            s = s &* 1_664_525 &+ 1_013_904_223
            return Double(s) / 4_294_967_296
        }
    }

    static func pad(_ n: Int, _ width: Int) -> String {
        let t = String(n)
        return String(repeating: "0", count: max(0, width - t.count)) + t
    }

    public static func input(today: Day) -> EngineInput {
        let daysAgo = { (n: Int) in today.adding(days: -n) }
        let inDays = { (n: Int) in today.adding(days: n) }

        // Visa closes on the 20th, due on the 15th of the next month.
        let thisMonth20 = Day(year: today.year, month: today.month, day: 20)
        let lastClose = today.dayOfMonth > 20 ? thisMonth20 : thisMonth20.adding(months: -1)
        let lastDue = Day(year: lastClose.year, month: lastClose.month, day: 15).adding(months: 1)
        let lastPaid = lastDue < today

        let categories: [(String, Int, Int)] = [
            ("Groceries", 4_500, 9_000),
            ("Dining", 1_800, 6_500),
            ("Coffee", 450, 900),
            ("Transport", 1_200, 3_500),
            ("Shopping", 2_000, 7_000),
        ]
        // Fictional shops, so a row reads "Pho Garden · Dining", not "Dining · Dining". Picked by date, not at random,
        // so the amounts and dates stay exactly as they were. The same as the website's demo.
        let merchants: [String: [String]] = [
            "Groceries": ["Green Basket", "Harbor Market", "Fresh Fields"],
            "Dining": ["Pho Garden", "Luna Tacos", "Basil & Rye"],
            "Coffee": ["Bean There", "Morning Cup"],
            "Transport": ["Metro Fare", "City Rideshare"],
            "Shopping": ["Corner Goods", "Nova Home", "Thread & Co"],
        ]
        func shop(_ cat: String, _ n: Int) -> String {
            guard let list = merchants[cat] else { return cat }
            return list[n % list.count]
        }
        var transactions: [OneTimeTransaction] = []
        func history(_ rand: inout LCG, days: StrideThrough<Int>, idBlock: String) {
            for i in days {
                let count = rand.next() < 0.35 ? 0 : rand.next() < 0.6 ? 1 : 2
                for k in 0..<count {
                    let (cat, lo, hi) = categories[Int((rand.next() * Double(categories.count)).rounded(.down))]
                    let amount = ForecastEngine.jsRound((Double(lo) + rand.next() * Double(hi - lo)) / 25) * 25
                    let account = rand.next() < 0.55 ? ID.visa : ID.checking
                    transactions.append(OneTimeTransaction(
                        id: "00000000-0000-4000-\(idBlock)-\(pad(i * 10 + k, 12))", date: daysAgo(i), amountCents: amount,
                        direction: .outflow, accountId: account, description: shop(cat, i + k), category: cat, status: .posted, cleared: true, flexible: true
                    ))
                }
            }
        }
        var recent = LCG(42)
        history(&recent, days: stride(from: 40, through: 1, by: -1), idBlock: "9000")
        // Older history (a separate sequence): enough months for trends and cash flow by month.
        var older = LCG(7)
        history(&older, days: stride(from: 180, through: 41, by: -1), idBlock: "9100")

        // Habits: a payday splurge, Saturday dinners, dining creeping up, a car cost every few months and a
        // music app that quietly went up.
        var life = LCG(11)
        func add(_ n: Int, _ cents: Double, _ category: String, _ description: String? = nil, _ accountId: String = ID.visa) {
            transactions.append(OneTimeTransaction(
                id: "00000000-0000-4000-9200-\(pad(transactions.count, 12))", date: daysAgo(n),
                amountCents: ForecastEngine.jsRound(cents / 25) * 25, direction: .outflow, accountId: accountId,
                description: description ?? category, category: category, status: .posted, cleared: true, flexible: true
            ))
        }
        for k in 0..<13 {
            let payday = 10 + 14 * k
            add(payday, 4_000 + life.next() * 4_000, "Shopping", "Nova Home")
            if payday - 1 >= 1 { add(payday - 1, 2_500 + life.next() * 2_500, "Dining", "Basil & Rye") }
        }
        for i in stride(from: 180, through: 1, by: -1) {
            if daysAgo(i).weekday == 6 { add(i, 3_000 + life.next() * 2_500, "Dining", "Dinner out") }
            if i % 7 == 0 { add(i, Double(1_500 + (180 - i) * 25), "Dining", "Takeout") }
        }
        add(152, 26_000, "Car", "Tire shop")
        add(63, 31_000, "Car", "Auto service")
        for k in 0..<6 { add(9 + 30 * k, k < 2 ? 1_199 : 1_099, "Subscriptions", "Music app") }
        // Weekday lunches.
        var lunch = LCG(23)
        for i in stride(from: 150, through: 1, by: -1) {
            let wd = daysAgo(i).weekday
            if wd >= 1 && wd <= 5 && lunch.next() < 0.25 { add(i, 1_050 + lunch.next() * 550, "Dining", "Lunch", ID.checking) }
        }
        // What finished plans really cost.
        let finished: [(Int, Int, Int, String, String)] = [
            (1, 4, 9_120, "Osteria Nove", "Dining"),
            (2, 11, 3_850, "Cineplex", "Entertainment"),
            (3, 18, 5_640, "Brunch Club", "Dining"),
            (4, 25, 4_500, "Salon Verde", "Personal care"),
            (5, 33, 7_480, "The Tap Room", "Dining"),
            (6, 46, 11_200, "Harbor Lounge", "Dining"),
        ]
        for (n, ago, cents, description, category) in finished {
            transactions.append(OneTimeTransaction(
                id: "00000000-0000-4000-9300-\(pad(n, 12))", date: daysAgo(ago), amountCents: cents, direction: .outflow,
                accountId: ID.visa, description: description, category: category, status: .posted, cleared: true, flexible: true,
                note: n == 1 ? "Jordan's birthday dinner, split the wine" : nil
            ))
        }
        // The last few days always have a little everyday spending, so recent days never look empty.
        let lastDays: [(Int, Int, Int, String, String, String)] = [
            (1, 3, 2_340, "Corner Market", "Groceries", ID.checking),
            (2, 2, 575, "Bean There", "Coffee", ID.visa),
            (3, 1, 1_860, "Corner Market", "Groceries", ID.visa),
        ]
        for (n, ago, cents, description, category, account) in lastDays {
            transactions.append(OneTimeTransaction(
                id: "00000000-0000-4000-9400-\(pad(n, 12))", date: daysAgo(ago), amountCents: cents, direction: .outflow,
                accountId: account, description: description, category: category, status: .posted, cleared: true, flexible: true
            ))
        }
        transactions.append(OneTimeTransaction(
            id: "00000000-0000-4000-9000-999999999999", date: today, amountCents: 1_250, direction: .outflow,
            accountId: ID.checking, description: "Lunch", category: "Dining", status: .posted, flexible: true
        ))

        let musicStart = daysAgo(9).adding(days: 30)
        return EngineInput(
            today: today,
            accounts: [
                Account(id: ID.checking, name: "Everyday Checking", kind: .checking, balanceCents: 284_000, balanceAsOf: today, balanceSource: .manual, isSpendable: true),
                Account(id: ID.savings, name: "Emergency fund", kind: .savings, balanceCents: 420_000, balanceAsOf: daysAgo(2), balanceSource: .manual, isSpendable: false),
                Account(id: ID.wedding, name: "Wedding Fund", kind: .savings, balanceCents: 960_000, balanceAsOf: daysAgo(2), balanceSource: .manual, isSpendable: false),
                Account(id: ID.visa, name: "Visa Rewards", kind: .creditCard, balanceCents: 124_000, balanceAsOf: today, balanceSource: .statement, isSpendable: false, creditLimitCents: 800_000, statementCloseDay: 20, paymentDueDay: 15, paymentAccountId: ID.checking, payInFull: true, aprBps: 2499),
                Account(id: ID.carLoan, name: "Car Loan", kind: .loan, balanceCents: 1_087_500, balanceAsOf: daysAgo(5), balanceSource: .statement, isSpendable: false, aprBps: 690, minimumPaymentCents: 32_000),
            ],
            rules: [
                RecurringRule(id: "00000000-0000-4000-a000-000000000001", name: "Paycheck", kind: .income, amountCents: 250_000, accountId: ID.checking, category: "Salary", schedule: Schedule(frequency: .biweekly, startDate: inDays(4 - 14 * 13))),
                RecurringRule(id: "00000000-0000-4000-a000-000000000002", name: "Rent", kind: .bill, amountCents: 165_000, accountId: ID.checking, category: "Housing", schedule: Schedule(frequency: .monthly, startDate: daysAgo(200), dayOfMonth: 1, weekendAdjust: .before)),
                RecurringRule(id: "00000000-0000-4000-a000-000000000003", name: "Electric & gas", kind: .bill, amountCents: 14_000, accountId: ID.checking, category: "Utilities", schedule: Schedule(frequency: .monthly, startDate: daysAgo(200), dayOfMonth: 18), isEstimate: true),
                RecurringRule(id: "00000000-0000-4000-a000-000000000004", name: "Phone", kind: .bill, amountCents: 6_500, accountId: ID.visa, category: "Utilities", schedule: Schedule(frequency: .monthly, startDate: daysAgo(200), dayOfMonth: 8)),
                RecurringRule(id: "00000000-0000-4000-a000-000000000005", name: "Streaming", kind: .subscription, amountCents: 1_799, accountId: ID.visa, category: "Subscriptions", schedule: Schedule(frequency: .monthly, startDate: daysAgo(200), dayOfMonth: 22)),
                RecurringRule(id: "00000000-0000-4000-a000-000000000016", name: "Music app", kind: .subscription, amountCents: 1_199, accountId: ID.visa, category: "Subscriptions", schedule: Schedule(frequency: .monthly, startDate: musicStart, dayOfMonth: musicStart.dayOfMonth)),
                RecurringRule(id: "00000000-0000-4000-a000-000000000006", name: "Gym", kind: .subscription, amountCents: 4_000, accountId: ID.visa, category: "Fitness", schedule: Schedule(frequency: .monthly, startDate: daysAgo(200), dayOfMonth: 3)),
                RecurringRule(id: "00000000-0000-4000-a000-000000000007", name: "Car loan payment", kind: .loanPayment, amountCents: 32_000, accountId: ID.checking, toAccountId: ID.carLoan, category: "Debt", schedule: Schedule(frequency: .monthly, startDate: daysAgo(200), dayOfMonth: 12)),
                RecurringRule(id: "00000000-0000-4000-a000-000000000008", name: "Wedding savings", kind: .savingsTransfer, amountCents: 30_000, accountId: ID.checking, toAccountId: ID.wedding, category: "Savings", schedule: Schedule(frequency: .semimonthly, startDate: daysAgo(200), dayOfMonth: 15, secondDayOfMonth: -1)),
                RecurringRule(id: "00000000-0000-4000-a000-000000000009", name: "Weekly groceries", kind: .expense, amountCents: 10_000, accountId: ID.visa, category: "Groceries", schedule: Schedule(frequency: .weekly, startDate: inDays(2)), isEstimate: true),
            ],
            // Past paychecks vary (commission and overtime), so "My pay varies" has a real range to show. Only past
            // dates: the forecast plans the usual $2,500 until you say your pay varies.
            overrides: [314_000, 186_000, 241_000, 268_000, 222_000, 259_000].enumerated().map { k, cents in
                OccurrenceOverride(id: "00000000-0000-4000-f000-" + String(repeating: "0", count: 12 - String(k + 1).count) + String(k + 1),
                                   ruleId: "00000000-0000-4000-a000-000000000001", originalDate: inDays(4 - 14 * (k + 1)), action: .modify, amountCents: cents)
            },
            transactions: transactions,
            statements: [
                CardStatement(id: "00000000-0000-4000-b000-000000000001", accountId: ID.visa, closingDate: lastClose, statementBalanceCents: 86_000, minimumDueCents: 3_500, dueDate: lastDue, paidCents: lastPaid ? 86_000 : 0, status: lastPaid ? .paid : .unpaid),
            ],
            goals: [
                SavingsGoal(id: "00000000-0000-4000-c000-000000000001", name: "Wedding", kind: .wedding, accountId: ID.wedding, targetCents: 2_500_000, targetDate: today.adding(days: 300), monthlyContributionCents: 80_000, protected: true),
                SavingsGoal(id: "00000000-0000-4000-c000-000000000002", name: "Emergency fund", kind: .emergency, accountId: ID.savings, targetCents: 600_000, protected: false),
            ],
            settings: ForecastSettings(cashFloorCents: 50_000)
        )
    }
}

/// The demo's plans (demo.ts calendarEvents and its plan corrections): a few weeks of dinners, a concert,
/// trips and a wedding ahead, and five finished plans for "How your plans went". All fictional.
public extension SampleHousehold {
    enum Calendar {
        public static let personal = "00000000-0000-4000-8000-0000000000c1"
        public static let shared = "00000000-0000-4000-8000-0000000000c2"
        public static let sources = [CalendarSourceName(id: personal, name: "Personal"), CalendarSourceName(id: shared, name: "Shared with Jordan")]
    }

    static func eventId(_ key: Int) -> String { "00000000-0000-4000-e000-0000000000\(pad(key, 2))" }

    static func plans(today: Day) -> [CalendarEvent] {
        func ev(_ k: Int, _ source: String, _ days: Int, _ title: String) -> CalendarEvent {
            CalendarEvent(id: eventId(k), sourceId: source, date: today.adding(days: days), title: title)
        }
        var out = [
            ev(1, Calendar.personal, 1, "Dinner with Sam"),
            ev(2, Calendar.personal, 2, "Team sync"),
            ev(3, Calendar.shared, 5, "Bridal shower for Priya"),
            ev(4, Calendar.personal, 8, "Concert: The Midnight Owls"),
            ev(6, Calendar.shared, 11, "Cake tasting"),
            ev(7, Calendar.personal, 44, "Weekend trip to the lake"),
            ev(8, Calendar.personal, 16, "Pottery workshop"),
            ev(9, Calendar.shared, 48, "Birthday dinner for Maya"),
            ev(10, Calendar.personal, 51, "Weekend getaway to the coast"),
        ]
        var wedding = ev(11, Calendar.shared, 38, "Flights to Mia's wedding")
        wedding.estimateCents = 180_000
        wedding.estimateConfirmed = true
        wedding.estimateSource = "user"
        out.append(wedding)
        let done: [(Int, Int, String, Cents, String)] = [
            (20, 4, "Dinner with Jordan at Osteria Nove", 8_500, "Dining"),
            (21, 11, "Movie night", 4_000, "Entertainment"),
            (22, 18, "Brunch with Sam", 6_000, "Dining"),
            (23, 25, "Haircut", 4_500, "Personal care"),
            (24, 33, "Birthday drinks for Lee", 7_000, "Dining"),
            // A second plan with Sam that ran over, so the next one shows "Like last time".
            (25, 46, "Drinks with Sam", 6_000, "Dining"),
        ]
        for (k, ago, title, cents, category) in done {
            var e = ev(k, Calendar.personal, -ago, title)
            e.estimateCents = cents
            e.estimateConfirmed = true
            e.estimateSource = "user"
            e.category = category
            out.append(e)
        }
        return out
    }

    static let planCorrections: [CorrectionRow] = [
        CorrectionRow(id: "00000000-0000-4000-d000-000000000001", kind: "event_estimate", matchKey: "dinner sam", value: .init(estimateCents: 7_000)),
        CorrectionRow(id: "00000000-0000-4000-d000-000000000002", kind: "event_estimate", matchKey: "cake tasting", value: .init(estimateCents: 0, notSpending: true)),
    ]
}
