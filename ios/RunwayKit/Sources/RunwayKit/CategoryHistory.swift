import Foundation

/// One month of spending by category (src/lib/view/budget.ts spendingReport, by month).
public struct SpendingMonth: Codable, Sendable, Hashable {
    public var month: Day
    public var label: String
    public var current: Bool
    public var categories: [String: Cents]
}

/// One category over time, as its pop-up shows it (src/lib/view/category-history.ts).
public struct CategoryHistory: Codable, Sendable, Hashable {
    public enum Tone: String, Codable, Sendable { case warn, brand, muted }

    public struct Bar: Codable, Sendable, Hashable, Identifiable {
        public var month: Day
        public var label: String
        public var cents: Cents
        public var current: Bool
        public var id: Day { month }
    }

    public struct Versus: Codable, Sendable, Hashable {
        public var text: String
        public var tone: Tone
    }

    public var bars: [Bar]
    public var avgCents: Cents
    public var nowCents: Cents
    public var vs: Versus?
    public var trend: Int?
    public var trendText: String?
    public var trendTone: Tone
    public var trendLabel: String
    public var maxCents: Cents

    static let shortMonths = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

    /// The last `count` months of spending by category, oldest first, from the first with any spending.
    public static func report(_ input: EngineInput, count: Int = 6) -> [SpendingMonth] {
        let month = input.today.startOfMonth
        let months = (0..<count).map { month.adding(months: $0 - count + 1) }
        let rows = Budget.monthlyByCategory(input, months: months).map { m in
            var cats: [String: Cents] = [:]
            for k in m.byCategory.keys { cats[k] = m.byCategory[k] }
            return SpendingMonth(month: m.month, label: shortMonths[m.month.month - 1], current: m.month == month, categories: cats)
        }
        let first = rows.firstIndex { !$0.categories.isEmpty } ?? -1
        return first > 0 ? Array(rows[first...]) : rows
    }

    /// Average of the months from the first with spending in `c`.
    static func avgSince(_ periods: [SpendingMonth], _ c: String) -> Cents {
        guard let first = periods.firstIndex(where: { ($0.categories[c] ?? 0) > 0 }) else { return 0 }
        let list = periods[first...]
        return ForecastEngine.jsRound(Double(list.reduce(0) { $0 + ($1.categories[c] ?? 0) }) / Double(list.count))
    }

    /// This month against the average. `frac`: how far into the month (under 1 while it's still going).
    public static func versus(_ now: Cents, _ avg: Cents, frac: Double = 1) -> Versus? {
        let n = Double(now), a = Double(avg)
        if avg <= 0 { return now > 0 ? Versus(text: "new", tone: .muted) : nil }
        if frac < 1 && n < a * 0.9 {
            if frac < 0.2 { return nil }
            let p = ForecastEngine.jsRound((n / (a * frac) - 1) * 100)
            if abs(p) < 10 { return Versus(text: "on pace", tone: .muted) }
            return Versus(text: "\(p > 0 ? "+" : "−")\(min(abs(p), 999))% vs pace", tone: p > 0 ? .warn : .brand)
        }
        let pct = ForecastEngine.jsRound((n / a - 1) * 100)
        if abs(pct) < 5 { return Versus(text: "≈ avg", tone: .muted) }
        let shown = abs(pct) >= 300 ? "\(Int((n / a).rounded()))×" : "\(pct > 0 ? "+" : "−")\(abs(pct))%"
        return Versus(text: shown, tone: pct > 0 ? .warn : .brand)
    }

    public static func of(_ data: [SpendingMonth], category cat: String, frac: Double = 1) -> CategoryHistory {
        let full = data.filter { !$0.current }
        let avg = avgSince(full, cat)
        let vals = data.map { $0.categories[cat] ?? 0 }
        let first = vals.firstIndex { $0 > 0 } ?? -1
        let shown = first < 0 ? data : Array(data[min(first, max(0, data.count - 3))...])
        let now = data[data.count - 1]
        let nowCents = now.categories[cat] ?? 0
        // Trend: the last three finished months against the three before.
        let doneP = Array(full[min(max(0, first), full.count)...])
        let done = doneP.map { $0.categories[cat] ?? 0 }
        let recent = Array(done.suffix(3))
        let before = Array(done.dropLast(3).suffix(3))
        func span(_ ps: [SpendingMonth]) -> String {
            guard let a = ps.first, let b = ps.last else { return "" }
            return ps.count == 1 ? a.label : "\(a.label)–\(b.label)"
        }
        func mean(_ xs: [Cents]) -> Double { xs.isEmpty ? 0 : Double(xs.reduce(0, +)) / Double(xs.count) }
        let trend: Int? = recent.count >= 2 && before.count >= 2 && mean(before) > 0
            ? ForecastEngine.jsRound((mean(recent) - mean(before)) / mean(before) * 100) : nil
        let steady = trend.map { abs($0) < 10 } ?? true
        let trendText: String? = trend.map { t in
            abs(t) < 10 ? "Steady" : t >= 200 ? "\(ForecastEngine.jsRound(Double(t) / 100 + 1))×" : "\(abs(t))%"
        }
        return CategoryHistory(
            bars: shown.map { Bar(month: $0.month, label: $0.label, cents: $0.categories[cat] ?? 0, current: $0.current) },
            avgCents: avg,
            nowCents: nowCents,
            vs: versus(nowCents, avg, frac: now.current ? frac : 1),
            trend: trend,
            trendText: trendText,
            trendTone: steady ? .muted : (trend ?? 0) > 0 ? .warn : .brand,
            trendLabel: "\(span(Array(doneP.suffix(3)))) vs \(span(Array(doneP.dropLast(3).suffix(3))))",
            maxCents: max(1, avg, shown.map { $0.categories[cat] ?? 0 }.max() ?? 0)
        )
    }
}
