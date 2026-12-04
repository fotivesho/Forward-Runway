import Foundation

// Port of `src/lib/engine/purchase.ts`: can a purchase be covered, and if not, how much savings is needed,
// from where (protected goals only when asked), and how long to rebuild it.

public struct PurchaseRequest: Codable, Sendable, Hashable {
    public var label: String
    public var amountCents: Cents
    public var date: Day
    /// Cash account or credit card used to pay. Defaults to the primary cash account.
    public var paymentAccountId: String?
    /// Allow drawing from protected goals (e.g. the wedding fund). Default false.
    public var allowProtected: Bool?

    public init(label: String, amountCents: Cents, date: Day, paymentAccountId: String? = nil, allowProtected: Bool? = nil) {
        self.label = label
        self.amountCents = amountCents
        self.date = date
        self.paymentAccountId = paymentAccountId
        self.allowProtected = allowProtected
    }
}

public struct FundingSource: Codable, Sendable, Hashable {
    public var accountId: String
    public var name: String
    public var availableCents: Cents
    public var `protected`: Bool
    public var goalName: String?
    public var useCents: Cents
}

public struct RebuildOption: Codable, Sendable, Hashable {
    public var months: Int
    public var monthlyCents: Cents
    public var dailyImpactCents: Cents
    /// Rebuild completes by this date (monthly transfers on the 1st).
    public var doneBy: Day
    public var feasible: Bool
}

public struct PurchasePlan: Codable, Sendable, Hashable {
    public enum Verdict: String, Codable, Sendable {
        case fits
        case fitsWithSavings = "fits_with_savings"
        case needsProtectedSavings = "needs_protected_savings"
        case notCovered = "not_covered"
    }

    public struct Snapshot: Codable, Sendable, Hashable {
        public var lowestCents: Cents
        public var lowestDate: Day
        public var dailyAllowanceCents: Cents
    }

    public var verdict: Verdict
    public var summary: String
    public var baseline: Snapshot
    public var withPurchase: Snapshot
    public var shortfallCents: Cents
    /// Savings to move into checking, and when (on or before the first day it's needed).
    public var transferDate: Day?
    public var sources: [FundingSource]
    public var protectedAvailableCents: Cents
    public var rebuild: [RebuildOption]
    public var cardNote: String?
    /// When the money actually leaves cash: the purchase day for cash, the statement's due date on a card
    /// (nil if that's after the forecast window).
    public var cashLeavesOn: Day?
    /// On a card: the statement it lands on, and the interest if it isn't paid in full.
    public var cardStatement: CardStatementInfo?
    public var steps: [String]

    public struct CardStatementInfo: Codable, Sendable, Hashable {
        public var closingDate: Day
        public var dueDate: Day
        public var balanceCents: Cents
        public var monthlyInterestCents: Cents?
    }
}

public enum Purchase {
    /// Item representing a hypothetical purchase, for forecasting.
    public static func item(_ input: EngineInput, _ req: PurchaseRequest) -> ForecastItem {
        let payFrom = req.paymentAccountId ?? ForecastEngine.primaryCashAccount(input.accounts)?.id ?? ""
        let acct = input.accounts.first { $0.id == payFrom }
        let isCash = acct.map { $0.isSpendable && $0.kind != .creditCard && $0.kind != .loan } ?? false
        return ForecastItem(
            id: "scenario:purchase:\(req.date.iso)", date: req.date, label: req.label.isEmpty ? "Planned purchase" : req.label,
            kind: acct?.kind == .creditCard ? .cardPurchase : .expense, source: .scenario, sourceId: "purchase",
            postings: [Posting(accountId: payFrom, deltaCents: -req.amountCents)],
            cashEffectCents: isCash ? -req.amountCents : 0, isEstimate: true
        )
    }

