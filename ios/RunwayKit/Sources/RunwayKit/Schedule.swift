import Foundation

/// Turns repeating rules into dated occurrences. Mirrors `src/lib/engine/schedule.ts`.
public enum Scheduler {
    /// A schedule's dates within `from…to` before weekend adjustment.
    ///
    /// Month-end handling: a monthly rule on the 31st lands on the last day of shorter months
    /// (Feb 28/29, Apr 30) and goes back to the 31st afterwards. It never drifts.
    public static func rawOccurrences(_ schedule: Schedule, from: Day, to: Day) -> [Day] {
        let start = schedule.startDate
        let end = schedule.endDate.map { $0 < to ? $0 : to } ?? to
        let lo = from > start ? from : start
        if lo > end { return [] }
        var out: [Day] = []

        switch schedule.frequency {
        case .once:
            if start >= from && start <= end { out.append(start) }
        case .weekly, .biweekly:
            let step = schedule.frequency == .weekly ? 7 : 14
            let offset = start.days(until: lo)
            let k = offset > 0 ? (offset + step - 1) / step : 0
            var d = start.adding(days: k * step)
            while d <= end {
                out.append(d)
                d = d.adding(days: step)
            }
        case .monthly:
            let day = schedule.dayOfMonth ?? start.dayOfMonth
            forEachMonth(lo, end) { y, m in
                let d = Day.clamped(year: y, month: m, day: day)
                if d >= lo && d <= end { out.append(d) }
            }
        case .semimonthly:
            let a = schedule.dayOfMonth ?? 1
            let b = schedule.secondDayOfMonth ?? 15
            forEachMonth(lo, end) { y, m in
                var days = [Day.clamped(year: y, month: m, day: a), Day.clamped(year: y, month: m, day: b)].sorted()
                // Both can clamp to the same day (30 and 31 in February): keep one.
                if days[0] == days[1] { days.removeLast() }
                for d in days where d >= lo && d <= end { out.append(d) }
            }
        }
        return out
    }

    private static func forEachMonth(_ from: Day, _ to: Day, _ body: (Int, Int) -> Void) {
        var (y, m, _) = from.components
        let last = to.components
        while y < last.year || (y == last.year && m <= last.month) {
            body(y, m)
            m += 1
            if m > 12 {
                m = 1
                y += 1
            }
        }
    }

    public struct Occurrence: Sendable, Hashable {
        public var ruleId: String
        /// The scheduled date before weekend adjustment or an override: the occurrence's identity.
        public var originalDate: Day
        public var date: Day
        public var amountCents: Cents
        public var overridden: Bool
        /// Already in the balance: shown, but left out of the cash math.
        public var posted: Bool
        public var movedFrom: Day?
        public var note: String?
    }

    /// A rule's occurrences whose effective date falls within `from…to`, after weekend adjustment and
    /// per-occurrence overrides (keyed by the original, unadjusted date).
    public static func occurrences(of rule: RecurringRule, overrides: [OccurrenceOverride], from: Day, to: Day) -> [Occurrence] {
        guard rule.isActive else { return [] }
        var mine: [Day: OccurrenceOverride] = [:]
        for o in overrides where o.ruleId == rule.id { mine[o.originalDate] = o }

        // Look a little outside the window: a weekend move or an override can pull an occurrence across it.
        var maxShift = 3
        for o in mine.values {
            if let newDate = o.newDate { maxShift = max(maxShift, abs(o.originalDate.days(until: newDate)) + 3) }
        }
        let raw = rawOccurrences(rule.schedule, from: from.adding(days: -maxShift), to: to.adding(days: maxShift))
        let adjust = rule.schedule.weekendAdjust ?? .stay
        var out: [Occurrence] = []
        for original in raw {
            let o = mine[original]
            if o?.action == .skip { continue }
            var date = original.adjusted(for: adjust)
            var amount = rule.amountCents
            var movedFrom: Day?
            if let o, o.action == .modify {
                if let newDate = o.newDate {
                    if newDate != date { movedFrom = date }
                    date = newDate
                }
                if let cents = o.amountCents { amount = cents }
            }
            if date < from || date > to { continue }
            out.append(Occurrence(
                ruleId: rule.id,
                originalDate: original,
                date: date,
                amountCents: amount,
                overridden: o != nil,
                posted: o?.action == .posted,
                movedFrom: movedFrom,
                note: o?.note
            ))
        }
        return out
    }

    /// The next occurrence on or after `from` that isn't already posted (looks ~400 days ahead).
    public static func next(of rule: RecurringRule, overrides: [OccurrenceOverride], from: Day) -> Occurrence? {
        occurrences(of: rule, overrides: overrides, from: from, to: from.adding(days: 400)).first { !$0.posted }
    }
}
