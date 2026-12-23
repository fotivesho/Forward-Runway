import Foundation

// A line-for-line port of the website's src/lib/view/profile.ts: Insights' money profile.
// Checked against fixtures written by the web (ios-golden.test.ts → profile.json).

public struct MoneyProfile: Codable, Sendable, Hashable {
    public enum Trait: Codable, Sendable, Hashable {
        case pay(frequency: String)
        case saves(pct: Int)
        case autopilot(count: Int)
        case card(pct: Int, account: String)
        case weekend(pct: Int)

        /// profile.ts traitText: the same words the website shows.
        public var text: String {
            switch self {
            case .pay(let f): "Paid \(f)"
            case .saves(let p): "\(p)% of pay to savings & debt"
            case .autopilot(let n): "\(n) bills on autopilot"
            case .card(let p, let a): "\(p)% on \(a)"
            case .weekend(let p): "\(p)% spent Fri to Sun"
            }
        }

        private enum Keys: String, CodingKey { case kind, frequency, pct, count, account }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: Keys.self)
            switch try c.decode(String.self, forKey: .kind) {
            case "pay": self = .pay(frequency: try c.decode(String.self, forKey: .frequency))
            case "saves": self = .saves(pct: try c.decode(Int.self, forKey: .pct))
            case "autopilot": self = .autopilot(count: try c.decode(Int.self, forKey: .count))
            case "card": self = .card(pct: try c.decode(Int.self, forKey: .pct), account: try c.decode(String.self, forKey: .account))
            default: self = .weekend(pct: try c.decode(Int.self, forKey: .pct))
            }
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: Keys.self)
            switch self {
            case .pay(let f): try c.encode("pay", forKey: .kind); try c.encode(f, forKey: .frequency)
            case .saves(let p): try c.encode("saves", forKey: .kind); try c.encode(p, forKey: .pct)
            case .autopilot(let n): try c.encode("autopilot", forKey: .kind); try c.encode(n, forKey: .count)
            case .card(let p, let a): try c.encode("card", forKey: .kind); try c.encode(p, forKey: .pct); try c.encode(a, forKey: .account)
            case .weekend(let p): try c.encode("weekend", forKey: .kind); try c.encode(p, forKey: .pct)
            }
        }
    }

    public struct WeekRow: Codable, Sendable, Hashable { public var category: String; public var cells: [Cents] }
    public struct Move: Codable, Sendable, Hashable {
        public var category: String
        public var perMonthCents: Cents
        public var perYearCents: Cents
        public var weekendMonthCents: Cents
        public var weekdayMonthCents: Cents
        public var count: Int
    }
    public struct Share: Codable, Sendable, Hashable { public var key: String; public var share: Int }
    public struct Runway: Codable, Sendable, Hashable { public var months: Double; public var savingsCents: Cents; public var monthlyCents: Cents }

    /// The name when smart help hasn't written one.
    public var title: String
    /// Top categories (up to 4) by weekday, Monday first: a usual week, last 13 weeks.
    public var week: [WeekRow]
    public var traits: [Trait]
    public var move: Move?
    /// Of every $100 of this month's pay (home, bills, subs, save, everyday, left), sums to 100.
    public var every100: [Share]?
    public var runway: Runway?

    static let treats = ["Dining", "Coffee", "Entertainment", "Shopping", "Celebrations", "Personal care", "Gifts"]
    static let weeks = 13
    static let freqNames: [String: String] = ["weekly": "weekly", "biweekly": "every two weeks", "semimonthly": "twice a month", "monthly": "monthly"]

    /// profile.ts shares: floors, then the biggest remainders (ties keep order).
    public static func shares(_ cents: [Cents]) -> [Int] {
        let total = cents.reduce(0) { $0 + max(0, $1) }
        if total <= 0 { return cents.map { _ in 0 } }
        let raw = cents.map { Double(max(0, $0)) * 100 / Double(total) }
        var out = raw.map { Int($0.rounded(.down)) }
        var left = 100 - out.reduce(0, +)
        let order = raw.enumerated().map { (i: $0.offset, rem: $0.element - $0.element.rounded(.down)) }
            .sorted { $0.rem != $1.rem ? $0.rem > $1.rem : $0.i < $1.i }
        for o in order {
            if left <= 0 { break }
            out[o.i] += 1
            left -= 1
        }
        return out
    }

    private static func rank<T>(_ items: [(T, Int, Cents)]) -> [(T, Int, Cents)] {
        items.sorted { $0.2 != $1.2 ? $0.2 > $1.2 : $0.1 < $1.1 }
    }

    /// profile.ts moneyProfile.
    public static func of(txns: [OneTimeTransaction], rules: [RecurringRule], accounts: [Account], today: Day, month bm: BudgetMonth, auto: Autopilot, protectedIds: Set<String> = []) -> MoneyProfile {
        let from = today.adding(days: -(weeks * 7 - 1))
        let known = Patterns.knownWeeks(txns, today: today, max: Double(weeks))
        let weekendDays: Set<Int> = [0, 5, 6]
        let recent = txns.filter { $0.direction == .outflow && $0.status == .posted && !Patterns.notSpendingTxn($0) && ($0.oneOff ?? "").isEmpty && $0.date >= from && $0.date <= today }

        var byCat: [String: [Cents]] = [:]
        var order: [String] = []
        for t in recent where !Insights.isBillLike(t.category) {
            let c = t.category ?? "Other"
            if byCat[c] == nil { byCat[c] = [0, 0, 0, 0, 0, 0, 0]; order.append(c) }
            byCat[c]![(t.date.weekday + 6) % 7] += t.amountCents
        }
        let top = rank(order.enumerated().map { ($0.element, $0.offset, byCat[$0.element]!.reduce(0, +)) }).prefix(4)
        let week = top.map { WeekRow(category: $0.0, cells: byCat[$0.0]!.map { Cents((Double($0) / known).rounded()) }) }

        var traits: [Trait] = []
        var pay: RecurringRule?
        for r in rules where r.kind == .income && r.active != false {
            if pay == nil || r.amountCents > pay!.amountCents { pay = r }
        }
        let freq = pay.flatMap { freqNames[$0.schedule.frequency.rawValue] }
        if let freq { traits.append(.pay(frequency: freq)) }
        let save = auto.groups.first { $0.key == .save }?.cents ?? 0
        let savePct = auto.payCents > 0 ? Int((Double(save * 100) / Double(auto.payCents)).rounded()) : 0
        if savePct > 0 { traits.append(.saves(pct: savePct)) }
        let autoCount = auto.groups.reduce(0) { $0 + $1.items.count }
        if autoCount > 0 { traits.append(.autopilot(count: autoCount)) }
        let total = recent.reduce(0) { $0 + $1.amountCents }
        var byAcct: [String: Cents] = [:]
        var acctOrder: [String] = []
        for t in recent {
            if byAcct[t.accountId] == nil { acctOrder.append(t.accountId) }
            byAcct[t.accountId, default: 0] += t.amountCents
        }
        let topAcct = rank(acctOrder.enumerated().map { ($0.element, $0.offset, byAcct[$0.element]!) }).first
        let acctPct = topAcct != nil && total > 0 ? Int((Double(topAcct!.2 * 100) / Double(total)).rounded()) : 0
        let acctName = topAcct.flatMap { a in accounts.first { $0.id == a.0 }?.name }
        if acctPct >= 50 && acctPct < 100, let acctName { traits.append(.card(pct: acctPct, account: acctName)) }
        let weekendCents = recent.filter { weekendDays.contains($0.date.weekday) }.reduce(0) { $0 + $1.amountCents }
        let weekendPct = total > 0 ? Int((Double(weekendCents * 100) / Double(total)).rounded()) : 0
        if weekendPct >= 55 { traits.append(.weekend(pct: weekendPct)) }

        var move: Move?
        let treatLists = Self.treats.enumerated().map { e in (c: e.element, i: e.offset, list: recent.filter { $0.category == e.element }) }.filter { $0.list.count >= 6 }
        let ranked: [((String, [OneTimeTransaction]), Int, Cents)] = treatLists.map { x in ((x.c, x.list), x.i, x.list.reduce(0) { $0 + $1.amountCents }) }
        if let best = rank(ranked).first {
            let (c, list) = best.0
            let s = best.2
            let avg = Cents((Double(s) / Double(list.count)).rounded())
            let wkend = list.filter { weekendDays.contains($0.date.weekday) }.reduce(0) { $0 + $1.amountCents }
            let days = known * 7
            move = Move(category: c, perMonthCents: avg * 2, perYearCents: avg * 24,
                        weekendMonthCents: Cents((Double(wkend) * 30.4375 / days).rounded()),
                        weekdayMonthCents: Cents((Double(s - wkend) * 30.4375 / days).rounded()),
                        count: list.count)
        }

        var every100: [Share]?
        if auto.payCents > 0 {
            let g: (Autopilot.GroupKey) -> Cents = { k in auto.groups.first { $0.key == k }?.cents ?? 0 }
            var parts: [(String, Cents)] = [("home", g(.home)), ("bills", g(.bills)), ("subs", g(.subs)), ("save", g(.save)), ("everyday", bm.everyday.cents)]
            let used = parts.reduce(0) { $0 + $1.1 }
            parts.append(("left", max(0, auto.payCents - used)))
            let sh = shares(parts.map(\.1))
            every100 = parts.enumerated().map { Share(key: $0.element.0, share: sh[$0.offset]) }
        }

        // Rent, bills and subscriptions, plus loan payments (they don't stop) and your groceries budget (you still eat).
        let loans = Set(rules.filter { $0.kind == .loanPayment }.map(\.id))
        let loanCents = (auto.groups.first { $0.key == .save }?.items ?? []).filter { $0.ruleId.map(loans.contains) ?? false }.reduce(0) { $0 + $1.cents }
        let groceries = bm.everyday.categories.first { $0.category == "Groceries" }?.budgetCents ?? 0
        let monthly = auto.groups.filter { $0.key != .save }.reduce(0) { $0 + $1.cents } + loanCents + groceries
        let savingsAccts = accounts.filter { $0.kind == .savings && $0.archived != true && $0.balanceCents != nil && !protectedIds.contains($0.id) }
        let savingsCents = savingsAccts.reduce(0) { $0 + ($1.balanceCents ?? 0) }
        let runway = monthly > 0 && !savingsAccts.isEmpty
            ? Runway(months: (Double(savingsCents * 10) / Double(monthly)).rounded() / 10, savingsCents: savingsCents, monthlyCents: monthly) : nil

        let first = savePct >= 10 ? "Steady saver" : freq != nil ? "Steady earner" : "Finding your rhythm"
        let second = weekendPct >= 55 ? "weekend spender" : autoCount >= 6 ? "bills on autopilot" : "everyday planner"
        return MoneyProfile(title: "\(first), \(second)", week: week, traits: traits, move: move, every100: every100, runway: runway)
    }
}

extension MoneyProfile {
    /// Accounts that back protected goals: never counted as emergency runway.
    public static func protectedGoalAccounts(_ goals: [SavingsGoal]) -> Set<String> {
        Set(goals.filter { $0.protected == true }.compactMap(\.accountId))
    }
}
