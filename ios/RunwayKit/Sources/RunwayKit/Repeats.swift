import Foundation

// Port of src/lib/view/repeats.ts: does this transaction repeat? One answer for every transaction screen.

public enum Repeats: Codable, Sendable, Hashable {
    public enum Frequency: String, Codable, Sendable, CaseIterable { case weekly, biweekly, monthly }

    public struct Offer: Codable, Sendable, Hashable {
        public var frequency: Frequency
        public var cents: Cents
        public var varies: Bool
        public var next: Day
        public var accountId: String
        public var count: Int
        public var often: String?
    }

    /// Card payments and moves between your accounts.
    case none
    /// It belongs to one of your repeating items.
    case linked(ruleId: String)
    /// Its history comes regularly: offer to add it, prefilled.
    case suggest(Offer)
    /// No clear pattern yet, but it can still be made repeating.
    case manual(Offer)

    /// repeats.ts ruleFor: same name (from any account) at about this amount, or the bank's usual match.
    public static func rule(for txn: OneTimeTransaction, in rules: [RecurringRule], aliases: [String: String] = [:]) -> RecurringRule? {
        let live = rules.filter { $0.active != false && $0.toAccountId == nil && txn.direction == ($0.kind == .income ? .inflow : .outflow) }
        if let exact = live.first(where: { Budget.looksLike($0, txn) }) { return exact }
        let key = Series.merchant(txn.description, aliases: aliases)
        let named = live.filter { r in
            let ratio = Double(txn.amountCents) / Double(max(1, r.amountCents))
            return Series.merchant(r.name, aliases: aliases) == key && ratio >= 0.7 && ratio <= 1.4
        }
        return named.min { a, b in
            let da = abs(a.amountCents - txn.amountCents), db = abs(b.amountCents - txn.amountCents)
            return da != db ? da < db : a.id < b.id
        }
    }

    static let never: Set<String> = ["Card payment", "Transfer"]
    /// Places you shop at for different things each time: about once a month at very different amounts is shopping, not a bill.
    static let shops: Set<String> = ["Dining", "Coffee", "Groceries", "Shopping", "Entertainment"]

    /// repeats.ts repeatsOf.
    public static func of(_ txn: OneTimeTransaction, in txns: [OneTimeTransaction], rules: [RecurringRule], today: Day, aliases: [String: String] = [:]) -> Repeats {
        if let c = txn.category, never.contains(c) { return .none }
        if let r = rule(for: txn, in: rules, aliases: aliases) { return .linked(ruleId: r.id) }
        let h = History.of(txn, in: txns, today: today, aliases: aliases)
        let latest = Series.of(txn, in: txns, today: today, aliases: aliases).last ?? txn
        func varies(_ cents: Cents) -> Bool { (h?.items ?? []).contains { Double(abs($0.cents - cents)) > Double(cents) * 0.1 } }
        let amounts = (h?.items ?? []).map(\.cents)
        let shopping = txn.category.map { shops.contains($0) } == true && amounts.count >= 2 && Double(amounts.max()!) > Double(amounts.min()!) * 1.5
        if let h, h.unit == .charge, let every = h.everyDays, every >= 6, let next = h.nextDate, !shopping {
            let f: Frequency = every <= 10 ? .weekly : every <= 20 ? .biweekly : .monthly
            return .suggest(Offer(frequency: f, cents: h.usualCents, varies: varies(h.usualCents), next: next, accountId: latest.accountId, count: h.count, often: h.often))
        }
        let cents = h?.usualCents ?? txn.amountCents
        var next = latest.date.adding(months: 1)
        while next <= today { next = next.adding(months: 1) }
        return .manual(Offer(frequency: .monthly, cents: cents, varies: varies(cents), next: next, accountId: latest.accountId, count: h?.count ?? 1, often: nil))
    }

    /// repeats.ts nextFor: the next date for a frequency, from the last charge, kept after today.
    public static func next(_ f: Frequency, last: Day, today: Day) -> Day {
        func step(_ d: Day) -> Day { f == .monthly ? d.adding(months: 1) : d.adding(days: f == .weekly ? 7 : 14) }
        var d = step(last)
        while d <= today { d = step(d) }
        return d
    }

