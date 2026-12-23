import Foundation
import Testing
@testable import RunwayKit

/// The weekly check-in (patterns.ts weekCheck / checkInText), against results written by the web.
struct WeekCheckTests {
    struct Case: Decodable {
        let name: String
        let input: EngineInput
        let grade: Patterns.ForecastGrade
        let plans: [PlanResult]
        let check: Patterns.WeekCheck
        let text: Patterns.CheckInText
    }
    struct Fixture: Decodable { let cases: [Case] }

    @Test("Weekly check-in matches the website")
    func checks() throws {
        let f = try Fixtures.load(Fixture.self, "week-check")
        #expect(f.cases.map { $0.check.miss?.reason.kind } == ["plan", "unplanned", "spread"])
        for c in f.cases {
            #expect(Patterns.grade(c.input, today: c.input.today) == c.grade, "\(c.name)")
            let check = Patterns.weekCheck(c.input, grade: c.grade, plans: c.plans)
            #expect(check == c.check, "\(c.name)")
            #expect(check.map { Patterns.checkInText(c.grade, $0) } == c.text, "\(c.name)")
        }
    }
}
