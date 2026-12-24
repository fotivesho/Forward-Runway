import Foundation
import Testing
@testable import RunwayKit

/// Daily limits with your plans set aside, and each plan's "Can I afford it?" (dashboard.ts), against the web.
struct PlanLimitsTests {
    struct View: Decodable {
        let id: String
        let duplicate: Bool
        let advice: EventAdvice?
        let check: AffordCheck?
        let checkDebit: AffordCheck?
        let checkCredit: AffordCheck?
        let creditCardId: String?
    }

    struct Case: Decodable {
        let name: String
        let input: EngineInput
        let events: [CalendarEvent]
        let corrections: [CorrectionRow]
        let sources: [CalendarSourceName]
        let calendarIncomplete: Bool
        let plans: [EngineInput.PlanCost]
        let days: [DayCap]
        let todayCap: DayCap
        let advice: [EventAdvice]
        let baselineByDay: [String: Cents]
        let leanDates: [Day]
        let payPeriods: [DayLimits.PayPeriodFree]
        let own: [String: Cents]
        let budgetDays: BudgetDays?
        let spend: SpendToday
        let capDays: [CapDayRow]
        let nextPayday: Day?
        let planned: [PlannedEvent]
        let someday: SomedayCase
        let views: [View]
    }

    struct SomedayCase: Decodable {
        let items: [SomedayItem]
        let paydays: [Day]
        let fits: [String: Day?]
        let sorted: [String]
        let ways: [String: String?]
        let slows: [String: String]
    }

    struct CapDayRow: Decodable {
        let cap: DayCap
        let estimate: Bool
        init(from decoder: Decoder) throws {
            cap = try DayCap(from: decoder)
            enum K: String, CodingKey { case estimate }
            estimate = try decoder.container(keyedBy: K.self).decodeIfPresent(Bool.self, forKey: .estimate) ?? false
        }
    }

    @Test("Plans in daily limits match the website")
    func limits() throws {
        let cases = try Fixtures.load([Case].self, "plan-limits")
        #expect(cases.count == 4)
        for c in cases {
            #expect(c.input.withPlans(c.events, corrections: c.corrections, sources: c.sources).plans == c.plans, "\(c.name) plans")
            #expect(c.own.isEmpty, "\(c.name) own budgets")
            let mine = DayLimits.of(c.input, events: c.events, corrections: c.corrections, sources: c.sources, calendarIncomplete: c.calendarIncomplete)
            #expect(mine.budgetDays == c.budgetDays, "\(c.name) budget days")
            #expect(mine.spend == c.spend, "\(c.name) spend today")
            #expect(mine.plan.advice == c.advice, "\(c.name) advice")
            #expect(mine.plan.days == c.days, "\(c.name) days")
            #expect(mine.plan.todayCap == c.todayCap, "\(c.name) today")
            #expect(mine.baselineByDay == c.baselineByDay, "\(c.name) baseline")
            #expect(mine.leanDates == Set(c.leanDates), "\(c.name) lean dates")
            #expect(mine.payPeriods == c.payPeriods, "\(c.name) pay periods")
            #expect(mine.planned == c.planned, "\(c.name) planned")
            let ctx = AffordContext(input: c.input.withPlans(c.events, corrections: c.corrections, sources: c.sources), events: mine.planned, calendarIncomplete: c.calendarIncomplete, nextPayday: c.nextPayday)
            let fits = Someday.fits(ctx, c.someday.items, paydays: mine.payPeriods.map(\.start), today: c.input.today)
            #expect(c.someday.paydays == mine.payPeriods.map(\.start), "\(c.name) someday paydays")
            #expect(fits == c.someday.fits.compactMapValues { $0 }, "\(c.name) someday fits")
            #expect(Someday.sorted(c.someday.items, fits).map(\.id) == c.someday.sorted, "\(c.name) someday order")
            #expect(Someday.ways(ctx, c.someday.items, fits: fits, today: c.input.today) == c.someday.ways.compactMapValues { $0 }, "\(c.name) someday ways")
            #expect(Someday.slows(ctx, c.someday.items, fits: fits) == c.someday.slows, "\(c.name) someday slows")
            let caps = mine.capDays()
            #expect(caps.count == c.capDays.count, "\(c.name) cap days")
            for (a, b) in zip(caps, c.capDays) {
                var want = b.cap
                if b.estimate { want.lean = want.lean ?? false }
                #expect(a.cap == want && a.estimate == b.estimate, "\(c.name) cap day \(b.cap.date)")
            }
            #expect(mine.events.count == c.views.count, "\(c.name) views")
            for w in c.views {
                guard let v = mine.events.first(where: { $0.id == w.id }) else { Issue.record("\(c.name) missing \(w.id)"); continue }
                #expect((v.duplicate != nil) == w.duplicate, "\(c.name) \(w.id) duplicate")
                #expect(v.advice == w.advice, "\(c.name) \(w.id) advice")
                #expect(v.check == w.check, "\(c.name) \(w.id) check")
                #expect(v.checkDebit == w.checkDebit, "\(c.name) \(w.id) debit")
                #expect(v.checkCredit == w.checkCredit, "\(c.name) \(w.id) credit")
                #expect(v.creditCardId == w.creditCardId, "\(c.name) \(w.id) card")
            }
        }
    }

    @Test("The sample's plans are the website demo's")
    func samplePlans() throws {
        let demo = try Fixtures.load([Case].self, "plan-limits")[0]
        #expect(SampleHousehold.plans(today: demo.input.today) == demo.events)
        #expect(SampleHousehold.planCorrections == demo.corrections)
        #expect(SampleHousehold.Calendar.sources == demo.sources)
    }
}
