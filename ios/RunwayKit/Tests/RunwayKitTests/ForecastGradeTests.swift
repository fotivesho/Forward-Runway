import Foundation
import Testing
@testable import RunwayKit

/// How close last week's forecast was (patterns.ts forecastGrade / gradeLine), against results written by the web.
struct ForecastGradeTests {
    struct Case: Decodable { let today: Day; let input: EngineInput; let grade: Patterns.ForecastGrade?; let line: String? }
    struct Fixture: Decodable { let cases: [Case] }

    @Test("Forecast grade matches the website")
    func grades() throws {
        let f = try Fixtures.load(Fixture.self, "forecast-grade")
        #expect(f.cases.contains { $0.grade != nil })
        for c in f.cases {
            let g = Patterns.grade(c.input, today: c.today)
            #expect(g == c.grade, "\(c.today)")
            #expect(g.map(Patterns.gradeLine) == c.line, "\(c.today)")
        }
    }
}
