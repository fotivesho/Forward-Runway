import Foundation

/// A plain calendar day ("2026-01-29"): no time, no time zone.
///
/// A bill due on the 31st is due on the 31st wherever you are. Days are stored as a count of days
/// since 1970-01-01 (proleptic Gregorian), so comparing and adding days is integer math and never
/// shifts with daylight saving. This mirrors `src/lib/dates.ts` in the web app exactly.
public struct Day: Hashable, Comparable, Sendable, CustomStringConvertible {
    /// Days since 1970-01-01.
    public let number: Int

    public init(number: Int) {
        self.number = number
    }

    public init(year: Int, month: Int, day: Int) {
        number = Day.daysFromCivil(year, month, day)
    }

    /// Parses "YYYY-MM-DD"; nil for anything else or an impossible date.
    public init?(iso: String) {
        let parts = iso.split(separator: "-", omittingEmptySubsequences: false)
        guard parts.count == 3, parts[0].count == 4, parts[1].count == 2, parts[2].count == 2,
              parts.allSatisfy({ $0.allSatisfy(\.isASCII) && $0.allSatisfy(\.isNumber) }),
              let y = Int(parts[0]), let m = Int(parts[1]), let d = Int(parts[2]),
              (1...12).contains(m), d >= 1, d <= Day.daysInMonth(year: y, month: m)
        else { return nil }
        self.init(year: y, month: m, day: d)
    }

    // MARK: Parts

    public var components: (year: Int, month: Int, day: Int) {
        Day.civilFromDays(number)
    }

    public var year: Int { components.year }
    public var month: Int { components.month }
    public var dayOfMonth: Int { components.day }

    /// 0 = Sunday … 6 = Saturday (1970-01-01 was a Thursday).
    public var weekday: Int {
        ((number + 4) % 7 + 7) % 7
    }

    public var iso: String {
        let (y, m, d) = components
        return Day.pad(y, 4) + "-" + Day.pad(m, 2) + "-" + Day.pad(d, 2)
    }

    public var description: String { iso }

    public static func < (lhs: Day, rhs: Day) -> Bool {
        lhs.number < rhs.number
    }

    // MARK: Arithmetic

    public func adding(days: Int) -> Day {
        Day(number: number + days)
    }

    /// Whole days from this day to `other` (`other - self`).
    public func days(until other: Day) -> Int {
        other.number - number
    }

    public static func isLeapYear(_ y: Int) -> Bool {
        (y % 4 == 0 && y % 100 != 0) || y % 400 == 0
    }

    /// `month` is 1–12.
    public static func daysInMonth(year: Int, month: Int) -> Int {
        switch month {
        case 2: return isLeapYear(year) ? 29 : 28
        case 4, 6, 9, 11: return 30
        default: return 31
        }
    }

    /// The given day of a month, clamped to its last day. 0 or less (e.g. -1) means the last day.
    public static func clamped(year: Int, month: Int, day: Int) -> Day {
        let last = daysInMonth(year: year, month: month)
        return Day(year: year, month: month, day: day <= 0 ? last : min(day, last))
    }

    /// Calendar months later; the day is clamped to the target month (Jan 31 + 1 month = Feb 28/29).
    public func adding(months: Int) -> Day {
        let (y, m, d) = components
        let total = y * 12 + (m - 1) + months
        let ny = Int((Double(total) / 12).rounded(.down))
        let nm = total - ny * 12 + 1
        return Day.clamped(year: ny, month: nm, day: d)
    }

    public var startOfMonth: Day {
        Day(year: year, month: month, day: 1)
    }

    public var endOfMonth: Day {
        let (y, m, _) = components
        return Day(year: y, month: m, day: Day.daysInMonth(year: y, month: m))
    }

    /// The first day strictly after `after` whose day of month is `day` (clamped to the month's end).
    public static func nextDayOfMonth(after: Day, day: Int) -> Day {
        let (y, m, _) = after.components
        let same = clamped(year: y, month: m, day: day)
        if same > after { return same }
        return m == 12 ? clamped(year: y + 1, month: 1, day: day) : clamped(year: y, month: m + 1, day: day)
    }

    /// Every day from `from` through `to`, inclusive.
    public static func range(_ from: Day, through to: Day) -> [Day] {
        guard from <= to else { return [] }
        return (from.number...to.number).map(Day.init(number:))
    }

    // MARK: Weekends and bank holidays

