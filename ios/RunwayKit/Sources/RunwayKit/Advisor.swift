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

// MARK: - Events and daily caps (port of planDailySpending and friends)

public enum Recommendation: String, Codable, Sendable {
    case proceed, cheaper, postpone, skip
}

public struct PlannedEvent: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public var title: String
    public var date: Day
    public var estimateCents: Cents
    /// True when the estimate is confirmed by the user rather than guessed.
    public var estimateConfirmed: Bool
    /// User-chosen cap; overrides the computed cap.
    public var userCapCents: Cents?
    /// The user's decision, if they've made one.
    public var decision: Recommendation?
    public var essential: Bool?
    /// Paid with this account (card → shows up on a statement).
    public var paymentAccountId: String?
    /// Hidden as a duplicate of another event.
    public var duplicateOf: String?
    public var needsEstimate: Bool?

    public init(id: String, title: String, date: Day, estimateCents: Cents, estimateConfirmed: Bool, userCapCents: Cents? = nil, decision: Recommendation? = nil, essential: Bool? = nil, paymentAccountId: String? = nil, duplicateOf: String? = nil, needsEstimate: Bool? = nil) {
        self.id = id
        self.title = title
        self.date = date
        self.estimateCents = estimateCents
        self.estimateConfirmed = estimateConfirmed
        self.userCapCents = userCapCents
        self.decision = decision
        self.essential = essential
        self.paymentAccountId = paymentAccountId
        self.duplicateOf = duplicateOf
        self.needsEstimate = needsEstimate
    }
}

public struct EventAdvice: Codable, Sendable, Hashable {
    public var eventId: String
    public var recommendation: Recommendation
    /// Suggested spending cap for the event (0 for skip/postpone).
    public var capCents: Cents
    public var estimateCents: Cents
    public var reason: String
    public var suggestedDate: Day?
    public var impacts: [String]
    /// Follows a decision the user already made.
    public var userDecided: Bool
}

public struct DayCap: Codable, Sendable, Hashable {
    public var date: Day
    public var baseCents: Cents
    public var eventCents: Cents
    public var capCents: Cents
    public var spentCents: Cents
    public var remainingCents: Cents
    public var eventIds: [String]
    /// Why this day has more or less room than usual (from your habits).
    public var reasons: [String]?
    /// The pay period is short: this day's limit is needs only.
    public var lean: Bool?
}

public struct DailyPlan: Codable, Sendable, Hashable {
    public var allowance: Allowance
    /// Pool for the current period after holding back the unseen-plans buffer.
    public var poolCents: Cents
    public var bufferCents: Cents
    public var days: [DayCap]
    public var advice: [EventAdvice]
    public var baseline: SpendingBaseline
    public var todayCap: DayCap
    public var notes: [String]
}

public struct PlanOptions: Codable, Sendable, Hashable {
    /// Calendar coverage is incomplete (missing, failed or stale calendars).
    public var calendarIncomplete: Bool
    /// How busy each day usually is (1 = average), keyed by ISO date; everyday money follows it.
    public var dayWeights: [String: Double]?
    public var dayReasons: [String: [String]]?

    public init(calendarIncomplete: Bool, dayWeights: [String: Double]? = nil, dayReasons: [String: [String]]? = nil) {
        self.calendarIncomplete = calendarIncomplete
        self.dayWeights = dayWeights
        self.dayReasons = dayReasons
    }
}

