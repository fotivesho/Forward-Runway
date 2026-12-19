import Foundation

/// "Can we afford to save $X more a month?" for a goal (goal-fit.ts): the extra goes from checking into the goal's
/// account once a month (from tomorrow until the goal's date), and the answer is your usual line with it in: its
/// lowest point, and whether that stays at or above your minimum. Also the everyday money it takes, about per day.
public struct GoalFit: Codable, Sendable, Hashable {
    public var extraCents: Cents
    public var low: LowPoint
    public var fits: Bool
    /// Your minimum, which it's measured against.
    public var floorCents: Cents
    /// About how much less a day to spend, to save the extra.
    public var perDayCents: Cents
    /// When it doesn't fit: the most a month that does (to $10), 0 when nothing does.
    public var mostCents: Cents?

    public static func check(_ input: EngineInput, accountId: String?, targetDate: Day?, extraCents: Cents, byDay: [Day: Cents]? = nil) -> GoalFit? {
        guard let from = ForecastEngine.primaryCashAccount(input.accounts), let accountId, extraCents > 0 else { return nil }
        let start = input.today.adding(days: 1)
        func lowWith(_ cents: Cents) -> LowPoint {
            let rule = RecurringRule(
                id: "goal-fit", name: "Extra to goal", kind: .savingsTransfer, amountCents: cents,
                accountId: from.id, toAccountId: accountId, category: "Savings",
                schedule: Schedule(frequency: .monthly, startDate: start, endDate: targetDate, dayOfMonth: start.dayOfMonth)
            )
            var withIt = input
            withIt.rules.append(rule)
            return Afford.usualLow(withIt, ForecastEngine.build(withIt, horizonDays: 90), byDay)
        }
        let floor = input.settings.cashFloorCents
        let low = lowWith(extraCents)
        let fits = low.cents >= floor
        var out = GoalFit(extraCents: extraCents, low: low, fits: fits, floorCents: floor, perDayCents: Cents((Double(extraCents) / 30.4).rounded(.up)))
        if !fits {
            // The most that fits, to $10: a few tries between nothing and the full amount.
            var lo = 0
            var hi = extraCents / 1_000
            while lo < hi {
                let mid = (lo + hi + 1) / 2
                if lowWith(mid * 1_000).cents >= floor { lo = mid } else { hi = mid - 1 }
            }
            out.mostCents = lo * 1_000
        }
        return out
    }
}
