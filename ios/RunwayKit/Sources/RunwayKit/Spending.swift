import Foundation

// Port of the spending baseline in `src/lib/engine/spending.ts`.

public struct SpendingBaseline: Codable, Sendable, Hashable {
    /// Average flexible spending per weekday (0 = Sunday).
    public var byWeekday: [Cents]
    public var avgDailyCents: Cents
    public var daysOfHistory: Int
    /// True when there's enough history (>= 14 days) to shape daily caps.
    public var reliable: Bool
}

public enum Spending {
    public static func isFlexibleSpend(_ t: OneTimeTransaction) -> Bool {
        t.status == .posted && t.direction == .outflow && t.flexible != false
    }

    /// Historical flexible spending pattern over the last `lookbackDays` days (excluding today).
    public static func baseline(_ input: EngineInput, lookbackDays: Int = 56) -> SpendingBaseline {
        let to = input.today.adding(days: -1)
        let from = input.today.adding(days: -lookbackDays)
        let kinds = Dictionary(input.accounts.map { ($0.id, $0.kind) }, uniquingKeysWith: { first, _ in first })
        let flex = input.transactions.filter {
            isFlexibleSpend($0) && $0.date >= from && $0.date <= to && kinds[$0.accountId] != .loan
        }
        if flex.isEmpty { return SpendingBaseline(byWeekday: [0, 0, 0, 0, 0, 0, 0], avgDailyCents: 0, daysOfHistory: 0, reliable: false) }
        let first = flex.reduce(to) { $1.date < $0 ? $1.date : $0 }
        let span = first.days(until: to) + 1
        var sums = [Int](repeating: 0, count: 7)
        var counts = [Int](repeating: 0, count: 7)
        var d = first
        while d <= to {
            counts[d.weekday] += 1
            d = d.adding(days: 1)
        }
        var total = 0
        for t in flex {
            sums[t.date.weekday] += t.amountCents
            total += t.amountCents
        }
        return SpendingBaseline(
            byWeekday: sums.indices.map { counts[$0] > 0 ? ForecastEngine.jsRound(Double(sums[$0]) / Double(counts[$0])) : 0 },
            avgDailyCents: ForecastEngine.jsRound(Double(total) / Double(span)),
            daysOfHistory: span,
            reliable: span >= 14
        )
    }

    /// Flexible spending already logged for a given day (cash and card).
    public static func spentOn(_ input: EngineInput, _ date: Day) -> Cents {
        input.transactions.filter { isFlexibleSpend($0) && $0.date == date }.reduce(0) { $0 + $1.amountCents }
    }
}
