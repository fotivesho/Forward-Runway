import Foundation

// A line-for-line port of the website's src/lib/view/activity.ts:
// this month's spending by day, against a usual month.
// Checked against fixtures written by the web (ios-golden.test.ts → activity.json).

public struct ActivityMonth: Codable, Sendable, Hashable {
    /// One category's typical month, against this month so far.
    public struct UsualPart: Codable, Sendable, Hashable {
        public var category: String
        public var usualCents: Cents
        public var nowCents: Cents
    }
    /// A category running well above or below its usual pace this month.
    public struct Moved: Codable, Sendable, Hashable {
        public var category: String
        public var nowCents: Cents
        public var byNowCents: Cents
    }
    /// One of the biggest purchases in the last 3 months.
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
    /// A usual month: each category's typical month (the middle of the last 3), added up. 0 without history.
    public var usualMonthCents: Cents
    /// The usual month as a day.
    public var usualDayCents: Cents
    /// Usual-by-now minus spent (one-offs aside): positive means under usual. 0 without history.
    public var vsUsualCents: Cents
    /// This month's one-offs, counted in spentCents but aside from "usual" (the same amounts as Today and Budget).
    public var oneOffCents: Cents
    /// What a usual month is made of, by category (biggest first), with this month so far beside it.
    public var usual: [UsualPart]
    /// The categories furthest from their usual pace (up to 3, biggest gap first). Gaps of $25 or more.
    public var moved: [Moved]
    /// Trips and big buys: what an average month adds on top of the usual one (0 when it's small).
    public var lumpyCents: Cents
    /// The categories most of that comes from (up to 3).
    public var lumpyFrom: [String]
    /// The 3 biggest purchases in those months.
    public var bigOnes: [BigOne]

    /// activity.ts tripLike: travel is trips by nature, never part of a usual month.
    static func tripLike(_ c: String) -> Bool {
        let l = c.lowercased()
        return l.contains("travel") || l.contains("vacation") || l.contains("trip")
    }

    /// activity.ts middle: the middle value of 1–3 months; two values average.
    static func middle(_ xs: [Cents]) -> Cents {
        let s = xs.sorted()
        let n = s.count
        if n == 0 { return 0 }
        return n % 2 == 1 ? s[(n - 1) / 2] : Cents((Double(s[n / 2 - 1] + s[n / 2]) / 2).rounded())
    }

    /// activity.ts activityMonth.
    /// Everyday spending only: bills, rent, loans, subscriptions and savings (the Autopilot side) are left out.
    /// activity.ts everydayTxn: everyday spending, as the Activity card counts it. Other screens use this to agree with it.
    public static func everyday(rules: [RecurringRule] = []) -> (OneTimeTransaction) -> Bool {
        let kinds: Set<RuleKind> = [.bill, .subscription, .loanPayment, .savingsTransfer]
        let autopilot = rules.filter { $0.active != false && $0.toAccountId == nil && kinds.contains($0.kind) }
        let bills: Set<String> = ["Housing", "Utilities", "Insurance", "Subscriptions", "Debt"]
        return { t in
            guard t.direction == .outflow, t.status == .posted, !Patterns.notSpendingTxn(t) else { return false }
            guard t.flexible != false, !bills.contains(t.category ?? "") else { return false }
            return !autopilot.contains { Budget.looksLike($0, t) }
        }
    }

