import Foundation
import Testing
@testable import RunwayKit

/// "My pay varies" (pay-varies.ts), against results written by the web.
struct PayVariesTests {
    struct File: Decodable {
        struct Low: Decodable { let id: String; let plain: PayVaries.Lowest?; let withMore: PayVaries.Lowest? }
        let rules: [RecurringRule]
        let transactions: [OneTimeTransaction]
        let today: Day
        let floors: [String: Cents]
        let out: [RecurringRule]
        let lowest: [Low]
    }

    @Test("Paychecks planned at the amount you chose, and the lowest recent one, match the website")
    func floors() throws {
        let f = try Fixtures.load(File.self, "pay-varies")
        #expect(PayVaries.withFloors(f.rules, f.floors) == f.out)
        for l in f.lowest {
            let rule = try #require(f.rules.first { $0.id == l.id })
            #expect(PayVaries.lowestRecent(f.transactions.filter { !$0.id.hasPrefix("pv") }, today: f.today, rule: rule) == l.plain)
            #expect(PayVaries.lowestRecent(f.transactions, today: f.today, rule: rule) == l.withMore)
        }
    }
}
