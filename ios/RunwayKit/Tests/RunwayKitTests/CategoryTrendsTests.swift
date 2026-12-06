import Foundation
import Testing
@testable import RunwayKit

/// Trends' Categories list and each category's items, against the web.
struct CategoryTrendsTests {
    struct Case: Decodable {
        let today: Day
        let input: EngineInput
        let frac: Double
        let rows: [CategoryHistory.Row]
        let pickedRows: [CategoryHistory.Row]
        let items: [String: [CategoryItem]]
    }

    @Test("Category trends match the website")
    func trends() throws {
        let cases = try Fixtures.load([Case].self, "category-trends")
        #expect(cases.count == 4)
        for c in cases {
            let report = CategoryHistory.report(c.input)
            #expect(CategoryHistory.frac(report[report.count - 1], today: c.today) == c.frac, "\(c.today)")
            #expect(CategoryHistory.rows(report, target: report[report.count - 1]) == c.rows, "\(c.today)")
            #expect(CategoryHistory.rows(report, target: report[1]) == c.pickedRows, "\(c.today) picked")
            let items = Budget.categoryItems(c.input, from: report[0].month)
            #expect(Set(items.keys) == Set(c.items.keys), "\(c.today)")
            for (k, v) in c.items { #expect(items[k] == v, "\(c.today) \(k)") }
        }
    }
}
