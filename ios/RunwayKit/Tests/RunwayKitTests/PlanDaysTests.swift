import Foundation
import Testing
@testable import RunwayKit

/// Plan › Days (src/lib/view/plan-days.ts), against the web.
struct PlanDaysTests {
    struct Weekday: Decodable {
        let date: Day
        let everydayLimit: Cents
        let expected: PastWeekdays?
    }

    struct Case: Decodable {
        let name: String
        let horizon: Int
        var input: EngineInput
        let room: [String: Double]
        let suggest: RoomSuggestion?
        let spend: SpendToday?
        let expected: PlanDays
        let weekdays: [Weekday]
    }

    @Test("Day by day matches the website")
    func days() throws {
        let cases = try Fixtures.load([Case].self, "plan-days")
        #expect(cases.count == 8)
        for var c in cases {
            c.input.dayRoom = c.room
            let f = ForecastEngine.build(c.input, horizonDays: c.horizon)
            let real = RealLine.compute(c.input, f).real
            let mine = PlanDays.of(c.input, f, real: real, limits: DayLimits.of(c.input), spend: c.spend)
            #expect(mine.limitsLow == c.expected.limitsLow, "\(c.name) low")
            #expect(mine.need == c.expected.need && mine.firstUnder == c.expected.firstUnder && mine.moveBy == c.expected.moveBy, "\(c.name) move")
            #expect(mine.from == c.expected.from, "\(c.name) from")
            #expect(mine.short == c.expected.short, "\(c.name) short")
            #expect(mine.cardAtLimits == c.expected.cardAtLimits, "\(c.name) card bills at your limits")
            #expect(mine.rows.count == c.expected.rows.count, "\(c.name) rows")
            for (a, b) in zip(mine.rows, c.expected.rows) { #expect(a == b, "\(c.name) \(b.date.iso)") }
            #expect(RoomSuggestion.of(c.input, today: c.input.today, rows: mine.rows) == c.suggest, "\(c.name) more room")
            for w in c.weekdays {
                #expect(PastWeekdays.of(c.input.transactions, today: c.input.today, date: w.date, everydayLimit: w.everydayLimit) == w.expected, "\(c.name) weekday \(w.date.iso)")
            }
        }
    }
}
