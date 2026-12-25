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
    /// A need shown although its budget is used up.
    public var needOnly: Bool?
    /// The part of cents that isn't from the budget: a need topped up to its usual day.
    public var floorCents: Cents?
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
    public struct MonthOver: Codable, Sendable, Hashable {
        public var month: Day
        public var cents: Cents
    }
    /// Keyed by ISO date, today to the end of the forecast.
    public var days: [String: BudgetDay]
    public var reserves: [Reserve]
    /// Categories already past their budget this month (spent + plans ahead), and by how much.
    public var over: [Over]
    /// Months whose budgets are past in total (every category together, plans ahead counted), and by how much.
    public var monthOver: [MonthOver]
    /// Today as the day began: what the budget gave today before today's spending.
    public var todayStartCents: Cents
}

public enum CategoryDays {
    static let wd = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"]
    /// As budgets name it (spending.ts).
    static func nameOf(_ t: OneTimeTransaction) -> String {
        let c = (t.category ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        return c.isEmpty ? "Uncategorized" : c
    }
    static func median(_ xs: [Int]) -> Int {
        let s = xs.sorted()
        return s.isEmpty ? 0 : s[s.count / 2]
    }

    /// category-days.ts categoryRhythms: runs when it's a trip on a steady rhythm (3+ of them, every 4–35
    /// days); lumpy when it's rare (under 6 days in 12 weeks) or two days make up most of it; otherwise by weekday.
    /// category-days.ts monthRhythms: how each category behaves is read once, as of the 1st (like the budget), so a
    /// purchase this month can't change a category's kind, its usual run or its weekday sizes. Only where the
    /// next run falls follows what you really did: a real run this month (half a usual run or more) moves the anchor.
    public static func monthRhythms(_ input: EngineInput, today: Day) -> [String: CategoryRhythm] {
        let month = today.startOfMonth
        var out = rhythms(input, today: month)
        var byCat: [String: [Day: Cents]] = [:]
        for t in input.transactions {
            if t.status != .posted || t.direction != .outflow || t.date < month || t.date >= today || !(t.calendarEventId ?? "").isEmpty
                || t.oneOff != nil || t.flexible == false || t.excluded == true || Patterns.notSpendingTxn(t) { continue }
            byCat[nameOf(t), default: [:]][t.date, default: 0] += t.amountCents
        }
        for (name, r) in out {
            guard r.kind == .runs, let run = r.runCents, run != 0 else { continue }
            if let last = (byCat[name] ?? [:]).filter({ $0.value * 2 >= run }).keys.max() { out[name]?.lastDate = last }
        }
        return out
    }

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
            // Three charges aren't a rhythm, and one that stopped isn't "likely" any more.
            let fresh = !dates.isEmpty && dates[dates.count - 1].days(until: today) <= every * 2
            if dates.count >= 4 && every >= 4 && every <= 35 && steady && fresh {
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
        var monthOver: [BudgetDays.MonthOver] = []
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
        let spentAll = spentToday.values.reduce(0, +)
        struct Line {
            var category: String
            var spentCents: Cents
            var kind: CategoryKind
            var left: Cents
            var weights: [Double]
            var why: (Day) -> String
            /// The most one day takes: about one and a half of a usual one. The rest is set aside. nil: no cap.
            var cap: (Int) -> Cents?
        }
        for m in months {
            let start = m.start > today ? m.start : today
            let end = m.end < until ? m.end : until
            if start > end || m.mode == .past { continue }
            let ds = DayShape.eachDay(start, end)
            // One budget, needs first: what a category is over by comes out of the extras' money left, in
            // proportion. Needs (groceries, transport) are never cut for it, and a need that has used its own
            // budget still gets its usual days.
            // (One-offs are already out of spentCents: they sit in their own row, which gives the days nothing.)
            let raw = m.everyday.categories.map { c in c.oneOffRow == true ? 0 : c.budgetCents - c.spentCents - c.planned.reduce(0) { $0 + $1.cents } }
            let need = m.everyday.categories.map { Insights.isNeedCategory($0.category) }
            let roomLeft = raw.map { max(0, $0) }
            let extras = roomLeft.enumerated().map { need[$0.offset] ? 0 : $0.element }
            let extrasAll = extras.reduce(0, +)
            let overAll = raw.reduce(0) { $0 + max(0, -$1) }
            let cut = overAll > 0 && extrasAll > 0 ? Money.allocate(min(overAll, extrasAll), weights: extras.map(Double.init)) : roomLeft.map { _ in 0 }
            let net = raw.reduce(0, +)
            if net < 0 { monthOver.append(BudgetDays.MonthOver(month: m.start, cents: -net)) }
            var lines: [Line] = []
            func aside(_ category: String, _ kind: CategoryKind, _ cents: Cents) {
                if cents > 0 { reserves.append(BudgetDays.Reserve(month: m.start, category: category, cents: cents, kind: kind)) }
            }
            for (i, c) in m.everyday.categories.enumerated() {
                if raw[i] < 0 { over.append(BudgetDays.Over(month: m.start, category: c.category, cents: -raw[i])) }
                let left = roomLeft[i] - cut[i]
                let r = rhythms[c.category] ?? CategoryRhythm(category: c.category, kind: .even, seen: 0)
                // A need past its budget has nothing to place; its usual days are added below, as every need's floor.
                if need[i] && left <= 0 { continue }
                if r.kind == .lumpy { aside(c.category, .lumpy, left); continue }
                if r.kind == .runs {
                    let runs = Set(runDates(r).filter { $0 >= start && $0 <= end })
                    // No run likely before the month ends: it's there if you go.
                    if runs.isEmpty { aside(c.category, .runs, left); continue }
                    let most: Cents? = (r.runCents ?? 0) > 0 ? ForecastEngine.jsRound(Double(r.runCents!) * 1.5) : nil
                    lines.append(Line(category: c.category, spentCents: c.spentCents, kind: .runs, left: left, weights: ds.map { runs.contains($0) ? 1 : 0 },
                                      why: { _ in "likely, you go about every \(r.everyDays!) days" }, cap: { _ in most }))
                    continue
                }
                let usual: [Double] = r.kind == .weekdays ? ds.map { Double(r.weekday![$0.weekday]) * (room[String($0.weekday)] ?? 1) } : []
                if usual.contains(where: { $0 > 0 }) {
                    lines.append(Line(category: c.category, spentCents: c.spentCents, kind: r.kind, left: left, weights: usual,
                                      why: { "usual for \(wd[$0.weekday])" }, cap: { ForecastEngine.jsRound(usual[$0] * 1.5) }))
                    continue
                }
                // No pattern (or only days of the week you never spend it on are left): spread it.
                lines.append(Line(category: c.category, spentCents: c.spentCents, kind: r.kind == .weekdays ? .even : r.kind, left: left,
                                  weights: ds.map { _ in 1 }, why: { _ in "spread over the days left" }, cap: { _ in nil }))
            }
            func share(_ l: Line, _ cents: Cents, from: Int) -> (got: [Cents], extra: Cents) {
                if cents <= 0 { return ([], 0) }
                let w = Array(l.weights[from...])
                // Its days are behind it this month (the last run was today): the rest is there if you need it.
                if !w.contains(where: { $0 > 0 }) { return ([], cents) }
                let got = Money.allocate(cents, weights: w).enumerated().map { k, x in l.cap(from + k).map { min(x, $0) } ?? x }
                return (got, cents - got.reduce(0, +))
            }
            func add(_ l: Line, _ d: Day, _ cents: Cents) {
                if cents <= 0 { return }
                days[d.iso]!.cents += cents
                days[d.iso]!.parts.append(BudgetDayPart(category: l.category, cents: cents, kind: l.kind, why: l.why(d)))
            }
            if start == today && m.mode == .now {
                // Today's share is set as the day began; everything spent today comes off it, whatever it was on.
                // The days after share what's left once today's is used.
                let firsts = lines.map { l in share(l, l.left + max(0, min(spentToday[l.category] ?? 0, l.spentCents)), from: 0).got.first ?? 0 }
                let began = firsts.reduce(0, +)
                todayStart += began
                let leftToday = max(0, began - spentAll)
                let mine = leftToday > 0 ? Money.allocate(leftToday, weights: firsts.map(Double.init)) : firsts.map { _ in 0 }
                for (i, l) in lines.enumerated() {
                    let now = min(mine[i], l.left)
                    add(l, today, now)
                    let rest = share(l, l.left - now, from: 1)
                    for (k, cents) in rest.got.enumerated() { add(l, ds[k + 1], cents) }
                    aside(l.category, l.kind, rest.extra)
                }
            } else {
                for l in lines {
                    let all = share(l, l.left, from: 0)
                    for (k, cents) in all.got.enumerated() { add(l, ds[k], cents) }
                    aside(l.category, l.kind, all.extra)
                }
            }
            // A need's floor: each of its usual days gets at least its usual size (less what went on it today),
            // whether its budget has a little left or is used up. So going over never makes a day's number rise.
            for (i, c) in m.everyday.categories.enumerated() {
                guard need[i], let r = rhythms[c.category], r.kind == .runs || r.kind == .weekdays else { continue }
                // Its own planned runs ahead (a weekly grocery shop you set up) already hold its days: no floor on top.
                if c.planned.contains(where: { $0.date >= start }) { continue }
                let runsOn: Set<Day>? = r.kind == .runs ? Set(runDates(r)) : nil
                for d in ds {
                    let usual = runsOn.map { $0.contains(d) ? (r.runCents ?? 0) : 0 } ?? (r.weekday?[d.weekday] ?? 0)
                    let want = max(0, usual - (d == today ? (spentToday[c.category] ?? 0) : 0))
                    let at = days[d.iso]!.parts.firstIndex { $0.category == c.category }
                    let more = want - (at.map { days[d.iso]!.parts[$0].cents } ?? 0)
                    if more <= 0 { continue }
                    days[d.iso]!.cents += more
                    if let at {
                        days[d.iso]!.parts[at].cents += more
                        days[d.iso]!.parts[at].floorCents = more
                    } else {
                        days[d.iso]!.parts.append(BudgetDayPart(category: c.category, cents: more, kind: r.kind, why: "a need, past its budget", needOnly: true, floorCents: more))
                    }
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
        return BudgetDays(days: days, reserves: reserves, over: over, monthOver: monthOver, todayStartCents: todayStart)
    }

    /// category-days.ts budgetDayReasons: a day's budget in words, biggest first; two or more parts under $3 are one line.
    /// `limit`: the day's everyday limit when cash makes it less than the budgets give (each part shrinks with it).
    public static func reasons(_ day: BudgetDay?, limit: Cents? = nil) -> [String] {
        var parts = day?.parts ?? []
        if let day, let limit, limit < day.cents, !parts.isEmpty {
            let scaled = limit > 0 ? Money.allocate(limit, weights: parts.map { Double($0.cents) }) : parts.map { _ in 0 }
            for i in parts.indices { parts[i].cents = scaled[i] }
            parts = parts.filter { $0.cents > 0 }
        }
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
        // Over budget is said once, by the pill above the days.
        if over > 0 { return nil }
        if rest == 0 {
            return "\(monthName)'s everyday budgets are used up\(aside > 0 ? ", apart from \(JS.usd(Double(aside))) set aside for things that come up" : "")."
        }
        return "None of your budgets usually lands on a \(String(wd[date.weekday].dropLast())): what's left of \(monthName) sits on the days you usually spend it."
    }

    /// category-days.ts budgetPill: one small coloured pill for a month's budgets. Red when the whole month
    /// is over, yellow when only a category is, nil when all is well.
    public static func budgetPill(over: [BudgetDays.Over], monthOver: [BudgetDays.MonthOver], month: Day, monthName: String) -> BudgetPill? {
        func usd(_ c: Cents) -> String { JS.usd(Double(c)) }
        let cats = over.filter { $0.month == month && $0.cents >= 100 }.sorted { $0.cents != $1.cents ? $0.cents > $1.cents : $0.category < $1.category }
        if let all = monthOver.first(where: { $0.month == month }), all.cents >= 100 {
            return BudgetPill(tone: .red, label: "\(monthName) over · pull back", details:
                ["\(usd(all.cents)) over \(monthName)'s budgets, including upcoming plans"]
                + cats.prefix(3).map { "\($0.category) \(usd($0.cents)) over" }
                + ["Needs like groceries and transport still have their days", "Extras wait for next month, or come from cash"])
        }
        guard let first = cats.first else { return nil }
        return BudgetPill(tone: .yellow, label: cats.count == 1 ? "\(first.category) over" : "\(first.category) +\(cats.count - 1) more over",
                          details: cats.prefix(4).map { "\($0.category) \(usd($0.cents)) over" } + ["It comes out of your other extras", "Your plans are still covered"])
    }
}

/// One small coloured pill; the amounts and what it means sit behind its info button.
public struct BudgetPill: Codable, Sendable, Hashable {
    public enum Tone: String, Codable, Sendable { case red, yellow }
    public var tone: Tone
    public var label: String
    public var details: [String]
}
