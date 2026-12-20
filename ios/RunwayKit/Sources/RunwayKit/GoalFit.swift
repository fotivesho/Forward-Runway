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

    /// A goal with a date: what it takes a month, today's pace a month, and the extra past that pace (goal-fit.ts goalPace).
    public struct Pace: Codable, Sendable, Hashable {
        public var needCents: Cents
        public var paceCents: Double
        public var extraCents: Cents
    }

    public static func pace(targetCents: Cents, targetDate: Day?, balanceCents: Cents, reachCents: Double?, today: Day) -> Pace? {
        guard let targetDate else { return nil }
        let left = max(0, targetCents - balanceCents)
        let days = Double(today.days(until: targetDate))
        let need = Cents((Double(left) / max(1, days / 30.4) / 100).rounded(.up)) * 100
        let pace = reachCents.map { days > 0 ? ($0 - Double(balanceCents)) / (days / 30.4) : 0 } ?? 0
        let onTrack = reachCents.map { $0 >= Double(targetCents) } ?? false
        let extra = left > 0 && !onTrack ? max(0, need - ForecastEngine.jsRound(max(0, pace) / 100) * 100) : 0
        return Pace(needCents: need, paceCents: pace, extraCents: extra)
    }

    /// What a purchase does to a goal that's behind: the most a month you could add to it (up to the extra it
    /// needs) before and after buying; nil unless the purchase lowers it (goal-fit.ts purchaseGoalCost).
    public static func purchaseCost(_ input: EngineInput, accountId: String?, targetDate: Day?, extraCents: Cents,
                                    amountCents: Cents, date: Day, fromAccountId: String, byDay: [Day: Cents]? = nil) -> (beforeCents: Cents, afterCents: Cents)? {
        func room(_ inp: EngineInput) -> Cents? {
            check(inp, accountId: accountId, targetDate: targetDate, extraCents: extraCents, byDay: byDay).map { $0.fits ? $0.extraCents : ($0.mostCents ?? 0) }
        }
        guard let before = room(input), before > 0 else { return nil }
        var withIt = input
        withIt.transactions.append(OneTimeTransaction(id: "goal-cost", date: date, amountCents: amountCents, direction: .outflow,
                                                      accountId: fromAccountId, description: "Purchase", status: .planned, isEstimate: true))
        let after = room(withIt) ?? 0
        return after < before ? (before, after) : nil
    }

    /// The goal (behind, with a date and an account) a purchase from checking slows most (goal-fit.ts goalSlowdown).
    public struct Slowdown: Codable, Sendable, Hashable {
        public var goalId: String
        public var name: String
        public var beforeCents: Cents
        public var afterCents: Cents
    }

    public static func slowdown(_ input: EngineInput, lines: [GoalLine], amountCents: Cents, date: Day, byDay: [Day: Cents]? = nil) -> Slowdown? {
        guard let from = ForecastEngine.primaryCashAccount(input.accounts), amountCents > 0 else { return nil }
        var best: Slowdown?
        for g in input.goals {
            guard let line = lines.first(where: { $0.id == g.id }), g.accountId != nil, g.targetDate != nil else { continue }
            let extra = pace(targetCents: g.targetCents, targetDate: g.targetDate, balanceCents: line.balance, reachCents: line.reach, today: input.today)?.extraCents ?? 0
            if extra <= 0 { continue }
            if let c = purchaseCost(input, accountId: g.accountId, targetDate: g.targetDate, extraCents: extra, amountCents: amountCents, date: date, fromAccountId: from.id, byDay: byDay),
               best == nil || c.beforeCents - c.afterCents > best!.beforeCents - best!.afterCents {
                best = Slowdown(goalId: g.id, name: g.name, beforeCents: c.beforeCents, afterCents: c.afterCents)
            }
        }
        return best
    }
}
