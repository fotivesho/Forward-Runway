import Foundation
import Testing
@testable import RunwayKit

/// Streaks and the weekly recap (src/lib/view/streak.ts), against results written by the web.
struct StreakTests {
    struct Case: Decodable {
        let name: String
        let today: Day
        let input: EngineInput
        let logs: [LimitLog]
        let streak: Streaks.Streak
        let week: Streaks.WeekRecap
        let history: Streaks.History
        let spend: [Spend]
        struct Spend: Decodable { let date: Day; let parts: [Streaks.DaySpend] }
    }

    @Test("Runs, the last days and the best match the website")
    func streak() throws {
        let cases = try Fixtures.load([Case].self, "streaks")
        #expect(cases.count == 8)
        for c in cases {
            #expect(Streaks.streak(c.input, logs: c.logs) == c.streak, "\(c.today.iso) \(c.name)")
        }
    }

    @Test("The week so far matches the website")
    func week() throws {
        for c in try Fixtures.load([Case].self, "streaks") {
            #expect(Streaks.weekRecap(c.input, logs: c.logs) == c.week, "\(c.today.iso) \(c.name)")
        }
    }

    @Test("Further back, and each day's spending by category, match the website")
    func historyAndSpend() throws {
        for c in try Fixtures.load([Case].self, "streaks") {
            #expect(Streaks.history(c.input, logs: c.logs) == c.history, "\(c.today.iso) \(c.name)")
            for d in c.spend {
                #expect(Streaks.daySpend(c.input, date: d.date) == d.parts, "\(c.today.iso) \(d.date.iso)")
            }
            #expect(c.spend.contains { !$0.parts.isEmpty })
        }
    }

    @Test("The sample's mornings are the website demo's")
    func sampleLogs() throws {
        for c in try Fixtures.load([Case].self, "streaks") where c.name == "all" {
            #expect(SampleHousehold.limitLogs(c.input) == c.logs, "\(c.today.iso)")
        }
    }
}
