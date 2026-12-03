import Foundation
import Testing
@testable import RunwayKit

/// The Swift engine must give exactly the web engine's results on the same inputs.
/// Fixtures come from `src/lib/engine/ios-golden.test.ts` (run with UPDATE_IOS_FIXTURES=1 to refresh).
struct GoldenForecastTests {
    static let cases = [
        "demo-2026-12-03-90",
        "demo-2026-12-03-30",
        "demo-2027-02-26-60",
        "demo-2027-07-02-90",
        "edge-2026-01-29-90",
        "edge-2026-01-29-30",
        "empty-2026-05-20-30",
    ]

    @Test("Forecast matches the web engine", arguments: cases)
    func forecastMatches(name: String) throws {
        let fixture = try Fixtures.load(ForecastFixture.self, "forecast-\(name)")
        let forecast = ForecastEngine.build(fixture.input, horizonDays: fixture.horizon)
        let actual = ExpectedForecast(forecast)
        let expected = fixture.expected

        #expect(actual.startDate == expected.startDate)
        #expect(actual.endDate == expected.endDate)
        #expect(actual.horizonDays == expected.horizonDays)
        #expect(actual.cashAccountIds == expected.cashAccountIds)
        #expect(actual.startingCashCents == expected.startingCashCents)
        #expect(actual.endingCashCents == expected.endingCashCents)
        #expect(actual.totalInflowsCents == expected.totalInflowsCents)
        #expect(actual.totalOutflowsCents == expected.totalOutflowsCents)
        #expect(actual.lowest == expected.lowest)
        #expect(actual.firstBelowFloor == expected.firstBelowFloor)
        #expect(actual.firstNegative == expected.firstNegative)
        #expect(actual.openingByAccount == expected.openingByAccount)
        #expect(actual.closingByAccount == expected.closingByAccount)
        #expect(actual.days.count == expected.days.count)
        for (a, e) in zip(actual.days, expected.days) {
            #expect(a == e, "Day \(e.date.iso) differs")
        }
        #expect(actual.cards == expected.cards)
        #expect(actual.issues == expected.issues)
        #expect(actual.complete == expected.complete)
    }

    @Test("Schedules expand to the same dates")
    func schedules() throws {
        let cases = try Fixtures.load([ScheduleCase].self, "schedules")
        #expect(!cases.isEmpty)
        for c in cases {
            #expect(Scheduler.rawOccurrences(c.schedule, from: c.from, to: c.to) == c.dates, "\(c.schedule.frequency) from \(c.from)")
        }
    }

    @Test("Dates and money format the same way")
    func datesAndMoney() throws {
        let f = try Fixtures.load(DatesMoneyFixture.self, "dates-money")
        let holidays = Day.range(Day(iso: "2025-01-01")!, through: Day(iso: "2030-12-31")!).filter(\.isBankHoliday)
        #expect(holidays == f.bankHolidays)
        for c in f.nextBusinessDay { #expect(c.day.nextBusinessDay == c.next, "next business day after \(c.day.iso)") }
        for c in f.addDays { #expect(c.from.adding(days: c.days) == c.result) }
        for c in f.formatCents {
            #expect(Money.format(c.cents) == c.plain)
            #expect(Money.format(c.cents, sign: true) == c.signed)
        }
    }
}

// MARK: - Fixture shapes (what the web side writes)

enum Fixtures {
    static func load<T: Decodable>(_ type: T.Type, _ name: String) throws -> T {
        let url = try #require(
            Bundle.module.url(forResource: name, withExtension: "json", subdirectory: "Fixtures")
                ?? Bundle.module.url(forResource: name, withExtension: "json")
        )
        return try JSONDecoder().decode(T.self, from: Data(contentsOf: url))
    }
}

struct ForecastFixture: Decodable {
    let horizon: Int
    let input: EngineInput
    let expected: ExpectedForecast
}

struct ExpectedForecast: Decodable, Equatable {
    struct Low: Decodable, Equatable {
        let date: Day
        let cents: Int
    }

