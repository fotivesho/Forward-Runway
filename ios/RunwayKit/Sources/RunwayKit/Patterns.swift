import Foundation

// Port of src/lib/view/patterns.ts (spendModel, predict) and the helpers it uses: mainIncome (view/spend.ts),
// monthlyEquivalent (view/dashboard.ts) and notSpendingTxn (categories.ts). It learns your everyday rhythm from
// past spending: a daily rate, weekday and payday multipliers, and big rare costs kept out of the rate.

public struct LumpyCost: Codable, Sendable, Hashable {
    public var category: String
    /// Typical amount each time.
    public var avgCents: Cents
    /// Typical days between them.
    public var everyDays: Int
    public var lastDate: Day
    /// When the next one is likely.
    public var nextAround: Day
    /// What to set aside each month so it never surprises you.
    public var monthlyCents: Cents
}

public struct SpendModel: Codable, Sendable, Hashable {
    public struct CategoryRate: Codable, Sendable, Hashable {
        public var category: String
        /// Not rounded, as on the web.
        public var perDayCents: Double
    }

    public var from: Day
    /// Days of history learned from.
    public var days: Int
    /// Everyday spending per day on an average day.
    public var perDayCents: Cents
    public var byCategory: [CategoryRate]
    /// Multiplier per weekday (0 = Sunday). 1 = an average day.
    public var weekday: [Double]
    /// Multiplier for payday and the two days after.
    public var payday: Double
    public var paydays: [Day]
    public var lumpy: [LumpyCost]
    /// Categories left to the forecast (bills, repeating items) or to lumpy costs.
    public var excluded: [String]
    /// The most one purchase counts for in a category (the top of its own range); absent: no cap.
    public var caps: [String: Cents]
    /// Rare, big categories: kept out of the daily rate.
    public var rare: [String]
    /// The top of the range of all your everyday purchases: the cap for a category with too little history of its own.
    public var capAll: Cents?
    /// Yearly memory, January first: how each month ran against your average month (1 = average). Only with
    /// 13+ full months of history.
    public var season: [Double]?
}

public struct Prediction: Sendable, Hashable {
    public struct CategoryCents: Codable, Sendable, Hashable {
        public var category: String
        public var cents: Cents
    }

    public var totalCents: Cents
    public var byCategory: [CategoryCents]
    public var byDay: [Day: Cents]
    /// Big rare costs likely in this range.
    public var lumpy: [LumpyCost]
}

public enum Patterns {
    /// Payday and the two days after it.
    static let paydayWindow = 3
    static let scheduledKinds: Set<RuleKind> = [.bill, .subscription, .loanPayment, .expense]
    static let notSpending: Set<String> = ["Card payment", "Transfer"]

    /// Not spending: a transfer, a card payment, or excluded.
    static func notSpendingTxn(_ t: OneTimeTransaction) -> Bool {
        (t.category.map { notSpending.contains($0) } ?? false) || t.excluded == true
    }

    /// The web's monthlyEquivalent; nil where the web returns undefined (yearly).
    public static func monthlyEquivalent(_ rule: RecurringRule) -> Cents? {
        switch rule.schedule.frequency {
        case .weekly: return ForecastEngine.jsRound(Double(rule.amountCents * 52) / 12)
        case .biweekly: return ForecastEngine.jsRound(Double(rule.amountCents * 26) / 12)
        case .semimonthly: return rule.amountCents * 2
        case .monthly: return rule.amountCents
        case .once: return 0
        }
    }

    /// Your main paycheck: the biggest repeating income.
    public static func mainIncome(_ input: EngineInput) -> RecurringRule? {
        let income = input.rules.filter { $0.kind == .income && $0.active != false && $0.schedule.frequency != .once }
        // JS sorts by (b - a); undefined (NaN) compares as equal.
        return income.stableSorted { a, b in
            guard let x = monthlyEquivalent(a), let y = monthlyEquivalent(b) else { return false }
            return x > y
        }.first
    }

