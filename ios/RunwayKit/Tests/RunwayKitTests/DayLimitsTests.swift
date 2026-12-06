import Foundation
import Testing
@testable import RunwayKit

/// Daily limits shaped by your habits, later pay periods and lean days (day-shape.ts, dashboard.ts), against the web.
struct DayLimitsTests {
    struct Case: Decodable {
        let name: String
        let input: EngineInput
        let shape: DayShapeResult?
        let lean: [String: LeanDay]
        let days: [DayCap]
        let todayCap: DayCap
        let baselineByDay: [String: Cents]
        let leanDates: [Day]
        let leanReasons: [String: [String]]
    }

    @Test("Daily limits match the website")
    func limits() throws {
        let cases = try Fixtures.load([Case].self, "day-limits")
        #expect(cases.count == 6)
        for c in cases {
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
            let mine = DayLimits.of(c.input)
            #expect(mine.plan.days == c.days, "\(c.name) days")
            #expect(mine.plan.todayCap == c.todayCap, "\(c.name) today")
            #expect(mine.baselineByDay == c.baselineByDay, "\(c.name) baseline")
            #expect(mine.leanDates == Set(c.leanDates), "\(c.name) lean dates")
            #expect(mine.leanReasons == c.leanReasons, "\(c.name) lean reasons")
        }
    }
}
