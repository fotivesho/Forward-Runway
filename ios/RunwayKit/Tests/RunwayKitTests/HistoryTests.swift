import Foundation
import Testing
@testable import RunwayKit

/// A purchase's history (src/lib/view/history.ts), against results written by the web.
struct HistoryTests {
    struct File: Decodable {
        struct Case: Decodable {
            struct One: Decodable {
                struct PeriodStats: Decodable {
                    let period: History.Period
                    let expected: History.Stats
                }

                let txnId: String
                let expected: History.Summary?
                let stats: [PeriodStats]
            }

            let today: Day
            let transactions: [OneTimeTransaction]
            let rules: [RecurringRule]?
            let histories: [One]
        }

        struct Often: Decodable {
            let days: Double
            let expected: String
        }

        let cases: [Case]
        let often: [Often]
    }

    @Test("Tapping a purchase shows the same history as the website")
    func history() throws {
        let file = try Fixtures.load(File.self, "txn-history")
        #expect(file.cases.count == 4)
        for c in file.cases {
            for h in c.histories {
                let txn = try #require(c.transactions.first { $0.id == h.txnId })
                let mine = History.of(txn, in: c.transactions, today: c.today, rules: c.rules ?? [])
                #expect(mine == h.expected, "\(c.today.iso) \(txn.description)")
                for s in h.stats {
                    #expect(History.stats(mine?.items ?? [], s.period, today: c.today) == s.expected, "\(c.today.iso) \(txn.description) \(s.period.rawValue)")
                }
            }
        }
    }

    @Test("How often, in plain words")
    func often() throws {
        for o in try Fixtures.load(File.self, "txn-history").often {
            #expect(History.howOften(o.days) == o.expected, "\(o.days)")
        }
    }
}

/// Does a transaction repeat (src/lib/view/repeats.ts), against results written by the web.
struct RepeatsTests {
    struct Case: Decodable {
        struct One: Decodable { let txnId: String; let repeats: Repeats }
        let today: Day
        let transactions: [OneTimeTransaction]
        let rules: [RecurringRule]
        let expected: [One]
    }

    @Test("Every transaction gets the same repeats answer as the website")
    func repeats() throws {
        let cases = try Fixtures.load([Case].self, "repeats")
        #expect(cases.count == 3)
        for c in cases {
            for e in c.expected {
                let txn = try #require(c.transactions.first { $0.id == e.txnId })
                #expect(Repeats.of(txn, in: c.transactions, rules: c.rules, today: c.today) == e.repeats, "\(c.today.iso) \(txn.description)")
            }
        }
    }
}

/// The same bill set up twice (src/lib/view/repeats.ts duplicateRules), against results written by the web.
struct DuplicateRulesTests {
    struct Case: Decodable {
        let today: Day
        let transactions: [OneTimeTransaction]
        let rules: [RecurringRule]
        let dismissed: [String]
        let expected: [DuplicateRules]
    }

    @Test("Bills set up twice are found like the website finds them")
    func duplicates() throws {
        let cases = try Fixtures.load([Case].self, "duplicate-rules")
        #expect(cases.count == 2)
        for c in cases {
            #expect(Repeats.duplicates(c.rules, txns: c.transactions, today: c.today, dismissed: Set(c.dismissed)) == c.expected)
        }
    }
}

struct AliasTests {
    @Test("Smart help's merchant matches read like the website's (series.ts aliasesFrom)")
    func aliases() {
        let a = Series.aliases(from: [
            (matchKey: "merchant_alias:dept education student", as: "Department Education"),
            (matchKey: "merchant_alias:same", as: "same"),
            (matchKey: "category_for:out:x", as: "y"),
        ])
        #expect(a == ["dept education student": "department education"])
        #expect(Series.merchant("DEPT EDUCATION STUDENT LN", aliases: a) == "department education")
    }
}

/// Autopilot (src/lib/view/autopilot.ts), against results written by the web.
struct AutopilotTests {
    struct MonthCase: Decodable { let today: Day; let month: BudgetMonth; let rules: [RecurringRule]; let expected: Autopilot }
    struct LookCase: Decodable { let today: Day; let transactions: [OneTimeTransaction]; let rules: [RecurringRule]; let expected: [Autopilot.Look] }
    struct File: Decodable { let months: [MonthCase]; let looks: [LookCase] }

