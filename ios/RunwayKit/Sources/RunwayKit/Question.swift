import Foundation

/// Today's "one question" (src/lib/view/dashboard.ts pickQuestion): the most important thing missing,
/// asked once, with what answering it fixes. Calendar plans aren't on the iPhone yet, so the
/// "how much will this plan cost?" question never comes up here.
public struct Question: Codable, Sendable, Hashable, Identifiable {
    public enum Kind: String, Codable, Sendable {
        case balance, income, card, statement, goal, other
        case eventEstimate = "event_estimate"
    }

    public var key: String
    public var text: String
    public var why: String
    public var kind: Kind
    public var accountId: String?
    public var eventId: String?
    public var goalId: String?
    public var id: String { key }

    public static func pick(_ issues: [ForecastIssue]) -> Question? {
        guard let top = ForecastEngine.topQuestion(issues), let text = top.question else { return nil }
        let key = "\(top.code.rawValue):\(top.accountId ?? top.goalId ?? "")"
        if top.severity == .critical || top.makesIncomplete {
            let kind: Kind = switch top.code {
            case .missingBalance, .staleBalance, .cardStaleBalance, .noCashAccount: .balance
            case .noIncome: .income
            case .cardMissingDates: .card
            case .cardNoStatement: .statement
            default: .other
            }
            return Question(key: key, text: text, why: top.message, kind: kind, accountId: top.accountId, goalId: top.goalId)
        }
        let kind: Kind = top.code == .cardNoStatement ? .statement : top.code == .goalNoAccount ? .goal : .other
        return Question(key: key, text: text, why: top.message, kind: kind, accountId: top.accountId, goalId: top.goalId)
    }
}
