import Foundation

/// Everything with one name over time (src/lib/view/history.ts), ported line for line.
public enum History {
    /// One bar: what happened (past), this month so far plus the rest (now), or what's expected (ahead).
    public struct Bar: Codable, Sendable, Hashable, Identifiable {
        public enum Kind: String, Codable, Sendable { case past, now, ahead }
        public var key: String
        /// Short label under the bar ("11/30", "Nov").
        public var label: String
        /// Longer label for the readout ("Nov 30", "November").
        public var title: String
        public var cents: Cents
        public var kind: Kind
        /// For "now": the part already spent.
        public var doneCents: Cents?
        /// For a repeating item's coming date: which occurrence it is.
        public var occurrence: Ref?
        public var id: String { key }
    }

    /// A repeating item's coming date, as a bar carries it.
    public struct Ref: Codable, Sendable, Hashable {
        public var originalDate: Day
        public var date: Day
        public var amountCents: Cents
        public var overridden: Bool
    }

    public struct Item: Codable, Sendable, Hashable, Identifiable {
        public var id: String
        public var date: Day
        public var cents: Cents
        public var accountId: String
        public var description: String
    }

    public struct Summary: Codable, Sendable, Hashable {
        public enum Unit: String, Codable, Sendable { case charge, month }
        public var suggestedCents: Cents?
        public var ownCents: Cents?
        public var items: [Item]?
        public var bars: [Bar]
        public var unit: Unit
        public var count: Int
        public var usualCents: Cents
        public var everyDays: Int?
        public var perMonthCents: Cents?
        public var often: String?
        public var nextDate: Day?
        public var totalCents: Cents
    }

    public enum Period: String, Codable, Sendable, CaseIterable, Identifiable {
        case all, d90 = "90d", year, lastYear
        public var id: String { rawValue }
        public var label: String {
            switch self {
            case .all: "All time"
            case .d90: "Last 90 days"
            case .year: "This year"
            case .lastYear: "Last year"
            }
        }
    }

    public struct Stats: Codable, Sendable, Hashable {
        public var count: Int
        public var totalCents: Cents
        public var avgCents: Cents
        public var trendPct: Int?
        public var trendCents: Cents?
        public var findings: [String]
        public var biggest: Item?
    }

