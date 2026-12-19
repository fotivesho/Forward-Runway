import Foundation
import Testing
@testable import RunwayKit

/// What moved the lowest point since the last visit (real-line.ts lowMoved), against results written by the web.
struct LowMovedTests {
    struct Case: Decodable {
        let name: String
        let prev: LowSeen
        let now: LowSeen
        let nowAtPrev: [LowWhy.Row]
        let moved: LowMove?
    }

    @Test("What moved your lowest point matches the website")
    func moved() throws {
        let file = try Fixtures.load([Case].self, "low-moved")
        #expect(file.contains { $0.moved != nil })
        for c in file {
            #expect(LowWhy.moved(c.prev, c.now, nowAtPrev: c.nowAtPrev) == c.moved, Comment(rawValue: c.name))
        }
    }
}
