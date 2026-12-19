import Foundation

// A line-for-line port of the website's src/lib/view/autopilot.ts:
// the money that leaves on its own each month, grouped, and what needs a look.
// Checked against fixtures written by the web (ios-golden.test.ts → autopilot.json).

public struct Autopilot: Codable, Sendable, Hashable {
    public enum GroupKey: String, Codable, Sendable, CaseIterable { case home, bills, subs, save }

    public struct Group: Codable, Sendable, Hashable, Identifiable {
        public var key: GroupKey
        public var name: String
        public var cents: Cents
        public var doneCents: Cents
        /// Biggest first.
        public var items: [BudgetMonth.Line]
        public var id: String { key.rawValue }
    }

    /// Money coming in this month.
    public var payCents: Cents
    /// Everything that leaves on its own (all groups), and the part already gone.
    public var outCents: Cents
    public var doneCents: Cents
    /// Pay minus what leaves on its own.
    public var yoursCents: Cents
    /// Everyday spending so far, and what's still left of yours.
    public var spentCents: Cents
    public var leftCents: Cents
    public var groups: [Group]
    /// How many repeating things there are (money in included).
    public var count: Int

    static let names: [GroupKey: String] = [.home: "Housing", .bills: "Utilities", .subs: "Subscriptions", .save: "Savings & debt"]

    /// autopilot.ts autopilot.
    public static func of(_ bm: BudgetMonth, rules: [RecurringRule]) -> Autopilot {
        let byId = Dictionary(rules.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        var lists: [GroupKey: [BudgetMonth.Line]] = [.home: [], .bills: [], .subs: [], .save: []]
        for l in bm.bills.lines {
            let r = l.ruleId.flatMap { byId[$0] }
            let cat = l.category ?? r?.category
            let key: GroupKey = r?.kind == .subscription || cat == "Subscriptions" ? .subs : cat == "Housing" ? .home : .bills
            lists[key]!.append(l)
        }
        lists[.save]!.append(contentsOf: bm.save.lines)
        let groups: [Group] = GroupKey.allCases.filter { !lists[$0]!.isEmpty }.map { k in
            let items = lists[k]!.sorted { $0.cents != $1.cents ? $0.cents > $1.cents : $0.label < $1.label }
            return Group(key: k, name: names[k]!, cents: items.reduce(0) { $0 + $1.cents }, doneCents: items.reduce(0) { $0 + $1.doneCents }, items: items)
        }
        let out = groups.reduce(0) { $0 + $1.cents }
        let yours = bm.income.cents - out
        let spent = bm.everyday.spent
        return Autopilot(payCents: bm.income.cents, outCents: out, doneCents: groups.reduce(0) { $0 + $1.doneCents },
                         yoursCents: yours, spentCents: spent, leftCents: yours - spent, groups: groups,
                         count: bm.income.lines.count + groups.reduce(0) { $0 + $1.items.count })
    }

    /// Something about a repeating item worth a quick look.
    public enum Look: Codable, Sendable, Hashable {
        case priceUp(ruleId: String, label: String, fromCents: Cents, toCents: Cents, date: Day)
        case stopped(ruleId: String, label: String, lastDate: Day)

        public var ruleId: String { switch self { case let .priceUp(id, _, _, _, _), let .stopped(id, _, _): id } }
        public var label: String { switch self { case let .priceUp(_, l, _, _, _), let .stopped(_, l, _): l } }

        enum CodingKeys: String, CodingKey { case kind, ruleId, label, fromCents, toCents, date, lastDate }
        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            let id = try c.decode(String.self, forKey: .ruleId), label = try c.decode(String.self, forKey: .label)
            if try c.decode(String.self, forKey: .kind) == "price_up" {
                self = .priceUp(ruleId: id, label: label, fromCents: try c.decode(Cents.self, forKey: .fromCents), toCents: try c.decode(Cents.self, forKey: .toCents), date: try c.decode(Day.self, forKey: .date))
            } else {
                self = .stopped(ruleId: id, label: label, lastDate: try c.decode(Day.self, forKey: .lastDate))
            }
        }
        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(ruleId, forKey: .ruleId); try c.encode(label, forKey: .label)
            switch self {
            case let .priceUp(_, _, f, t, d):
                try c.encode("price_up", forKey: .kind); try c.encode(f, forKey: .fromCents); try c.encode(t, forKey: .toCents); try c.encode(d, forKey: .date)
            case let .stopped(_, _, d):
                try c.encode("stopped", forKey: .kind); try c.encode(d, forKey: .lastDate)
            }
        }
    }

    static let gap: [Frequency: Int] = [.weekly: 7, .biweekly: 14, .semimonthly: 15, .monthly: 30]
    static let skipKinds: Set<RuleKind> = [.income, .cardPayment, .transfer]

    /// autopilot.ts needsLook: a steady price that jumped (5% and $1, last 45 days), or no charge for a cycle and a half plus a week.
    public static func needsLook(_ rules: [RecurringRule], txns: [OneTimeTransaction], today: Day) -> [Look] {
        var out: [Look] = []
        for r in rules {
            if r.active == false || skipKinds.contains(r.kind) { continue }
            guard let g = gap[r.schedule.frequency] else { continue }
            let from = today.adding(days: -400)
            let real = txns
                .filter { $0.status == .posted && $0.date <= today && $0.date > from && Budget.looksLike(r, $0) }
                .sorted { $0.date != $1.date ? $0.date < $1.date : $0.id < $1.id }
            guard real.count >= 2 else { continue }
            let last = real[real.count - 1]
            if last.date.days(until: today) > Int((Double(g) * 1.5).rounded()) + 7 {
                out.append(.stopped(ruleId: r.id, label: r.name, lastDate: last.date))
                continue
            }
            guard real.count >= 3 else { continue }
            let prev = real[real.count - 2], before = real[real.count - 3]
            let steady = abs(prev.amountCents - before.amountCents) <= max(1, Int((Double(prev.amountCents) / 100).rounded()))
            let up = last.amountCents - prev.amountCents
            if steady && last.date.days(until: today) <= 45 && up >= 100 && up * 20 >= prev.amountCents {
                out.append(.priceUp(ruleId: r.id, label: r.name, fromCents: prev.amountCents, toCents: last.amountCents, date: last.date))
            }
        }
        return out.sorted { a, b in
            let pa: Bool = { if case .priceUp = a { return true }; return false }()
            let pb: Bool = { if case .priceUp = b { return true }; return false }()
            return pa == pb ? a.label < b.label : pa
        }
    }
}