    static func scheduledCategories(_ input: EngineInput) -> [String] {
        var out: [String] = []
        for r in input.rules where r.active != false && scheduledKinds.contains(r.kind) && r.toAccountId == nil {
            let c = r.kind == .loanPayment ? "Debt" : (r.category ?? r.name)
            if !out.contains(c) { out.append(c) }
        }
        return out
    }

    /// Spending the forecast doesn't already know about: not bills, not plans, not transfers.
    static func everyday(_ input: EngineInput, from: Day, to: Day) -> [OneTimeTransaction] {
        let scheduled = Set(scheduledCategories(input))
        return input.transactions.filter { t in
            t.status == .posted && t.direction == .outflow && t.date >= from && t.date <= to
                && (t.calendarEventId ?? "").isEmpty && (t.oneOff ?? "").isEmpty && !notSpendingTxn(t) && !scheduled.contains(t.category ?? "Other")
        }
    }

    static func shrink(_ raw: Double, _ n: Int, _ k: Double = 6) -> Double {
        min(3, max(0.3, (raw * Double(n) + k) / (Double(n) + k)))
    }

    static func paydayList(_ input: EngineInput, from: Day, to: Day) -> [Day] {
        guard let rule = mainIncome(input) else { return [] }
        return Scheduler.occurrences(of: rule, overrides: input.overrides, from: from, to: to).map(\.date)
    }

    /// Learn your everyday rhythm from up to the last 90 days. Nil with under three weeks of history.
    /// usual.ts historyStart: the first day there's any posted activity.
    public static func historyStart(_ txns: [OneTimeTransaction], today: Day) -> Day? {
        txns.filter { $0.status == .posted && $0.date < today }.map(\.date).min()
    }

    /// usual.ts knownWeeks: weeks of history behind an average, at least 1, at most `max`.
    public static func knownWeeks(_ txns: [OneTimeTransaction], today: Day, max top: Double) -> Double {
        guard let first = historyStart(txns, today: today) else { return top }
        return min(top, max(1, Double(first.days(until: today)) / 7))
    }

    /// usual.ts usualCap: the most one purchase counts for in a usual.
    public static func usualCap(_ amounts: [Cents]) -> Double {
        if let fence = SmartEstimate.highFence(amounts) { return Double(ForecastEngine.jsRound(fence)) }
        if amounts.count < 3 { return .infinity }
        let s = amounts.sorted()
        return Double(s[s.count / 2] * 3)
    }

