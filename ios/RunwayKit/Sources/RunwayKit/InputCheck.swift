import Foundation

/// "Compare with website": where the phone's numbers part ways with the website's, and why.
/// The website sends what it read from your account (its engine input) and the balances it worked out;
/// this lists the differences, section by section, and whether the inputs or the arithmetic differ.
public enum InputCheck {
    /// What the website sent (src/app/api/mobile/check/route.ts).
    public struct Web: Codable, Sendable {
        public struct DayClose: Codable, Sendable, Hashable {
            public var date: Day
            public var closingCents: Cents
        }
        public var today: Day
        public var input: EngineInput
        public var days: [DayClose]
        public var lowAhead: NetWorth.Low?
    }

    public struct Finding: Sendable, Hashable, Identifiable {
        public var section: String
        public var lines: [String]
        public var id: String { section }
    }

    /// Fields that are bookkeeping only, or that the website keeps and the engine never reads.
    static let ignored: Set<String> = ["balanceUpdatedAt", "externalId"]
    /// Fields whose missing value means true on both sides.
    static let trueByDefault: Set<String> = ["flexible", "active", "payInFull", "protected", "autoPayStatements"]

    /// A record as comparable JSON: no nulls, no false, no true where true is the default.
    static func plain<T: Encodable>(_ value: T) -> [String: JSON] {
        var o = JSON.from(value).object ?? [:]
        for (k, v) in o {
            if ignored.contains(k) || v == .bool(false) || (trueByDefault.contains(k) && v == .bool(true)) { o[k] = nil }
        }
        return o
    }

    static func show(_ v: JSON?) -> String {
        switch v {
        case .none, .some(.null): return "—"
        case .some(.string(let s)): return s
        case .some(.bool(let b)): return b ? "yes" : "no"
        case .some(let other):
            guard let data = try? JSONEncoder().encode(other), let s = String(data: data, encoding: .utf8) else { return "?" }
            return s
        }
    }

    /// Records keyed by id: on one side only, or different (which fields, phone → website).
    static func compare<T: Encodable>(_ name: String, phone: [T], web: [T], key: (T) -> String, label: (T) -> String, limit: Int = 6) -> Finding? {
        let mine = Dictionary(phone.map { (key($0), $0) }, uniquingKeysWith: { a, _ in a })
        let theirs = Dictionary(web.map { (key($0), $0) }, uniquingKeysWith: { a, _ in a })
        var lines: [String] = []
        let onlyWeb = theirs.keys.filter { mine[$0] == nil }.sorted()
        let onlyPhone = mine.keys.filter { theirs[$0] == nil }.sorted()
        if !onlyWeb.isEmpty { lines.append("\(onlyWeb.count) only on the website: " + onlyWeb.prefix(limit).map { label(theirs[$0]!) }.joined(separator: "; ")) }
        if !onlyPhone.isEmpty { lines.append("\(onlyPhone.count) only on the phone: " + onlyPhone.prefix(limit).map { label(mine[$0]!) }.joined(separator: "; ")) }
        var changed: [String] = []
        for k in mine.keys.sorted() {
            guard let a = mine[k], let b = theirs[k] else { continue }
            let pa = plain(a), pb = plain(b)
            guard pa != pb else { continue }
            let fields = Set(pa.keys).union(pb.keys).filter { pa[$0] != pb[$0] }.sorted()
            changed.append(label(b) + ": " + fields.map { "\($0) \(show(pa[$0])) → \(show(pb[$0]))" }.joined(separator: ", "))
        }
        if !changed.isEmpty { lines.append("\(changed.count) differ (phone → website): " + changed.prefix(limit).joined(separator: "; ")) }
        return lines.isEmpty ? nil : Finding(section: name, lines: lines)
    }

