import Foundation

// A line-for-line port of the website's src/lib/view/category-days.ts:
// your budget, day by day, one category at a time. Each everyday category's money still open this
// month lands on the days that category really happens, by its own rhythm in your history.
// Checked against fixtures written by the web (ios-golden.test.ts → day-limits.json, plan-limits.json).

public enum CategoryKind: String, Codable, Sendable, Hashable { case runs, weekdays, lumpy, even }

public struct CategoryRhythm: Codable, Sendable, Hashable {
    public var category: String
    public var kind: CategoryKind
    /// Days you spent on it in the last 12 weeks.
    public var seen: Int
    /// runs: about every this many days, the last one, and a typical run.
    public var everyDays: Int?
    public var lastDate: Day?
    public var runCents: Cents?
    /// weekdays: what a usual Sunday…Saturday comes to.
    public var weekday: [Cents]?
}

/// One category's share of a day.
public struct BudgetDayPart: Codable, Sendable, Hashable {
    public var category: String
    public var cents: Cents
    public var kind: CategoryKind
    public var why: String
}

public struct BudgetDay: Codable, Sendable, Hashable {
    public var cents: Cents
    public var parts: [BudgetDayPart]
}

public struct BudgetDays: Codable, Sendable, Hashable {
    /// Budget that isn't on any day: there when it comes up.
    public struct Reserve: Codable, Sendable, Hashable {
        public var month: Day
        public var category: String
        public var cents: Cents
        public var kind: CategoryKind
    }
    public struct Over: Codable, Sendable, Hashable {
        public var month: Day
        public var category: String
        public var cents: Cents
    }
    /// Keyed by ISO date, today to the end of the forecast.
    public var days: [String: BudgetDay]
    public var reserves: [Reserve]
    /// Categories already past their budget this month (spent + plans ahead), and by how much.
    public var over: [Over]
    /// Today as the day began: what the budget gave today before today's spending.
    public var todayStartCents: Cents
}

public enum CategoryDays {
    static let wd = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"]
    static func nameOf(_ t: OneTimeTransaction) -> String { (t.category?.isEmpty ?? true) ? "Other" : t.category! }
    static func median(_ xs: [Int]) -> Int {
        let s = xs.sorted()
        return s.isEmpty ? 0 : s[s.count / 2]
    }

    /// category-days.ts categoryRhythms: runs when it's a trip on a steady rhythm (3+ of them, every 4–35
    /// days); lumpy when it's rare (under 6 days in 12 weeks) or two days make up most of it; otherwise by weekday.
    public static func rhythms(_ input: EngineInput, today: Day) -> [String: CategoryRhythm] {
        let from = today.adding(days: -120)
        let recent = today.adding(days: -84)
        var byCat: [String: [Day: Cents]] = [:]
        for t in input.transactions {
            if t.status != .posted || t.direction != .outflow || t.date < from || t.date >= today || !(t.calendarEventId ?? "").isEmpty
                || t.oneOff != nil || t.flexible == false || t.excluded == true || Patterns.notSpendingTxn(t) { continue }
            byCat[nameOf(t), default: [:]][t.date, default: 0] += t.amountCents
        }
        var out: [String: CategoryRhythm] = [:]
        for (category, days) in byCat {
            let dates = days.keys.sorted()
            let last12 = dates.filter { $0 >= recent }
            let seen = last12.count
            let gaps = dates.count > 1 ? (1..<dates.count).map { dates[$0 - 1].days(until: dates[$0]) } : []
            let every = median(gaps)
            let near = gaps.filter { Double(abs($0 - every)) <= max(2, Double(every) * 0.5) }.count
            let steady = gaps.count >= 2 && Double(near) >= Double(gaps.count) * 0.6
            if dates.count >= 3 && every >= 4 && every <= 35 && steady {
                out[category] = CategoryRhythm(category: category, kind: .runs, seen: seen, everyDays: every, lastDate: dates[dates.count - 1],
                                               runCents: SmartEstimate.typicalAmount(Array(days.values)).cents)
                continue
            }
            let amounts = last12.map { days[$0]! }
            let total = amounts.reduce(0, +)
            let top2 = amounts.sorted(by: >).prefix(2).reduce(0, +)
            if seen < 6 || (seen < 12 && top2 * 10 >= total * 6) {
                out[category] = CategoryRhythm(category: category, kind: .lumpy, seen: seen)
                continue
            }
            let fence = SmartEstimate.highFence(amounts) ?? Double.infinity
            var weekday = [Double](repeating: 0, count: 7)
            for d in last12 { weekday[d.weekday] += min(Double(days[d]!), fence) / 12 }
            out[category] = CategoryRhythm(category: category, kind: .weekdays, seen: seen, weekday: weekday.map { ForecastEngine.jsRound($0) })
        }
        return out
    }