    public static func spendModel(_ input: EngineInput, today: Day, windowDays: Int = 90) -> SpendModel? {
        let end = today.adding(days: -1)
        guard let earliest = everyday(input, from: today.adding(days: -400), to: end).map(\.date).min() else { return nil }
        let windowStart = end.adding(days: -(windowDays - 1))
        let from = earliest > windowStart ? earliest : windowStart
        let days = from.days(until: end) + 1
        if days < 21 { return nil }

        // Big, rare costs: kept out of the daily rate, predicted on their own.
        let longFrom = today.adding(days: -365)
        var catOrder: [String] = []
        var byCatLong: [String: [OneTimeTransaction]] = [:]
        for t in everyday(input, from: longFrom, to: end) {
            let c = t.category ?? "Other"
            if byCatLong[c] == nil { catOrder.append(c) }
            byCatLong[c, default: []].append(t)
        }
        var lumpy: [LumpyCost] = []
        var rare: [String] = []
        for category in catOrder {
            let list = byCatLong[category]!
            let amounts = list.map(\.amountCents).sorted()
            let median = amounts[amounts.count / 2]
            if list.count > 8 || median < 10_000 { continue }
            rare.append(category)
            if list.count < 2 { continue }
            let dates = Array(Set(list.map(\.date))).sorted()
            let gaps = zip(dates, dates.dropFirst()).map { $0.days(until: $1) }
            let everyDays = ForecastEngine.jsRound(Double(gaps.reduce(0, +)) / Double(gaps.count))
            if everyDays < 40 { continue }
            // The middle one, not the mean: one huge repair doesn't set what the next is "usually around".
            let mid = amounts.count / 2
            let avgCents = amounts.count % 2 == 1 ? amounts[mid] : ForecastEngine.jsRound(Double(amounts[mid - 1] + amounts[mid]) / 2)
            let lastDate = dates[dates.count - 1]
            var nextAround = lastDate.adding(days: everyDays)
            if nextAround < today { nextAround = today.adding(days: 7) }
            lumpy.append(LumpyCost(category: category, avgCents: avgCents, everyDays: everyDays, lastDate: lastDate, nextAround: nextAround,
                                   monthlyCents: ForecastEngine.jsRound(Double(avgCents) * 30.4 / Double(everyDays))))
        }

        // One unusually big purchase is evened out to the top of its category's own range (usual.ts).
        let rareSet = Set(rare)
        let raw = everyday(input, from: from, to: end).filter { !rareSet.contains($0.category ?? "Other") }
        var capOf: [String: Double] = [:]
        for t in raw {
            let c = t.category ?? "Other"
            if capOf[c] == nil { capOf[c] = usualCap(raw.filter { ($0.category ?? "Other") == c }.map(\.amountCents)) }
        }
        let txns = raw.map { t -> OneTimeTransaction in
            var x = t
            x.amountCents = Cents(min(Double(t.amountCents), capOf[t.category ?? "Other"]!))
            return x
        }
        let total = txns.reduce(0) { $0 + $1.amountCents }
        var daily: [Day: Cents] = [:]
        var cats: [(String, Cents)] = []
        for t in txns {
            daily[t.date, default: 0] += t.amountCents
            let c = t.category ?? "Other"
            if let i = cats.firstIndex(where: { $0.0 == c }) { cats[i].1 += t.amountCents } else { cats.append((c, t.amountCents)) }
        }

        let paydays = paydayList(input, from: from.adding(days: -20), to: today.adding(days: 400))
        func inWindow(_ d: Day) -> Bool { paydays.contains { d >= $0 && $0.days(until: d) < paydayWindow } }
        let all = Day.range(from, through: end)
        let normal = all.filter { !inWindow($0) }
        func mean(_ ds: [Day]) -> Double { ds.isEmpty ? 0 : Double(ds.reduce(0) { $0 + (daily[$1] ?? 0) }) / Double(ds.count) }
        // JS: mean(normal) || total / days || 1 (0 and NaN fall through).
        var base = mean(normal)
        if base == 0 || base.isNaN { base = Double(total) / Double(days) }
        if base == 0 || base.isNaN { base = 1 }
        let weekday = (0..<7).map { w -> Double in
            let ds = normal.filter { $0.weekday == w }
            return shrink(mean(ds) / base, ds.count)
        }
        let pdDays = all.filter(inWindow)
        let payday = pdDays.count >= paydayWindow ? shrink(mean(pdDays) / base, pdDays.count) : 1

        var excluded = scheduledCategories(input)
        for c in rare where !excluded.contains(c) { excluded.append(c) }
        return SpendModel(
            from: from,
            days: days,
            perDayCents: ForecastEngine.jsRound(Double(total) / Double(days)),
            byCategory: cats.map { SpendModel.CategoryRate(category: $0.0, perDayCents: Double($0.1) / Double(days)) }
                .stableSorted { $0.perDayCents > $1.perDayCents },
            weekday: weekday,
            payday: payday,
            paydays: paydays,
            lumpy: lumpy.stableSorted { $0.nextAround < $1.nextAround },
            excluded: excluded,
            caps: capOf.filter { $0.value.isFinite }.mapValues { Cents($0) },
            rare: rare.sorted(),
            capAll: { let c = usualCap(raw.map(\.amountCents)); return c.isFinite ? Cents(c) : nil }(),
            season: { let capAll = usualCap(raw.map(\.amountCents)); return seasonOf(input, today: today, rare: Set(rare)) { capOf[$0] ?? capAll } }()
        )
    }