    public static func of(_ txns: [OneTimeTransaction], today: Day, rules: [RecurringRule] = [], oneOff: [String: Cents] = [:]) -> ActivityMonth {
        let counts = everyday(rules: rules)
        let monthStart = today.startOfMonth
        let dayCount = today.dayOfMonth
        let monthDays = Day.daysInMonth(year: today.year, month: today.month)
        var days = [Cents](repeating: 0, count: dayCount)
        var spent: Cents = 0
        var count = 0
        let histFrom = monthStart.adding(months: -3)
        let histTo = monthStart.adding(days: -1)
        let months = (0..<3).map { histFrom.adding(months: $0) }
        var byMonth: [String: [Cents]] = [:]
        var allBy: [String: Cents] = [:]
        var monthTotal: [Cents] = [0, 0, 0]
        var nowBy: [String: Cents] = [:]
        var histTxns: [OneTimeTransaction] = []
        func nameOf(_ t: OneTimeTransaction) -> String { (t.category?.isEmpty ?? true) ? "Other" : t.category! }
        for t in txns {
            guard counts(t) else { continue }
            if t.date >= monthStart && t.date <= today {
                days[t.date.dayOfMonth - 1] += t.amountCents
                spent += t.amountCents
                count += 1
                nowBy[nameOf(t), default: 0] += t.amountCents
            } else if t.date >= histFrom && t.date <= histTo {
                guard let mi = months.firstIndex(of: t.date.startOfMonth) else { continue }
                monthTotal[mi] += t.amountCents
                allBy[nameOf(t), default: 0] += t.amountCents
                histTxns.append(t)
                if t.oneOff != nil { continue }
                byMonth[nameOf(t), default: [0, 0, 0]][mi] += t.amountCents
            }
        }
        let seen = (0..<3).filter { monthTotal[$0] > 0 }
        var typical: [String: Cents] = [:]
        for (c, row) in byMonth where !tripLike(c) { typical[c] = middle(seen.map { row[$0] }) }
        let usualMonth = typical.values.reduce(0, +)
        let has = !seen.isEmpty
        let usualDay: Cents = has ? Cents((Double(usualMonth) / Double(monthDays)).rounded()) : 0
        let names = Set(typical.keys).union(nowBy.keys)
        // This month's one-offs (Budget works them out) are aside, as on Today and Budget: a gift doesn't make
        // a category "over usual". Never more than was spent in the category.
        func asideOf(_ c: String) -> Cents { min(nowBy[c] ?? 0, max(0, oneOff[c] ?? (c == "Other" ? oneOff["Uncategorized"] ?? 0 : 0))) }
        let aside = nowBy.keys.reduce(0) { $0 + asideOf($1) }
        let parts = names.map { UsualPart(category: $0, usualCents: typical[$0] ?? 0, nowCents: (nowBy[$0] ?? 0) - asideOf($0)) }
            .sorted { a, b in
                if a.usualCents != b.usualCents { return a.usualCents > b.usualCents }
                if a.nowCents != b.nowCents { return a.nowCents > b.nowCents }
                return a.category < b.category
            }
        let moved: [Moved] = !has ? [] : Array(parts
            .map { Moved(category: $0.category, nowCents: $0.nowCents, byNowCents: Cents((Double($0.usualCents * Cents(dayCount)) / Double(monthDays)).rounded())) }
            .filter { abs($0.nowCents - $0.byNowCents) >= 2_500 }
            .sorted { a, b in
                let ga = abs(a.nowCents - a.byNowCents), gb = abs(b.nowCents - b.byNowCents)
                return ga != gb ? ga > gb : a.category < b.category
            }
            .prefix(3))
        let per = Double(max(1, seen.count))
        struct Extra { let category: String; let cents: Cents }
        var extra: [Extra] = []
        for (c, total) in allBy {
            let avg = Cents((Double(total) / per).rounded())
            let typ = typical[c] ?? 0
            let e = avg - typ
            // Lumpy: well above its typical month (a trip, a repair), not a steady category's wobble.
            if e >= 2_500 && (tripLike(c) || e * 2 >= typ) { extra.append(Extra(category: c, cents: e)) }
        }
        extra.sort { a, b in a.cents != b.cents ? a.cents > b.cents : a.category < b.category }
        let extraCents = extra.reduce(0) { $0 + $1.cents }
        let lumpy = has && extraCents >= max(10_000, Cents((Double(usualMonth) / 10).rounded()))
        let lumpyCats = Set(extra.map { $0.category })
        let big = histTxns.filter { lumpy && ($0.oneOff != nil || lumpyCats.contains(nameOf($0))) }.sorted { a, b in
            if a.amountCents != b.amountCents { return a.amountCents > b.amountCents }
            if a.date != b.date { return a.date > b.date }
            return a.id < b.id
        }.prefix(3).map { BigOne(id: $0.id, date: $0.date, description: $0.description, category: nameOf($0), amountCents: $0.amountCents) }
        return ActivityMonth(
            spentCents: spent, count: count, days: days,
            usualMonthCents: has ? usualMonth : 0,
            usualDayCents: usualDay,
            vsUsualCents: has ? ForecastEngine.jsRound(Double(usualMonth * Cents(dayCount)) / Double(monthDays) / 100) * 100 - ForecastEngine.jsRound(Double(spent - aside) / 100) * 100 : 0,
            oneOffCents: aside,
            usual: parts,
            moved: moved,
            lumpyCents: lumpy ? extraCents : 0,
            lumpyFrom: lumpy ? extra.prefix(3).map { $0.category } : [],
            bigOnes: Array(big))
    }
}

