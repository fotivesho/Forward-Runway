import Foundation
import Testing
@testable import RunwayKit

/// What a purchase is worth in goal time (accounts.ts goalDelays / goalTime), against results written by the web.
struct GoalDelayTests {
    struct Case: Decodable { let amount: Cents; let out: [GoalDelay.Item] }
    struct Time: Decodable { let days: Int; let text: String }
    struct Fixture: Decodable { let input: EngineInput; let balances: [String: Cents]; let cases: [Case]; let times: [Time] }

    @Test("Goal time matches the website")
    func goalTime() throws {
        let f = try Fixtures.load(Fixture.self, "goal-delay")
        #expect(f.cases.contains { !$0.out.isEmpty })
        for c in f.cases {
            #expect(GoalDelay.of(f.input, balances: f.balances, amountCents: c.amount) == c.out, "\(c.amount)")
        }
        for t in f.times { #expect(GoalDelay.time(t.days) == t.text, "\(t.days)") }
    }
}
