import Foundation

// A line-for-line port of the safe-to-spend allowance in `src/lib/engine/advisor.ts` (computeAllowance),
// tested against the web's results on the same inputs (Fixtures/allowance.json).

public struct PayPeriod: Codable, Sendable, Hashable {
    public var start: Day
    public var end: Day
    public var days: Int
    /// Income starts this period (false for the current, already-started period).
    public var startsWithIncome: Bool
    public var dailyRateCents: Cents
    public var budgetCents: Cents
}

public enum AllowanceStatus: String, Codable, Sendable {
    case ok, tight, shortfall
}

public struct Allowance: Codable, Sendable, Hashable {
    public var status: AllowanceStatus
    /// Most you could spend today without any future day dropping below your floor.
    public var safeToSpendCents: Cents
    /// How far below the floor the forecast goes before any flexible spending (0 if none).
    public var shortfallCents: Cents
    public var shortfallDate: Day?
    /// Even daily rate you could sustain every day of the horizon.
    public var sustainableDailyCents: Cents
    public var periods: [PayPeriod]
    public var current: PayPeriod
    public var explanation: [String]
}

public enum Advisor {
    /// JavaScript's Math.floor(a / b) for integers (rounds toward −∞, unlike Swift's `/`).
    static func floorDiv(_ a: Int, _ b: Int) -> Int {
        let q = a / b
        return (a % b != 0 && (a < 0) != (b < 0)) ? q - 1 : q
    }

    /// Split flexible money across pay periods.
    ///
    /// slack(d) = closing(d) − floor. The sustainable rate a* is the largest daily amount that, spent every
    /// day from today, keeps every day ≥ floor: a* = min_d slack(d) / (days elapsed through d). Each pay
    /// period then gets the largest rate that still leaves a* per day for every later day, so near-term
    /// money never borrows from a later bill.
    public static func computeAllowance(_ forecast: Forecast) -> Allowance {
        let floor = forecast.floorCents
        let days = forecast.days
        let slack = days.map { $0.closingCents - floor }
        let minSlack = slack.min() ?? 0
        let minIdx = slack.firstIndex(of: minSlack) ?? 0
        var explanation: [String] = []

        func paysIncome(_ d: ForecastDay) -> Bool {
            d.items.contains { $0.kind == .income && $0.cashEffectCents > 0 }
        }

        // Pay periods: split at each cash income date after today.
        var incomeIdx: [Int] = []
        for (i, d) in days.enumerated() where i > 0 && paysIncome(d) { incomeIdx.append(i) }
        var bounds: [(Int, Int, Bool)] = []
        if incomeIdx.isEmpty {
            var s = 0
            while s < days.count {
                bounds.append((s, min(days.count - 1, s + 13), false))
                s += 14
            }
        } else {
            var s = 0
            for i in incomeIdx {
                if i > s { bounds.append((s, i - 1, s > 0)) }
                s = i
            }
            bounds.append((s, days.count - 1, true))
            bounds = bounds.filter { $0.1 >= $0.0 }
        }

        if minSlack < 0 {
            let periods = bounds.map { a, b, inc in
                PayPeriod(start: days[a].date, end: days[b].date, days: b - a + 1, startsWithIncome: inc, dailyRateCents: 0, budgetCents: 0)
            }
            // Name the biggest payments that cause it, so the shortfall isn't a mystery.
            let outs = Array(
                days.prefix(minIdx + 1)
                    .flatMap { $0.items.filter { $0.cashEffectCents < 0 } }
                    .stableSorted { $0.cashEffectCents < $1.cashEffectCents }
                    .prefix(2)
            )
            let nextIncome = days.dropFirst(minIdx + 1).first(where: paysIncome)
            let cause = outs.isEmpty
                ? ""
                : " Mainly " + outs.map { "\($0.label) (\(Money.format(-$0.cashEffectCents)) on \($0.date.short))" }.joined(separator: " and ")
                    + (nextIncome.map { ", before your next income on \($0.date.short)" } ?? "") + "."
            explanation.append("Even if you spend nothing extra, your account is on track to drop \(Money.format(-minSlack)) below your \(Money.format(floor)) cushion on \(days[minIdx].date.short).\(cause)")
            explanation.append("So everyday spending is set to $0 for now, to protect your bills. To fix it: move money from savings, pay less on a card this month, push back a bill, or add income. What if shows the options.")
            return Allowance(
                status: .shortfall, safeToSpendCents: 0, shortfallCents: -minSlack, shortfallDate: days[minIdx].date,
                sustainableDailyCents: 0, periods: periods, current: periods[0], explanation: explanation
            )
        }

        var aStar = Int.max
        for (k, s) in slack.enumerated() { aStar = min(aStar, floorDiv(s, k + 1)) }

        var spentBefore = [Int](repeating: 0, count: days.count) // cumulative allocations from earlier periods through day k
        var periods: [PayPeriod] = []
        for (a, b, inc) in bounds {
            let n = b - a + 1
            var rate = Int.max
            for k in a..<days.count {
                let elapsedInPeriod = min(k - a + 1, n)
                let after = max(0, k - b) // later days reserved at a*
                let room = slack[k] - spentBefore[k] - aStar * after
                rate = min(rate, floorDiv(room, elapsedInPeriod))
            }
            rate = max(aStar, max(0, rate))
            for k in a..<days.count { spentBefore[k] += rate * min(k - a + 1, n) }
            periods.append(PayPeriod(start: days[a].date, end: days[b].date, days: n, startsWithIncome: inc, dailyRateCents: rate, budgetCents: rate * n))
        }

        let current = periods[0]
        let status: AllowanceStatus = current.dailyRateCents < 1_500 || Double(minSlack) < Double(floor) * 0.25 ? .tight : .ok
        explanation.append("Lowest projected cash is \(Money.format(days[minIdx].closingCents)) on \(days[minIdx].date.short), \(Money.format(minSlack)) above your floor.")
        explanation.append("This pay period (\(current.start.short)–\(current.end.short)) can absorb \(Money.format(current.budgetCents)) of flexible spending while every bill, card payment and savings transfer still clears.")
        return Allowance(
            status: status, safeToSpendCents: minSlack, shortfallCents: 0, shortfallDate: nil,
            sustainableDailyCents: aStar, periods: periods, current: current, explanation: explanation
        )
    }
}
