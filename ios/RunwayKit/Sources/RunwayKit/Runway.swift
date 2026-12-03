import Foundation

/// The forecast in a sentence: how long your cash stays above your cushion, and its low point.
public struct RunwaySummary: Sendable, Hashable {
    public let today: Day
    public let horizonDays: Int
    public let floorCents: Cents
    /// Days until cash first dips below the cushion (0 = it already has); nil when it never does in the horizon.
    public let daysAboveFloor: Int?
    public let firstBelowFloor: Day?
    public let firstNegative: Day?
    public let lowest: LowPoint
    /// How far the lowest point stays above the cushion (negative when it goes under).
    public let headroomCents: Cents
    public let startingCashCents: Cents
    public let endingCashCents: Cents
    /// The next day income lands in cash, after today.
    public let nextPayday: Day?

    public init(_ f: Forecast) {
        today = f.startDate
        horizonDays = f.horizonDays
        floorCents = f.floorCents
        firstBelowFloor = f.firstBelowFloor
        firstNegative = f.firstNegative
        daysAboveFloor = f.firstBelowFloor.map { f.startDate.days(until: $0) }
        lowest = f.lowest
        headroomCents = f.lowest.cents - f.floorCents
        startingCashCents = f.startingCashCents
        endingCashCents = f.endingCashCents
        nextPayday = f.days.first { day in
            day.date > f.startDate && day.items.contains { $0.kind == .income && $0.cashEffectCents > 0 }
        }?.date
    }

    public enum Tone: Sendable {
        case calm, tight, short
    }

    /// Calm with room to spare, tight when the cushion is reached, short when cash runs out.
    public var tone: Tone {
        if firstNegative != nil { return .short }
        if firstBelowFloor != nil { return .tight }
        return .calm
    }
}

/// Everyday spending (groceries, coffee, gas) that no bill or plan covers, as one estimate per day.
///
/// The web app learns this from your transactions (`spendModel` in src/lib/view/patterns.ts). Until that
/// is ported, the app uses a per-day amount you can set; it's charged to your main cash account from
/// tomorrow on (today's is already partly spent).
public enum EverydaySpending {
    public static func items(input: EngineInput, perDayCents: Cents, horizonDays: Int) -> [ForecastItem] {
        guard perDayCents > 0, let account = ForecastEngine.primaryCashAccount(input.accounts.filter { !$0.isArchived }) else { return [] }
        let start = input.today
        let end = start.adding(days: max(1, horizonDays) - 1)
        guard start < end else { return [] }
        return Day.range(start.adding(days: 1), through: end).map { day in
            ForecastItem(
                id: "everyday:\(day.iso)",
                date: day,
                label: "Everyday spending",
                kind: .expense,
                source: .scenario,
                sourceId: "everyday",
                category: "Everyday",
                postings: [Posting(accountId: account.id, deltaCents: -perDayCents)],
                isEstimate: true
            )
        }
    }
}
