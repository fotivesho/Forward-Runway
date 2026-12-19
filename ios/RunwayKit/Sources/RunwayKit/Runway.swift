import Foundation

/// The forecast in a sentence: how long your cash stays above your minimum, and its low point.
public struct RunwaySummary: Sendable, Hashable {
    public let today: Day
    public let horizonDays: Int
    public let floorCents: Cents
    /// Days until cash first dips below your minimum (0 = it already has); nil when it never does in the horizon.
    public private(set) var daysAboveFloor: Int?
    public private(set) var firstBelowFloor: Day?
    public private(set) var firstNegative: Day?
    public private(set) var lowest: LowPoint
    /// How far the lowest point stays above your minimum (negative when it goes under).
    public private(set) var headroomCents: Cents
    public let startingCashCents: Cents
    public private(set) var endingCashCents: Cents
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

    /// The same summary over the real line (the forecast less everyday life), so the headline matches the chart.
    public init(_ f: Forecast, real line: RealLine) {
        self.init(f)
        let real = line.real
        guard real.count == f.days.count, !real.isEmpty else { return }
        let below = real.firstIndex { $0 < f.floorCents }
        firstBelowFloor = below.map { f.days[$0].date }
        firstNegative = real.firstIndex { $0 < 0 }.map { f.days[$0].date }
        daysAboveFloor = firstBelowFloor.map { f.startDate.days(until: $0) }
        lowest = line.low
        headroomCents = line.low.cents - f.floorCents
        endingCashCents = real[real.count - 1]
    }

    public enum Tone: Sendable {
        case calm, tight, short
    }

    /// Calm with room to spare, tight when your minimum is reached, short when cash runs out.
    public var tone: Tone {
        if firstNegative != nil { return .short }
        if firstBelowFloor != nil { return .tight }
        return .calm
    }
}