    /// The day's weight within its week and pay cycle.
    static func dayWeight(_ m: SpendModel, _ d: Day) -> Double {
        m.paydays.contains { d >= $0 && $0.days(until: d) < paydayWindow } ? m.payday : m.weekday[d.weekday]
    }

    /// That, times how its month ran last year (the history's own months divide back out in `norm`).
    static func weightOf(_ m: SpendModel, _ d: Day) -> Double {
        dayWeight(m, d) * (m.season?[d.month - 1] ?? 1)
    }

    /// patterns.ts seasonOf: each calendar month's everyday spending per day against the average of the last
    /// twelve full months, moved halfway from average, within 0.75–1.5. Needs thirteen full months.
    static func seasonOf(_ input: EngineInput, today: Day, rare: Set<String>, cap: (String) -> Double) -> [Double]? {
        let first = today.startOfMonth
        let months = (0..<13).map { first.adding(months: -($0 + 1)).startOfMonth }
        // The history has to reach back before the oldest of those months, or that month is only part of one.
        if everyday(input, from: months[12].adding(days: -31), to: months[12].adding(days: -1)).isEmpty { return nil }
        let txns = everyday(input, from: months[12], to: first.adding(days: -1)).filter { !rare.contains($0.category ?? "Other") }
        // One unusually big purchase counts for no more than the top of its category's range, and a category
        // for no more than twice its own middle month (a week away in March isn't a season you repeat).
        var byCat: [String: [Double]] = [:]
        for x in txns {
            guard let k = months.firstIndex(where: { x.date >= $0 && x.date <= $0.endOfMonth }) else { continue }
            let c = x.category ?? "Other"
            byCat[c, default: [Double](repeating: 0, count: 13)][k] += min(Double(x.amountCents), cap(c))
        }
        var sums = [Double](repeating: 0, count: 13)
        for arr in byCat.values {
            let top = arr.sorted()[6] * 2
            for k in 0..<13 { sums[k] += min(arr[k], top) }
        }
        var rate = months.enumerated().map { k, mm in sums[k] / Double(mm.days(until: mm.endOfMonth) + 1) }
        if rate.contains(where: { $0 <= 0 }) { return nil }
        // A steady rise or fall across the year isn't a season: take the drift out first; too much, no memory.
        // A straight line through all thirteen months (in ratios) gives the drift.
        let ys = rate.map { log($0) }
        let my = ys.reduce(0, +) / 13
        let slope = ys.enumerated().reduce(0.0) { $0 + Double($1.offset - 6) * ($1.element - my) } / 182
        let drift = exp(-12 * slope)
        if drift < 0.5 || drift > 2 { return nil }
        for k in 0..<12 { rate[k] = rate[k] * exp(-slope * Double(k)) }
        let avg = rate.prefix(12).reduce(0, +) / 12
        var out = [Double](repeating: 1, count: 12)
        for k in 0..<12 {
            let x = 1 + (rate[k] / avg - 1) * 0.5
            out[months[k].month - 1] = Double(ForecastEngine.jsRound(min(1.5, max(0.75, x)) * 1000)) / 1000
        }
        return out
    }

    /// The average weight over the history, so predictions add up to the same total as the past.
    static func norm(_ m: SpendModel) -> Double {
        let ds = Day.range(m.from, through: m.from.adding(days: m.days - 1))
        let v = ds.reduce(0.0) { $0 + weightOf(m, $1) } / Double(ds.count)
        return v == 0 || v.isNaN ? 1 : v
    }

    /// Everyday spending you'll likely have from `start` to `end`, day by day and by category.
    public static func predict(_ m: SpendModel, start: Day, end: Day) -> Prediction {
        let n = norm(m)
        var byDay: [Day: Cents] = [:]
        var weights = 0.0
        var total = 0
        for d in Day.range(start, through: end) {
            let w = weightOf(m, d) / n
            weights += w
            let c = ForecastEngine.jsRound(Double(m.perDayCents) * w)
            byDay[d] = c
            total += c
        }
        let byCategory = m.byCategory.map { Prediction.CategoryCents(category: $0.category, cents: ForecastEngine.jsRound($0.perDayCents * weights)) }
            .filter { $0.cents >= 100 }
        let lumpy = m.lumpy.filter { $0.nextAround >= start && $0.nextAround <= end }
        return Prediction(totalCents: total, byCategory: byCategory, byDay: byDay, lumpy: lumpy)
    }
}

