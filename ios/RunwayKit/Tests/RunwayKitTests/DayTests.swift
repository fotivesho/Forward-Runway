import Testing
@testable import RunwayKit

struct DayTests {
    @Test func parsesAndPrintsISO() {
        #expect(Day(iso: "2026-01-29")?.iso == "2026-01-29")
        #expect(Day(iso: "1970-01-01")?.number == 0)
        #expect(Day(iso: "2024-02-29") != nil)
        #expect(Day(iso: "2025-02-29") == nil)
        #expect(Day(iso: "2025-13-01") == nil)
        #expect(Day(iso: "2025-1-01") == nil)
        #expect(Day(iso: "nope") == nil)
    }

    @Test func roundTripsEveryDayForCenturies() {
        for n in stride(from: -30_000, through: 60_000, by: 7) {
            let d = Day(number: n)
            #expect(Day(iso: d.iso) == d)
        }
    }

    @Test func weekdays() {
        #expect(Day(iso: "1970-01-01")!.weekday == 4) // Thursday
        #expect(Day(iso: "2026-01-29")!.weekday == 4)
        #expect(Day(iso: "2026-02-01")!.weekday == 0) // Sunday
    }

    @Test func monthEndClamping() {
        #expect(Day.clamped(year: 2025, month: 2, day: 31).iso == "2025-02-28")
        #expect(Day.clamped(year: 2024, month: 2, day: -1).iso == "2024-02-29")
        #expect(Day(iso: "2025-01-31")!.adding(months: 1).iso == "2025-02-28")
        #expect(Day.nextDayOfMonth(after: Day(iso: "2025-12-31")!, day: 31).iso == "2026-01-31")
    }

    @Test func weekendAdjustment() {
        let saturday = Day(iso: "2026-01-31")!
        #expect(saturday.adjusted(for: .before).iso == "2026-01-30")
        #expect(saturday.adjusted(for: .after).iso == "2026-02-02")
        #expect(saturday.adjusted(for: .stay) == saturday)
    }

    @Test func runwaySummary() {
        let today = Day(iso: "2026-03-02")!
        let input = SampleHousehold.input(today: today)
        let f = ForecastEngine.build(input, horizonDays: 90)
        let s = RunwaySummary(f)
        #expect(s.horizonDays == 90)
        #expect(s.headroomCents == f.lowest.cents - f.floorCents)
        if let first = f.firstBelowFloor {
            #expect(s.daysAboveFloor == today.days(until: first))
        } else {
            #expect(s.daysAboveFloor == nil)
        }
    }

    @Test func everydaySpendingLowersTheLine() {
        let today = Day(iso: "2026-03-02")!
        let input = SampleHousehold.input(today: today)
        let plain = ForecastEngine.build(input, horizonDays: 30)
        let line = RealLine.compute(input, plain)
        #expect(line.hasModel)
        #expect(line.everyday > 0)
        #expect(line.real.count == plain.days.count)
        #expect(line.real.last! < plain.endingCashCents)
        #expect(RunwaySummary(plain, real: line).lowest.cents <= RunwaySummary(plain).lowest.cents)
    }
}