    struct Item: Decodable, Equatable, CustomStringConvertible {
        let id: String
        let label: String
        let kind: String
        let cashEffectCents: Int
        let isEstimate: Bool
        var description: String { "\(id) \"\(label)\" \(kind) \(cashEffectCents)\(isEstimate ? " est" : "")" }
    }

    struct DayRow: Decodable, Equatable {
        let date: Day
        let openingCents: Int
        let inflowsCents: Int
        let outflowsCents: Int
        let closingCents: Int
        let items: [Item]
        let nonCashItems: [String]
    }

    struct Statement: Decodable, Equatable {
        let closingDate: Day
        let dueDate: Day
        let payDate: Day?
        let balanceCents: Int
        let paidOrScheduledCents: Int
        let autoPaymentCents: Int
        let isProjected: Bool
        let status: String
    }

    struct Card: Decodable, Equatable {
        let accountId: String
        let currentOwedCents: Int
        let projectedChargesCents: Int
        let statements: [Statement]
    }

    struct Issue: Decodable, Equatable {
        let code: String
        let severity: String
        let makesIncomplete: Bool
        let message: String
        let accountId: String?
    }

    let startDate: Day
    let endDate: Day
    let horizonDays: Int
    let cashAccountIds: [String]
    let startingCashCents: Int
    let endingCashCents: Int
    let totalInflowsCents: Int
    let totalOutflowsCents: Int
    let lowest: Low
    let firstBelowFloor: Day?
    let firstNegative: Day?
    let openingByAccount: [String: Int]
    let closingByAccount: [String: Int]
    let days: [DayRow]
    let cards: [Card]
    let issues: [Issue]
    let complete: Bool

    /// The same shape, from a Swift forecast.
    init(_ f: Forecast) {
        startDate = f.startDate
        endDate = f.endDate
        horizonDays = f.horizonDays
        cashAccountIds = f.cashAccountIds
        startingCashCents = f.startingCashCents
        endingCashCents = f.endingCashCents
        totalInflowsCents = f.totalInflowsCents
        totalOutflowsCents = f.totalOutflowsCents
        lowest = Low(date: f.lowest.date, cents: f.lowest.cents)
        firstBelowFloor = f.firstBelowFloor
        firstNegative = f.firstNegative
        openingByAccount = f.openingByAccount
        closingByAccount = f.closingByAccount
        days = f.days.map { d in
            DayRow(
                date: d.date,
                openingCents: d.openingCents,
                inflowsCents: d.inflowsCents,
                outflowsCents: d.outflowsCents,
                closingCents: d.closingCents,
                items: d.items.map { Item(id: $0.id, label: $0.label, kind: $0.kind.rawValue, cashEffectCents: $0.cashEffectCents, isEstimate: $0.isEstimate) },
                nonCashItems: d.nonCashItems.map(\.id)
            )
        }
        cards = f.cards.map { c in
            Card(
                accountId: c.accountId,
                currentOwedCents: c.currentOwedCents,
                projectedChargesCents: c.projectedChargesCents,
                statements: c.statements.map {
                    Statement(closingDate: $0.closingDate, dueDate: $0.dueDate, payDate: $0.payDate, balanceCents: $0.balanceCents, paidOrScheduledCents: $0.paidOrScheduledCents, autoPaymentCents: $0.autoPaymentCents, isProjected: $0.isProjected, status: $0.status.rawValue)
                }
            )
        }
        issues = f.issues.map { Issue(code: $0.code.rawValue, severity: $0.severity.rawValue, makesIncomplete: $0.makesIncomplete, message: $0.message, accountId: $0.accountId) }
        complete = f.complete
    }
}

struct ScheduleCase: Decodable {
    let schedule: Schedule
    let from: Day
    let to: Day
    let dates: [Day]
}

struct DatesMoneyFixture: Decodable {
    struct NextBusinessDay: Decodable {
        let day: Day
        let next: Day
    }

    struct AddDays: Decodable {
        let from: Day
        let days: Int
        let result: Day
    }

    struct Format: Decodable {
        let cents: Int
        let plain: String
        let signed: String
    }

    let bankHolidays: [Day]
    let nextBusinessDay: [NextBusinessDay]
    let addDays: [AddDays]
    let formatCents: [Format]
}
