import Foundation
import Testing
@testable import RunwayKit

/// Typical amounts (estimate.ts typicalAmount, winsorized) and what past plans really cost (actuals.ts
/// learnedCost), against results written by the web.
struct LearnedCostTests {
    struct TypicalCase: Decodable { let xs: [Cents]; let t: SmartEstimate.Typical; let note: String? }
    struct Ask: Decodable {
        let title: String
        let location: String?
        let learned: LearnedCost?
        let facts: PlanFacts
        let estimate: PlanEstimate
    }
    struct Fixture: Decodable { let typical: [TypicalCase]; let results: [PlanResult]; let learned: [Ask] }

    @Test("Typical amounts match the website")
    func typical() throws {
        let f = try Fixtures.load(Fixture.self, "learned-costs")
        #expect(f.typical.contains { $0.t.trimmedHigh > 0 })
        for c in f.typical {
            let t = SmartEstimate.typicalAmount(c.xs)
            #expect(t == c.t, "\(c.xs)")
            #expect(SmartEstimate.trimNote(high: t.trimmedHigh, low: t.trimmedLow) == c.note, "\(c.xs)")
        }
    }

    @Test("Learned plan costs and their estimates match the website")
    func learned() throws {
        let f = try Fixtures.load(Fixture.self, "learned-costs")
        #expect(f.learned.contains { $0.learned != nil })
        for a in f.learned {
            let l = PlanResults.learnedCost(f.results, title: a.title, location: a.location, eventId: "a")
            #expect(l == a.learned, "\(a.title)")
            #expect(SmartEstimate.readTitle(a.title) == a.facts, "\(a.title)")
            #expect(SmartEstimate.estimate(a.facts, nil, bias: 1.2, learned: l) == a.estimate, "\(a.title)")
        }
    }
}
