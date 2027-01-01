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
        let overs: [String: Budget.Over?]?
        let rooms: [String: Budget.Room?]?
    }

    @Test("One month of Budget matches the website")
    func month() throws {
        let cases = try Fixtures.load([Case].self, "budget-month")
        #expect(cases.count >= 12)
        // A hand-set budget with a marked one-off, a gift with no budget, and a refunded purchase.
        #expect(cases.contains { c in c.ownBudgets["Dining"] != nil && c.expected.everyday.categories.contains { $0.category == "Dining" && ($0.oneOffCents ?? 0) > 0 } })
        #expect(cases.contains { ($0.overs ?? [:]).values.contains { $0 != nil } })
        #expect(cases.contains { ($0.rooms ?? [:]).values.contains { $0 != nil } })
        #expect(cases.contains { !($0.plans ?? []).isEmpty })
        #expect(cases.contains { !($0.prefs?.monthly ?? []).isEmpty })
        for c in cases {
            let mine = Budget.month(c.input, month: c.month, own: c.ownBudgets, plans: c.plans ?? [], prefs: c.prefs ?? Budget.Prefs())
            let web = c.expected
            let at = "\(c.today.iso) \(c.month.iso) \(c.ownBudgets) plans:\(c.plans?.count ?? 0) prefs:\(c.prefs != nil)"
            for (id, want) in c.overs ?? [:] { #expect(Budget.planPutsOver(web, planId: id) == want, "\(at) over \(id)") }
            for (id, want) in c.rooms ?? [:] { #expect(Budget.planBudgetRoom(web, planId: id) == want, "\(at) room \(id)") }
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

/// Matching real charges to repeating items (src/lib/data/match.test.ts).
struct LooksLikeTests {
    @Test func neverMixesSimilarSubscriptionsOnOneCard() {
        let d = Day(year: 2026, month: 12, day: 8)
        let paramount = RecurringRule(id: "p", name: "Paramount+", kind: .expense, amountCents: 899, accountId: "card", category: "Subscriptions",
                                      schedule: Schedule(frequency: .monthly, startDate: Day(year: 2026, month: 8, day: 29), dayOfMonth: 29))
        func sub(_ name: String, _ cents: Cents) -> OneTimeTransaction {
            OneTimeTransaction(id: name, date: d, amountCents: cents, direction: .outflow, accountId: "card", description: name, category: "Subscriptions", status: .posted)
        }
        #expect(!Budget.looksLike(paramount, sub("HBO Max", 1_099)))
        #expect(!Budget.looksLike(paramount, sub("Uber", 999)))
        #expect(Budget.looksLike(paramount, sub("PARAMOUNT+ 888-555", 999)))
    }
}

/// Two years of bank history must stay quick: every Budget screen runs this on the phone.
struct BudgetSpeedTests {
    @Test("A month's budget over two years of history is quick")
    func quick() throws {
        let c = try #require(try Fixtures.load([BudgetTests.Case].self, "budget-month").first { $0.expected.bills.lines.contains { $0.label == "City Fitness" } })
        var big = c.input
        big.transactions = (0..<12).flatMap { k in
            c.input.transactions.map { t in
                var x = t
                x.id = "\(t.id)-\(k)"
                if t.date <= c.today { x.date = t.date.adding(days: -60 * k) }
                return x
            }
        }
        let clock = ContinuousClock()
        let took = clock.measure { for _ in 0..<3 { _ = Budget.month(big, month: c.month, own: c.ownBudgets, plans: c.plans ?? [], prefs: c.prefs ?? Budget.Prefs()) } }
        print("BUDGET SPEED: \(big.transactions.count) transactions, 3 runs in \(took)")
        #expect(took < .seconds(5))
    }
}
