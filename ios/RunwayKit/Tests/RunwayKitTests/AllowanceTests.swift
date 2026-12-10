import Foundation
import Testing
@testable import RunwayKit

/// Safe-to-spend must match the web's `computeAllowance` exactly, explanation text included.
struct AllowanceTests {
    struct Case: Decodable {
        let name: String
        let horizon: Int
        let input: EngineInput
        let expected: Allowance
    }

    @Test("Allowance matches the web")
    func matchesTheWeb() throws {
        let cases = try Fixtures.load([Case].self, "allowance")
        #expect(cases.count >= 10)
        #expect(cases.contains { $0.expected.cardFirst != nil })
        #expect(cases.contains { $0.expected.status == .shortfall } && cases.contains { $0.expected.status != .shortfall })
        for c in cases {
            let actual = Advisor.computeAllowance(ForecastEngine.build(c.input, horizonDays: c.horizon), split: EverydayCash.paySplit(c.input))
            #expect(actual == c.expected, "\(c.name)")
        }
    }

    @Test func floorDivisionRoundsDownLikeJavaScript() {
        #expect(Advisor.floorDiv(7, 2) == 3)
        #expect(Advisor.floorDiv(-7, 2) == -4)
        #expect(Advisor.floorDiv(-6, 2) == -3)
        #expect(Advisor.floorDiv(0, 5) == 0)
    }
}
