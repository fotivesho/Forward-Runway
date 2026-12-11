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
                let mine = History.of(txn, in: c.transactions, today: c.today)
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
