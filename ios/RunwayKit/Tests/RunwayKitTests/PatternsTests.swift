import Foundation
import Testing
@testable import RunwayKit

/// The sample household (a port of src/lib/data/demo.ts) and the learned everyday rhythm
/// (src/lib/view/patterns.ts), against results written by the web.
struct PatternsTests {
    struct Household: Decodable {
        let today: Day
        let input: EngineInput
    }

    @Test("The sample household is the web demo, item for item")
    func household() throws {
        let file = try Fixtures.load([Household].self, "demo-household")
        #expect(file.count >= 5)
        for h in file {
            let mine = SampleHousehold.input(today: h.today)
            let web = h.input
            let at = h.today.iso
            #expect(mine.today == web.today, "\(at) today")
            #expect(mine.accounts == web.accounts, "\(at) accounts")
            #expect(mine.rules.count == web.rules.count, "\(at) rule count")
            for (a, b) in zip(mine.rules, web.rules) { #expect(a == b, "\(at) rule \(b.name)") }
            #expect(mine.overrides == web.overrides, "\(at) overrides")
            #expect(mine.transactions.count == web.transactions.count, "\(at) transaction count")
            for (a, b) in zip(mine.transactions, web.transactions) { #expect(a == b, "\(at) transaction \(b.id)") }
            #expect(mine.transfers == web.transfers, "\(at) transfers")
            #expect(mine.statements == web.statements, "\(at) statements")
            #expect(mine.goals == web.goals, "\(at) goals")
            #expect(mine.settings == web.settings, "\(at) settings")
        }
    }

    struct Case: Decodable {
        struct Window: Decodable {
            struct Expected: Decodable {
                let totalCents: Cents
                let byCategory: [Prediction.CategoryCents]
                let byDay: [String: Cents]
                let lumpy: [LumpyCost]
            }
            let start: Day
            let end: Day
            let expected: Expected
        }
        let name: String
        let input: EngineInput
        let model: SpendModel?
        let windows: [Window]
        let line: Line
    }

    struct Line: Decodable {
        let horizon: Int
        let real: [Cents]
        let everyday: Cents
        let low: LowPoint
        let hasModel: Bool
        let why: [LowWhy.Row]
    }

    static func close(_ a: Double, _ b: Double) -> Bool { abs(a - b) <= 1e-9 * max(1, abs(b)) }

    @Test("Everyday rhythm and prediction match the web")
    func patterns() throws {
        let file = try Fixtures.load([Case].self, "patterns")
        #expect(file.contains { $0.model == nil })
        #expect(file.contains { ($0.model?.lumpy.count ?? 0) > 1 })
        #expect(file.contains { $0.model?.season != nil })
        for c in file {
            let line = RealLine.compute(c.input, ForecastEngine.build(c.input, horizonDays: c.line.horizon))
            #expect(line.real == c.line.real, "\(c.name) real line")
            #expect(line.everyday == c.line.everyday, "\(c.name) everyday total")
            #expect(line.low == c.line.low, "\(c.name) low point")
            #expect(line.hasModel == c.line.hasModel, "\(c.name) has model")
            let f = ForecastEngine.build(c.input, horizonDays: c.line.horizon)
            #expect(LowWhy.rows(c.input, f, byDay: line.byDay, lowDate: line.low.date) == c.line.why, "\(c.name) why the low")

            let model = Patterns.spendModel(c.input, today: c.input.today)
            guard let web = c.model else {
                #expect(model == nil, "\(c.name) has no model on the web")
                continue
            }
            let m = try #require(model, "\(c.name) model")
            #expect(m.from == web.from && m.days == web.days, "\(c.name) window")
            #expect(m.perDayCents == web.perDayCents, "\(c.name) per day")
            #expect(m.byCategory.map(\.category) == web.byCategory.map(\.category), "\(c.name) categories")
            for (a, b) in zip(m.byCategory, web.byCategory) { #expect(Self.close(a.perDayCents, b.perDayCents), "\(c.name) \(b.category) rate") }
            #expect(m.weekday.count == 7)
            for (i, (a, b)) in zip(m.weekday, web.weekday).enumerated() { #expect(Self.close(a, b), "\(c.name) weekday \(i)") }
            #expect(Self.close(m.payday, web.payday), "\(c.name) payday lift")
            #expect(m.paydays == web.paydays, "\(c.name) paydays")
            #expect(m.lumpy == web.lumpy, "\(c.name) lumpy")
            #expect(m.excluded == web.excluded, "\(c.name) excluded")
            #expect((m.season == nil) == (web.season == nil), "\(c.name) yearly memory present")
            for (i, (x, y)) in zip(m.season ?? [], web.season ?? []).enumerated() { #expect(Self.close(x, y), "\(c.name) season \(i)") }

            for w in c.windows {
                let p = Patterns.predict(m, start: w.start, end: w.end)
                let label = "\(c.name) \(w.start.iso)–\(w.end.iso)"
                #expect(p.totalCents == w.expected.totalCents, "\(label) total")
                #expect(p.byCategory == w.expected.byCategory, "\(label) by category")
                #expect(p.lumpy == w.expected.lumpy, "\(label) lumpy")
                let byDay = Dictionary(uniqueKeysWithValues: w.expected.byDay.map { (Day(iso: $0.key)!, $0.value) })
                #expect(p.byDay == byDay, "\(label) by day")
            }
        }
    }
}
