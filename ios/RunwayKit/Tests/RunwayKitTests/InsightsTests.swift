import Foundation
import Testing
@testable import RunwayKit

/// The Insights cards (src/lib/view/insights.ts, spend.ts cashFlow and payPeriodBuckets), against the web.
struct InsightsTests {
    struct Flow: Decodable, Equatable {
        let label: String
        let start: Day
        let end: Day
        let current: Bool
        let inCents: Int
        let outCents: Int
        let savingsCents: Int
    }

    struct Item: Decodable {
        let key: String
        let date: Day
        let label: String
        let cents: Int
        let when: String
        let kind: String
    }

    struct Fixed: Decodable {
        let incomeCents: Int
        let bills: [BillShare]
        let bars: [History.Bar]
        let byMonth: [String: [Item]]
    }

    struct Case: Decodable {
        let name: String
        let input: EngineInput
        let months: [Flow]
        let periods: [Flow]?
        let weekday: [WeekdayShape]
        let fixed: Fixed?
    }

    static func flow(_ b: FlowBucket) -> Flow {
        Flow(label: b.label, start: b.start, end: b.end, current: b.current, inCents: b.inCents, outCents: b.outCents, savingsCents: b.savingsCents)
    }

    @Test("Insights cards match the website")
    func cards() throws {
        let cases = try Fixtures.load([Case].self, "insights")
        #expect(cases.count == 6)
        for c in cases {
            let today = c.input.today
            #expect(CashFlow.of(c.input, today: today, buckets: CashFlow.monthBuckets(today)).map(Self.flow) == c.months, "\(c.name) months")
            let periods = CashFlow.payPeriodBuckets(c.input, today: today).map { CashFlow.of(c.input, today: today, buckets: $0).map(Self.flow) }
            #expect(periods == c.periods, "\(c.name) periods")
            #expect(Insights.weekdayShape(c.input.transactions, today: today) == c.weekday, "\(c.name) weekday")
            let fixed = Insights.fixedCosts(c.input)
            #expect((fixed == nil) == (c.fixed == nil), "\(c.name) fixed")
            if let fixed, let e = c.fixed {
                #expect(fixed.incomeCents == e.incomeCents, "\(c.name)")
                #expect(fixed.bills == e.bills, "\(c.name) bills")
                #expect(fixed.bars == e.bars, "\(c.name) bars")
                #expect(Set(fixed.byMonth.keys) == Set(e.byMonth.keys), "\(c.name)")
                for (k, list) in e.byMonth {
                    let got = fixed.byMonth[k] ?? []
                    #expect(got.map(\.key) == list.map(\.key), "\(c.name) \(k)")
                    #expect(got.map(\.cents) == list.map(\.cents), "\(c.name) \(k)")
                    #expect(got.map { $0.when == .done ? "done" : "coming" } == list.map(\.when), "\(c.name) \(k)")
                }
            }
        }
    }
}