// MARK: - Real line (src/lib/view/real-line.ts)

/// Your cash with real life in it: the forecast minus the everyday spending you usually do, taken out of
/// cash when it actually leaves (debit the same day, card purchases when their statement is paid).
public struct RealLine: Sendable, Hashable {
    /// Each forecast day's closing cash, less everyday life.
    public var real: [Cents]
    /// Everyday spending expected over the forecast.
    public var everyday: Cents
    public var low: LowPoint
    /// False with under three weeks of history: the line is the forecast alone.
    public var hasModel: Bool
    public var byDay: [Day: Cents]

    public static func compute(_ input: EngineInput, _ f: Forecast) -> RealLine {
        let model = Patterns.spendModel(input, today: input.today)
        let p = model.map { Patterns.predict($0, start: input.today, end: f.endDate) }
        let byDay = p?.byDay ?? [:]
        let everyday = f.days.reduce(0) { $0 + (byDay[$1.date] ?? 0) }
        let cash = EverydayCash.compute(input, f) { byDay[$0] ?? 0 }
        let real = f.days.indices.map { f.days[$0].closingCents - cash.cumulative[$0] }
        var low = 0
        for i in real.indices where real[i] < real[low] { low = i }
        return RealLine(real: real, everyday: everyday, low: LowPoint(date: f.days[low].date, cents: real[low]), hasModel: p != nil, byDay: byDay)
    }
}

/// Why the lowest day is as low as it is (real-line.ts lowWhy): today's cash, then each kind of money in and out up
/// to that day. Every row is whole dollars and they add up to the low as shown (everyday spending takes the rounding).
public enum LowWhy {
    public struct Row: Codable, Sendable, Hashable {
        public var key: String
        public var label: String
        /// Whole dollars, in cents; signed (money in +, out −).
        public var cents: Cents
    }

    private static func whole(_ c: Cents) -> Cents { ForecastEngine.jsRound(Double(c) / 100) * 100 }

    public static func rows(_ input: EngineInput, _ f: Forecast, byDay: [Day: Cents], lowDate: Day) -> [Row] {
        guard let li = f.days.firstIndex(where: { $0.date == lowDate }) else { return [] }
        var pay: Cents = 0, bills: Cents = 0, cards: Cents = 0, savings: Cents = 0, other: Cents = 0
        for d in f.days[...li] {
            for it in d.items {
                let c = it.cashEffectCents
                if c == 0 { continue }
                switch rowKey(it) {
                case "pay": pay += c
                case "cards": cards += c
                case "savings": savings += c
                case "bills": bills += c
                default: other += c
                }
            }
        }
        let cash = EverydayCash.compute(input, f) { byDay[$0] ?? 0 }
        let plans = cash.plansCumulative[li]
        let low = f.days[li].closingCents - cash.cumulative[li]
        var rows = [
            Row(key: "start", label: "In checking today", cents: whole(f.days[0].openingCents)),
            Row(key: "pay", label: "Paychecks", cents: whole(pay)),
            Row(key: "bills", label: "Bills and subscriptions", cents: whole(bills)),
            Row(key: "cards", label: "Card bills: what's on your cards now, plus bills charged to them", cents: whole(cards)),
            Row(key: "savings", label: "To savings", cents: whole(savings)),
            Row(key: "other", label: "Other money in and out", cents: whole(other)),
            Row(key: "plans", label: "Plans paid from checking", cents: -whole(plans)),
        ]
        let known = rows.reduce(0) { $0 + $1.cents }
        rows.append(Row(key: "everyday", label: "Usual everyday spending, plus plans on cards", cents: whole(low) - known))
        return rows.filter { $0.key == "start" || $0.cents != 0 }
    }
}

