import Foundation
import Testing
@testable import RunwayKit

/// Trips and one-offs you kept out (src/lib/view/one-offs.ts), against the web.
struct OneOffsTests {
    struct Case: Decodable {
        let name: String
        let transactions: [OneTimeTransaction]
        let expected: [ConfirmedOneOff]
    }

    @Test("Kept-out trips and one-offs match the website")
    func confirmed() throws {
        let cases = try Fixtures.load([Case].self, "one-offs")
        #expect(cases.count == 3)
        for c in cases { #expect(OneOffs.confirmed(c.transactions) == c.expected, "\(c.name)") }
    }
}