    /// category-days.ts budgetDays: each day from today to `until`, what your budgets give it, category by category.
    public static func budgetDays(_ months: [BudgetMonth], rhythms: [String: CategoryRhythm], today: Day, until: Day,
                                  spentToday: [String: Cents] = [:], room: [String: Double] = [:], later: [String: Day] = [:]) -> BudgetDays {
        var days: [String: BudgetDay] = [:]
        for d in DayShape.eachDay(today, until) { days[d.iso] = BudgetDay(cents: 0, parts: []) }
        var reserves: [BudgetDays.Reserve] = []
        var over: [BudgetDays.Over] = []
        var todayStart = 0
        // A category's likely runs from today on, on its own rhythm (carried across months).
        var runsOf: [String: [Day]] = [:]
        func runDates(_ r: CategoryRhythm) -> [Day] {
            if let had = runsOf[r.category] { return had }
            var next = r.lastDate!.adding(days: r.everyDays!)
            if next < today { next = today }
            if let wait = later[r.category], next < wait { next = wait }
            var out: [Day] = []
            var d = next
            while d <= until {
                out.append(d)
                d = d.adding(days: r.everyDays!)
            }
            runsOf[r.category] = out
            return out
        }
        for m in months {
            let start = m.start > today ? m.start : today
            let end = m.end < until ? m.end : until
            if start > end || m.mode == .past { continue }
            let ds = DayShape.eachDay(start, end)
            for c in m.everyday.categories {
                let planned = c.planned.reduce(0) { $0 + $1.cents }
                let left = c.budgetCents - c.spentCents - planned
                if left < 0 { over.append(BudgetDays.Over(month: m.start, category: c.category, cents: -left)) }
                let r = rhythms[c.category] ?? CategoryRhythm(category: c.category, kind: .even, seen: 0)
                // Where this category's money goes: a weight per day, and why.
                var weights: [Double]
                let why: (Day) -> String
                if r.kind == .lumpy {
                    if left > 0 { reserves.append(BudgetDays.Reserve(month: m.start, category: c.category, cents: left, kind: .lumpy)) }
                    continue
                } else if r.kind == .runs {
                    let runs = Set(runDates(r).filter { $0 >= start && $0 <= end })
                    // No run likely before the month ends: it's there if you go.
                    if runs.isEmpty {
                        if left > 0 { reserves.append(BudgetDays.Reserve(month: m.start, category: c.category, cents: left, kind: .runs)) }
                        continue
                    }
                    weights = ds.map { runs.contains($0) ? 1 : 0 }
                    why = { _ in "likely, you go about every \(r.everyDays!) days" }
                } else if r.kind == .weekdays, let wk = r.weekday, wk.contains(where: { $0 > 0 }) {
                    weights = ds.map { Double(wk[$0.weekday]) * (room[String($0.weekday)] ?? 1) }
                    // Only days of the week you never spend it on are left: spread it over them.
                    if !weights.contains(where: { $0 > 0 }) { weights = ds.map { _ in 1 } }
                    why = { "usual for \(wd[$0.weekday])" }
                } else {
                    weights = ds.map { _ in 1 }
                    why = { _ in "spread over the days left" }
                }
                func put(_ cents: Cents, from: Int) -> [Cents] {
                    let w = Array(weights[from...])
                    // Its days are behind it this month (the last run was today): the rest is there if you need it.
                    if !w.contains(where: { $0 > 0 }) {
                        if cents > 0 { reserves.append(BudgetDays.Reserve(month: m.start, category: c.category, cents: cents, kind: r.kind)) }
                        return []
                    }
                    return Money.allocate(cents, weights: w)
                }
                func add(_ d: Day, _ cents: Cents) {
                    if cents <= 0 { return }
                    days[d.iso]!.cents += cents
                    days[d.iso]!.parts.append(BudgetDayPart(category: c.category, cents: cents, kind: r.kind, why: why(d)))
                }
                if start == today && m.mode == .now {
                    // Today's share is set as the day began; the days after share what's left once it's used.
                    let spent = max(0, min(spentToday[c.category] ?? 0, c.spentCents))
                    let first = put(max(0, left + spent), from: 0).first ?? 0
                    todayStart += first
                    add(today, max(0, first - spent))
                    let rest = put(max(0, left - max(0, first - spent)), from: 1)
                    for (i, cents) in rest.enumerated() { add(ds[i + 1], cents) }
                } else {
                    for (i, cents) in put(max(0, left), from: 0).enumerated() { add(ds[i], cents) }
                }
            }
        }
        for k in days.keys {
            days[k]!.parts = days[k]!.parts.enumerated().sorted { a, b in
                if a.element.cents != b.element.cents { return a.element.cents > b.element.cents }
                if a.element.category != b.element.category { return a.element.category < b.element.category }
                return a.offset < b.offset
            }.map(\.element)
        }
        return BudgetDays(days: days, reserves: reserves, over: over, todayStartCents: todayStart)
    }