extension LowWhy {
    /// Which row of the breakdown a forecast item counts in (real-line.ts rowKey).
    static func rowKey(_ it: ForecastItem) -> String {
        if it.kind == .income && it.source == .rule { return "pay" }
        if it.kind == .cardPayment || it.source == .cardStatement || it.source == .cardProjected { return "cards" }
        if it.kind == .savingsTransfer || it.kind == .goalReserve { return "savings" }
        if it.source == .rule && [.bill, .subscription, .loanPayment, .expense].contains(it.kind) { return "bills" }
        return "other"
    }

    /// real-line.ts lowSoon: the scheduled money in and out over the next two weeks, by day and row (whole dollars),
    /// so the next visit can tell a bill or paycheck that cleared from what you spent.
    public static func soon(_ f: Forecast, days: Int = 14) -> [LowSeen.Soon] {
        var out: [LowSeen.Soon] = []
        for d in f.days.prefix(days) {
            var m: [String: Cents] = [:]
            for it in d.items where it.cashEffectCents != 0 { m[rowKey(it), default: 0] += it.cashEffectCents }
            for k in ["pay", "bills", "cards", "savings", "other"] {
                let c = whole(m[k] ?? 0)
                if c != 0 { out.append(.init(date: d.date, key: k, cents: c)) }
            }
        }
        return out
    }
}

/// A lowest day and its breakdown, as seen on one day (real-line.ts LowSeen), kept so the next visit can say what moved.
public struct LowSeen: Codable, Sendable, Hashable {
    public struct Soon: Codable, Sendable, Hashable {
        public var date: Day
        public var key: String
        public var cents: Cents
    }
    public var day: Day
    public var date: Day
    public var rows: [LowWhy.Row]
    /// The next two weeks' scheduled money in and out (LowWhy.soon).
    public var soon: [Soon]?
    public init(day: Day, date: Day, rows: [LowWhy.Row], soon: [Soon]? = nil) { self.day = day; self.date = date; self.rows = rows; self.soon = soon }
}

public struct LowMove: Codable, Sendable, Hashable {
    public var cents: Cents
    public var text: String
}

extension LowWhy {
    private static let movedLabel = ["pay": "paychecks", "bills": "bills", "cards": "card bills", "savings": "savings", "other": "other money", "plans": "plans"]

    /// real-line.ts lowMoved: how much your lowest point moved since you last looked, and the two biggest reasons.
    /// Today's cash and usual spending count as one ("your spending"). When the lowest day moved, the reasons come
    /// from today's breakdown up to the old day. Nil when it moved less than $10.
    public static func moved(_ prev: LowSeen, _ now: LowSeen, nowAtPrev: [Row]? = nil) -> LowMove? {
        let diff = now.rows.reduce(0) { $0 + $1.cents } - prev.rows.reduce(0) { $0 + $1.cents }
        if abs(diff) < 1_000 || prev.day >= now.day { return nil }
        func group(_ rows: [Row]) -> [String: Cents] {
            var m: [String: Cents] = [:]
            for r in rows { m[r.key == "start" || r.key == "everyday" ? "spending" : r.key, default: 0] += r.cents }
            return m
        }
        var a = group(prev.rows)
        // A bill or paycheck that cleared since then is in today's cash now, not still ahead: count it that way on both
        // sides, so "your spending" is only what you spent against usual.
        for x in prev.soon ?? [] where x.date >= prev.day && x.date < now.day {
            a[x.key, default: 0] -= x.cents
            a["spending", default: 0] += x.cents
        }
        let b = group(prev.date == now.date ? now.rows : (nowAtPrev ?? now.rows))
        let keys = Set(a.keys).union(b.keys).sorted()
        var moves: [(k: String, d: Cents)] = []
        for k in keys {
            let d: Cents = (b[k] ?? 0) - (a[k] ?? 0)
            if abs(d) >= 500 && (d > 0) == (diff > 0) { moves.append((k, d)) }
        }
        moves.sort { x, y in abs(x.d) != abs(y.d) ? abs(x.d) > abs(y.d) : x.k < y.k }
        var parts: [String] = []
        for m in moves.prefix(2) {
            if m.k == "spending" {
                parts.append("you spent \(AffordText.dollars(abs(m.d))) \(m.d > 0 ? "less" : "more") than usual")
            } else {
                parts.append((movedLabel[m.k] ?? m.k) + " " + (m.d > 0 ? "+" : "−") + AffordText.dollars(abs(m.d)))
            }
        }
        let when = prev.date == now.date ? "" : " (now \(now.date.short))"
        let since = prev.day.days(until: now.day) == 1 ? "yesterday" : "your last visit"
        let tail = parts.isEmpty ? "" : ": " + parts.joined(separator: ", ")
        let amount = AffordText.dollars(abs(diff))
        return LowMove(cents: diff, text: "Your lowest point is \(amount) \(diff > 0 ? "higher" : "lower") than \(since)\(when)\(tail).")
    }
}

