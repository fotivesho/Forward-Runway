import Foundation
import Testing
@testable import RunwayKit

/// Today's one question (src/lib/view/dashboard.ts pickQuestion), against results written by the web.
struct QuestionTests {
    struct Case: Decodable {
        let name: String
        let input: EngineInput
        let expected: Question?
    }

    @Test("The one question matches the website")
    func question() throws {
        let cases = try Fixtures.load([Case].self, "question")
        #expect(cases.count == 9)
        #expect(cases.contains { $0.expected == nil } && cases.contains { $0.expected?.kind == .income })
        for c in cases {
            let f = ForecastEngine.build(c.input, horizonDays: 90)
            #expect(Question.pick(f.issues) == c.expected, "\(c.name)")
        }
    }
}
