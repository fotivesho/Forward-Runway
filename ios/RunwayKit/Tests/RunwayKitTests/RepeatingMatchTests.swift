import Foundation
import Testing
@testable import RunwayKit

/// Which charges belong to a repeating item (match.ts looksLike): "Amazon" gifts aren't your Amazon Prime.
struct RepeatingMatchTests {
    struct Case: Decodable { let txn: OneTimeTransaction; let expected: Bool }
    struct Fixture: Decodable { let rule: RecurringRule; let cases: [Case] }

    @Test("Repeating matches agree with the website")
    func matches() throws {
        let f = try Fixtures.load(Fixture.self, "looks-like")
        #expect(f.cases.contains { !$0.expected })
        for c in f.cases { #expect(Budget.looksLike(f.rule, c.txn) == c.expected, "\(c.txn.id)") }
    }
}