    /// category-days.ts budgetDayReasons: a day's budget in words, biggest first; two or more parts under $3 are one line.
    public static func reasons(_ day: BudgetDay?) -> [String] {
        let parts = day?.parts ?? []
        let small = parts.filter { $0.cents < 300 }
        let main = small.count >= 2 ? parts.filter { $0.cents >= 300 } : parts
        var out = main.map { "\($0.category) $\(ForecastEngine.jsRound(Double($0.cents) / 100)) · \($0.why)" }
        if small.count >= 2 {
            out.append("Small things $\(ForecastEngine.jsRound(Double(small.reduce(0) { $0 + $1.cents }) / 100)) · \(small.map { $0.category.lowercased() }.joined(separator: ", "))")
        }
        return out
    }

    /// category-days.ts emptyDayNote: why a day gets nothing from your budgets (nil when it gets something).
    public static func emptyDayNote(_ b: BudgetDays, date: Day, monthName: String) -> String? {
        if (b.days[date.iso]?.cents ?? 0) > 0 { return nil }
        let month = date.startOfMonth
        let prefix = String(date.iso.prefix(7))
        let rest = b.days.filter { $0.key.hasPrefix(prefix) }.reduce(0) { $0 + $1.value.cents }
        let over = b.over.filter { $0.month == month }.reduce(0) { $0 + $1.cents }
        let aside = b.reserves.filter { $0.month == month }.reduce(0) { $0 + $1.cents }
        if rest == 0 {
            return "\(monthName)'s everyday budgets are used up\(over > 0 ? " ($\(ForecastEngine.jsRound(Double(over) / 100)) over)" : "")\(aside > 0 ? ", apart from $\(ForecastEngine.jsRound(Double(aside) / 100)) set aside for things that come up" : "")."
        }
        return "None of your budgets usually lands on a \(String(wd[date.weekday].dropLast())): what's left of \(monthName) sits on the days you usually spend it."
    }
}