    @Test("Autopilot groups and needs-a-look match the website")
    func autopilot() throws {
        let f = try Fixtures.load(File.self, "autopilot")
        #expect(f.months.count == 2 && f.looks.count == 2)
        for c in f.months { #expect(Autopilot.of(c.month, rules: c.rules) == c.expected, "\(c.today.iso)") }
        #expect(f.looks.contains { !$0.expected.isEmpty })
        for c in f.looks { #expect(Autopilot.needsLook(c.rules, txns: c.transactions, today: c.today) == c.expected, "\(c.today.iso)") }
    }
}

/// Activity's top card (src/lib/view/activity.ts), against results written by the web.
struct ActivityTests {
    struct Case: Decodable { let today: Day; let transactions: [OneTimeTransaction]; let rules: [RecurringRule]; let oneOff: [String: Cents]?; let expected: ActivityMonth }

    @Test("Activity's month by day matches the website")
    func activity() throws {
        let cases = try Fixtures.load([Case].self, "activity")
        #expect(cases.count == 5)
        #expect(cases.contains { $0.expected.usualDayCents > 0 } && cases.contains { $0.expected.usualDayCents == 0 })
        #expect(cases.contains { $0.expected.lumpyCents > 0 })
        for c in cases { #expect(ActivityMonth.of(c.transactions, today: c.today, rules: c.rules, oneOff: c.oneOff ?? [:]) == c.expected, "\(c.today.iso)") }
    }
}

/// Insights' money profile (src/lib/view/profile.ts), against results written by the web.
struct ProfileTests {
    struct Case: Decodable {
        let today: Day; let month: BudgetMonth; let transactions: [OneTimeTransaction]
        let rules: [RecurringRule]; let accounts: [Account]; let protectedIds: [String]; let expected: MoneyProfile
    }

    @Test("Money profile matches the website")
    func profile() throws {
        let cases = try Fixtures.load([Case].self, "profile")
        #expect(cases.count == 3)
        #expect(cases.contains { $0.expected.move != nil } && cases.contains { $0.expected.runway != nil })
        for c in cases {
            let auto = Autopilot.of(c.month, rules: c.rules)
            #expect(MoneyProfile.of(txns: c.transactions, rules: c.rules, accounts: c.accounts, today: c.today, month: c.month, auto: auto, protectedIds: Set(c.protectedIds)) == c.expected, "\(c.today.iso)")
        }
    }

    @Test("Shares spread 100 like the website")
    func shares() {
        #expect(MoneyProfile.shares([1, 1, 1]) == [34, 33, 33])
        #expect(MoneyProfile.shares([0, 0]) == [0, 0])
        #expect(MoneyProfile.shares([50, -5, 50]) == [50, 0, 50])
    }
}

/// Today's number (src/lib/view/spend-today.ts), against results written by the web.
struct SpendTodayTests {
    struct Limit: Decodable { let date: Day; let base: Cents; let event: Cents; let expected: Cents }
    struct Case: Decodable { let today: Day; let month: BudgetMonth; let cash: Cents; let tight: Bool; var spent: Cents?; var room: [String: Double]?; let expected: SpendToday; let limits: [Limit] }

    @Test("Today's number (cash ceiling, budget pace) matches the website")
    func spendToday() throws {
        let cases = try Fixtures.load([Case].self, "spend-today")
        #expect(cases.count == 24)
        for s in [SpendToday.Status.none, .onTrack, .hot, .over, .tight] { #expect(cases.contains { $0.expected.status == s }, "\(s)") }
        for c in cases {
            #expect(SpendToday.of(c.month, today: c.today, cashCents: c.cash, cashTight: c.tight, spentTodayCents: c.spent ?? 0, room: c.room ?? [:]) == c.expected, "\(c.today.iso) \(c.cash)")
            // Each day's limit with both rules in it (today, later this month, next month, a past day).
            for l in c.limits { #expect(SpendToday.paceLimit(c.expected, today: c.today, date: l.date, base: l.base, event: l.event) == l.expected, "\(c.today.iso) \(l.date.iso)") }
        }
    }
}

/// Why the month went this way (activity.ts whyMoved), against results written by the web.
struct WhyMonthTests {
    struct Case: Decodable {
        let today: Day; let transactions: [OneTimeTransaction]; let rules: [RecurringRule]
        let moved: [ActivityMonth.Moved]; let planned: [String: String]; let expected: [WhyMoved]
    }

    @Test("Why each category moved matches the website, and the parts add up to the gap")
    func why() throws {
        let cases = try Fixtures.load([Case].self, "why-month")
        let kinds = Set(cases.flatMap { $0.expected.flatMap { $0.parts.map(\.kind) } })
        #expect(kinds.contains(.plans) && kinds.contains(.big) && kinds.contains(.often))
        for c in cases {
            #expect(ActivityMonth.of(c.transactions, today: c.today, rules: c.rules).moved == c.moved, "\(c.today.iso)")
            #expect(WhyMonth.of(c.transactions, today: c.today, rules: c.rules, moved: c.moved, planned: c.planned) == c.expected, "\(c.today.iso)")
        }
    }
}