    static let months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
    static let monthsLong = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]
    static func short(_ d: Day) -> String { "\(months[d.month - 1]) \(d.dayOfMonth)" }

    static func median(_ xs: [Int]) -> Int {
        if xs.isEmpty { return 0 }
        let s = xs.sorted()
        let m = s.count / 2
        return s.count % 2 == 1 ? s[m] : ForecastEngine.jsRound(Double(s[m - 1] + s[m]) / 2)
    }

    /// A gap in days, the way a person would say it.
    public static func howOften(_ days: Double) -> String {
        if days <= 1.5 { return "Daily" }
        if days <= 2.6 { return "Every other day" }
        if days <= 4.5 { return "Twice a week" }
        if days <= 8.5 { return days >= 6 ? "Weekly" : "Every ~\(ForecastEngine.jsRound(days)) days" }
        if days >= 12 && days <= 17 { return "Every 2 weeks" }
        if days >= 26 && days <= 35 { return "Monthly" }
        if days >= 80 && days <= 100 { return "Every 3 months" }
        if days >= 340 && days <= 390 { return "Yearly" }
        return "Every ~\(ForecastEngine.jsRound(days)) days"
    }

    /// Two transactions are "the same thing" when they're the same merchant (series.ts sameMerchant).
    public static func sameThing(_ a: String, _ b: String, aliases: [String: String] = [:]) -> Bool {
        Series.merchant(a, aliases: aliases) == Series.merchant(b, aliases: aliases)
    }

    static func item(_ t: OneTimeTransaction) -> Item {
        Item(id: t.id, date: t.date, cents: t.amountCents, accountId: t.accountId, description: t.description)
    }

    public static func inPeriod(_ date: Day, _ period: Period, today: Day) -> Bool {
        let y = today.year
        switch period {
        case .d90: return date > today.adding(days: -90)
        case .year: return date >= Day(year: y, month: 1, day: 1)
        case .lastYear: return date >= Day(year: y - 1, month: 1, day: 1) && date < Day(year: y, month: 1, day: 1)
        case .all: return true
        }
    }

    static func ordinal(_ d: Int) -> String {
        let suffix = d % 10 == 1 && d != 11 ? "st" : d % 10 == 2 && d != 12 ? "nd" : d % 10 == 3 && d != 13 ? "rd" : "th"
        return "\(d)\(suffix)"
    }

    static let weekdays = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"]

    /// Over a chosen period: the average, the total, which way it's heading, and one or two plain-words findings.
    public static func stats(_ items: [Item], _ period: Period, today: Day) -> Stats {
        let list = items.filter { inPeriod($0.date, period, today: today) }
        let count = list.count
        let total = list.reduce(0) { $0 + $1.cents }
        let avg = count > 0 ? ForecastEngine.jsRound(Double(total) / Double(count)) : 0
        // Trend: the last three times against the ones before.
        var trend: Int?
        var trendCents: Cents?
        if list.count >= 5 {
            let recent = list.suffix(3), before = list.dropLast(3)
            let a = Double(recent.reduce(0) { $0 + $1.cents }) / Double(recent.count)
            let b = Double(before.reduce(0) { $0 + $1.cents }) / Double(before.count)
            if b > 0 {
                trend = ForecastEngine.jsRound((a - b) / b * 100)
                trendCents = ForecastEngine.jsRound(a - b)
            }
        }
        var findings: [String] = []
        if count >= 3 {
            // When it tends to land: a day of the month for monthly things, a weekday for frequent ones.
            let spanDays = list[0].date.days(until: list[count - 1].date)
            let span = Double(spanDays == 0 ? 1 : spanDays)
            if Double(count) / (span / 30.4) <= 1.5 {
                let days = list.map(\.date.dayOfMonth).sorted()
                let mid = days[days.count / 2]
                if days.filter({ abs($0 - mid) <= 4 }).count >= Int((Double(count) * 0.6).rounded(.up)) {
                    findings.append("Usually around the \(ordinal(mid)) of the month.")
                }
            } else {
                var byDay = [0, 0, 0, 0, 0, 0, 0]
                for i in list { byDay[i.date.weekday] += 1 }
                let top = byDay.firstIndex(of: byDay.max() ?? 0) ?? 0
                if Double(byDay[top]) / Double(count) >= 0.3 { findings.append("Most often on \(weekdays[top]).") }
            }
        }
        if let t = trend, abs(t) >= 10 { findings.append("\(t > 0 ? "Up" : "Down") about \(JS.usd(Double(abs(trendCents ?? 0)))) a time lately.") }
        else if trend != nil { findings.append("Steady lately.") }
        var biggest: Item?
        for i in list where biggest == nil || i.cents > biggest!.cents { biggest = i }
        return Stats(count: count, totalCents: total, avgCents: avg, trendPct: trend, trendCents: trendCents, findings: Array(findings.prefix(2)), biggest: biggest)
    }

    /// history.ts withRule: the series plus every posted charge of the repeating item this one belongs to, by date.
    static func withRule(_ txn: OneTimeTransaction, _ series: [OneTimeTransaction], txns: [OneTimeTransaction], today: Day, aliases: [String: String], rules: [RecurringRule]) -> [OneTimeTransaction] {
        guard !rules.isEmpty, let rule = Repeats.rule(for: txn, in: rules, aliases: aliases) else { return series }
        let ids = Set(series.map(\.id))
        let more = txns.filter { !ids.contains($0.id) && $0.status == .posted && $0.date <= today && $0.direction == txn.direction && Repeats.rule(for: $0, in: rules, aliases: aliases)?.id == rule.id }
        if more.isEmpty { return series }
        return (series + more).sorted(by: Series.byDate)
    }

    /// Everything with this transaction's name: frequent things (lunch, coffee) by month, with this month's rest
    /// and next month predicted; occasional ones charge by charge, with the next ones projected when they come regularly.
    public static func of(_ txn: OneTimeTransaction, in txns: [OneTimeTransaction], today: Day, ownEstimate: Cents? = nil, aliases: [String: String] = [:], rules: [RecurringRule] = []) -> Summary? {
        // The same merchant from any account, at this amount when it has two subscriptions side by side;
        // and when it belongs to a repeating item, every charge of that item too (even under another name).
        let same = withRule(txn, Series.of(txn, in: txns, today: today, aliases: aliases), txns: txns, today: today, aliases: aliases, rules: rules)
        if same.count < 2 { return nil }
        let usual = median(same.map(\.amountCents))
        let recent = same.filter { $0.date > today.adding(days: -90) }
        let own = ownEstimate

        // How regular is it? Steady ones show each charge; anything else shows months added up.
        let gaps = zip(same, same.dropFirst()).map { $0.date.days(until: $1.date) }.filter { $0 > 0 }
        let gap = median(gaps)
        let sameDay = gaps.count < same.count - 1
        let steady = !sameDay && same.count >= 3 && gap >= 5 && gaps.allSatisfy { Double(abs($0 - gap)) <= max(3, Double(gap) * 0.35) }
        let span = same[0].date.days(until: same[same.count - 1].date)
        let perMonth = span > 0 ? Double(same.count - 1) / (Double(span) / 30.4) : 0
        let roughlyMonthly = !steady && !sameDay && same.count >= 3 && span >= 55 && perMonth >= 0.75 && perMonth <= 1.4
        let regular = steady || roughlyMonthly
        let twoInAMonth = zip(same, same.dropFirst()).contains { $0.date.startOfMonth == $1.date.startOfMonth }

        if recent.count >= 6 || !regular || (twoInAMonth && !steady) {
            let frequent = recent.count >= 6
            let thisMonth = today.startOfMonth
            var bars: [Bar] = []
            for i in stride(from: 5, through: 1, by: -1) {
                let from = thisMonth.adding(months: -i), to = thisMonth.adding(months: -i + 1)
                let cents = same.filter { $0.date >= from && $0.date < to }.reduce(0) { $0 + $1.amountCents }
                bars.append(Bar(key: from.iso, label: months[from.month - 1], title: monthsLong[from.month - 1], cents: cents, kind: .past))
            }
            // Drop empty months before it started, and the month it started in if that was partway through.
            let start = same[0].date
            while let b = bars.first, b.cents == 0 || (frequent && (b.key < start.adding(days: -3).startOfMonth.iso || (b.key == start.startOfMonth.iso && start.dayOfMonth > 7))) {
                bars.removeFirst()
            }
            let since = max(30, start.days(until: today))
            let perDay = frequent ? Double(recent.reduce(0) { $0 + $1.amountCents }) / 90 : Double(same.reduce(0) { $0 + $1.amountCents }) / Double(since)
            let left = Day.daysInMonth(year: today.year, month: today.month) - today.dayOfMonth
            let done = same.filter { $0.date >= thisMonth }.reduce(0) { $0 + $1.amountCents }
            let now = done + ForecastEngine.jsRound(perDay * Double(left))
            bars.append(Bar(key: thisMonth.iso, label: months[today.month - 1], title: monthsLong[today.month - 1], cents: now, kind: .now, doneCents: done))
            let next = thisMonth.adding(months: 1)
            let suggested = ForecastEngine.jsRound(perDay * 30)
            let perMonthCents = own ?? suggested
            bars.append(Bar(key: next.iso, label: months[next.month - 1], title: monthsLong[next.month - 1], cents: perMonthCents, kind: .ahead))
            return Summary(suggestedCents: suggested, ownCents: own, items: same.map(item), bars: bars, unit: .month,
                        count: frequent ? recent.count : same.count, usualCents: usual, perMonthCents: perMonthCents,
                        often: frequent ? howOften(90 / Double(recent.count)) : nil, totalCents: same.reduce(0) { $0 + $1.amountCents })
        }

        var bars = same.suffix(6).map { Bar(key: $0.id, label: short($0.date), title: short($0.date), cents: $0.amountCents, kind: .past) }
        let every = roughlyMonthly ? 30 : gap
        if regular {
            var d = same[same.count - 1].date
            // Monthly things land on the same day of the month, not every 30 or 31 days.
            let step: (Day) -> Day = { x in every >= 26 && every <= 35 ? x.adding(months: 1) : x.adding(days: every) }
            for _ in 0..<2 {
                d = step(d)
                while d <= today { d = step(d) }
                bars.append(Bar(key: "ahead-\(d.iso)", label: short(d), title: "\(short(d)), expected", cents: own ?? usual, kind: .ahead))
            }
        }
        let nextKey = bars.first { $0.kind == .ahead }?.key
        return Summary(suggestedCents: usual, ownCents: own, items: same.map(item), bars: compact(bars), unit: .charge, count: same.count,
                    usualCents: usual, everyDays: regular ? every : nil,
                    often: regular ? (roughlyMonthly ? "About monthly" : howOften(Double(gap))) : nil,
                    nextDate: regular ? nextKey.flatMap { Day(iso: String($0.dropFirst(6))) } : nil,
                    totalCents: same.reduce(0) { $0 + $1.amountCents })
    }

    static let lookback: [Frequency: Int] = [.weekly: 42, .biweekly: 84, .semimonthly: 90, .monthly: 180]

    /// A repeating item: its last few dates (the real charge when we can find it, else the scheduled amount)
    /// and the next few ahead, each one a bar you can tap to skip or change.
    public static func of(rule: RecurringRule, txns: [OneTimeTransaction], overrides: [OccurrenceOverride], today: Day,
                          ahead: [Scheduler.Occurrence]) -> Summary {
        let look = lookback[rule.schedule.frequency] ?? 400
        let real = Array(txns
            .filter { $0.date <= today && $0.date > today.adding(days: -look) && Budget.looksLike(rule, $0) }
            .stableSorted { $0.date < $1.date }
            .suffix(6))
        var bars: [Bar]
        let count: Int
        if !real.isEmpty {
            bars = real.map { Bar(key: "p-\($0.id)", label: short($0.date), title: short($0.date), cents: $0.amountCents, kind: .past) }
            count = real.count
        } else {
            // Nothing found yet: the schedule's own past dates.
            let from = rule.schedule.startDate > today.adding(days: -look) ? rule.schedule.startDate : today.adding(days: -look)
            let pastOcc = from < today ? Array(Scheduler.occurrences(of: rule, overrides: overrides, from: from, to: today.adding(days: -1)).suffix(6)) : []
            bars = pastOcc.map { Bar(key: "p-\($0.originalDate.iso)", label: short($0.date), title: short($0.date), cents: $0.amountCents, kind: .past) }
            count = pastOcc.count
        }
        // Coming up: the dates not already paid.
        for o in ahead.filter({ $0.date >= today && !$0.posted }).prefix(4) {
            bars.append(Bar(key: "a-\(o.originalDate.iso)", label: short(o.date), title: short(o.date), cents: o.amountCents, kind: .ahead,
                            occurrence: Ref(originalDate: o.originalDate, date: o.date, amountCents: o.amountCents, overridden: o.overridden)))
        }
        let amounts = bars.map(\.cents)
        return Summary(items: real.map(item), bars: compact(bars), unit: .charge, count: count, usualCents: median(amounts),
                       totalCents: amounts.reduce(0, +))
    }

    /// The dates the web reads ahead for a repeating item: a week back to two months on.
    public static func of(rule: RecurringRule, txns: [OneTimeTransaction], overrides: [OccurrenceOverride], today: Day) -> Summary {
        of(rule: rule, txns: txns, overrides: overrides, today: today,
           ahead: Scheduler.occurrences(of: rule, overrides: overrides, from: today.adding(days: -7), to: today.adding(days: 60)))
    }

    /// Under the bars: "9/7", "9/21": the month is always there, and short.
    static func compact(_ bars: [Bar]) -> [Bar] {
        bars.map { b in
            let parts = b.label.split(separator: " ")
            guard parts.count == 2, let m = months.firstIndex(of: String(parts[0])) else { return b }
            var c = b
            c.label = "\(m + 1)/\(parts[1])"
            return c
        }
    }
}

