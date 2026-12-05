import Foundation
import Testing
@testable import RunwayKit

/// A bill or paycheck's history (src/lib/view/history.ts ruleHistory), against results written by the web.
struct RuleHistoryTests {
    struct Case: Decodable {
        struct One: Decodable {
            let ruleId: String
            let expected: History.Summary
        }

        let today: Day
        let rules: [RecurringRule]
        let overrides: [OccurrenceOverride]
        let transactions: [OneTimeTransaction]
        let histories: [One]
    }

    @Test("Tapping a bill shows the same dates as the website, with skipped and changed ones")
    func history() throws {
        let cases = try Fixtures.load([Case].self, "rule-history")
        #expect(cases.count == 3)
        for c in cases {
            for h in c.histories {
                let rule = try #require(c.rules.first { $0.id == h.ruleId })
                let mine = History.of(rule: rule, txns: c.transactions, overrides: c.overrides, today: c.today)
                #expect(mine == h.expected, "\(c.today.iso) \(rule.name)")
            }
        }
    }
}
