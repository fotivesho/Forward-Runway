import Foundation

// A line-for-line port of the website's src/lib/view/activity.ts:
// this month's spending by day, against a usual day.
// Checked against fixtures written by the web (ios-golden.test.ts → activity.json).

public struct ActivityMonth: Codable, Sendable, Hashable {
    /// Spent from the 1st through today.
    public var spentCents: Cents
    /// Purchases counted.
    public var count: Int
    /// Spending on each day of the month so far (index 0 = the 1st).
    public var days: [Cents]
    /// An average day over the 3 months before this one (0 when there's no history).
    public var usualDayCents: Cents
    /// Usual-by-now minus spent: positive means under usual. 0 without history.
    public var vsUsualCents: Cents

    /// activity.ts activityMonth.
    public static func of(_ txns: [OneTimeTransaction], today: Day) -> ActivityMonth {
        let monthStart = today.startOfMonth
        let dayCount = today.dayOfMonth
        var days = [Cents](repeating: 0, count: dayCount)
        var spent: Cents = 0
        var count = 0
        let histFrom = monthStart.adding(months: -3)
        let histTo = monthStart.adding(days: -1)
        var hist: Cents = 0
        var seen = false
        for t in txns {
            guard t.direction == .outflow, t.status == .posted, !Patterns.notSpendingTxn(t) else { continue }
            if t.date >= monthStart && t.date <= today {
                days[t.date.dayOfMonth - 1] += t.amountCents
                spent += t.amountCents
                count += 1
            } else if t.date >= histFrom && t.date <= histTo {
                hist += t.amountCents
                seen = true
            }
        }
        let span = histFrom.days(until: histTo) + 1
        let usual: Cents = seen ? Cents((Double(hist) / Double(span)).rounded()) : 0
        return ActivityMonth(spentCents: spent, count: count, days: days, usualDayCents: usual,
                             vsUsualCents: seen ? usual * Cents(dayCount) - spent : 0)
    }
}