    public static func plan(_ input: EngineInput, _ req: PurchaseRequest, horizonDays: Int = 90) -> PurchasePlan {
        let base = ForecastEngine.build(input, horizonDays: horizonDays)
        let baseAllowance = Advisor.computeAllowance(base)
        let withP = ForecastEngine.build(input, horizonDays: horizonDays, extraItems: [item(input, req)])
        let withAllowance = Advisor.computeAllowance(withP)
        let floor = input.settings.cashFloorCents
        let shortfall = max(0, floor - withP.lowest.cents)
        let baseShort = max(0, floor - base.lowest.cents)
        let caused = max(0, shortfall - baseShort) // only the part this purchase causes
        let need = shortfall // to keep every day at/above the floor

        var steps: [String] = []
        let payId = req.paymentAccountId ?? ForecastEngine.primaryCashAccount(input.accounts)?.id
        let payAcct = input.accounts.first { $0.id == payId }
        var cardNote: String?
        var cardStatement: PurchasePlan.CardStatementInfo?
        var cashLeavesOn: Day? = req.date
        if let payAcct, payAcct.kind == .creditCard {
            let card = withP.cards.first { $0.accountId == payAcct.id }
            if let stmt = card?.statements.first(where: { $0.closingDate >= req.date }) {
                cardNote = "On \(payAcct.name) it lands on the statement closing \(stmt.closingDate.short) and is paid in full from cash on \(stmt.dueDate.short) (projected statement \(Money.format(stmt.balanceCents)))."
            } else {
                cardNote = "On \(payAcct.name) it's paid on a statement after this forecast window — extend the horizon to see it."
            }
            let stmt = card?.statements.first(where: { $0.closingDate >= req.date })
            cashLeavesOn = stmt?.dueDate
            if let stmt { cardStatement = .init(closingDate: stmt.closingDate, dueDate: stmt.dueDate, balanceCents: stmt.balanceCents) }
            if let apr = payAcct.aprBps, apr != 0 {
                let monthly = ForecastEngine.jsRound(Double(req.amountCents * apr) / 10_000 / 12)
                if cardStatement != nil { cardStatement!.monthlyInterestCents = monthly }
                cardNote! += " If it isn't paid in full, interest is about \(Money.format(monthly)) a month at \(String(format: "%.2f", Double(apr) / 100))% APR."
            }
        }

        // Funding sources: unprotected savings first, protected goals only on request.
        var protectedAccounts: [(id: String, name: String)] = [] // insertion-ordered, like a JS Map
        for g in input.goals {
            guard let accountId = g.accountId, g.protected ?? (g.kind == .wedding) else { continue }
            if let i = protectedAccounts.firstIndex(where: { $0.id == accountId }) { protectedAccounts[i].name = g.name }
            else { protectedAccounts.append((accountId, g.name)) }
        }
        func protectedName(_ id: String) -> String? { protectedAccounts.first { $0.id == id }?.name }

        let savings = input.accounts.filter {
            $0.archived != true && $0.kind == .savings && !$0.isSpendable && (base.openingByAccount[$0.id] ?? 0) > 0
        }
        var sources: [FundingSource] = savings.map { a in
            // What's in it now, minus planned withdrawals within the horizon (never plan to overdraw savings).
            let opening = base.openingByAccount[a.id] ?? 0
            let lowestRunning = runningValues(base, accountId: a.id).min() ?? opening
            return FundingSource(
                accountId: a.id, name: a.name, availableCents: max(0, min(opening, lowestRunning)),
                protected: protectedName(a.id) != nil, goalName: protectedName(a.id), useCents: 0
            )
        }
        .stableSorted { a, b in
            a.protected != b.protected ? !a.protected : a.availableCents > b.availableCents
        }

        var remaining = need
        for i in sources.indices {
            if remaining <= 0 { break }
            if sources[i].protected && req.allowProtected != true { continue }
            sources[i].useCents = min(sources[i].availableCents, remaining)
            remaining -= sources[i].useCents
        }
        let protectedAvailable = sources.filter(\.protected).reduce(0) { $0 + $1.availableCents }
        let unprotectedAvailable = sources.filter { !$0.protected }.reduce(0) { $0 + $1.availableCents }
        let moved = sources.reduce(0) { $0 + $1.useCents }

        let firstShort = withP.days.first { $0.closingCents < floor }?.date
        let transferDate: Day? = need > 0 ? (firstShort.map { $0 < req.date ? $0 : req.date } ?? req.date) : nil

        // Rebuild options: refill what was moved over 3, 6 or 12 months.
        let sustainable = withAllowance.sustainableDailyCents
        let rebuild: [RebuildOption] = moved > 0
            ? [3, 6, 12].map { months in
                let monthly = (moved + months - 1) / months
                let daily = Int((Double(monthly) / 30.4).rounded(.up))
                return RebuildOption(
                    months: months, monthlyCents: monthly, dailyImpactCents: daily,
                    doneBy: addMonthsFirst(req.date, months),
                    feasible: daily <= max(baseAllowance.sustainableDailyCents, sustainable)
                )
            }
            : []

        let verdict: PurchasePlan.Verdict
        let summary: String
        let withName = payAcct.map { " with \($0.name)" } ?? ""
        if need == 0 {
            verdict = .fits
            summary = "Covered by cash flow. Your daily allowance goes from \(Money.format(baseAllowance.current.dailyRateCents)) to \(Money.format(withAllowance.current.dailyRateCents)) this pay period."
            steps.append("Buy on \(req.date.short)\(withName).")
        } else if remaining <= 0 && !sources.contains(where: { $0.protected && $0.useCents > 0 }) {
            verdict = .fitsWithSavings
            summary = "Cash would dip \(Money.format(need)) below your floor\(caused < need ? " (\(Money.format(need - caused)) of that gap exists even without this purchase)" : ""). Move \(Money.format(moved)) from savings to cover it."
        } else if remaining <= 0 {
            verdict = .needsProtectedSavings
            summary = "Covering it needs \(Money.format(need)), including money from protected savings."
        } else {
            verdict = .notCovered
            let allowProtected = req.allowProtected == true
            summary = unprotectedAvailable + (allowProtected ? 0 : protectedAvailable) >= need && !allowProtected
                ? "Unprotected savings cover \(Money.format(moved)) of the \(Money.format(need)) needed. The rest would have to come from protected savings (\(protectedAccounts.map(\.name).joined(separator: ", ")))."
                : "Even with savings, \(Money.format(remaining)) of the \(Money.format(need)) needed isn't covered. Consider a smaller purchase, a later date, or paying over time."
        }
        if need > 0 {
            for s in sources where s.useCents > 0 {
                steps.append("Move \(Money.format(s.useCents)) from \(s.name) to checking by \(transferDate!.short).")
            }
            steps.append("Buy on \(req.date.short)\(withName).")
            if let pick = rebuild.first(where: \.feasible) {
                steps.append("Rebuild with \(Money.format(pick.monthlyCents))/month for \(pick.months) months (about \(Money.format(pick.dailyImpactCents)) less per day of flexible spending), done by \(pick.doneBy.short).")
            } else if !rebuild.isEmpty {
                steps.append("Even a 12-month rebuild is larger than your current daily allowance; consider spreading the purchase out.")
            }
        }
        if let cardNote { steps.append(cardNote) }

        return PurchasePlan(
            verdict: verdict, summary: summary,
            baseline: .init(lowestCents: base.lowest.cents, lowestDate: base.lowest.date, dailyAllowanceCents: baseAllowance.current.dailyRateCents),
            withPurchase: .init(lowestCents: withP.lowest.cents, lowestDate: withP.lowest.date, dailyAllowanceCents: withAllowance.current.dailyRateCents),
            shortfallCents: need, transferDate: transferDate, sources: sources, protectedAvailableCents: protectedAvailable,
            rebuild: rebuild, cardNote: cardNote, cashLeavesOn: cashLeavesOn, cardStatement: cardStatement, steps: steps
        )
    }