    /// Everything that differs. Empty when the phone and the website agree.
    public static func findings(phone: EngineInput, web: Web, phoneDays: [ForecastDay], phoneLow: NetWorth.Low?) -> [Finding] {
        let w = web.input
        var out: [Finding] = []
        if phone.today != web.today { out.append(Finding(section: "Today", lines: ["Phone \(phone.today.iso), website \(web.today.iso) (time zones differ)"])) }
        let money = { (c: Cents) in Money.format(c) }
        out += [
            compare("Accounts", phone: phone.accounts, web: w.accounts, key: \.id, label: { $0.name }),
            compare("Repeating items", phone: phone.rules, web: w.rules, key: \.id, label: { "\($0.name) \(money($0.amountCents))" }),
            compare("Changed dates", phone: phone.overrides, web: w.overrides, key: \.id, label: { "\($0.originalDate.iso) \($0.action.rawValue)" }),
            compare("Transactions", phone: phone.transactions, web: w.transactions, key: \.id, label: { "\($0.date.iso) \($0.description) \(money($0.amountCents))" }),
            compare("Transfers", phone: phone.transfers, web: w.transfers, key: \.id, label: { "\($0.date.iso) \(money($0.amountCents))" }),
            compare("Card statements", phone: phone.statements, web: w.statements, key: \.id, label: { "due \($0.dueDate.iso) \(money($0.statementBalanceCents))" }),
            compare("Goals", phone: phone.goals, web: w.goals, key: \.id, label: { $0.name }),
        ].compactMap { $0 }
        let ps = plain(phone.settings), ws = plain(w.settings)
        if ps != ws {
            let fields = Set(ps.keys).union(ws.keys).filter { ps[$0] != ws[$0] }.sorted()
            out.append(Finding(section: "Settings", lines: [fields.map { "\($0) \(show(ps[$0])) → \(show(ws[$0]))" }.joined(separator: ", ")]))
        }
        if (phone.everydayPay ?? "auto") != (w.everydayPay ?? "auto") {
            out.append(Finding(section: "Everyday spending paid with", lines: ["\(phone.everydayPay ?? "auto") → \(w.everydayPay ?? "auto")"]))
        }
        // Plans have no id in the engine: compare them by day, amount and card.
        let planKey = { (p: EngineInput.PlanCost) in "\(p.date.iso) \(money(p.cents))\(p.paymentAccountId.map { " on \($0.prefix(6))" } ?? "")" }
        let pp = (phone.plans ?? []).map(planKey).sorted(), wp = (w.plans ?? []).map(planKey).sorted()
        if pp != wp {
            var lines: [String] = []
            let onlyWeb = wp.filter { !pp.contains($0) }, onlyPhone = pp.filter { !wp.contains($0) }
            if !onlyWeb.isEmpty { lines.append("\(onlyWeb.count) only on the website: " + onlyWeb.prefix(6).joined(separator: "; ")) }
            if !onlyPhone.isEmpty { lines.append("\(onlyPhone.count) only on the phone: " + onlyPhone.prefix(6).joined(separator: "; ")) }
            if lines.isEmpty { lines.append("Same plans, counted a different number of times") }
            out.append(Finding(section: "Plans", lines: lines))
        }

        // The balances day by day: where they first part, and whether the arithmetic itself differs.
        let web31 = Dictionary(web.days.map { ($0.date, $0.closingCents) }, uniquingKeysWith: { a, _ in a })
        if let first = phoneDays.prefix(31).first(where: { web31[$0.date] != nil && web31[$0.date] != $0.closingCents }) {
            var lines = ["First differs \(first.date.iso): phone \(money(first.closingCents)), website \(money(web31[first.date]!))"]
            let again = ForecastEngine.build(w, horizonDays: 90).days.prefix(31)
            if let off = again.first(where: { web31[$0.date] != nil && web31[$0.date] != $0.closingCents }) {
                lines.append("The phone's arithmetic on the website's own inputs also differs on \(off.date.iso): \(money(off.closingCents)) vs \(money(web31[off.date]!))")
            } else {
                lines.append("On the website's inputs the phone gets the same balances, so the difference is in the inputs above")
            }
            out.append(Finding(section: "Balances ahead", lines: lines))
        }
        if phoneLow != web.lowAhead {
            out.append(Finding(section: "Lowest ahead", lines: ["Phone \(phoneLow.map { "\(money($0.cents)) \($0.date.iso)" } ?? "—"), website \(web.lowAhead.map { "\(money($0.cents)) \($0.date.iso)" } ?? "—")"]))
        }
        return out
    }
}