extension Advisor {
    /// Turn the allowance into realistic daily caps, reserving money for planned events and spreading the
    /// rest by the user's usual rhythm.
    public static func planDailySpending(_ input: EngineInput, forecast: Forecast, events: [PlannedEvent], options: PlanOptions) -> DailyPlan {
        let allowance = computeAllowance(forecast)
        let baseline = Spending.baseline(input)
        var notes: [String] = []
        let active = events
            .filter { $0.duplicateOf == nil && $0.date >= forecast.startDate && $0.date <= forecast.endDate }
            .stableSorted { a, b in
                a.date != b.date ? a.date < b.date : a.id.utf16.lexicographicallyPrecedes(b.id.utf16)
            }

        var advice: [EventAdvice] = []
        func periodIndex(_ date: Day) -> Int {
            allowance.periods.firstIndex { date >= $0.start && date <= $0.end } ?? -1
        }
        // Event money left per period.
        let pct = options.calendarIncomplete ? min(50, max(0, input.settings.unseenPlansBufferPct)) : 0
        let periodPools = allowance.periods.map { $0.budgetCents - ForecastEngine.jsRound(Double($0.budgetCents * pct) / 100) }
        let bufferCents = allowance.current.budgetCents - periodPools[0]
        if pct > 0 && bufferCents > 0 {
            notes.append("\(Money.format(bufferCents)) is kept aside this pay period, just in case. Some of your calendars aren't connected or didn't sync, so there may be plans we can't see yet.")
        }
        // Keep at least half of normal daily spending for non-event days.
        let essentialPerDay = baseline.reliable ? ForecastEngine.jsRound(Double(baseline.avgDailyCents) * 0.5) : 0
        var eventRoom = allowance.periods.enumerated().map { i, p in max(0, periodPools[i] - essentialPerDay * p.days) }

        // Pass 1: user-decided and essential events claim money first.
        let ordered = active.filter { $0.decision != nil || $0.essential == true }
            + active.filter { $0.decision == nil && $0.essential != true }
        for e in ordered {
            let pi = periodIndex(e.date)
            let want = e.userCapCents ?? e.estimateCents
            let impacts = eventImpacts(input, forecast: forecast, event: e, cents: want)
            if pi < 0 { continue }

            if let decision = e.decision {
                let cap = decision == .skip || decision == .postpone ? 0 : want
                eventRoom[pi] -= cap
                advice.append(EventAdvice(eventId: e.id, recommendation: decision, capCents: cap, estimateCents: e.estimateCents, reason: decidedReason(decision, cap: cap), impacts: impacts, userDecided: true))
                continue
            }
            if e.needsEstimate == true && want == 0 {
                advice.append(EventAdvice(eventId: e.id, recommendation: .proceed, capCents: 0, estimateCents: 0, reason: "No cost estimate yet. Add one so it can be planned for.", impacts: impacts, userDecided: false))
                continue
            }
            if want == 0 {
                advice.append(EventAdvice(eventId: e.id, recommendation: .proceed, capCents: 0, estimateCents: 0, reason: "No spending expected.", impacts: impacts, userDecided: false))
                continue
            }

            let room = eventRoom[pi]
            if allowance.status == .shortfall && e.essential != true {
                let later = laterPeriodWithRoom(allowance, room: eventRoom, from: pi, want: want)
                advice.append(EventAdvice(
                    eventId: e.id,
                    recommendation: later != nil ? .postpone : .skip,
                    capCents: 0,
                    estimateCents: e.estimateCents,
                    reason: later.map { "Cash is projected to fall below your floor; after \(allowance.periods[$0].start.short) there's room for it." }
                        ?? "Cash is projected to fall below your floor. Skipping keeps bills and card payments covered.",
                    suggestedDate: later.map { allowance.periods[$0].start },
                    impacts: impacts,
                    userDecided: false
                ))
                continue
            }
            if want <= room {
                let cap = min(Money.friendlyRoundUp(want), room)
                eventRoom[pi] = room - cap
                advice.append(EventAdvice(eventId: e.id, recommendation: .proceed, capCents: cap, estimateCents: e.estimateCents, reason: "Fits this pay period. Keep it under \(Money.format(cap)).", impacts: impacts, userDecided: false))
            } else if room >= ForecastEngine.jsRound(Double(want) * 0.6) || e.essential == true {
                let cap = max(0, Money.friendlyRoundDown(room))
                eventRoom[pi] = room - cap
                advice.append(EventAdvice(
                    eventId: e.id, recommendation: .cheaper, capCents: cap, estimateCents: e.estimateCents,
                    reason: cap > 0
                        ? "Only \(Money.format(cap)) fits this period (estimate \(Money.format(want))). A cheaper version keeps you on track."
                        : "Nothing is left for it this period (estimate \(Money.format(want))).",
                    impacts: impacts, userDecided: false
                ))
            } else if let later = laterPeriodWithRoom(allowance, room: eventRoom, from: pi, want: want) {
                eventRoom[later] -= want
                advice.append(EventAdvice(
                    eventId: e.id, recommendation: .postpone, capCents: 0, estimateCents: e.estimateCents,
                    reason: "Doesn't fit before payday (only \(Money.format(max(0, room))) free). It fits on or after \(allowance.periods[later].start.short).",
                    suggestedDate: allowance.periods[later].start, impacts: impacts, userDecided: false
                ))
            } else {
                advice.append(EventAdvice(
                    eventId: e.id, recommendation: .skip, capCents: 0, estimateCents: e.estimateCents,
                    reason: "At \(Money.format(want)) it doesn't fit in any pay period in this forecast without cutting into bills, card payments or savings.",
                    impacts: impacts, userDecided: false
                ))
            }
        }

        // Daily caps for the current period.
        let cur = allowance.current
        let curDates = Day.range(cur.start, through: cur.end)
        var eventCapsByDate: [Day: (cents: Cents, ids: [String])] = [:]
        for a in advice {
            guard let ev = active.first(where: { $0.id == a.eventId }), ev.date <= cur.end else { continue }
            var entry = eventCapsByDate[ev.date] ?? (0, [])
            entry.cents += a.capCents
            entry.ids.append(ev.id)
            eventCapsByDate[ev.date] = entry
        }
        let eventTotal = eventCapsByDate.values.reduce(0) { $0 + $1.cents }
        let leftover = max(0, periodPools[0] - eventTotal)
        // Everyday money follows your usual rhythm, or is even without enough history. Plan days get their plan's cap on top.
        let base = Money.allocate(leftover, weights: curDates.map { max(0.1, options.dayWeights?[$0.iso] ?? 1) })

        let dayCaps: [DayCap] = curDates.enumerated().map { i, date in
            let ev = eventCapsByDate[date]
            let cap = base[i] + (ev?.cents ?? 0)
            let spent = date == input.today ? Spending.spentOn(input, date) : 0
            return DayCap(date: date, baseCents: base[i], eventCents: ev?.cents ?? 0, capCents: cap, spentCents: spent, remainingCents: cap, eventIds: ev?.ids ?? [], reasons: options.dayReasons?[date.iso])
        }
        // Spending logged today is already out of the balance (and the pool), so today's cap is what's still
        // available today — no double subtraction.
        if let first = dayCaps.first, first.spentCents > 0 {
            notes.append("You've already spent \(Money.format(first.spentCents)) today. The number shown is what's left for the rest of today.")
        }
        if allowance.status == .shortfall {
            notes.insert(allowance.explanation[0], at: 0)
        }

        let todayCap = dayCaps.first ?? DayCap(date: input.today, baseCents: 0, eventCents: 0, capCents: 0, spentCents: 0, remainingCents: 0, eventIds: [])
        return DailyPlan(allowance: allowance, poolCents: periodPools[0], bufferCents: max(0, bufferCents), days: dayCaps, advice: advice, baseline: baseline, todayCap: todayCap, notes: notes)
    }

