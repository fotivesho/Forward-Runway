import Foundation
import Observation
import RunwayKit

/// One point on the chart: a day's closing cash.
struct BalancePoint: Identifiable, Hashable {
    let day: Day
    let date: Date
    /// Bills, pay and everyday spending.
    let cents: Cents
    /// Bills and pay only, before everyday spending.
    let scheduledCents: Cents
    /// What moves cash that day (everyday spending left out: it's the same every day).
    let items: [ForecastItem]

    var id: Day { day }
    var dollars: Double { Double(cents) / 100 }
    var scheduledDollars: Double { Double(scheduledCents) / 100 }
}

enum Horizon: Int, CaseIterable, Identifiable {
    case oneMonth = 30
    case twoMonths = 60
    case threeMonths = 90

    var id: Int { rawValue }

    var label: String {
        switch self {
        case .oneMonth: return "1M"
        case .twoMonths: return "2M"
        case .threeMonths: return "3M"
        }
    }

    /// "In 3 months"
    var endLabel: String {
        rawValue == 30 ? "In 1 month" : "In \(rawValue / 30) months"
    }
}

/// Everything the forecast screen shows, computed from the engine. Views only read it.
@Observable
final class ForecastViewModel {
    private(set) var horizon: Horizon = .threeMonths
    /// The chart's range: low point, ending cash, next payday.
    private(set) var summary: RunwaySummary?
    /// Days of runway, always over the same long horizon so the headline doesn't change with the range.
    private(set) var runway: RunwaySummary?
    private(set) var points: [BalancePoint] = []
    private(set) var comingUp: [ForecastItem] = []
    private(set) var floorCents: Cents = 0
    private(set) var everydayPerDayCents: Cents = 0
    private(set) var issues: [ForecastIssue] = []
    /// The day being scrubbed on the chart, if any.
    private(set) var selectedDay: Day?

    private var input: EngineInput?

    var today: Day? { input?.today }

    var selectedPoint: BalancePoint? {
        guard let selectedDay else { return nil }
        return points.first { $0.day == selectedDay }
    }

    var lowestPoint: BalancePoint? {
        guard let low = summary?.lowest else { return nil }
        return points.first { $0.day == low.date }
    }

    /// How far ahead the headline looks.
    static let runwayHorizonDays = 180

    var tone: RunwayTone {
        switch runway?.tone {
        case .short: return .short
        case .tight: return .tight
        default: return .calm
        }
    }

    func load(_ input: EngineInput, everydayPerDayCents: Cents, horizonDays: Int) {
        self.input = input
        self.everydayPerDayCents = everydayPerDayCents
        horizon = Horizon(rawValue: horizonDays) ?? .threeMonths
        let days = Self.runwayHorizonDays
        let everyday = EverydaySpending.items(input: input, perDayCents: everydayPerDayCents, horizonDays: days)
        runway = RunwaySummary(ForecastEngine.build(input, horizonDays: days, extraItems: everyday))
        recompute()
    }

    func setHorizon(_ newValue: Horizon) {
        guard newValue != horizon else { return }
        horizon = newValue
        recompute()
    }

    /// From the chart's selection: snaps to a day inside the forecast, or clears it.
    func select(date: Date?) {
        guard let date, let first = points.first?.day, let last = points.last?.day else {
            selectedDay = nil
            return
        }
        let day = Day(date)
        selectedDay = min(max(day, first), last)
    }

    func clearSelection() {
        selectedDay = nil
    }

    private func recompute() {
        guard let input else { return }
        let days = horizon.rawValue
        let everyday = EverydaySpending.items(input: input, perDayCents: everydayPerDayCents, horizonDays: days)
        let full = ForecastEngine.build(input, horizonDays: days, extraItems: everyday)
        let scheduled = everyday.isEmpty ? full : ForecastEngine.build(input, horizonDays: days)
        var scheduledByDay: [Day: Cents] = [:]
        for d in scheduled.days { scheduledByDay[d.date] = d.closingCents }

        points = full.days.map { d in
            BalancePoint(
                day: d.date,
                date: d.date.date(),
                cents: d.closingCents,
                scheduledCents: scheduledByDay[d.date] ?? d.closingCents,
                items: d.items.filter { $0.sourceId != "everyday" }
            )
        }
        // Cash movements plus card purchases (they move cash later, with the statement).
        comingUp = Array(full.days.flatMap { day in
            day.items + day.nonCashItems.filter { $0.kind == .cardPurchase }
        }.filter { $0.sourceId != "everyday" }.prefix(30))
        summary = RunwaySummary(full)
        floorCents = full.floorCents
        issues = full.issues
        if let selectedDay, !points.contains(where: { $0.day == selectedDay }) { self.selectedDay = nil }
    }
}
