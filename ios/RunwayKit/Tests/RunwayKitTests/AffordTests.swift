import Foundation
import Testing
@testable import RunwayKit

/// "Can I afford it?" (afford.ts), the max card bill (card-room.ts) and when everyday money leaves cash
/// (everyday-cash.ts), against results written by the web engine.
struct AffordTests {
    struct File: Decodable {
        struct Context: Decodable {
            let input: EngineInput
            let events: [PlannedEvent]
            let calendarIncomplete: Bool
        }
        struct Case: Decodable {
            let name: String
            let context: String
            let request: AffordRequest
            let expected: AffordCheck
            let previews: [AffordCheck?]
            let said: AffordText.Said
            let todayLine: String?
            let answer: String
            let answerToday: String
            let daysLine: String?
            let todayBudget: String?
            let eyebrow: String?
        }
        struct Room: Decodable {
            let name: String
            let accountId: String
            let expected: [CardRoomResult]
        }
        let inputs: [String: Context]
        let cases: [Case]
        let rooms: [Room]
    }

    @Test("Can I afford it (pay periods, card max, options) matches the web")
    func afford() throws {
        let file = try Fixtures.load(File.self, "afford")
        #expect(file.cases.count >= 100)
        for c in file.cases {
            let x = try #require(file.inputs[c.context])
            let ctx = AffordContext(input: x.input, events: x.events, calendarIncomplete: x.calendarIncomplete)
            let check = Afford.check(ctx, c.request)
            #expect(check.verdict == c.expected.verdict, "\(c.name) verdict")
            #expect(check.action == c.expected.action, "\(c.name) action")
            #expect(check.alternatives == c.expected.alternatives, "\(c.name) alternatives")
            #expect(check.card == c.expected.card, "\(c.name) card")
            #expect(check.room == c.expected.room, "\(c.name) room")
            #expect(check == c.expected, "\(c.name)")
            let previews = ([check.action] + check.alternatives).map { Afford.preview(ctx, c.request, option: $0) }
            #expect(previews == c.previews, "\(c.name) previews")
            #expect(AffordText.explain(check, reservedCents: c.request.reservedCents ?? 0) == c.said, "\(c.name) said")
            #expect(AffordText.todayLine(check, amountCents: c.request.amountCents, leftTodayCents: 5_700) == c.todayLine, "\(c.name) today line")
            #expect(AffordText.answerLine(check) == c.answer, "\(c.name) answer")
            #expect(AffordText.answerLine(check, amountCents: c.request.amountCents, leftTodayCents: 5_700) == c.answerToday, "\(c.name) answer today")
            #expect(AffordText.daysLine(check) == c.daysLine, "\(c.name) days line")
            #expect(AffordText.todayLine(check, amountCents: c.request.amountCents, leftTodayCents: 5_700, budgetDaysLeft: 13) == c.todayBudget, "\(c.name) today budget")
            #expect(AffordText.yesEyebrow(check) == c.eyebrow, "\(c.name) eyebrow")
        }
    }

    @Test("Max card bill matches the web")
    func cardRoom() throws {
        let file = try Fixtures.load(File.self, "afford")
        for r in file.rooms {
            let x = try #require(file.inputs[r.name])
            #expect(CardRoom.forCard(x.input, accountId: r.accountId) == r.expected, "\(r.name) \(r.accountId)")
        }
    }
}