// MARK: - Why the month went this way (activity.ts whyMoved)

/// One reason a category moved: your plans, a big one-off buy, or the everyday habit.
public struct WhyPart: Codable, Sendable, Hashable {
    public enum Kind: String, Codable, Sendable, Hashable { case plans, big, often, fewer, bigger, smaller }
    public var kind: Kind
    /// What it added (+) or took off (−) against a usual month by now.
    public var cents: Cents
    /// The reason in words, without the amount.
    public var text: String
}

/// Why one category is off its usual pace: the gap split into its causes, biggest first.
public struct WhyMoved: Codable, Sendable, Hashable {
    public var category: String
    public var gapCents: Cents
    public var parts: [WhyPart]
}

public enum WhyMonth {
    static func dollars(_ c: Cents) -> String { JS.usd(Double(abs(c))) }
    static func titled(_ xs: [String]) -> String {
        xs.count <= 2 ? xs.joined(separator: " and ") : "\(xs.prefix(2).joined(separator: ", ")) and \(xs.count - 2) more"
    }

    /// A charge's id → its plan's title, from finished plans matched to real charges.
    public static func plannedCharges(_ results: [PlanResult]) -> [String: String] {
        var out: [String: String] = [:]
        for r in results { if let a = r.actual { out[a.txnId] = r.title } }
        return out
    }

