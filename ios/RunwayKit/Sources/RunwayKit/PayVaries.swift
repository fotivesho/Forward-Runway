import Foundation

/// Pay that changes from check to check ("My pay varies", pay-varies.ts): the forecast plans on the amount you choose
/// for that paycheck (usually your lowest likely one), so a short month never surprises you.
public enum PayVaries {
    public struct Lowest: Codable, Sendable, Hashable {
        public var cents: Cents
        public var count: Int
    }

    /// withPayFloors: income rules with a chosen amount are planned at it (and marked as an estimate).
    public static func withFloors(_ rules: [RecurringRule], _ floors: [String: Cents]) -> [RecurringRule] {
        rules.map { r in
            guard r.kind == .income, let f = floors[r.id], f > 0 else { return r }
            var r = r
            r.amountCents = f
            r.isEstimate = true
            return r
        }
    }

    /// lowestRecentPay: the lowest of your recent paychecks for it (money into its account in the last ~6 months,
    /// 40%–160% of its usual amount), when two or more were seen.
    public static func lowestRecent(_ transactions: [OneTimeTransaction], today: Day, rule: RecurringRule) -> Lowest? {
        let from = today.adding(days: -182)
        let lo = Double(rule.amountCents) * 0.4, hi = Double(rule.amountCents) * 1.6
        let seen = transactions.filter {
            $0.direction == .inflow && $0.accountId == rule.accountId && $0.date >= from && $0.date <= today
                && Double($0.amountCents) >= lo && Double($0.amountCents) <= hi
        }
        guard seen.count >= 2, let min = seen.map(\.amountCents).min() else { return nil }
        return Lowest(cents: min, count: seen.count)
    }
}
