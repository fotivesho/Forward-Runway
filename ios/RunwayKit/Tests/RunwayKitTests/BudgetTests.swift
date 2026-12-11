import Foundation
import Testing
@testable import RunwayKit

/// Budget (src/lib/view/budget-month.ts), against results written by the web.
struct BudgetTests {
    struct Case: Decodable {
        let today: Day
        let month: Day
        let ownBudgets: [String: Cents]
        let plans: [Budget.MonthPlan]?
        let prefs: Budget.Prefs?
        let input: EngineInput
        let expected: BudgetMonth
    }

    @Test("One month of Budget matches the website")
    func month() throws {
        let cases = try Fixtures.load([Case].self, "budget-month")
        #expect(cases.count >= 11)
        #expect(cases.contains { !($0.plans ?? []).isEmpty })
        #expect(cases.contains { !($0.prefs?.monthly ?? []).isEmpty })
        for c in cases {
            let mine = Budget.month(c.input, month: c.month, own: c.ownBudgets, plans: c.plans ?? [], prefs: c.prefs ?? Budget.Prefs())
            let web = c.expected
            let at = "\(c.today.iso) \(c.month.iso) \(c.ownBudgets) plans:\(c.plans?.count ?? 0) prefs:\(c.prefs != nil)"
            #expect(mine.mode == web.mode, "\(at) mode")
            #expect(mine.income == web.income, "\(at) income")
            #expect(mine.bills.cents == web.bills.cents && mine.bills.done == web.bills.done, "\(at) bills total")
            #expect(mine.bills.lines == web.bills.lines, "\(at) bill lines")
            #expect(mine.save.cents == web.save.cents && mine.save.done == web.save.done, "\(at) savings total")
            #expect(mine.save.lines == web.save.lines, "\(at) savings lines")
            #expect(mine.everyday.categories.map(\.category) == web.everyday.categories.map(\.category), "\(at) category order")
            for (a, b) in zip(mine.everyday.categories, web.everyday.categories) { #expect(a == b, "\(at) \(b.category)") }
            #expect(mine.everyday.cents == web.everyday.cents && mine.everyday.spent == web.everyday.spent && mine.everyday.planned == web.everyday.planned, "\(at) everyday totals")
            #expect(mine.plannedCents == web.plannedCents && mine.goneCents == web.goneCents && mine.freeCents == web.freeCents, "\(at) month totals")
            #expect(abs(mine.pace - web.pace) < 1e-9, "\(at) pace")
        }
    }

    @Test("Charges match their repeating item by name, as on the website")
    func names() {
        #expect(Budget.cleanName("AMAZON PRIME*2K4 Seattle WA 03/12") == "amazon prime")
        #expect(Budget.cleanName("Amazon Prime 2K8") == "amazon prime")
        #expect(Budget.sameName("NETFLIX.COM 866-579", "Netflix"))
    }
}
