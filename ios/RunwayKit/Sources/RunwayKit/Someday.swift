import Foundation

/// Something you want, with a price and no date yet (someday.ts).
public struct SomedayItem: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public var title: String
    public var cents: Cents
    public var category: String?

    public init(id: String, title: String, cents: Cents, category: String?) {
        self.id = id
        self.title = title
        self.cents = cents
        self.category = category
    }
}

public enum Someday {
    /// The sample's wish list (fictional).
    public static let demo: [SomedayItem] = [
        SomedayItem(id: "demo-1", title: "AirPods", cents: 17_900, category: "Shopping"),
        SomedayItem(id: "demo-2", title: "New couch", cents: 120_000, category: "Home"),
        SomedayItem(id: "demo-3", title: "Ski weekend", cents: 80_000, category: "Travel"),
    ]

    /// somedayFits: the first day each one fits, today then each payday in the next ~3 months, checked like a
    /// plan (nothing else changes). Missing when it doesn't fit in that time.
    public static func fits(_ ctx: AffordContext, _ items: [SomedayItem], paydays: [Day], today: Day) -> [String: Day] {
        let days = [today] + paydays.filter { $0 > today && $0 <= today.adding(days: 85) }
        var out: [String: Day] = [:]
        for it in items {
            out[it.id] = days.first { AffordText.shownVerdict(Afford.check(ctx, AffordRequest(amountCents: it.cents, date: $0))) == .yes }
        }
        return out
    }

    /// somedayWays: for one that doesn't fit as is in that time, what would make it fit today, as "Can I afford it?"
    /// says it ("Needs $876 from Emergency fund."). Missing when nothing does yet.
    public static func ways(_ ctx: AffordContext, _ items: [SomedayItem], fits: [String: Day], today: Day) -> [String: String] {
        var out: [String: String] = [:]
        for it in items where fits[it.id] == nil {
            let c = Afford.check(ctx, AffordRequest(amountCents: it.cents, date: today))
            if AffordText.shownVerdict(c) == .yesWithPlan { out[it.id] = AffordText.doableTitle(c.action) }
        }
        return out
    }

    /// somedaySlows: for one that fits, the goal that's behind which buying it on that day slows
    /// ("Fits now · slows Wedding"). Missing when none.
    public static func slows(_ ctx: AffordContext, _ items: [SomedayItem], fits: [String: Day]) -> [String: String] {
        var out: [String: String] = [:]
        guard ctx.input.goals.contains(where: { $0.targetDate != nil && $0.accountId != nil }) else { return out }
        let lines = GoalLine.all(ctx.input, forecast: ForecastEngine.build(ctx.input, horizonDays: 90))
        for it in items {
            guard let d = fits[it.id] else { continue }
            if let g = GoalFit.slowdown(ctx.input, lines: lines, amountCents: it.cents, date: d, byDay: ctx.usualByDay) { out[it.id] = g.name }
        }
        return out
    }

    /// somedaySorted: soonest to fit first, then cheapest; ones that don't fit yet last.
    public static func sorted(_ items: [SomedayItem], _ fits: [String: Day]) -> [SomedayItem] {
        let at = { (it: SomedayItem) in fits[it.id]?.iso ?? "9" }
        return items.enumerated().sorted { a, b in
            let x = at(a.element), y = at(b.element)
            if x != y { return x < y }
            if a.element.cents != b.element.cents { return a.element.cents < b.element.cents }
            return a.offset < b.offset
        }.map(\.element)
    }
}
