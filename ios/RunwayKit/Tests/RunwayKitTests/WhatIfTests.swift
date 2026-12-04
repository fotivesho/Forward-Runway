import Foundation
import Testing
@testable import RunwayKit

/// What-if and "Can I afford it?" must match the web's compareScenario and planPurchase exactly.
struct WhatIfTests {
    struct ScenarioFile: Decodable {
        struct Expected: Decodable, Equatable {
            let lowestDeltaCents: Int
            let endingDeltaCents: Int
            let dailyAllowanceDeltaCents: Int
            let baseDailyAllowanceCents: Int
            let scenarioDailyAllowanceCents: Int
            let scenarioLowest: Low
            let scenarioClosing: [Int]
        }
        struct Low: Decodable, Equatable { let date: Day; let cents: Int }
        struct Case: Decodable { let name: String; let input: String; let adjustments: [Adjustment]; let horizon: Int; let expected: Expected }
        let inputs: [String: EngineInput]
        let cases: [Case]
    }

    struct PurchaseFile: Decodable {
        struct Case: Decodable { let name: String; let input: String; let request: PurchaseRequest; let horizon: Int; let expected: PurchasePlan; let limits: PurchaseLimits }
        let inputs: [String: EngineInput]
        let cases: [Case]
    }

    @Test("What-if matches the web")
    func scenarios() throws {
        let file = try Fixtures.load(ScenarioFile.self, "scenarios")
        #expect(file.cases.count >= 20)
        for c in file.cases {
            let input = try #require(file.inputs[c.input])
            let r = WhatIf.compare(input, c.adjustments, horizonDays: c.horizon)
            let actual = ScenarioFile.Expected(
                lowestDeltaCents: r.lowestDeltaCents, endingDeltaCents: r.endingDeltaCents,
                dailyAllowanceDeltaCents: r.dailyAllowanceDeltaCents, baseDailyAllowanceCents: r.baseDailyAllowanceCents,
                scenarioDailyAllowanceCents: r.scenarioDailyAllowanceCents,
                scenarioLowest: .init(date: r.scenario.lowest.date, cents: r.scenario.lowest.cents),
                scenarioClosing: r.scenario.days.map(\.closingCents)
            )
            #expect(actual == c.expected, "\(c.name)")
        }
    }

    @Test("Can I afford it matches the web")
    func purchases() throws {
        let file = try Fixtures.load(PurchaseFile.self, "purchases")
        #expect(file.cases.count >= 20)
        for c in file.cases {
            let input = try #require(file.inputs[c.input])
            let plan = Purchase.plan(input, c.request, horizonDays: c.horizon)
            #expect(plan.verdict == c.expected.verdict, "\(c.name) verdict")
            #expect(plan.summary == c.expected.summary, "\(c.name) summary")
            #expect(plan.steps == c.expected.steps, "\(c.name) steps")
            #expect(plan == c.expected, "\(c.name)")
            #expect(Purchase.limits(input, c.request, horizonDays: c.horizon) == c.limits, "\(c.name) limits")
        }
    }
}
