import Foundation

// Port of `src/lib/engine/scenario.ts`: What-if adjustments and their effect on the forecast.

public enum Adjustment: Codable, Sendable, Hashable {
    case addOneTime(date: Day, amountCents: Cents, direction: TxnDirection, accountId: String, label: String)
    case changeRuleAmount(ruleId: String, amountCents: Cents)
    case pauseRule(ruleId: String)
    case skipOccurrence(ruleId: String, date: Day)
    case setBalance(accountId: String, balanceCents: Cents)
    case setFloor(cents: Cents)

    private enum Key: String, CodingKey {
        case type, date, amountCents, direction, accountId, label, ruleId, balanceCents, cents
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Key.self)
        switch try c.decode(String.self, forKey: .type) {
        case "add_one_time":
            self = .addOneTime(date: try c.decode(Day.self, forKey: .date), amountCents: try c.decode(Int.self, forKey: .amountCents),
                               direction: try c.decode(TxnDirection.self, forKey: .direction), accountId: try c.decode(String.self, forKey: .accountId),
                               label: try c.decode(String.self, forKey: .label))
        case "change_rule_amount":
            self = .changeRuleAmount(ruleId: try c.decode(String.self, forKey: .ruleId), amountCents: try c.decode(Int.self, forKey: .amountCents))
        case "pause_rule":
            self = .pauseRule(ruleId: try c.decode(String.self, forKey: .ruleId))
        case "skip_occurrence":
            self = .skipOccurrence(ruleId: try c.decode(String.self, forKey: .ruleId), date: try c.decode(Day.self, forKey: .date))
        case "set_balance":
            self = .setBalance(accountId: try c.decode(String.self, forKey: .accountId), balanceCents: try c.decode(Int.self, forKey: .balanceCents))
        case "set_floor":
            self = .setFloor(cents: try c.decode(Int.self, forKey: .cents))
        case let other:
            throw DecodingError.dataCorruptedError(forKey: .type, in: c, debugDescription: "Unknown adjustment \(other)")
        }
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Key.self)
        switch self {
        case let .addOneTime(date, amountCents, direction, accountId, label):
            try c.encode("add_one_time", forKey: .type)
            try c.encode(date, forKey: .date)
            try c.encode(amountCents, forKey: .amountCents)
            try c.encode(direction, forKey: .direction)
            try c.encode(accountId, forKey: .accountId)
            try c.encode(label, forKey: .label)
        case let .changeRuleAmount(ruleId, amountCents):
            try c.encode("change_rule_amount", forKey: .type)
            try c.encode(ruleId, forKey: .ruleId)
            try c.encode(amountCents, forKey: .amountCents)
        case let .pauseRule(ruleId):
            try c.encode("pause_rule", forKey: .type)
            try c.encode(ruleId, forKey: .ruleId)
        case let .skipOccurrence(ruleId, date):
            try c.encode("skip_occurrence", forKey: .type)
            try c.encode(ruleId, forKey: .ruleId)
            try c.encode(date, forKey: .date)
        case let .setBalance(accountId, balanceCents):
            try c.encode("set_balance", forKey: .type)
            try c.encode(accountId, forKey: .accountId)
            try c.encode(balanceCents, forKey: .balanceCents)
        case let .setFloor(cents):
            try c.encode("set_floor", forKey: .type)
            try c.encode(cents, forKey: .cents)
        }
    }
}

public struct ScenarioComparison: Sendable, Hashable {
    public var base: Forecast
    public var scenario: Forecast
    public var lowestDeltaCents: Cents
    public var endingDeltaCents: Cents
    public var dailyAllowanceDeltaCents: Cents
    public var baseDailyAllowanceCents: Cents
    public var scenarioDailyAllowanceCents: Cents
}

public enum WhatIf {
    /// Apply adjustments to a copy of the input. The original is never changed.
    public static func apply(_ input: EngineInput, _ adjustments: [Adjustment]) -> EngineInput {
        var next = input
        for (i, adj) in adjustments.enumerated() {
            switch adj {
            case let .addOneTime(date, amountCents, direction, accountId, label):
                next.transactions.append(OneTimeTransaction(
                    id: "scenario-\(i)", date: date, amountCents: amountCents, direction: direction,
                    accountId: accountId, description: label, status: .planned, isEstimate: true
                ))
            case let .changeRuleAmount(ruleId, amountCents):
                if let r = next.rules.firstIndex(where: { $0.id == ruleId }) { next.rules[r].amountCents = amountCents }
            case let .pauseRule(ruleId):
                if let r = next.rules.firstIndex(where: { $0.id == ruleId }) { next.rules[r].active = false }
            case let .skipOccurrence(ruleId, date):
                next.overrides.removeAll { $0.ruleId == ruleId && $0.originalDate == date }
                next.overrides.append(OccurrenceOverride(id: "scenario-skip-\(i)", ruleId: ruleId, originalDate: date, action: .skip))
            case let .setBalance(accountId, balanceCents):
                if let a = next.accounts.firstIndex(where: { $0.id == accountId }) {
                    next.accounts[a].balanceCents = balanceCents
                    next.accounts[a].balanceAsOf = input.today
                }
            case let .setFloor(cents):
                next.settings.cashFloorCents = cents
            }
        }
        return next
    }

    public static func compare(_ input: EngineInput, _ adjustments: [Adjustment], horizonDays: Int) -> ScenarioComparison {
        compare(base: input, scenario: apply(input, adjustments), horizonDays: horizonDays)
    }

    /// The same comparison for an already-changed copy of the input (used by the editors' live preview).
    public static func compare(base input: EngineInput, scenario changed: EngineInput, horizonDays: Int) -> ScenarioComparison {
        let base = ForecastEngine.build(input, horizonDays: horizonDays)
        let scenario = ForecastEngine.build(changed, horizonDays: horizonDays)
        let ba = Advisor.computeAllowance(base, split: EverydayCash.paySplit(input)).current.dailyRateCents
        let sa = Advisor.computeAllowance(scenario, split: EverydayCash.paySplit(changed)).current.dailyRateCents
        return ScenarioComparison(
            base: base, scenario: scenario,
            lowestDeltaCents: scenario.lowest.cents - base.lowest.cents,
            endingDeltaCents: scenario.endingCashCents - base.endingCashCents,
            dailyAllowanceDeltaCents: sa - ba,
            baseDailyAllowanceCents: ba,
            scenarioDailyAllowanceCents: sa
        )
    }
}
