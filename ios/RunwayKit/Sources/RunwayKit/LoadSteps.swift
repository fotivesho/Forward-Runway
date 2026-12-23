import Foundation

// What the website does to your data as it loads it (src/lib/data/load.ts), so the phone shows the same.

public enum LoadSteps {
    /// Short acronyms banks use that stay in capitals (names.ts KEEP).
    static let keep: Set<String> = ["TD", "CD", "HSA", "FSA", "IRA", "PNC", "BOA", "USAA", "HYSA", "ATM", "BBVA", "HELOC", "SAFE", "NFCU", "BMO", "US", "USA", "N.A.", "NA"]

    /// names.ts niceName: bank names in capitals ("TOTAL CHECKING ••5468") read "Total Checking ••5468".
    /// Names with any lowercase letter are left exactly as typed.
    public static func niceName(_ name: String) -> String {
        guard name.range(of: "[A-Z]{3}", options: .regularExpression) != nil, name == name.uppercased() else { return name }
        var out = ""
        var word = ""
        func flush() {
            guard !word.isEmpty else { return }
            if keep.contains(word) || word.range(of: "[A-Z]", options: .regularExpression) == nil {
                out += word
            } else {
                out += String(word.prefix(1)) + word.dropFirst().lowercased()
            }
            word = ""
        }
        for ch in name {
            if ch.isWhitespace { flush(); out.append(ch) } else { word.append(ch) }
        }
        flush()
        return out
    }

    /// match.ts planLinks: charges you paired with a plan by hand carry their plan, the same as a charge logged
    /// from the plan itself, so the budget counts it as the plan's money and not as everyday spending.
    public static func planLinks(_ transactions: [OneTimeTransaction], corrections: [CorrectionRow]) -> [OneTimeTransaction] {
        var pinned: [String: String] = [:]
        for c in corrections where c.kind == "preference" && c.matchKey.hasPrefix("plan_check:") {
            if c.value.ok == true, let id = c.value.txnId, !id.isEmpty { pinned[id] = String(c.matchKey.dropFirst(11)) }
        }
        if pinned.isEmpty { return transactions }
        return transactions.map { t in
            guard (t.calendarEventId ?? "").isEmpty, let ev = pinned[t.id] else { return t }
            var x = t
            x.calendarEventId = ev
            return x
        }
    }

    /// match.ts autoPosted: when a repeating item's real charge shows up (from your bank, or logged by hand),
    /// that date counts as done, at the real amount, so it isn't counted twice.
    public static func autoPosted(rules: [RecurringRule], transactions: [OneTimeTransaction], overrides: [OccurrenceOverride], today: Day) -> [OccurrenceOverride] {
        var used = Set<String>()
        var out: [OccurrenceOverride] = []
        for rule in rules {
            if rule.active == false || rule.toAccountId != nil { continue }
            let candidates = transactions.filter { $0.date <= today.adding(days: 1) && $0.date >= today.adding(days: -60) && Budget.looksLike(rule, $0) }
            if candidates.isEmpty { continue }
            for o in Scheduler.occurrences(of: rule, overrides: overrides, from: today.adding(days: -45), to: today.adding(days: 10)) {
                if o.posted || o.overridden { continue }
                let hit = candidates
                    .filter { !used.contains($0.id) && (-6...3).contains(o.date.days(until: $0.date)) }
                    .enumerated()
                    .min { a, b in
                        let da = abs(o.date.days(until: a.element.date)), db = abs(o.date.days(until: b.element.date))
                        return da != db ? da < db : a.offset < b.offset
                    }?.element
                guard let hit else { continue }
                used.insert(hit.id)
                out.append(OccurrenceOverride(id: "auto:\(rule.id):\(o.originalDate.iso)", ruleId: rule.id, originalDate: o.originalDate, action: .posted,
                                              amountCents: hit.amountCents, note: "Matched “\(hit.description)” on \(hit.date.iso)"))
            }
        }
        return out
    }
}
