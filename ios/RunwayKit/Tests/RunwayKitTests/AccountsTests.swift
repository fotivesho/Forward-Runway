import Foundation
import Testing
@testable import RunwayKit

/// Accounts at a glance (src/lib/view/accounts.ts), against the web.
struct AccountsTests {
    struct Case: Decodable {
        let name: String
        let input: EngineInput
        let events: [CalendarEvent]
        let netWorth: NetWorth
        let accounts: [AccountLine]
        let goals: [GoalLine]
        let bills: [Card]
    }

    struct Card: Decodable {
        let accountId: String
        let bills: [Bill]
        struct Pills: Decodable {
            let atBudgets: Cents?
            let asIs: BudgetPill?
            let budgets: BudgetPill?
            let over: BudgetPill?
            let overGuard: CardGuard
        }
        let pills: Pills?
        let `guard`: CardGuard?
        let withCushion: [Cents]
        let planNames: [[String]]
    }

    /// The web's bill is the room plus three fields, flat.
    struct Bill: Decodable {
        let room: CardRoomResult
        let closes: Day?
        let from: Day?
        let onCard: Cents
        enum K: String, CodingKey { case closes, from, onCard }
        init(from d: Decoder) throws {
            room = try CardRoomResult(from: d)
            let c = try d.container(keyedBy: K.self)
            closes = try c.decodeIfPresent(Day.self, forKey: .closes)
            from = try c.decodeIfPresent(Day.self, forKey: .from)
            onCard = try c.decode(Cents.self, forKey: .onCard)
        }
    }

    @Test("Net worth, account lines and goal pace match the website")
    func accounts() throws {
        let cases = try Fixtures.load([Case].self, "accounts")
        #expect(cases.count == 6)
        for c in cases {
            let f = ForecastEngine.build(c.input, horizonDays: 90)
            #expect(NetWorth.of(c.input, forecast: f) == c.netWorth, "\(c.name) net worth")
            let lines = AccountLine.all(c.input)
            #expect(lines.count == c.accounts.count, "\(c.name) accounts")
            for (a, b) in zip(lines, c.accounts) { #expect(a == b, "\(c.name) \(b.id)") }
            let goals = GoalLine.all(c.input, forecast: f)
            #expect(goals.count == c.goals.count, "\(c.name) goals")
            for (a, b) in zip(goals, c.goals) {
                #expect(a.id == b.id && a.balance == b.balance && a.next == b.next, "\(c.name) goal \(b.id)")
                #expect(abs(a.pct - b.pct) < 1e-9, "\(c.name) goal pct \(b.id)")
                #expect((a.reach == nil) == (b.reach == nil) && abs((a.reach ?? 0) - (b.reach ?? 0)) < 1e-6, "\(c.name) goal reach \(b.id)")
            }
            for card in c.bills {
                let mine = CardBill.all(c.input, accountId: card.accountId)
                #expect(mine.count == card.bills.count, "\(c.name) bills")
                for (a, b) in zip(mine, card.bills) {
                    #expect(a.room == b.room && a.closes == b.closes && a.from == b.from && a.onCard == b.onCard, "\(c.name) bill \(b.room.due.iso)")
                }
                #expect(CardGuard.of(mine, today: c.input.today) == card.`guard`, "\(c.name) guard")
                if let g = CardGuard.of(mine, today: c.input.today), let p = card.pills {
                    let name = c.input.accounts.first { $0.id == card.accountId }?.name ?? ""
                    var budget: [String: BudgetDay] = [:]
                    var usual: [Day: Cents] = [:]
                    for k in 0...60 {
                        let d = c.input.today.adding(days: k)
                        budget[d.iso] = BudgetDay(cents: 9_000, parts: [])
                        usual[d] = 5_000
                    }
                    #expect(g.billAtBudgets(today: c.input.today, budgetByDay: budget, usualByDay: usual) == p.atBudgets, "\(c.name) bill at budgets")
                    #expect(g.pill(card: name, atBudgetsCents: nil) == p.asIs, "\(c.name) pill as is")
                    #expect(g.pill(card: name, atBudgetsCents: g.maxCents + 5_000) == p.budgets, "\(c.name) pill at budgets")
                    #expect(p.overGuard.pill(card: name, atBudgetsCents: nil) == p.over, "\(c.name) pill over")
                }
                let ctx = AffordContext(input: c.input, calendarIncomplete: false)
                #expect(mine.map { $0.roomWithCushion(ctx, accountId: card.accountId) } == card.withCushion, "\(c.name) room with cushion")
                #expect(mine.map { $0.plansOnBill(c.events, plans: c.input.withPlans(c.events).plans ?? [], accountId: card.accountId) } == card.planNames, "\(c.name) plan names")
            }
        }
    }
}