/// Which charges are the same thing (src/lib/view/series.ts): one merchant, whichever account paid,
/// split by amount when one merchant has two subscriptions side by side.
public enum Series {
    /// series.ts merchantOf.
    public static func merchant(_ description: String, aliases: [String: String] = [:]) -> String {
        let clean = Budget.cleanName(description)
        if clean.isEmpty { return description.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() }
        return aliases[clean] ?? clean
    }

    static func byDate(_ a: OneTimeTransaction, _ b: OneTimeTransaction) -> Bool { a.date != b.date ? a.date < b.date : a.id < b.id }
    static func month(_ t: OneTimeTransaction) -> String { String(t.date.iso.prefix(7)) }

    /// series.ts splitByAmount.
    public static func splitByAmount(_ list: [OneTimeTransaction]) -> [[OneTimeTransaction]] {
        let dated = list.sorted(by: byDate)
        if dated.count < 4 { return [dated] }
        let byAmount = dated.sorted { $0.amountCents != $1.amountCents ? $0.amountCents < $1.amountCents : $0.date < $1.date }
        var clusters: [[OneTimeTransaction]] = [[byAmount[0]]]
        for t in byAmount.dropFirst() {
            let prev = clusters[clusters.count - 1].last!
            if Double(t.amountCents) > Double(prev.amountCents) * 1.25 && t.amountCents - prev.amountCents > 300 { clusters.append([t]) }
            else { clusters[clusters.count - 1].append(t) }
        }
        let real = clusters.filter { $0.count >= 2 }
        if real.count < 2 { return [dated] }
        let oncePerMonth = { (c: [OneTimeTransaction]) in Set(c.map(month)).count >= c.count - 1 }
        let months = real.map { Set($0.map(month)) }
        let overlap = months.dropFirst().contains { !$0.isDisjoint(with: months[0]) }
        if !real.allSatisfy(oncePerMonth) || !overlap { return [dated] }
        var out = real
        for c in clusters where c.count < 2 {
            let t = c[0]
            var near = 0
            for i in out.indices where abs(out[i][0].amountCents - t.amountCents) < abs(out[near][0].amountCents - t.amountCents) { near = i }
            out[near].append(t)
        }
        return out.map { $0.sorted(by: byDate) }
    }

