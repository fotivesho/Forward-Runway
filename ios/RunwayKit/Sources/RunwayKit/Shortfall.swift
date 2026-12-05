import Foundation

/// "Ways to cover it" when bills need more than you'll have (src/lib/view/shortfall.ts): how much to
/// move (rounded up to $10), from which savings (never a protected goal's account), into which
/// account, and by when. Plans before the date are passed in, and summed here.
public struct ShortfallWays: Codable, Sendable, Hashable {
    public struct Source: Codable, Sendable, Hashable, Identifiable {
        public var id: String
        public var name: String
        public var balanceCents: Cents
        /// What one tap moves: the need, or all of it if that's less.
        public var amountCents: Cents
        public var partial: Bool
    }

    public struct Plan: Codable, Sendable, Hashable, Identifiable {
        public var id: String
        public var title: String
        public var date: Day
        public var capCents: Cents
        public init(id: String, title: String, date: Day, capCents: Cents) {
            self.id = id; self.title = title; self.date = date; self.capCents = capCents
        }
    }

    public var needCents: Cents
    /// The day before it's short (never before today).
    public var moveDate: Day
    /// Where the money lands: the first spendable checking account, else any spendable one that isn't savings.
    public var toAccountId: String?
    public var savings: [Source]
    public var plans: [Plan]
    public var plansCents: Cents

    public static func of(_ input: EngineInput, cents: Cents, date: Day, plans: [Plan] = []) -> ShortfallWays {
        let need = Cents((Double(cents) / 1_000).rounded(.up)) * 1_000
        let protectedIds = Set(input.goals.filter { $0.protected == true }.compactMap(\.accountId))
        let savings = input.accounts
            .filter { $0.kind == .savings && !$0.isArchived && !protectedIds.contains($0.id) && ($0.balanceCents ?? 0) > 0 }
            .map { a -> Source in
                let amount = min(need, a.balanceCents ?? 0)
                return Source(id: a.id, name: a.name, balanceCents: a.balanceCents ?? 0, amountCents: amount, partial: amount < need)
            }
        let to = input.accounts.first { $0.isSpendable && $0.kind == .checking && !$0.isArchived }
            ?? input.accounts.first { $0.isSpendable && !$0.isArchived && $0.kind != .savings }
        let before = date.adding(days: -1)
        return ShortfallWays(
            needCents: need,
            moveDate: before > input.today ? before : input.today,
            toAccountId: to?.id,
            savings: savings,
            plans: plans,
            plansCents: plans.reduce(0) { $0 + $1.capCents }
        )
    }
}