    /// Why each moved category went the way it did: plans, big buys, then the everyday habit (more or
    /// fewer purchases, or bigger or smaller each time), each against what it usually adds by this day.
    /// The parts add up to the gap exactly. Parts under $10 aren't listed.
    public static func of(_ txns: [OneTimeTransaction], today: Day, rules: [RecurringRule], moved: [ActivityMonth.Moved], planned: [String: String]) -> [WhyMoved] {
        if moved.isEmpty { return [] }
        let counts = ActivityMonth.everyday(rules: rules)
        let monthStart = today.startOfMonth
        let dayCount = today.dayOfMonth
        let monthDays = Day.daysInMonth(year: today.year, month: today.month)
        let histFrom = monthStart.adding(months: -3)
        let histTo = monthStart.adding(days: -1)
        let months = (0..<3).map { histFrom.adding(months: $0) }
        var monthTotal: [Cents] = [0, 0, 0]
        for t in txns where counts(t) && t.date >= histFrom && t.date <= histTo {
            if let mi = months.firstIndex(of: t.date.startOfMonth) { monthTotal[mi] += t.amountCents }
        }
        let seen = max(1, (0..<3).filter { monthTotal[$0] > 0 }.count)
        func byNow(_ c: Cents) -> Cents { ForecastEngine.jsRound(Double(c) / Double(seen) * Double(dayCount) / Double(monthDays)) }
        func nameOf(_ t: OneTimeTransaction) -> String { (t.category?.isEmpty ?? true) ? "Other" : t.category! }
        func sum(_ xs: [OneTimeTransaction]) -> Cents { xs.reduce(0) { $0 + $1.amountCents } }
        return moved.map { m in
            let inCat = { (t: OneTimeTransaction) in counts(t) && nameOf(t) == m.category }
            let hist = txns.filter { inCat($0) && $0.oneOff == nil && $0.date >= histFrom && $0.date <= histTo && months.contains($0.date.startOfMonth) }
            let now = txns.filter { inCat($0) && $0.date >= monthStart && $0.date <= today }
            let fence = SmartEstimate.highFence(hist.filter { planned[$0.id] == nil }.map(\.amountCents))
            func kind(_ t: OneTimeTransaction) -> String {
                if planned[t.id] != nil { return "plan" }
                if t.oneOff != nil { return "big" }
                if let fence, Double(t.amountCents) > fence { return "big" }
                return "habit"
            }
            let nowPlans = now.filter { kind($0) == "plan" }
            let nowBig = now.filter { kind($0) == "big" }.sorted { a, b in a.amountCents != b.amountCents ? a.amountCents > b.amountCents : a.id < b.id }
            let nowHabit = now.filter { kind($0) == "habit" }
            let histHabit = hist.filter { kind($0) == "habit" }
            let gap = m.nowCents - m.byNowCents
            let planPart = sum(nowPlans) - byNow(sum(hist.filter { kind($0) == "plan" }))
            let bigPart = sum(nowBig) - byNow(sum(hist.filter { kind($0) == "big" }))
            let habitPart = gap - planPart - bigPart
            var parts: [WhyPart] = []
            if abs(planPart) >= 1_000 {
                var seenTitles = Set<String>()
                let titles = nowPlans.map { planned[$0.id]! }.filter { seenTitles.insert($0).inserted }
                parts.append(WhyPart(kind: .plans, cents: planPart, text: planPart > 0
                    ? "from \(titles.count == 1 ? "your plan" : "\(titles.count) plans") (\(titled(titles)))"
                    : !titles.isEmpty ? "from fewer plans (just \(titled(titles)))" : "from no plans yet this month"))
            }
            if abs(bigPart) >= 1_000 {
                if bigPart > 0, let top = nowBig.first {
                    parts.append(WhyPart(kind: .big, cents: bigPart, text: "from \(nowBig.count == 1 ? "1 big purchase" : "\(nowBig.count) big purchases") (\(top.description) \(dollars(top.amountCents))\(nowBig.count == 2 ? " and another" : nowBig.count > 2 ? " and others" : ""))"))
                } else {
                    parts.append(WhyPart(kind: .big, cents: bigPart, text: "from fewer big purchases"))
                }
            }
            if abs(habitPart) >= 1_000 {
                let timesNow = nowHabit.count
                let timesUsual = ForecastEngine.jsRound(Double(histHabit.count) / Double(seen) * Double(dayCount) / Double(monthDays))
                let eachNow = SmartEstimate.typicalAmount(nowHabit.map(\.amountCents)).cents
                let eachUsual = SmartEstimate.typicalAmount(histHabit.map(\.amountCents)).cents
                let what = m.category.lowercased()
                let oftenPart = (timesNow - timesUsual) * eachUsual
                let often = oftenPart.signum() == habitPart.signum() && abs(oftenPart) * 2 >= abs(habitPart)
                let more = habitPart > 0
                parts.append(often
                    ? WhyPart(kind: more ? .often : .fewer, cents: habitPart, text: "from \(more ? "more frequent" : "fewer everyday") \(what) (\(timesNow) \(timesNow == 1 ? "time" : "times") vs usual \(timesUsual))")
                    : WhyPart(kind: more ? .bigger : .smaller, cents: habitPart, text: "from \(more ? "bigger" : "smaller") everyday \(what) (about \(dollars(eachNow)) each vs usual \(dollars(eachUsual)))"))
            }
            parts.sort { a, b in
                let sa = a.cents.signum() == gap.signum(), sb = b.cents.signum() == gap.signum()
                if sa != sb { return sa }
                if abs(a.cents) != abs(b.cents) { return abs(a.cents) > abs(b.cents) }
                return a.kind.rawValue < b.kind.rawValue
            }
            return WhyMoved(category: m.category, gapCents: gap, parts: parts)
        }
    }
}