// Port of patterns.ts forecastGrade / gradeLine: how close last week's everyday forecast was.
extension Patterns {
    public struct ForecastGrade: Codable, Sendable, Hashable {
        public let from: Day
        public let to: Day
        public let expectedCents: Cents
        public let actualCents: Cents
        /// How far off, as a share of what it expected (0.08 = 8%).
        public let off: Double
        /// "spot on", "close" or "off".
        public let grade: String
    }

    public static func grade(_ input: EngineInput, today: Day) -> ForecastGrade? {
        let from = today.adding(days: -7), to = today.adding(days: -1)
        guard let m = spendModel(input, today: from) else { return nil }
        let expected = predict(m, start: from, end: to).totalCents
        if expected < 1_000 { return nil }
        let rare = Set(m.lumpy.map(\.category))
        let actual = everyday(input, from: from, to: to).filter { !rare.contains($0.category ?? "Other") }.reduce(0) { $0 + $1.amountCents }
        let off = Double(ForecastEngine.jsRound(Double(abs(actual - expected)) / Double(expected) * 100)) / 100
        return ForecastGrade(from: from, to: to, expectedCents: expected, actualCents: actual, off: off,
                             grade: off <= 0.1 ? "spot on" : off <= 0.25 ? "close" : "off")
    }

    /// "Last week we expected about $420 of everyday spending. You spent $455: close (8% off)."
    public static func gradeLine(_ g: ForecastGrade) -> String {
        let usd = AffordText.dollars
        let pct = ForecastEngine.jsRound(g.off * 100)
        let how = g.grade == "spot on" ? "spot on" : g.grade == "close" ? "close (\(pct)% off)" : "\(pct)% \(g.actualCents > g.expectedCents ? "more" : "less") than expected"
        return "Last week we expected about \(usd(g.expectedCents)) of everyday spending. You spent \(usd(g.actualCents)): \(how)."
    }
}

// Port of patterns.ts weekCheck / checkInText: last week's forecast against what happened, day by day,
// and the day that ran furthest over its share, with the reason.
extension Patterns {
    public struct WeekMiss: Codable, Sendable, Hashable {
        public struct Reason: Codable, Sendable, Hashable {
            /// "plan", "unplanned" or "spread".
            public let kind: String
            public let title: String?
            public let plannedCents: Cents?
            public let cents: Cents?
            public let description: String?
            public let count: Int?
        }
        public let date: Day
        /// What the forecast expected that day, and what you spent.
        public let expectedCents: Cents
        public let actualCents: Cents
        public let reason: Reason
    }

    public struct WeekCheck: Codable, Sendable, Hashable {
        public struct DayCheck: Codable, Sendable, Hashable, Identifiable {
            public let date: Day
            public let expectedCents: Cents
            public let actualCents: Cents
            public var id: Day { date }
        }
        public let days: [DayCheck]
        /// The day furthest over what the forecast expected, and why ($10 or more over; even in a week that came in under).
        public let miss: WeekMiss?
    }