    /// An account's value at the end of each forecast day (cash and non-cash postings).
    static func runningValues(_ f: Forecast, accountId: String) -> [Cents] {
        var v = f.openingByAccount[accountId] ?? 0
        var out: [Cents] = []
        for day in f.days {
            for it in day.items + day.nonCashItems {
                for p in it.postings where p.accountId == accountId { v += p.deltaCents }
            }
            out.append(v)
        }
        return out
    }

    /// First of the month, `months` months after `date`.
    static func addMonthsFirst(_ date: Day, _ months: Int) -> Day {
        let total = date.year * 12 + (date.month - 1) + months
        return Day(year: total / 12, month: total % 12 + 1, day: 1)
    }
}

/// The thresholds behind "Can I afford it?" (port of the web's purchaseLimits).
public struct PurchaseLimits: Codable, Sendable, Hashable {
    /// Largest whole-dollar amount that fits from cash flow alone (verdict fits), on this date and account.
    public var fitsCents: Cents
    /// Largest whole-dollar amount that fits using unprotected savings too (fits or fits with savings).
    public var withSavingsCents: Cents
    /// On a card with a limit: credit left (limit minus what's owed now). Both amounts above are capped by it.
    public var availableCreditCents: Cents?
}

extension Purchase {
    /// How much could you spend on this day, with this account, before the answer changes. A bigger purchase
    /// only ever lowers balances, so each limit is a binary search over whole dollars using `plan` itself
    /// (protected savings never count).
    public static func limits(_ input: EngineInput, _ req: PurchaseRequest, horizonDays: Int = 90) -> PurchaseLimits {
        func at(_ cents: Cents) -> PurchasePlan.Verdict {
            var r = req
            r.amountCents = cents
            r.allowProtected = false
            return plan(input, r, horizonDays: horizonDays).verdict
        }
        let payId = req.paymentAccountId ?? ForecastEngine.primaryCashAccount(input.accounts)?.id
        let payAcct = input.accounts.first { $0.id == payId }
        var cap: Cents = 100_000_000
        var availableCredit: Cents?
        if let payAcct, payAcct.kind == .creditCard, let limit = payAcct.creditLimitCents {
            let available = max(0, limit - max(0, payAcct.balanceCents ?? 0))
            availableCredit = available
            cap = min(cap, available)
        }
        func largest(_ ok: (PurchasePlan.Verdict) -> Bool) -> Cents {
            var lo = 0
            var hi = Advisor.floorDiv(cap, 100) + 1
            if hi > 1, ok(at((hi - 1) * 100)) { return (hi - 1) * 100 }
            while hi - lo > 1 {
                let mid = Advisor.floorDiv(lo + hi, 2)
                if ok(at(mid * 100)) { lo = mid } else { hi = mid }
            }
            return lo * 100
        }
        return PurchaseLimits(
            fitsCents: largest { $0 == .fits },
            withSavingsCents: largest { $0 == .fits || $0 == .fitsWithSavings },
            availableCreditCents: availableCredit
        )
    }
}
