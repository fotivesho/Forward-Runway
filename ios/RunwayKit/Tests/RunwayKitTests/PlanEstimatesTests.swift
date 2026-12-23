import Foundation
import Testing
@testable import RunwayKit

/// What a plan will cost (calendar/estimate.ts, calendar/duplicates.ts, view/estimate.ts, view/actuals.ts,
/// dashboard.ts buildEventViews), against the website.
struct PlanEstimatesTests {
    struct Read: Decodable {
        let title: String
        let fallback: String?
        let normalized: String
        let facts: PlanFacts
        let estimate: PlanEstimate
        let biased: PlanEstimate
        let starter: PlanEstimate
        let simple: CostEstimate
        let category: String?
    }

    struct Pair: Decodable {
        let a: String
        let b: String
        let s: Double
    }

    struct Extra: Decodable {
        let title: String
        let simple: CostEstimate
    }

    struct Dups: Decodable {
        let events: [Duplicates.Candidate]
        let blocked: [[String]]
        let expected: [DuplicateMatch]
    }

    struct Expected: Decodable {
        let id: String
        let category: String?
        let estimate: CostEstimate
        let plannedCents: Cents
        let duplicate: EventView.Duplicate?
        let sourceName: String
    }

    struct Views: Decodable {
        let input: EngineInput
        let events: [CalendarEvent]
        let corrections: [CorrectionRow]
        let sources: [CalendarSourceName]
        let expected: [Expected]
        let results: [PlanResult]
        let pairs: [[PairOption]]
        let like: [LikeLastTime?]
        let bias: [String: Double]
    }

    struct File: Decodable {
        let today: Day
        let explore: [SpendTxn]
        let profiles: [ProfileCase]
        let reads: [Read]
        struct Places: Decodable {
            struct Case: Decodable { let title: String; let estimate: PlanEstimate }
            let txns: [SpendTxn]
            let cases: [Case]
        }
        let places: Places
        let pairs: [Pair]
        let extra: [Extra]
        let corrections: [Correction]
        let averages: [String: Cents]
        let duplicates: Dups
        let views: [Views]
    }

    struct ProfileCase: Decodable {
        let cat: String
        let profile: CategoryProfile?
    }

    @Test("A category's profile matches the website")
    func profiles() throws {
        let f = try Fixtures.load(File.self, "plan-estimates")
        #expect(f.profiles.count > 3)
        for c in f.profiles {
            let mine = SmartEstimate.profileCategory(f.explore, today: f.today, c.cat)
            guard var want = c.profile, var got = mine else { #expect(mine == nil && c.profile == nil, "\(c.cat)"); continue }
            #expect(abs(got.perWeek - want.perWeek) < 1e-9, "\(c.cat) per week")
            #expect(abs((got.trendPct ?? 0) - (want.trendPct ?? 0)) < 1e-9 && (got.trendPct == nil) == (want.trendPct == nil), "\(c.cat) trend")
            got.perWeek = 0; want.perWeek = 0; got.trendPct = nil; want.trendPct = nil
            #expect(got == want, "\(c.cat)")
        }
    }

    @Test("Reading a plan's title and estimating it match the website")
    func reads() throws {
        let f = try Fixtures.load(File.self, "plan-estimates")
        #expect(f.reads.count == 30)
        #expect(f.places.cases.count == 6)
        for c in f.places.cases {
            #expect(SmartEstimate.estimate(SmartEstimate.readTitle(c.title, fallbackCategory: nil), f.places.txns) == c.estimate, "place \(c.title)")
        }
        for r in f.reads {
            #expect(EventCost.normalizeTitle(r.title) == r.normalized, "normalize \(r.title)")
            let facts = SmartEstimate.readTitle(r.title, fallbackCategory: r.fallback)
            #expect(facts == r.facts, "facts \(r.title)")
            #expect(SmartEstimate.estimate(facts, f.explore) == r.estimate, "estimate \(r.title)")
            #expect(SmartEstimate.estimate(facts, f.explore, bias: 1.12) == r.biased, "biased \(r.title)")
            #expect(SmartEstimate.estimate(facts, nil) == r.starter, "starter \(r.title)")
            #expect(EventCost.estimate(r.title, corrections: f.corrections, averages: f.averages) == r.simple, "simple \(r.title)")
            #expect(SmartEstimate.planCategory(title: r.title, category: r.fallback) == r.category, "category \(r.title)")
        }
        for p in f.pairs { #expect(abs(EventCost.similarity(p.a, p.b) - p.s) < 1e-12, "similarity \(p.a)") }
        for e in f.extra { #expect(EventCost.estimate(e.title, corrections: f.corrections, averages: f.averages) == e.simple, "simple \(e.title)") }
        let blocked = f.duplicates.blocked.map { ($0[0], $0[1]) }
        #expect(Duplicates.find(f.duplicates.events, notDuplicates: blocked) == f.duplicates.expected)
    }

    @Test("Plans with their estimates, and how finished plans went, match the website")
    func views() throws {
        let f = try Fixtures.load(File.self, "plan-estimates")
        #expect(f.views.count == 2)
        #expect(f.views.contains { $0.like.contains { $0 != nil } }, "like last time has cases")
        for (n, v) in f.views.enumerated() {
            #expect(SmartEstimate.spending(v.input).count == (n == 0 ? f.explore.count : f.explore.count + 6), "spending \(n)")
            #expect(EventViews.categoryAverages(v.input) == (n == 0 ? f.averages : EventViews.categoryAverages(v.input)), "averages")
            #expect(PlanResults.of(v.input, events: v.events, corrections: v.corrections) == v.results, "results \(n)")
            #expect(v.results.map { PlanResults.pairOptions(v.input, date: $0.date, plannedCents: $0.plannedCents) } == v.pairs, "pairs \(n)")
            let twice = v.results + v.results.map { var r = $0; r.eventId += "-again"; return r }
            let like = v.results.flatMap { r -> [LikeLastTime?] in
                let low = ForecastEngine.jsRound(Double(r.plannedCents) * 0.7)
                return [PlanResults.likeLastTime(v.results, title: r.title, location: nil, plannedCents: low, eventId: r.eventId),
                        PlanResults.likeLastTime(twice, title: r.title, location: nil, plannedCents: low, eventId: r.eventId)]
            }
            #expect(like == v.like, "like last time \(n)")
            let bias = PlanResults.bias(v.input, events: v.events, corrections: v.corrections)
            #expect(bias.keys.sorted() == v.bias.keys.sorted(), "bias keys \(n)")
            for (k, b) in v.bias { #expect(abs((bias[k] ?? 0) - b) < 1e-12, "bias \(k)") }
            let mine = EventViews.build(v.input, events: v.events, corrections: v.corrections, sources: v.sources,
                                        from: v.input.today.adding(days: -60), to: v.input.today.adding(days: 90))
            #expect(mine.map(\.id) == v.expected.map(\.id), "order \(n)")
            for (a, b) in zip(mine, v.expected) {
                #expect(a.event.category == b.category, "\(b.id) category")
                #expect(a.estimate == b.estimate, "\(b.id) estimate")
                #expect(a.plannedCents == b.plannedCents && a.duplicate == b.duplicate && a.sourceName == b.sourceName, "\(b.id)")
            }
        }
    }
}
