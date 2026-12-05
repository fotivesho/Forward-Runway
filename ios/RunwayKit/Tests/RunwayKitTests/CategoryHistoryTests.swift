import Foundation
import Testing
@testable import RunwayKit

/// A category's history (src/lib/view/category-history.ts), against results written by the web.
struct CategoryHistoryTests {
    struct Case: Decodable {
        struct One: Decodable {
            let category: String
            let expected: CategoryHistory
        }

        let today: Day
        let frac: Double
        let input: EngineInput
        let report: [SpendingMonth]
        let histories: [One]
    }

    @Test("Six months of spending by category match the website")
    func report() throws {
        for c in try Fixtures.load([Case].self, "category-history") {
            #expect(CategoryHistory.report(c.input) == c.report, "\(c.today.iso)")
        }
    }

    @Test("A category's average, pace and trend match the website")
    func history() throws {
        let cases = try Fixtures.load([Case].self, "category-history")
        #expect(cases.count == 3)
        for c in cases {
            for h in c.histories {
                #expect(CategoryHistory.of(c.report, category: h.category, frac: c.frac) == h.expected, "\(c.today.iso) \(h.category)")
            }
        }
    }
}
