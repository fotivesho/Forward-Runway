import Foundation

/// One morning's limit, written down so the next day can tell whether you stayed under.
public struct LimitLog: Codable, Sendable, Hashable {
    public var date: Day
    public var cents: Cents
    /// A lean day (harder, so keeping it gets a gold check).
    public var lean: Bool

    public init(date: Day, cents: Cents, lean: Bool) {
        self.date = date
        self.cents = cents
        self.lean = lean
    }
}

/// Staying under your limit, day by day (src/lib/view/streak.ts). Bills, plans already set aside and
/// excluded charges don't count against it: only everyday spending does.
public enum Streaks {
    public struct DayResult: Codable, Sendable, Hashable, Identifiable {
        public var date: Day
        public var limitCents: Cents
        public var spentCents: Cents
        public var under: Bool
        public var lean: Bool
        public var id: Day { date }
    }

    public struct Streak: Codable, Sendable, Hashable {
        /// Days under in a row, up to yesterday.
        public var run: Int
        /// Of the last (up to) 10 recorded days, how many were under.
        public var recentUnder: Int
        public var recentOf: Int
        public var best: Int
        public var results: [DayResult]
    }

    public struct WeekRecap: Codable, Sendable, Hashable {
        public var from: Day
        public var days: [DayResult]
        public var under: Int
        public var spentCents: Cents
        public var limitCents: Cents
    }

    /// The last `days` finished days that have a limit written down, newest last.
    public static func dayResults(_ input: EngineInput, logs: [LimitLog], days: Int = 28) -> [DayResult] {
        var byDate: [Day: LimitLog] = [:]
        for l in logs { byDate[l.date] = l }
        var out: [DayResult] = []
        for k in stride(from: days, through: 1, by: -1) {
            let date = input.today.adding(days: -k)
            guard let log = byDate[date] else { continue }
            let spent = Spending.spentOn(input, date)
            // A dollar of grace: rounding shouldn't break a run.
            out.append(DayResult(date: date, limitCents: log.cents, spentCents: spent, under: spent <= log.cents + 100, lean: log.lean))
        }
        return out
    }

    public static func streak(_ input: EngineInput, logs: [LimitLog]) -> Streak {
        let results = dayResults(input, logs: logs, days: 60)
        // Counting back from yesterday; a day with nothing written down ends the run quietly.
        var byDate: [Day: DayResult] = [:]
        for r in results { byDate[r.date] = r }
        var run = 0
        for k in 1...60 {
            guard let r = byDate[input.today.adding(days: -k)], r.under else { break }
            run += 1
        }
        var best = 0, cur = 0
        for r in results {
            cur = r.under ? cur + 1 : 0
            best = max(best, cur)
        }
        let recent = results.suffix(10)
        return Streak(run: run, recentUnder: recent.filter(\.under).count, recentOf: recent.count, best: best, results: results)
    }

    /// This week, Monday to today: days under, spent against the limits, for the Sunday recap.
    public static func weekRecap(_ input: EngineInput, logs: [LimitLog]) -> WeekRecap {
        let today = input.today
        let monday = today.adding(days: -((today.weekday + 6) % 7))
        let results = dayResults(input, logs: logs, days: 7).filter { $0.date >= monday }
        return WeekRecap(
            from: monday,
            days: results,
            under: results.filter(\.under).count,
            spentCents: results.reduce(0) { $0 + $1.spentCents } + Spending.spentOn(input, today),
            limitCents: results.reduce(0) { $0 + $1.limitCents }
        )
    }
}

extension Streaks {
    public struct DaySpend: Codable, Sendable, Hashable, Identifiable {
        public struct Item: Codable, Sendable, Hashable, Identifiable {
            public var id: String
            public var description: String
            public var cents: Cents
        }
        public var category: String
        public var cents: Cents
        public var items: [Item]
        public var id: String { category }
    }

    /// A day's everyday spending by category (the same charges the streak counts), biggest first (streak.ts daySpendOf).
    public static func daySpend(_ input: EngineInput, date: Day) -> [DaySpend] {
        var by: [String: DaySpend] = [:]
        var order: [String] = []
        for t in input.transactions where Spending.isFlexibleSpend(t) && t.date == date {
            let c = (t.category ?? "").isEmpty ? "Other" : t.category!
            if by[c] == nil { by[c] = DaySpend(category: c, cents: 0, items: []); order.append(c) }
            by[c]!.cents += t.amountCents
            by[c]!.items.append(DaySpend.Item(id: t.id, description: t.description, cents: t.amountCents))
        }
        return order.compactMap { by[$0] }
            .map { g in
                var g = g
                g.items = g.items.stableSorted { a, b in a.cents != b.cents ? a.cents > b.cents : a.id < b.id }
                return g
            }
            .stableSorted { a, b in a.cents != b.cents ? a.cents > b.cents : a.category < b.category }
    }

    public struct History: Codable, Sendable, Hashable {
        /// Every finished day with a limit written down, newest last.
        public var results: [DayResult]
        /// The longest run of days under.
        public var best: Int
        /// Days under, of all those days.
        public var under: Int
        public var of: Int
    }

    /// Your streak further back (about six months), for the pop-up (streak.ts streakHistoryOf).
    public static func history(_ input: EngineInput, logs: [LimitLog], days: Int = 182) -> History {
        let results = dayResults(input, logs: logs, days: days)
        var best = 0, cur = 0
        for r in results {
            cur = r.under ? cur + 1 : 0
            best = max(best, cur)
        }
        return History(results: results, best: best, under: results.filter(\.under).count, of: results.count)
    }
}

extension SampleHousehold {
    /// The sample's last 14 mornings, as the website demo writes them: one day over, two lean days kept.
    public static func limitLogs(_ input: EngineInput) -> [LimitLog] {
        // Oldest first, so a day under carries into the next ones (as on the website's demo).
        var carry = 0
        return (1...14).reversed().map { k in
            let date = input.today.adding(days: -k)
            let spent = input.transactions
                .filter { $0.date == date && $0.direction == .outflow && $0.flexible != false && $0.status == .posted }
                .reduce(0) { $0 + $1.amountCents }
            let cents = k == 9 ? max(0, spent - 2_400) : max(spent + 600 + ((k * 1_700) % 2_900), 3_000 + min(3_000, Int((Double(carry) / 4).rounded())))
            carry = max(0, carry + cents - spent)
            return LimitLog(date: date, cents: cents, lean: k == 4 || k == 11)
        }
    }
}