    public struct CheckInText: Codable, Sendable, Hashable {
        public let headline: String
        public let miss: String?
        public let note: String?
    }

    /// `plans`: finished plans and the charges they matched (PlanResults.of).
    public static func weekCheck(_ input: EngineInput, grade g: ForecastGrade, plans: [PlanResult]) -> WeekCheck? {
        guard let m = spendModel(input, today: g.from) else { return nil }
        let p = predict(m, start: g.from, end: g.to)
        let rare = Set(m.lumpy.map(\.category))
        let txns = everyday(input, from: g.from, to: g.to).filter { !rare.contains($0.category ?? "Other") }
        let days = Day.range(g.from, through: g.to).map { d in
            WeekCheck.DayCheck(date: d, expectedCents: p.byDay[d] ?? 0, actualCents: txns.filter { $0.date == d }.reduce(0) { $0 + $1.amountCents })
        }
        guard var worst = days.first else { return WeekCheck(days: days, miss: nil) }
        // The day furthest over its share; ties go to the earlier day.
        for d in days.dropFirst() where d.actualCents - d.expectedCents > worst.actualCents - worst.expectedCents { worst = d }
        let gap = worst.actualCents - worst.expectedCents
        if gap < 1_000 { return WeekCheck(days: days, miss: nil) }
        let day = txns.filter { $0.date == worst.date }.stableSorted { a, b in a.amountCents != b.amountCents ? a.amountCents > b.amountCents : a.id < b.id }
        guard let top = day.first else { return WeekCheck(days: days, miss: nil) }
        let plan = plans.first { $0.actual?.txnId == top.id }
        // One charge explains it when it's at least half the gap.
        let one = top.amountCents * 2 >= gap
        let reason: WeekMiss.Reason
        if one, let plan {
            reason = .init(kind: "plan", title: plan.title, plannedCents: plan.plannedCents, cents: top.amountCents, description: top.description, count: nil)
        } else if one {
            reason = .init(kind: "unplanned", title: nil, plannedCents: nil, cents: top.amountCents, description: top.description, count: nil)
        } else {
            reason = .init(kind: "spread", title: nil, plannedCents: nil, cents: nil, description: nil, count: day.count)
        }
        return WeekCheck(days: days, miss: WeekMiss(date: worst.date, expectedCents: worst.expectedCents, actualCents: worst.actualCents, reason: reason))
    }

    static let weekdayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]

    /// "Close: $49 under the forecast" · "Saturday was $72 more than expected: Dinner with Jordan at Osteria Nove, $91."
    public static func checkInText(_ g: ForecastGrade, _ c: WeekCheck) -> CheckInText {
        let usd = AffordText.dollars
        let diff = g.actualCents - g.expectedCents
        let headline = g.grade == "spot on" ? "Spot on"
            : g.grade == "close" ? "Close: \(usd(abs(diff))) \(diff > 0 ? "over" : "under") the forecast"
            : "\(usd(abs(diff))) \(diff > 0 ? "more" : "less") than expected"
        guard let m = c.miss else { return CheckInText(headline: headline, miss: nil, note: nil) }
        let lead = "\(weekdayNames[m.date.weekday]) was \(usd(m.actualCents - m.expectedCents)) more than expected"
        let r = m.reason
        switch r.kind {
        case "plan":
            let extra = (r.cents ?? 0) - (r.plannedCents ?? 0)
            return CheckInText(headline: headline, miss: "\(lead): \(r.title ?? ""), \(usd(r.cents ?? 0)).",
                               note: "It was a plan, so the money was set aside.\(extra >= 200 ? " It came to \(usd(extra)) more than planned." : "")")
        case "unplanned":
            return CheckInText(headline: headline, miss: "\(lead), mostly \(usd(r.cents ?? 0)) at \(r.description ?? "") (not a plan).",
                               note: "Put things like this on your calendar and your limit sets money aside first.")
        default:
            return CheckInText(headline: headline, miss: "\(lead), across \(r.count ?? 0) buys.", note: "No one big charge: just a busier day than usual.")
        }
    }
}
