import Foundation
import Testing
@testable import RunwayKit

/// The daily spending plan must match the web's `planDailySpending` exactly: caps, advice and wording.
struct DailyPlanTests {
    struct Case: Decodable {
        let name: String
        let horizon: Int
        let input: EngineInput
        let events: [PlannedEvent]
        let options: PlanOptions
        let expected: DailyPlan
    }

    struct Helpers: Decodable {
        struct Split: Decodable { let total: Int; let weights: [Double]; let result: [Int] }
        struct Friendly: Decodable { let cents: Int; let up: Int; let down: Int }
        let allocate: [Split]
        let friendly: [Friendly]
    }

    @Test("Daily plan matches the web")
    func matchesTheWeb() throws {
        let cases = try Fixtures.load([Case].self, "daily-plan")
        #expect(cases.count >= 5)
        for c in cases {
            let plan = Advisor.planDailySpending(c.input, forecast: ForecastEngine.build(c.input, horizonDays: c.horizon), events: c.events, options: c.options)
            let e = c.expected
            #expect(plan.allowance == e.allowance, "\(c.name) allowance")
            #expect(plan.baseline == e.baseline, "\(c.name) baseline")
            #expect(plan.poolCents == e.poolCents, "\(c.name) pool")
            #expect(plan.bufferCents == e.bufferCents, "\(c.name) buffer")
            #expect(plan.notes == e.notes, "\(c.name) notes")
            #expect(plan.todayCap == e.todayCap, "\(c.name) today")
            #expect(plan.days == e.days, "\(c.name) days")
            #expect(plan.advice.count == e.advice.count, "\(c.name) advice count")
            for (a, x) in zip(plan.advice, e.advice) {
                #expect(a == x, "\(c.name) advice \(x.eventId)")
            }
        }
    }

    @Test("Money helpers match the web")
    func moneyHelpers() throws {
        let h = try Fixtures.load(Helpers.self, "money-helpers")
        for s in h.allocate {
            #expect(Money.allocate(s.total, weights: s.weights) == s.result, "\(s.total) over \(s.weights)")
        }
        for f in h.friendly {
            #expect(Money.friendlyRoundUp(f.cents) == f.up, "up \(f.cents)")
            #expect(Money.friendlyRoundDown(f.cents) == f.down, "down \(f.cents)")
        }
    }
}
