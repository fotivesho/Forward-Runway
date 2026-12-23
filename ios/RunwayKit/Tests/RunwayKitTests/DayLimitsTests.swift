import Foundation
import Testing
@testable import RunwayKit

/// Daily limits shaped by your habits, later pay periods and lean days (day-shape.ts, dashboard.ts), against the web.
struct DayLimitsTests {
    struct Case: Decodable {
        let name: String
        var input: EngineInput
        let later: [String: Day]
        let room: [String: Double]
        let leanWhy: DayLimits.LeanWhy?
        let shape: DayShapeResult?
        let lean: [String: LeanDay]
        let days: [DayCap]
        let todayCap: DayCap
        let baselineByDay: [String: Cents]
        let leanDates: [Day]
        let leanReasons: [String: [String]]
        let rhythms: [String: CategoryRhythm]
        let budgetDays: BudgetDays?
        let pill: BudgetPill?
        let monthName: String
        let nudges: [BudgetPill]
        let spend: SpendToday
    }

    @Test("Daily limits match the website")
    func limits() throws {
        let cases = try Fixtures.load([Case].self, "day-limits")
        #expect(cases.count == 10)
        for var c in cases {
            c.input.tripLater = c.later
            c.input.dayRoom = c.room
            let until = ForecastEngine.build(c.input, horizonDays: 90).endDate
            let shape = DayShape.dayShape(c.input, today: c.input.today, until: until)
            #expect(shape?.reasons == c.shape?.reasons, "\(c.name) reasons")
            if let a = shape, let b = c.shape {
                #expect(Set(a.weights.keys) == Set(b.weights.keys), "\(c.name) weight days")
                for (k, v) in b.weights { #expect(abs((a.weights[k] ?? .nan) - v) < 1e-9, "\(c.name) weight \(k)") }
            } else {
                #expect(shape == nil && c.shape == nil, "\(c.name) shape")
            }
            #expect(DayShape.leanDays(c.input, today: c.input.today, until: until) == c.lean, "\(c.name) lean")
            #expect(CategoryDays.rhythms(c.input, today: c.input.today) == c.rhythms, "\(c.name) rhythms")
            let mine = DayLimits.of(c.input)
            #expect(mine.budgetDays == c.budgetDays, "\(c.name) budget days")
            #expect(mine.budgetDays.flatMap { CategoryDays.budgetPill(over: $0.over, monthOver: $0.monthOver, month: c.input.today.startOfMonth, monthName: c.monthName) } == c.pill, "\(c.name) pill")
            #expect(Nudges.of(c.input, budgetDays: mine.budgetDays, usualByDay: mine.usualByDay, monthName: c.monthName) == c.nudges, "\(c.name) nudges")
            #expect(mine.spend == c.spend, "\(c.name) spend today")
            #expect(mine.plan.days == c.days, "\(c.name) days")
            #expect(mine.plan.todayCap == c.todayCap, "\(c.name) today")
            #expect(mine.baselineByDay == c.baselineByDay, "\(c.name) baseline")
            #expect(mine.leanDates == Set(c.leanDates), "\(c.name) lean dates")
            #expect(mine.leanReasons == c.leanReasons, "\(c.name) lean reasons")
            #expect(mine.lean == c.leanWhy, "\(c.name) why lean")
        }
    }
}
