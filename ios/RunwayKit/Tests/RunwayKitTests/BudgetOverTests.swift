import Foundation
import Testing
@testable import RunwayKit

/// Over budget: extras give way, needs keep their days, and one pill says it (category-days.ts), against the web.
struct BudgetOverTests {
    struct Case: Decodable {
        let name: String
        let months: [BudgetMonth]
        let rhythms: [String: CategoryRhythm]
        let today: Day
        let until: Day
        let spentToday: [String: Cents]
        let days: BudgetDays
        let pill: BudgetPill?
        let notes: [String?]
    }
    struct File: Decodable { let cases: [Case] }

    static let months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]

    @Test("Over-budget days and pills match the website")
    func over() throws {
        let cases = try Fixtures.load(File.self, "budget-over").cases
        #expect(cases.count == 4)
        for c in cases {
            let mine = CategoryDays.budgetDays(c.months, rhythms: c.rhythms, today: c.today, until: c.until, spentToday: c.spentToday)
            #expect(mine == c.days, "\(c.name) days")
            #expect(CategoryDays.budgetPill(over: mine.over, monthOver: mine.monthOver, month: c.today.startOfMonth, monthName: "December") == c.pill, "\(c.name) pill")
            let notes = mine.days.keys.sorted().map { iso -> String? in
                let d = Day(iso: iso)!
                return CategoryDays.emptyDayNote(mine, date: d, monthName: Self.months[d.month - 1])
            }
            #expect(notes == c.notes, "\(c.name) notes")
        }
    }
}