    // The web's JSON shape: { kind, ...fields }.
    enum CodingKeys: String, CodingKey { case kind, ruleId, frequency, cents, varies, next, accountId, count, often }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        switch try c.decode(String.self, forKey: .kind) {
        case "none": self = .none
        case "linked": self = .linked(ruleId: try c.decode(String.self, forKey: .ruleId))
        case let k:
            let o = Offer(frequency: try c.decode(Frequency.self, forKey: .frequency), cents: try c.decode(Cents.self, forKey: .cents),
                          varies: try c.decode(Bool.self, forKey: .varies), next: try c.decode(Day.self, forKey: .next),
                          accountId: try c.decode(String.self, forKey: .accountId), count: try c.decode(Int.self, forKey: .count),
                          often: try c.decodeIfPresent(String.self, forKey: .often))
            self = k == "suggest" ? .suggest(o) : .manual(o)
        }
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        switch self {
        case .none: try c.encode("none", forKey: .kind)
        case let .linked(id): try c.encode("linked", forKey: .kind); try c.encode(id, forKey: .ruleId)
        case let .suggest(o), let .manual(o):
            if case .suggest = self { try c.encode("suggest", forKey: .kind) } else { try c.encode("manual", forKey: .kind) }
            try c.encode(o.frequency, forKey: .frequency); try c.encode(o.cents, forKey: .cents); try c.encode(o.varies, forKey: .varies)
            try c.encode(o.next, forKey: .next); try c.encode(o.accountId, forKey: .accountId); try c.encode(o.count, forKey: .count)
            try c.encodeIfPresent(o.often, forKey: .often)
        }
    }
}

/// repeats.ts DuplicateRules: the same bill set up twice; the one to keep (the account that paid it last) and the rest.
public struct DuplicateRules: Codable, Sendable, Hashable, Identifiable {
    public var key: String
    public var keep: RecurringRule
    public var drop: [RecurringRule]
    public var id: String { key }
}

extension Repeats {
    /// repeats.ts duplicateRules.
    public static func duplicates(_ rules: [RecurringRule], txns: [OneTimeTransaction], today: Day, dismissed: Set<String> = [], aliases: [String: String] = [:]) -> [DuplicateRules] {
        var groups: [String: [RecurringRule]] = [:]
        var order: [String] = []
        for r in rules where r.active != false && r.toAccountId == nil {
            let k = "\(r.kind == .income ? "in" : "out")|\(r.schedule.frequency.rawValue)|\(Series.merchant(r.name, aliases: aliases))"
            if groups[k] == nil { order.append(k) }
            groups[k, default: []].append(r)
        }
        var out: [DuplicateRules] = []
        for k in order {
            let list = groups[k]!
            guard list.count >= 2 else { continue }
            let byAmount = list.sorted { $0.amountCents != $1.amountCents ? $0.amountCents < $1.amountCents : $0.id < $1.id }
            var clusters: [[RecurringRule]] = [[byAmount[0]]]
            for r in byAmount.dropFirst() {
                if Double(r.amountCents) <= Double(clusters[clusters.count - 1].last!.amountCents) * 1.15 { clusters[clusters.count - 1].append(r) }
                else { clusters.append([r]) }
            }
            for c in clusters where c.count >= 2 {
                let key = c.map(\.id).sorted().joined(separator: "+")
                if dismissed.contains(key) { continue }
                let dir: TxnDirection = c[0].kind == .income ? .inflow : .outflow
                let lo = Double(c[0].amountCents) * 0.7, hi = Double(c[c.count - 1].amountCents) * 1.3
                let name = Series.merchant(c[0].name, aliases: aliases)
                let paid = txns
                    .filter { $0.status == .posted && $0.date <= today && $0.direction == dir && Double($0.amountCents) >= lo && Double($0.amountCents) <= hi && Series.merchant($0.description, aliases: aliases) == name }
                    .min { $0.date != $1.date ? $0.date > $1.date : $0.id < $1.id }
                let sorted = c.sorted { $0.id < $1.id }
                let keep = paid.flatMap { p in sorted.first { $0.accountId == p.accountId } } ?? sorted[0]
                out.append(DuplicateRules(key: key, keep: keep, drop: sorted.filter { $0.id != keep.id }))
            }
        }
        return out.sorted { $0.key < $1.key }
    }
}
