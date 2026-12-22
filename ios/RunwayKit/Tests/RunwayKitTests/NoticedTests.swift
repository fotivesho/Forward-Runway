import Foundation
import Testing
@testable import RunwayKit

/// "Noticed" (src/lib/view/noticed.ts) and what it builds on (fixed costs, habit insights, money in vs
/// out), against results written by the web.
struct NoticedTests {
    struct Case: Decodable {
        let name: String
        let input: EngineInput
        let snoozed: [String: String]
        let rating: [String: Int]
        let limit: Int
        let expected: [Noticed]
        let frames: [String]
        let digest: [String]
    }

    @Test("Noticed matches the website")
    func noticed() throws {
        let cases = try Fixtures.load([Case].self, "noticed")
        #expect(cases.count == 16)
        let kinds = Set(cases.flatMap { $0.expected.map(\.kind) })
        #expect(kinds.count == 20, "\(kinds.sorted())")
        for c in cases {
            let got = Noticed.of(c.input, today: c.input.today, limit: c.limit, snoozed: c.snoozed, ratings: c.rating)
            #expect(got.map(\.id) == c.expected.map(\.id), "\(c.name)")
            #expect(c.expected.map(\.frame) == c.frames, "\(c.name) frames")
            #expect(Noticed.digest(c.expected).map(\.id) == c.digest, "\(c.name) digest")
            for (g, e) in zip(got, c.expected) {
                #expect(g == e, "\(c.name) \(e.id)")
            }
        }
    }
}
