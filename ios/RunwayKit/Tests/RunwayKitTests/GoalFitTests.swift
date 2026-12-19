import Foundation
import Testing
@testable import RunwayKit

/// "Can we afford to save $X more a month?" for a goal (goal-fit.ts), against results written by the web.
struct GoalFitTests {
    struct File: Decodable {
        struct Case: Decodable { let extra: Cents; let out: GoalFit? }
        let input: EngineInput
        let byDay: [String: Cents]
        let accountId: String?
        let targetDate: Day?
        let cases: [Case]
    }

    @Test("Saving more for a goal fits (or not) the same as on the website")
    func fit() throws {
        let f = try Fixtures.load(File.self, "goal-fit")
        let byDay = Dictionary(uniqueKeysWithValues: f.byDay.map { (Day(iso: $0.key)!, $0.value) })
        #expect(f.cases.contains { $0.out?.fits == false })
        for c in f.cases {
            #expect(GoalFit.check(f.input, accountId: f.accountId, targetDate: f.targetDate, extraCents: c.extra, byDay: byDay) == c.out, Comment(rawValue: "extra \(c.extra)"))
        }
    }
}