    public var isWeekend: Bool {
        weekday == 0 || weekday == 6
    }

    /// Moves a Saturday or Sunday to the Friday before or the Monday after.
    public func adjusted(for mode: WeekendAdjust) -> Day {
        switch (mode, weekday) {
        case (.before, 6): return adding(days: -1)
        case (.before, 0): return adding(days: -2)
        case (.after, 6): return adding(days: 2)
        case (.after, 0): return adding(days: 1)
        default: return self
        }
    }

    /// US bank holidays (Federal Reserve): banks don't move money on these days.
    public var isBankHoliday: Bool {
        let (_, m, d) = components
        let dow = weekday
        // Fixed-date holidays; one that falls on a Sunday is observed on Monday.
        func fixed(_ mm: Int, _ dd: Int) -> Bool {
            (m == mm && d == dd) || (dow == 1 && m == mm && d == dd + 1)
        }
        if fixed(1, 1) || fixed(6, 19) || fixed(7, 4) || fixed(11, 11) || fixed(12, 25) { return true }
        // The nth weekday of a month.
        func nth(_ mm: Int, _ wd: Int, _ n: Int) -> Bool {
            m == mm && dow == wd && (d + 6) / 7 == n
        }
        if nth(1, 1, 3) || nth(2, 1, 3) || nth(9, 1, 1) || nth(10, 1, 2) || nth(11, 4, 4) { return true }
        // Memorial Day: the last Monday of May.
        if m == 5 && dow == 1 && d + 7 > 31 { return true }
        return false
    }

    /// The first day on or after this one that banks are open.
    public var nextBusinessDay: Day {
        var d = self
        while d.isWeekend || d.isBankHoliday { d = d.adding(days: 1) }
        return d
    }

    // MARK: Formatting (matches the web app's wording)

    private static let monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

    /// "Jan 5"
    public var short: String {
        let (_, m, d) = components
        return "\(Day.monthNames[m - 1]) \(d)"
    }

    // MARK: Civil calendar math (Howard Hinnant's algorithms)

    static func daysFromCivil(_ year: Int, _ month: Int, _ day: Int) -> Int {
        let y = month <= 2 ? year - 1 : year
        let era = (y >= 0 ? y : y - 399) / 400
        let yoe = y - era * 400
        let mp = (month + 9) % 12
        let doy = (153 * mp + 2) / 5 + day - 1
        let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy
        return era * 146_097 + doe - 719_468
    }

    static func civilFromDays(_ days: Int) -> (year: Int, month: Int, day: Int) {
        let z = days + 719_468
        let era = (z >= 0 ? z : z - 146_096) / 146_097
        let doe = z - era * 146_097
        let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365
        let y = yoe + era * 400
        let doy = doe - (365 * yoe + yoe / 4 - yoe / 100)
        let mp = (5 * doy + 2) / 153
        let d = doy - (153 * mp + 2) / 5 + 1
        let m = mp < 10 ? mp + 3 : mp - 9
        return (m <= 2 ? y + 1 : y, m, d)
    }

    private static func pad(_ value: Int, _ width: Int) -> String {
        let s = String(value)
        return s.count >= width ? s : String(repeating: "0", count: width - s.count) + s
    }
}

// MARK: - Codable as "YYYY-MM-DD"

extension Day: Codable {
    public init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        let text = try container.decode(String.self)
        guard let day = Day(iso: text) else {
            throw DecodingError.dataCorruptedError(in: container, debugDescription: "Not a YYYY-MM-DD date: \(text)")
        }
        self = day
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        try container.encode(iso)
    }
}

// MARK: - Bridging to Foundation dates (for the UI and charts)

extension Day {
    /// Today in the given calendar's time zone.
    public static func today(calendar: Calendar = .current, now: Date = .now) -> Day {
        Day(now, calendar: calendar)
    }

    public init(_ date: Date, calendar: Calendar = .current) {
        let c = calendar.dateComponents([.year, .month, .day], from: date)
        self.init(year: c.year ?? 1970, month: c.month ?? 1, day: c.day ?? 1)
    }

    /// Midnight at the start of this day in the given calendar.
    public func date(calendar: Calendar = .current) -> Date {
        let (y, m, d) = components
        return calendar.date(from: DateComponents(year: y, month: m, day: d)) ?? Date(timeIntervalSince1970: TimeInterval(number) * 86_400)
    }
}
