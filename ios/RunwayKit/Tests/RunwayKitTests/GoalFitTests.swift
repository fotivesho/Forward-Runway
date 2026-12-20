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

/// What a purchase does to a goal that's behind (goal-fit.ts goalPace / goalSlowdown), against the web's results.
struct GoalSlowdownTests {
    struct File: Decodable {
        struct PaceCase: Decodable { let targetCents: Cents; let targetDate: Day?; let balance: Cents; let reach: Double?; let out: GoalFit.Pace? }
        struct Case: Decodable { let amount: Cents; let date: Day; let out: GoalFit.Slowdown?; let text: String? }
        let input: EngineInput
        let byDay: [String: Cents]
        let lines: [GoalLine]
        let today: Day
        let paces: [PaceCase]
        let cases: [Case]
    }

    @Test("A purchase slows a goal the same as on the website")
    func slowdown() throws {
        let f = try Fixtures.load(File.self, "goal-slowdown")
        let byDay = Dictionary(uniqueKeysWithValues: f.byDay.map { (Day(iso: $0.key)!, $0.value) })
        for p in f.paces {
            #expect(GoalFit.pace(targetCents: p.targetCents, targetDate: p.targetDate, balanceCents: p.balance, reachCents: p.reach, today: f.today) == p.out)
        }
        #expect(f.cases.contains { $0.out != nil })
        for c in f.cases {
            let out = GoalFit.slowdown(f.input, lines: f.lines, amountCents: c.amount, date: c.date, byDay: byDay)
            #expect(out == c.out, Comment(rawValue: "\(c.amount) on \(c.date.iso)"))
            #expect(out.map(AffordText.goalSlowText) == c.text)
        }
    }
}
