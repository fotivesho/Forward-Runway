import Foundation
import Observation
import RunwayKit

/// One point on the chart: a day's closing cash.
/// A card's bill as its sheet shows it (card-room.ts cardBills).
struct SheetBill: Hashable {
    let accountId: String
    let due: Day
    let cents: Cents
    let onCard: Cents
}

struct BalancePoint: Identifiable, Hashable {
    let day: Day
    let date: Date
    /// Bills, pay and your usual everyday spending (learned from your history).
    let cents: Cents
    /// Bills and pay only, before everyday spending.
    let scheduledCents: Cents
    /// What moves cash that day (everyday spending left out: it's the same every day).
    let items: [ForecastItem]
    /// Card purchases that day: they leave checking later, with the card's bill.
    var cardItems: [ForecastItem] = []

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
    /// Cash in checking now (forecast-view.tsx's Today row note).
    private(set) var startingCash: Cents = 0
    /// Usual everyday spending over the chart's range, learned from your history (0 without enough of it).
    private(set) var everydayCents: Cents = 0
    /// True once there's three weeks of history to learn everyday spending from.
    private(set) var hasEverydayModel = false
    /// Why the lowest day is as low as it is: today's cash, then each kind of money in and out (real-line.ts lowWhy).
    private(set) var lowWhy: [LowWhy.Row] = []
    private(set) var issues: [ForecastIssue] = []
    /// The day being scrubbed on the chart, if any.
    private(set) var selectedDay: Day?
    /// Day by day: each day's limit and where you land (the website's Plan › Days).
    private(set) var planDays: PlanDays?
    /// The limits with your plans set aside, and each plan's answer.
    private(set) var limits: DayLimits?
    /// Each card bill as the card's own sheet says it (your usual pace), so Day by day shows the same number.
    private(set) var sheetBills: [SheetBill] = []
    /// The card bill and the month's budgets, as pills (the website's nudges).
    private(set) var nudges: [BudgetPill] = []
    /// Today's number and the budget's pace: each day's limit follows both rules, as on Today.
    private(set) var spend: SpendToday?

    private var input: EngineInput?

    var today: Day? { input?.today }
    /// For each day's weekday history.
    var transactions: [OneTimeTransaction] { input?.transactions ?? [] }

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

    func load(_ input: EngineInput, horizonDays: Int, plans book: PlanBook = PlanBook(), own: [String: Cents] = [:]) {
        self.input = input
        horizon = Horizon(rawValue: horizonDays) ?? .threeMonths
        limits = PlanStore.limits(input, book)
        nudges = Nudges.of(input, budgetDays: limits?.budgetDays, usualByDay: limits?.usualByDay, monthName: input.today.date().formatted(.dateTime.month(.wide)))
        sheetBills = input.accounts.filter { $0.kind == .creditCard && $0.archived != true }.flatMap { a in
            CardBill.all(input, accountId: a.id).map { SheetBill(accountId: a.id, due: $0.room.due, cents: $0.room.billCents, onCard: $0.onCard) }
        }
        spend = limits.map { PlanStore.spendToday(input, $0, own: own, prefs: CloudSync.budgetPrefs()) }
        let long = ForecastEngine.build(input, horizonDays: Self.runwayHorizonDays)
        runway = RunwaySummary(long, real: RealLine.compute(input, long))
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
        let full = ForecastEngine.build(input, horizonDays: days)
        // Same as the website's Plan: the forecast less your usual everyday spending, leaving cash when it really does.
        let line = RealLine.compute(input, full)
        startingCash = full.startingCashCents
        everydayCents = line.everyday
        hasEverydayModel = line.hasModel
        lowWhy = LowWhy.rows(input, full, byDay: line.byDay, lowDate: line.low.date)

        points = full.days.enumerated().map { i, d in
            BalancePoint(
                day: d.date,
                date: d.date.date(),
                cents: line.real[i],
                scheduledCents: d.closingCents,
                items: d.items,
                cardItems: d.nonCashItems.filter { $0.kind == .cardPurchase }
            )
        }
        // Cash movements plus card purchases (they move cash later, with the statement).
        comingUp = Array(full.days.flatMap { day in
            day.items + day.nonCashItems.filter { $0.kind == .cardPurchase }
        }.prefix(30))
        summary = RunwaySummary(full, real: line)
        floorCents = full.floorCents
        issues = full.issues
        planDays = limits.map { m in
            PlanDays.of(input, full, real: line.real, limits: m, plans: m.events.filter { $0.duplicate == nil }.map(DayPlan.init), spend: spend)
        }
        if let selectedDay, !points.contains(where: { $0.day == selectedDay }) { self.selectedDay = nil }
    }
}