    /// series.ts aliasesFrom: "merchant_alias:<cleaned name>" preferences → { as: "<merchant>" }.
    public static func aliases(from corrections: [(matchKey: String, as: String?)]) -> [String: String] {
        var out: [String: String] = [:]
        for c in corrections where c.matchKey.hasPrefix("merchant_alias:") {
            let as_ = (c.as ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            let from = String(c.matchKey.dropFirst("merchant_alias:".count))
            if !as_.isEmpty, !from.isEmpty, as_ != from { out[from] = as_ }
        }
        return out
    }

    /// series.ts seriesOf.
    public static func of(_ txn: OneTimeTransaction, in txns: [OneTimeTransaction], today: Day, aliases: [String: String] = [:]) -> [OneTimeTransaction] {
        let key = merchant(txn.description, aliases: aliases)
        let same = txns.filter { $0.direction == txn.direction && $0.date <= today && $0.status == .posted && merchant($0.description, aliases: aliases) == key }
        let groups = splitByAmount(same)
        if let g = groups.first(where: { $0.contains { $0.id == txn.id } }) { return g }
        guard var best = groups.first else { return [] }
        for g in groups.dropFirst() where abs(g[0].amountCents - txn.amountCents) < abs(best[0].amountCents - txn.amountCents) { best = g }
        return best
    }
}
