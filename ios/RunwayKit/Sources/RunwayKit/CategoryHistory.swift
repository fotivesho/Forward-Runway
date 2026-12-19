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
            let d = ForecastEngine.jsRound(n - a * frac)
            return Versus(text: "\(d > 0 ? "+" : "−")\(JS.usd(Double(abs(d)))) vs pace", tone: p > 0 ? .warn : .brand)
        }
        let pct = ForecastEngine.jsRound((n / a - 1) * 100)
        if abs(pct) < 5 { return Versus(text: "≈ avg", tone: .muted) }
        // Dollars, not percent: what it means for your month.
        return Versus(text: "\(now > avg ? "+" : "−")\(JS.usd(Double(abs(now - avg)))) vs avg", tone: pct > 0 ? .warn : .brand)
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

// MARK: - Trends' Categories list (src/lib/view/category-history.ts categoryRows, periodFrac)

extension CategoryHistory {
    public struct Row: Codable, Sendable, Hashable, Identifiable {
        public var c: String
        public var avg: Cents
        public var now: Cents
        public var total: Cents
        public var id: String { c }
    }

    /// Every category in the months shown, with its amount in `target` against its average, biggest first.
    public static func rows(_ data: [SpendingMonth], target: SpendingMonth) -> [Row] {
        let full = data.filter { !$0.current }
        let names = Set(data.flatMap { $0.categories.keys })
        return names.map { c in
            Row(c: c, avg: avgSince(full, c), now: target.categories[c] ?? 0, total: data.reduce(0) { $0 + ($1.categories[c] ?? 0) })
        }
        .sorted { a, b in
            if a.now != b.now { return a.now > b.now }
            if a.total != b.total { return a.total > b.total }
            return a.c < b.c
        }
    }

    /// How far into a month `today` is: 1 once it's over.
    public static func frac(_ m: SpendingMonth, today: Day) -> Double {
        guard m.current else { return 1 }
        return min(1, Double(m.month.days(until: today) + 1) / Double(m.month.days(until: m.month.endOfMonth) + 1))
    }
}

// MARK: - Everything counted in each category (src/lib/view/budget.ts categoryItems)

public struct CategoryItem: Codable, Sendable, Hashable {
    public var date: Day
    public var label: String
    /// Positive = spent; negative = a refund.
    public var cents: Cents
    public var account: String
    /// From a repeating bill rather than a logged transaction.
    public var repeating: Bool
    public var pending: Bool?
    public var txnId: String?
    /// The repeating bill behind it, to open that bill.
    public var ruleId: String? = nil
}

extension Budget {
    /// Newest first, from `fromDate` (or January 1, whichever is earlier) to today: logged spending, card
    /// refunds, and repeating bills on accounts no bank updates.
    public static func categoryItems(_ input: EngineInput, from fromDate: Day) -> [String: [CategoryItem]] {
        let today = input.today
        let jan1 = Day(year: today.year, month: 1, day: 1)
        let from = fromDate < jan1 ? fromDate : jan1
        var out: [String: [CategoryItem]] = [:]
        let acct = Dictionary(input.accounts.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        for t in input.transactions {
            if t.status != .posted || t.date < from || t.date > today || Patterns.notSpendingTxn(t) { continue }
            guard let a = acct[t.accountId], a.kind != .loan else { continue }
            let cat = Noticed.cat(t)
            if t.direction == .outflow {
                out[cat, default: []].append(CategoryItem(date: t.date, label: t.description, cents: t.amountCents, account: a.name, repeating: false, pending: t.pending, txnId: t.id))
            } else if a.kind == .creditCard || isRefund(t) {
                out[cat, default: []].append(CategoryItem(date: t.date, label: "\(t.description) (refund)", cents: -t.amountCents, account: a.name, repeating: false, txnId: t.id))
            }
        }
        for r in input.rules {
            if r.active == false || (r.toAccountId != nil && r.kind != .loanPayment) { continue }
            if ![.bill, .subscription, .expense, .loanPayment].contains(r.kind) { continue }
            guard let a = acct[r.accountId], a.balanceSource != .bank else { continue }
            let cat = r.kind == .loanPayment ? "Debt" : (r.category ?? r.name)
            for o in Scheduler.occurrences(of: r, overrides: input.overrides, from: from.adding(days: -7), to: today.adding(days: 7)) {
                if o.originalDate < from || o.date > today { continue }
                let paid = String(format: "%02d/%02d", o.date.month, o.date.dayOfMonth)
                out[cat, default: []].append(CategoryItem(date: o.originalDate, label: o.date != o.originalDate ? "\(r.name) (paid \(paid))" : r.name,
                                                          cents: o.amountCents, account: a.name, repeating: true, ruleId: r.id))
            }
        }
        for k in out.keys { out[k] = out[k]!.stableSorted { $0.date > $1.date } }
        return out
    }
}
