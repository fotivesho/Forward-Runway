import Foundation

// A line-for-line port of the website's src/lib/view/activity.ts:
// this month's spending by day, against a usual day.
// Checked against fixtures written by the web (ios-golden.test.ts → activity.json).

public struct ActivityMonth: Codable, Sendable, Hashable {
    /// One category's share of a usual month, against this month so far.
    public struct UsualPart: Codable, Sendable, Hashable {
        public var category: String
        public var usualCents: Cents
        public var nowCents: Cents
    }
    /// One of the biggest purchases in the usual-month history.
    public struct BigOne: Codable, Sendable, Hashable {
        public var id: String
        public var date: Day
        public var description: String
        public var category: String
        public var amountCents: Cents
    }

    /// Spent from the 1st through today.
    public var spentCents: Cents
    /// Purchases counted.
    public var count: Int
    /// Spending on each day of the month so far (index 0 = the 1st).
    public var days: [Cents]
    /// An average day over the 3 months before this one, leaving out confirmed one-offs (0 when there's no history).
    public var usualDayCents: Cents
    /// Usual-by-now minus spent: positive means under usual. 0 without history.
    public var vsUsualCents: Cents
    /// What a usual month is made of, by category (biggest first), with this month so far beside it.
    public var usual: [UsualPart]
    /// The 3 biggest purchases behind the usual month.
    public var bigOnes: [BigOne]

    /// activity.ts activityMonth.
    public static func of(_ txns: [OneTimeTransaction], today: Day) -> ActivityMonth {
        let monthStart = today.startOfMonth
        let dayCount = today.dayOfMonth
        let monthDays = Day.daysInMonth(year: today.year, month: today.month)
        var days = [Cents](repeating: 0, count: dayCount)
        var spent: Cents = 0
        var count = 0
        let histFrom = monthStart.adding(months: -3)
        let histTo = monthStart.adding(days: -1)
        var hist: Cents = 0
        var seen = false
        var histBy: [String: Cents] = [:]
        var nowBy: [String: Cents] = [:]
        var histTxns: [OneTimeTransaction] = []
        func nameOf(_ t: OneTimeTransaction) -> String { (t.category?.isEmpty ?? true) ? "Other" : t.category! }
        for t in txns {
            guard t.direction == .outflow, t.status == .posted, !Patterns.notSpendingTxn(t) else { continue }
            if t.date >= monthStart && t.date <= today {
                days[t.date.dayOfMonth - 1] += t.amountCents
                spent += t.amountCents
                count += 1
                nowBy[nameOf(t), default: 0] += t.amountCents
            } else if t.date >= histFrom && t.date <= histTo && t.oneOff == nil {
                hist += t.amountCents
                seen = true
                histBy[nameOf(t), default: 0] += t.amountCents
                histTxns.append(t)
            }
        }
        let span = histFrom.days(until: histTo) + 1
        let usual: Cents = seen ? Cents((Double(hist) / Double(span)).rounded()) : 0
        let names = Set(histBy.keys).union(nowBy.keys)
        let parts = names.map { c in
            UsualPart(category: c, usualCents: Cents((Double((histBy[c] ?? 0) * Cents(monthDays)) / Double(span)).rounded()), nowCents: nowBy[c] ?? 0)
        }.sorted { a, b in
            if a.usualCents != b.usualCents { return a.usualCents > b.usualCents }
            if a.nowCents != b.nowCents { return a.nowCents > b.nowCents }
            return a.category < b.category
        }
        let big = histTxns.sorted { a, b in
            if a.amountCents != b.amountCents { return a.amountCents > b.amountCents }
            if a.date != b.date { return a.date > b.date }
            return a.id < b.id
        }.prefix(3).map { BigOne(id: $0.id, date: $0.date, description: $0.description, category: nameOf($0), amountCents: $0.amountCents) }
        return ActivityMonth(spentCents: spent, count: count, days: days, usualDayCents: usual,
                             vsUsualCents: seen ? usual * Cents(dayCount) - spent : 0, usual: parts, bigOnes: Array(big))
    }
}
