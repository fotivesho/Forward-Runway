import Foundation

// Port of src/lib/view/one-offs.ts: trips and one-off buys you kept out of your usual. They're still
// spent; they just stop shaping limits, averages and insights.

public struct ConfirmedOneOff: Codable, Sendable, Hashable, Identifiable {
    public var label: String
    public var ids: [String]
    public var from: Day
    public var to: Day
    /// Spent, less any refunds.
    public var cents: Cents
    public var count: Int
    public var id: String { label }
}

public enum OneOffs {
    /// Trips and one-offs you've confirmed, newest first (to show them and undo). Ties keep the order first seen.
    public static func confirmed(_ txns: [OneTimeTransaction]) -> [ConfirmedOneOff] {
        var by = Ordered<[OneTimeTransaction]>()
        for t in txns {
            guard let label = t.oneOff, !label.isEmpty else { continue }
            by[label] = (by[label] ?? []) + [t]
        }
        return by.pairs.map { label, list in
            let dates = list.map(\.date).sorted()
            return ConfirmedOneOff(label: label, ids: list.map(\.id), from: dates[0], to: dates[dates.count - 1],
                                   cents: list.reduce(0) { $0 + ($1.direction == .outflow ? $1.amountCents : -$1.amountCents) },
                                   count: list.count)
        }
        .stableSorted { $0.to > $1.to }
    }
}
