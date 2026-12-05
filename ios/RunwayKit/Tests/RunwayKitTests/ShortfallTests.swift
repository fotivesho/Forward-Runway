import Foundation
import Testing
@testable import RunwayKit

/// "Ways to cover it" (src/lib/view/shortfall.ts), against results written by the web.
struct ShortfallTests {
    struct Case: Decodable {
        let name: String
        let cents: Cents
        let date: Day
        let plans: [ShortfallWays.Plan]
        let input: EngineInput
        let expected: ShortfallWays
    }

    @Test("Ways to cover a shortfall match the website")
    func ways() throws {
        let cases = try Fixtures.load([Case].self, "shortfall-ways")
        #expect(cases.count == 36)
        for c in cases {
            #expect(ShortfallWays.of(c.input, cents: c.cents, date: c.date, plans: c.plans) == c.expected, "\(c.name) \(c.cents) \(c.date.iso)")
        }
    }

    @Test("A protected goal's savings are never offered")
    func protectedNeverOffered() throws {
        let cases = try Fixtures.load([Case].self, "shortfall-ways").filter { $0.name == "guarded" }
        #expect(!cases.isEmpty)
        for c in cases { #expect(ShortfallWays.of(c.input, cents: c.cents, date: c.date).savings.isEmpty) }
    }
}