    static func laterPeriodWithRoom(_ allowance: Allowance, room: [Int], from: Int, want: Cents) -> Int? {
        var i = from + 1
        while i < allowance.periods.count {
            if room[i] >= want { return i }
            i += 1
        }
        return nil
    }

    static func decidedReason(_ d: Recommendation, cap: Cents) -> String {
        switch d {
        case .proceed: return "You chose to go ahead\(cap != 0 ? " with a \(Money.format(cap)) cap" : "")."
        case .cheaper: return "You chose a cheaper version\(cap != 0 ? " capped at \(Money.format(cap))" : "")."
        case .postpone: return "You chose to postpone this."
        case .skip: return "You chose to skip this."
        }
    }

    /// Plain-language effects of spending `cents` on an event.
    public static func eventImpacts(_ input: EngineInput, forecast: Forecast, event e: PlannedEvent, cents: Cents) -> [String] {
        if cents <= 0 { return [] }
        var out: [String] = []
        let acct = e.paymentAccountId.flatMap { id in input.accounts.first { $0.id == id } }
        var cashDate = e.date
        if let acct, acct.kind == .creditCard {
            let card = forecast.cards.first { $0.accountId == acct.id }
            if let stmt = card?.statements.first(where: { $0.closingDate >= e.date }) {
                cashDate = stmt.dueDate
                out.append("On \(acct.name): lands on the statement closing \(stmt.closingDate.short), paid from checking \(stmt.dueDate.short). Cash isn't touched until then.")
            } else {
                out.append("On \(acct.name): paid from checking on a statement after this forecast window.")
                cashDate = forecast.endDate > e.date ? forecast.endDate.adding(days: 1) : e.date
            }
        }
        let after = forecast.days.filter { $0.date >= cashDate }
        if let firstAfter = after.first {
            let low = after.dropFirst().reduce(firstAfter) { $1.closingCents < $0.closingCents ? $1 : $0 }
            let before = forecast.days.filter { $0.date < cashDate }
            let lowBefore = before.map(\.closingCents).min() ?? Int.max
            let newLow = min(lowBefore, low.closingCents - cents)
            out.append("Lowest projected cash goes from \(Money.format(forecast.lowest.cents)) to \(Money.format(newLow))\(newLow < forecast.floorCents ? " — below your floor" : "").")
        }
        let debts = input.accounts.filter { $0.kind == .loan && ($0.balanceCents ?? 0) > 0 && ($0.aprBps ?? 0) > 0 }
        if let worst = debts.stableSorted(by: { ($0.aprBps ?? 0) > ($1.aprBps ?? 0) }).first {
            let apr = worst.aprBps ?? 0
            let saved = ForecastEngine.jsRound(Double(cents * apr) / 10_000)
            out.append("Put toward \(worst.name) (\(String(format: "%.2f", Double(apr) / 100))% APR) instead, it would save about \(Money.format(saved)) in interest over a year.")
        }
        if let wedding = input.goals.first(where: { $0.kind == .wedding }), let monthly = wedding.monthlyContributionCents, monthly > 0 {
            let daysOfSaving = ForecastEngine.jsRound(Double(cents * 30) / Double(monthly))
            out.append("That's about \(daysOfSaving) day\(daysOfSaving == 1 ? "" : "s") of \(wedding.name) contributions.")
        }
        return out
    }

    public static func periodProgress(_ plan: DailyPlan, today: Day) -> (dayOf: Int, daysLeft: Int) {
        let p = plan.allowance.current
        return (p.start.days(until: today) + 1, today.days(until: p.end) + 1)
    }
}
