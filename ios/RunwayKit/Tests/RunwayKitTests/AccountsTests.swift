import Foundation
import Testing
@testable import RunwayKit

/// Accounts at a glance (src/lib/view/accounts.ts), against the web.
struct AccountsTests {
    struct Case: Decodable {
        let name: String
        let input: EngineInput
        let netWorth: NetWorth
        let accounts: [AccountLine]
        let goals: [GoalLine]
    }

    @Test("Net worth, account lines and goal pace match the website")
    func accounts() throws {
        let cases = try Fixtures.load([Case].self, "accounts")
        #expect(cases.count == 6)
        for c in cases {
            let f = ForecastEngine.build(c.input, horizonDays: 90)
            #expect(NetWorth.of(c.input, forecast: f) == c.netWorth, "\(c.name) net worth")
            let lines = AccountLine.all(c.input)
            #expect(lines.count == c.accounts.count, "\(c.name) accounts")
            for (a, b) in zip(lines, c.accounts) { #expect(a == b, "\(c.name) \(b.id)") }
            let goals = GoalLine.all(c.input, forecast: f)
            #expect(goals.count == c.goals.count, "\(c.name) goals")
            for (a, b) in zip(goals, c.goals) {
                #expect(a.id == b.id && a.balance == b.balance && a.next == b.next, "\(c.name) goal \(b.id)")
                #expect(abs(a.pct - b.pct) < 1e-9, "\(c.name) goal pct \(b.id)")
                #expect((a.reach == nil) == (b.reach == nil) && abs((a.reach ?? 0) - (b.reach ?? 0)) < 1e-6, "\(c.name) goal reach \(b.id)")
            }
        }
    }
}
