import Foundation
import RunwayKit

/// One number style everywhere: whole dollars for the big picture, cents only where they matter.
enum Format {
    private static let wholeDollars: Decimal.FormatStyle.Currency = .currency(code: "USD").precision(.fractionLength(0))
    private static let withCents: Decimal.FormatStyle.Currency = .currency(code: "USD").precision(.fractionLength(2))

    /// "$2,840"
    static func dollars(_ cents: Cents) -> String {
        (Decimal(cents) / 100).formatted(wholeDollars)
    }

    /// "+$2,500" / "−$1,650", for money in and out.
    static func signedDollars(_ cents: Cents) -> String {
        let body = dollars(abs(cents))
        if cents > 0 { return "+" + body }
        if cents < 0 { return "\u{2212}" + body }
        return body
    }

    /// "$12.50"
    static func exact(_ cents: Cents) -> String {
        (Decimal(cents) / 100).formatted(withCents)
    }

    /// "$2.8K" for chart axes.
    static func compact(_ dollars: Double) -> String {
        dollars.formatted(.currency(code: "USD").notation(.compactName).precision(.significantDigits(1...3)))
    }

    /// "Thu, Dec 5"
    static func weekdayDate(_ day: Day) -> String {
        day.date().formatted(.dateTime.weekday(.abbreviated).month(.abbreviated).day())
    }

    /// "Dec 5"
    static func shortDate(_ day: Day) -> String {
        day.date().formatted(.dateTime.month(.abbreviated).day())
    }

    /// "Today", "Tomorrow", "in 5 days", or a date further out.
    static func relative(_ day: Day, from today: Day) -> String {
        switch today.days(until: day) {
        case 0: return "Today"
        case 1: return "Tomorrow"
        case 2...6: return day.date().formatted(.dateTime.weekday(.wide))
        default: return shortDate(day)
        }
    }
}
