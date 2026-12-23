import Foundation

// Port of src/lib/view/insights.ts (your week, where fixed money goes) and spend.ts payPeriodBuckets,
// for the Insights cards under Money.

public struct WeekdayShape: Codable, Sendable, Hashable, Identifiable {
    public struct Top: Codable, Sendable, Hashable {
        public var c: String
        public var per: Cents
    }

    /// 0 = Sunday.
    public var wd: Int
    /// The middle of your last 12 of this weekday.
    public var typical: Cents
    /// Part of it that went on needs (0–1).
    public var needShare: Double
    public var active: Int
    public var of: Int
    public var top: [Top]
    public var id: Int { wd }
}

public struct BillShare: Codable, Sendable, Hashable {
    public var name: String
    public var category: String?
    public var monthlyCents: Cents
    /// bill, savings, debt or card.
    public var kind: String
    public var note: String?
}

public struct FixedCosts: Sendable {
    public var incomeCents: Cents
    public var bills: [BillShare]
    /// Six months back, this one, and two ahead.
    public var bars: [History.Bar]
    /// Each bar's bills and savings moves, newest first.
    public var byMonth: [String: [Budget.FlowItem]]
}

public enum Insights {
    static let order = [1, 2, 3, 4, 5, 6, 0]
    static let monthNames = Noticed.monthNames

    // MARK: Needs (src/lib/view/day-shape.ts)

    static let leanNeeds: Set<String> = ["Groceries", "Transport", "Car", "Health", "Home", "Personal care", "Fitness", "Services"]
    static let needName = "grocer|supermarket|food market|transport|transit|commut|\\bgas\\b|gasoline|fuel|parking|\\btolls?\\b|\\bcar\\b|\\bauto|pharm|health|medical|doctor|dental|utilit|child ?care|daycare"
    static let needMerchant = "\\b(shell|exxon|mobil|chevron|bp|sunoco|citgo|speedway|marathon|valero|arco|76|whole foods|trader joe'?s|shoprite|stop ?& ?shop|kroger|safeway|publix|aldi|wegmans|h-?e-?b|food lion|giant food|harris teeter|sprouts|mta|nj ?transit|septa|wmata|clipper|ventra|cvs|walgreens|rite aid)\\b"

    public static func isNeedCategory(_ category: String?) -> Bool {
        let c = category ?? ""
        return leanNeeds.contains(c) || JS.test(needName, c)
    }

    public static func isNeedTxn(_ t: OneTimeTransaction) -> Bool {
        isNeedCategory(t.category) || JS.test(needMerchant, t.description)
    }

    // MARK: Your week

