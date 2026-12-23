import Foundation

// A line-for-line port of the website's src/lib/view/spend-today.ts:
// today's number with both rules in it. Cash is the ceiling, your budget sets the pace.
// Checked against fixtures written by the web (ios-golden.test.ts → spend-today.json).

public struct SpendToday: Codable, Sendable, Hashable {
    public enum Status: String, Codable, Sendable { case none, onTrack = "on_track", hot, over, tight }
    public enum By: String, Codable, Sendable { case cash, budget }

    /// What to show: the lower of cash and budget.
    public var cents: Cents
    /// What cash allows today.
    public var cashCents: Cents
    /// What keeps you on budget today (nil without everyday budgets, or outside this month).
    public var budgetCents: Cents?
    /// Which one set today's number.
    public var by: By
    /// How the month is going.
    public var status: Status
    /// Everyday budgets this month, added up.
    public var budgetTotalCents: Cents
    /// Budget left after what's spent and what's planned (negative: over).
    public var leftCents: Cents
    /// Spent against where an even pace would be by today (positive: ahead).
    public var aheadCents: Cents
    /// About how much a day keeps you on budget from here.
    public var perDayCents: Cents
    /// Days left in the month, today included.
    public var daysLeft: Int
    /// Plans set aside for today, inside today's number.
    public var plannedTodayCents: Cents = 0
    /// A weekday you gave more room: each later day's share of the pace (they average 1). Nil: even.
    public var room: [String: Double]? = nil
    /// Each later day's budget, category by category (CategoryDays): with it, a day's limit is this
    /// (cash allowing), in any month ahead.
    public var days: [String: Cents]? = nil

    /// spend-today.ts spendToday.
    public static func of(_ m: BudgetMonth, today: Day, cashCents: Cents, cashTight: Bool = false, spentTodayCents: Cents = 0, room: [String: Double] = [:], byCategory: BudgetDays? = nil) -> SpendToday {
        let cash = max(0, cashCents)
        // Budgets against what's spent in them; the month's one-offs (their own row) are aside: cash covers those.
        let cats = m.everyday.categories.filter { $0.oneOffRow != true }
        let budget = cats.reduce(0) { $0 + $1.budgetCents }
        let spent = cats.reduce(0) { $0 + $1.spentCents }
        let planned = cats.reduce(0) { $0 + $1.plannedCents }
        let plannedToday = cats.reduce(0) { t, c in t + c.planned.filter { $0.date == today }.reduce(0) { $0 + $1.cents } }
        let daysLeft = max(1, today.days(until: m.end) + 1)
        if m.mode != .now || budget <= 0 {
            return SpendToday(cents: cash, cashCents: cash, budgetCents: nil, by: .cash, status: cashTight ? .tight : .none,
                              budgetTotalCents: budget, leftCents: 0, aheadCents: 0, perDayCents: 0, daysLeft: daysLeft)
        }
        let left = budget - spent - planned
        // Today's allowance is set as the day began; what you spend today comes off it (spend-today.ts).
        let spentToday = max(0, min(spentTodayCents, spent))
        let perStart = max(0, left + spentToday) / Cents(daysLeft)
        let budgetToday = max(0, perStart + plannedToday - spentToday)
        // The days after today: what's left once today's allowance is used (less, when today ran over).
        let perDay = daysLeft > 1 ? max(0, left - max(0, perStart - spentToday)) / Cents(daysLeft - 1) : perStart
        let evenNow = Cents((Double(budget) * m.pace).rounded())
        let ahead = spent - evenNow
        let status: Status = cashTight ? .tight : left < 0 ? .over : ahead > max(2_500, Cents((Double(budget) * 0.05).rounded())) ? .hot : .onTrack
        if let byCategory {
            // Category by category: today is what each category gives today (after today's spending) plus today's plans.
            let todayCents = (byCategory.days[today.iso]?.cents ?? 0) + plannedToday
            var laterDays: [String: Cents] = [:]
            for (d, v) in byCategory.days where d > today.iso { laterDays[d] = v.cents }
            // A usual day from here: the middle one, so one big run day doesn't speak for the rest.
            let inMonth = laterDays.filter { $0.key <= m.end.iso }.values.sorted()
            return SpendToday(cents: min(todayCents, cash), cashCents: cash, budgetCents: todayCents, by: todayCents < cash ? .budget : .cash,
                              status: status, budgetTotalCents: budget, leftCents: left, aheadCents: ahead,
                              perDayCents: inMonth.isEmpty ? 0 : inMonth[inMonth.count / 2], daysLeft: daysLeft, plannedTodayCents: plannedToday, days: laterDays)
        }
        let byBudget = budgetToday < cash
        // "More room on Saturdays": the days after today share the pace by your choice, same total.
        let later = (0..<(daysLeft - 1)).map { today.adding(days: $0 + 1) }
        let rs = later.map { room[String($0.weekday)] ?? 1 }
        let sum = rs.reduce(0, +)
        var shares: [String: Double]?
        if rs.contains(where: { $0 > 1 }) {
            var m: [String: Double] = [:]
            for (i, d) in later.enumerated() { m[d.iso] = rs[i] * Double(later.count) / sum }
            shares = m
        }
        return SpendToday(cents: byBudget ? budgetToday : cash, cashCents: cash, budgetCents: budgetToday, by: byBudget ? .budget : .cash,
                          status: status, budgetTotalCents: budget, leftCents: left, aheadCents: ahead, perDayCents: perDay, daysLeft: daysLeft, plannedTodayCents: plannedToday, room: shares)
    }

    /// spend-today.ts paceLimit: any day's limit with both rules in it, so every screen shows the same number
    /// for the same day. Today: today's number. A later day this month: the lower of cash's everyday amount and
    /// the budget's pace, plus that day's plans. Past days, later months, or no budgets: cash's amount as it is.
    public static func paceLimit(_ st: SpendToday?, today: Day, date: Day, base: Cents, event: Cents) -> Cents {
        if let st, date == today { return st.cents }
        // Category by category: the day's budget by each category's rhythm, never more than cash allows.
        if let st, date > today, let b = st.days?[date.iso] { return min(base, b) + event }
        guard let st, st.budgetCents != nil, date >= today, today.days(until: date) < st.daysLeft else { return base + event }
        return min(base, Cents((Double(st.perDayCents) * (st.room?[date.iso] ?? 1)).rounded(.down))) + event
    }
}