    /// Bills, not everyday spending: which day they land says nothing about your habits. Your own "Rent" counts too.
    static let billLike: Set<String> = ["Housing", "Rent", "Mortgage", "Utilities", "Insurance", "Subscriptions", "Debt"]
    public static func isBillLike(_ category: String?) -> Bool {
        guard let c = category, !c.isEmpty else { return false }
        return billLike.contains(c) || c.range(of: #"\b(rent|mortgage)\b"#, options: [.regularExpression, .caseInsensitive]) != nil
    }

    /// A typical day of each weekday (the median of the last 12), split into needs and extras, Monday first.
    public static func weekdayShape(_ txns: [OneTimeTransaction], today: Day) -> [WeekdayShape] {
        // Only the weeks there's history for.
        let back = today.adding(days: -84)
        let first = Patterns.historyStart(txns, today: today)
        let from = first.map { $0 > back ? $0 : back } ?? back
        let recent = txns.filter { t in
            t.date >= from && t.date < today && t.status == .posted && t.direction == .outflow && t.flexible != false
                && (t.calendarEventId ?? "").isEmpty && t.excluded != true && !Patterns.notSpendingTxn(t) && !isBillLike(t.category)
        }
        return order.map { wd in
            var dates: [Day] = []
            var d = today.adding(days: -1)
            while d >= from {
                if d.weekday == wd { dates.append(d) }
                d = d.adding(days: -1)
            }
            let on = recent.filter { $0.date.weekday == wd }
            let totals = dates.map { day in on.filter { $0.date == day }.reduce(0) { $0 + $1.amountCents } }.sorted()
            let n = totals.count
            let mid = n == 0 ? 0 : n % 2 == 1 ? totals[(n - 1) / 2] : ForecastEngine.jsRound(Double(totals[n / 2 - 1] + totals[n / 2]) / 2)
            let all = on.reduce(0) { $0 + $1.amountCents }
            let needs = on.filter(isNeedTxn).reduce(0) { $0 + $1.amountCents }
            var byCat = Ordered<Int>()
            for t in on { byCat[t.category ?? "Other"] = (byCat[t.category ?? "Other"] ?? 0) + t.amountCents }
            let top = byCat.pairs.stableSorted { $0.1 > $1.1 }.prefix(3)
                .map { WeekdayShape.Top(c: $0.0, per: ForecastEngine.jsRound(Double($0.1) / Double(max(1, dates.count)))) }
            return WeekdayShape(wd: wd, typical: mid, needShare: all != 0 ? Double(needs) / Double(all) : 0,
                                active: totals.filter { $0 > 0 }.count, of: dates.count, top: Array(top))
        }
    }

    // MARK: Where fixed money goes

    public static func fixedCosts(_ input: EngineInput) -> FixedCosts? {
        let today = input.today
        let live = input.rules.filter { $0.active != false && $0.kind != .cardPayment && $0.kind != .transfer }
        let incomeCents = live.filter { $0.kind == .income }.reduce(0) { $0 + (Patterns.monthlyEquivalent($1) ?? 0) }
        let bills = live.filter { $0.kind != .income && $0.kind != .expense }.map { r in
            BillShare(name: r.name, category: r.category, monthlyCents: Patterns.monthlyEquivalent(r) ?? 0,
                      kind: r.kind == .savingsTransfer ? "savings" : r.kind == .loanPayment ? "debt" : "bill",
                      note: input.accounts.first { $0.id == r.accountId }?.kind == .creditCard && r.toAccountId == nil ? "on card" : nil)
        }
        if bills.isEmpty { return nil }
        let next = [1, 2].map { k -> FlowBucket in
            let m = today.startOfMonth.adding(months: k)
            return FlowBucket(label: String(monthNames[m.month - 1].prefix(3)), start: m, end: m.endOfMonth, current: false)
        }
        var byMonth: [String: [Budget.FlowItem]] = [:]
        let bars = (CashFlow.monthBuckets(today) + next).map { b -> History.Bar in
            let list = Budget.flowItems(input, start: b.start, end: b.end).outs.filter { $0.kind == .bill || $0.kind == .savings }
            byMonth[b.start.iso] = list
            let total = list.reduce(0) { $0 + $1.cents }
            let done = list.filter { $0.when == .done }.reduce(0) { $0 + $1.cents }
            let kind: History.Bar.Kind = b.current ? .now : b.start > today ? .ahead : .past
            return History.Bar(key: b.start.iso, label: b.label, title: "\(monthNames[b.start.month - 1]) \(b.start.year)", cents: total, kind: kind,
                               doneCents: kind == .now ? done : nil, occurrence: nil)
        }
        return FixedCosts(incomeCents: incomeCents, bills: bills, bars: bars, byMonth: byMonth)
    }
}

extension CashFlow {
    static func rangeLabel(_ a: Day, _ b: Day) -> String {
        a.year == b.year && a.month == b.month ? "\(a.short)–\(b.dayOfMonth)" : "\(a.short)–\(b.short)"
    }

    /// Pay periods (payday to the day before the next payday), the last `count` that have started.
    public static func payPeriodBuckets(_ input: EngineInput, today: Day, count: Int = 6) -> [FlowBucket]? {
        guard let rule = Patterns.mainIncome(input) else { return nil }
        let days = Scheduler.occurrences(of: rule, overrides: input.overrides, from: today.adding(days: -40 * count), to: today.adding(days: 45)).map(\.date)
        var out: [FlowBucket] = []
        var i = 0
        while i + 1 < days.count {
            let start = days[i]
            let end = days[i + 1].adding(days: -1)
            if start > today { break }
            out.append(FlowBucket(label: rangeLabel(start, end), start: start, end: end, current: today >= start && today <= end))
            i += 1
        }
        return out.isEmpty ? nil : Array(out.suffix(count))
    }
}
