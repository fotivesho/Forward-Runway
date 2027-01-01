import Foundation

// A line-for-line port of the website's Budget math:
//   src/lib/engine/spending.ts   spendingByCategory
//   src/lib/data/match.ts        looksLike (and cleanName from view/recurring.ts)
//   src/lib/view/spend.ts        flowItems (no calendar plans yet)
//   src/lib/view/budget.ts       spendByBuckets, buildBudget (the parts Budget uses)
//   src/lib/view/budget-month.ts budgetMonth
// Checked against fixtures written by the web (src/lib/engine/ios-golden.test.ts → budget-month.json).

// MARK: - Output (src/lib/view/budget-month.ts)

/// One month of Budget, as the Budget tab shows it.
public struct BudgetMonth: Codable, Sendable, Hashable {
    public enum Mode: String, Codable, Sendable { case now, past, plan }

    /// A bill or savings move this month: one line per repeating item, or a one-off.
    public struct Line: Codable, Sendable, Hashable, Identifiable {
        public var key: String
        public var label: String
        public var cents: Cents
        /// The next date still due (nil once it's all done).
        public var date: Day?
        public var done: Bool
        public var doneCents: Cents
        public var category: String?
        public var ruleId: String?
        public var id: String { key }
    }

    /// Something still planned inside an everyday category.
    public struct Planned: Codable, Sendable, Hashable, Identifiable {
        public var key: String
        public var label: String
        public var cents: Cents
        public var date: Day
        public var id: String { key }
    }

    /// An everyday category this month.
    public struct Category: Codable, Sendable, Hashable, Identifiable {
        public var category: String
        public var budgetCents: Cents
        public var spentCents: Cents
        /// The part of spentCents that is a one-off (budget.ts): cash covers it, it takes nothing from your days.
        public var oneOffCents: Cents?
        /// The part of oneOffCents bought today.
        public var oneOffTodayCents: Cents?
        /// The month's one-offs, as a row of their own: budget and spent are both what they cost.
        public var oneOffRow: Bool?
        public var planned: [Planned]
        /// Repeating bills in this category this month: they're in Fixed costs, not in this budget.
        public var fixed: Fixed? = nil
        public struct Fixed: Codable, Sendable, Hashable {
            public var label: String
            public var cents: Cents
        }
        public var id: String { category }
        public var plannedCents: Cents { planned.reduce(0) { $0 + $1.cents } }
        /// What's truly free: the budget minus what's spent and what's already planned (negative: over).
        public var freeCents: Cents { budgetCents - spentCents - plannedCents }
    }

    public struct Total: Codable, Sendable, Hashable {
        public var cents: Cents
        public var done: Cents
    }

    public struct Part: Codable, Sendable, Hashable {
        public var cents: Cents
        public var done: Cents
        public var lines: [Line]
    }

    public struct Everyday: Codable, Sendable, Hashable {
        public var cents: Cents
        public var spent: Cents
        public var planned: Cents
        public var categories: [Category]
    }

    public var start: Day
    public var end: Day
    public var mode: Mode
    /// How far through the month today is (0–1): 1 for a past month, 0 for one ahead.
    public var pace: Double
    /// What comes in: one line per paycheck (all its dates together), or a one-off deposit.
    public var income: Part
    public var bills: Part
    public var save: Part
    public var everyday: Everyday
    public var plannedCents: Cents
    public var goneCents: Cents
    public var freeCents: Cents
}

public enum Budget {
    // MARK: - Categories (src/lib/categories.ts)

    static let incomeCategories: Set<String> = ["Income", "Salary", "Interest", "Other"]
    static func isNotSpending(_ category: String?) -> Bool { category.map { Patterns.notSpending.contains($0) } ?? false }
    /// Money back under a spending category: lowers spending, isn't income.
    static func isRefund(_ t: OneTimeTransaction) -> Bool {
        guard t.direction == .inflow, t.excluded != true, let c = t.category, !c.isEmpty else { return false }
        return !incomeCategories.contains(c) && !Patterns.notSpending.contains(c)
    }

    // MARK: - Spending by category (src/lib/engine/spending.ts)

    struct CategoryTotal {
        var category: String
        var cents: Cents
    }

    static let spendingRuleKinds: Set<RuleKind> = [.bill, .subscription, .expense]

    /// Spending by category in from…to (to clamped to today). Card payments, transfers, savings moves and
    /// loan principal aren't spending.
    static func spendingByCategory(_ input: EngineInput, from: Day, to: Day) -> [CategoryTotal] {
        let until = to < input.today ? to : input.today
        var accounts: [String: Account] = [:]
        for a in input.accounts { accounts[a.id] = a }
        var totals = Ordered()
        func add(_ category: String?, _ cents: Cents) {
            let trimmed = category?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            let key = trimmed.isEmpty ? "Uncategorized" : trimmed
            totals[key] = (totals[key] ?? 0) + cents
        }
        for t in input.transactions {
            if t.status != .posted || t.date < from || t.date > until { continue }
            guard let acct = accounts[t.accountId], acct.kind != .loan, !Patterns.notSpendingTxn(t) else { continue }
            if t.direction == .outflow { add(t.category, t.amountCents) }
            else if acct.kind == .creditCard || isRefund(t) { add(t.category, -t.amountCents) }
        }
        for r in input.rules {
            if !spendingRuleKinds.contains(r.kind) || r.destination != nil { continue }
            let acct = accounts[r.accountId]
            // A connected bank already shows what was actually paid.
            if acct?.balanceSource == .bank { continue }
            for o in Scheduler.occurrences(of: r, overrides: input.overrides, from: from.adding(days: -7), to: until.adding(days: 7)) {
                if o.originalDate < from || o.originalDate > to || o.date > until { continue }
                add(r.category ?? r.name, o.amountCents)
            }
        }
        return totals.keys.compactMap { k in totals[k].map { CategoryTotal(category: k, cents: $0) } }
            .filter { $0.cents != 0 }
            .stableSorted { a, b in a.cents != b.cents ? a.cents > b.cents : a.category.localizedCompare(b.category) == .orderedAscending }
    }

    // MARK: - Matching a charge to a repeating item (src/lib/data/match.ts)

    private static let stopWords: Set<String> = ["inc", "llc", "com", "www", "the", "pos", "ach", "debit", "credit", "purchase", "payment", "online"]

    private static func replace(_ s: String, _ pattern: String) -> String {
        RX.re(pattern).stringByReplacingMatches(in: s, range: NSRange(s.startIndex..., in: s), withTemplate: " ")
    }

    // The same few thousand names are cleaned over and over on every screen: remember the answers.
    nonisolated(unsafe) private static var cleaned: [String: String] = [:]
    private static let cleanedLock = NSLock()

    /// "AMAZON PRIME*2K4 Seattle WA 03/12" and "Amazon Prime 2K8" → "amazon prime".
    static func cleanName(_ s: String) -> String {
        cleanedLock.lock()
        let known = cleaned[s]
        cleanedLock.unlock()
        if let known { return known }
        let out = cleanNameNow(s)
        cleanedLock.lock()
        if cleaned.count > 20_000 { cleaned.removeAll() }
        cleaned[s] = out
        cleanedLock.unlock()
        return out
    }

    private static func cleanNameNow(_ s: String) -> String {
        var x = s.lowercased()
        x = replace(x, "[*#].*$")
        x = replace(x, "\\b\\d[\\d/.-]*\\b")
        x = replace(x, "[^a-z& ]+")
        let words = x.split(whereSeparator: { $0.isWhitespace }).map(String.init)
            .filter { $0.count > 2 && !stopWords.contains($0) }
        return words.prefix(3).joined(separator: " ").trimmingCharacters(in: .whitespaces)
    }

    static func sameName(_ a: String, _ b: String) -> Bool {
        let ka = cleanName(a), kb = cleanName(b)
        if !ka.isEmpty, !kb.isEmpty { return ka == kb || ka.hasPrefix(kb) || kb.hasPrefix(ka) }
        return a.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() == b.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    }

    /// Categories where several different ones on the same card are normal: a charge must carry the item's own name.
    public static let manyPerCard: Set<String> = [
        "Subscriptions", "Entertainment", "Dining", "Groceries", "Coffee", "Shopping", "Transport", "Personal care", "Travel", "Gifts", "Celebrations", "Services", "Health", "Fees",
    ]

    /// Does this charge look like that repeating item? Same name, or (for a bill you named yourself) same
    /// account and category at nearly the same amount, but only in categories where you'd have one of them.
    public static func looksLike(_ rule: RecurringRule, _ t: OneTimeTransaction) -> Bool {
        if t.direction != (rule.kind == .income ? .inflow : .outflow) { return false }
        let ratio = Double(t.amountCents) / Double(max(1, rule.amountCents))
        // The same name counts from any of your accounts (a loan paid from checking one month, savings the next).
        let kt = cleanName(t.description)
        if (!kt.isEmpty && kt == cleanName(rule.name)) || (kt.isEmpty && sameName(t.description, rule.name)) { return ratio >= 0.5 && ratio <= 2 }
        // Only part of the name ("Amazon" for your "Amazon Prime"): nearly the same amount, and the same category when the charge has one.
        if sameName(t.description, rule.name) {
            // With no category to go on, only a near-exact amount counts.
            return abs(ratio - 1) <= (t.category != nil || rule.category == nil ? 0.15 : 0.05) && (t.category == nil || rule.category == nil || t.category == rule.category)
        }
        if t.accountId != rule.accountId { return false }
        if rule.kind == .income { return abs(ratio - 1) <= 0.03 }
        guard let c = rule.category, !c.isEmpty, !manyPerCard.contains(c) else { return false }
        return t.category == c && abs(ratio - 1) <= 0.15
    }

    // MARK: - One month's money, item by item (src/lib/view/spend.ts flowItems)

    public struct FlowItem: Hashable, Sendable {
        public enum When: Sendable { case done, coming }
        public enum Kind: Sendable { case spending, bill, savings, income, plan }
        public var key: String
        public var txnId: String?
        public var date: Day
        public var label: String
        public var category: String?
        public var cents: Cents
        public var when: When
        public var kind: Kind
    }

    static let fixedCategories: Set<String> = ["Housing", "Utilities", "Insurance", "Subscriptions", "Debt"]

    /// A calendar plan as the budget counts it: its cost (the advice's cap) and category (dashboard plans → budgetMonth).
    public struct MonthPlan: Codable, Sendable, Hashable {
        public var id: String
        public var title: String
        public var date: Day
        public var cents: Cents
        public var category: String?
        public init(id: String, title: String, date: Day, cents: Cents, category: String?) {
            self.id = id; self.title = title; self.date = date; self.cents = cents; self.category = category
        }
    }

    public static func flowItems(_ input: EngineInput, start: Day, end: Day, plans: [MonthPlan] = []) -> (ins: [FlowItem], outs: [FlowItem]) {
        let today = input.today
        let bank = Set(input.accounts.filter { $0.balanceSource == .bank }.map(\.id))
        var ins: [FlowItem] = []
        var outs: [FlowItem] = []
        let bills = input.rules.filter { $0.isActive && $0.kind != .income && $0.destination == nil }
        for r in input.rules {
            if !r.isActive || r.kind == .cardPayment || r.kind == .transfer { continue }
            for o in Scheduler.occurrences(of: r, overrides: input.overrides, from: start, to: end) {
                if o.date < start || o.date > end { continue }
                if r.kind == .expense && o.date < today { continue }
                if o.date < today && bank.contains(r.accountId) { continue }
                if o.posted && bank.contains(r.accountId) { continue }
                let kind: FlowItem.Kind = r.kind == .income ? .income : (r.kind == .savingsTransfer || r.kind == .loanPayment) ? .savings : r.kind == .expense ? .plan : .bill
                let it = FlowItem(key: "r-\(r.id)-\(o.originalDate.iso)", txnId: nil, date: o.date, label: r.name, category: r.category, cents: o.amountCents,
                                  when: o.date < today || o.posted ? .done : .coming, kind: kind)
                if r.kind == .income { ins.append(it) } else { outs.append(it) }
            }
        }
        for t in input.transactions {
            if t.date < start || t.date > end { continue }
            if t.status == .planned && t.date < today { continue }
            if t.status != .planned && t.date > today { continue }
            if Patterns.notSpendingTxn(t) { continue }
            let refund = isRefund(t)
            let match: RecurringRule? = t.direction == .outflow ? bills.first(where: { looksLike($0, t) }) : nil
            let fixed = t.direction == .outflow && (fixedCategories.contains(t.category ?? "") || (match != nil && match!.kind != .expense))
            let saving = match.map { $0.kind == .savingsTransfer || $0.kind == .loanPayment } ?? false
            let isIncome = t.direction == .inflow && !refund
            let it = FlowItem(key: "t-\(t.id)", txnId: t.id, date: t.date, label: refund ? "\(t.description) (refund)" : t.description, category: t.category,
                              cents: refund ? -t.amountCents : t.amountCents, when: t.status == .planned ? .coming : .done,
                              kind: isIncome ? .income : saving ? .savings : fixed ? .bill : .spending)
            if isIncome { ins.append(it) } else { outs.append(it) }
        }
        // Calendar plans still ahead this month, at their estimated cost (past ones are already real charges above).
        // (One already paid for, its charge linked to it, is that charge and nothing more.)
        let paid = Set(input.transactions.filter { !($0.calendarEventId ?? "").isEmpty && $0.status == .posted && $0.direction == .outflow }.compactMap(\.calendarEventId))
        for p in plans {
            if p.date < today || p.date < start || p.date > end || p.cents <= 0 || paid.contains(p.id) { continue }
            outs.append(FlowItem(key: "p-\(p.id)", txnId: nil, date: p.date, label: p.title, category: p.category, cents: p.cents, when: .coming, kind: .plan))
        }
        // Newest first, as on the web (a stable sort).
        let byDate: (FlowItem, FlowItem) -> Bool = { $0.date > $1.date }
        return (ins.stableSorted(by: byDate), outs.stableSorted(by: byDate))
    }

    // MARK: - One period grouped (src/lib/view/spend.ts flowDetail)

    public struct FlowGroup: Codable, Sendable, Hashable, Identifiable {
        public var label: String
        public var cents: Cents
        /// How many items it adds up (0 for the budget line).
        public var count: Int
        /// "spending", "bill", "savings", "income", "plan", or "budget" (everyday budgets still to spend).
        public var kind: String
        public var id: String { label }
    }

    public struct FlowSide: Codable, Sendable, Hashable {
        public var inCents: Cents
        public var outCents: Cents
        public var ins: [FlowGroup]
        public var outs: [FlowGroup]
    }

    public struct FlowDetail: Codable, Sendable, Hashable {
        public var soFar: FlowSide
        /// Nil when nothing is still coming.
        public var expected: FlowSide?
    }

    static func kindName(_ k: FlowItem.Kind) -> String {
        switch k { case .spending: "spending"; case .bill: "bill"; case .savings: "savings"; case .income: "income"; case .plan: "plan" }
    }

    /// spend.ts flowDetail: in by category (or name, for a paycheck), out by category, savings as one line. So far is
    /// only what happened; expected adds what's still coming and, for this month, the everyday budget still to spend.
    public static func flowDetail(ins: [FlowItem], outs: [FlowItem], budgetLeftCents: Cents = 0) -> FlowDetail {
        func groups(_ xs: [FlowItem], _ key: (FlowItem) -> String) -> [FlowGroup] {
            var order: [String] = []
            var m: [String: FlowGroup] = [:]
            for x in xs {
                let k = key(x)
                if m[k] == nil { order.append(k); m[k] = FlowGroup(label: k, cents: 0, count: 0, kind: kindName(x.kind)) }
                m[k]!.cents += x.cents
                m[k]!.count += 1
            }
            return order.map { m[$0]! }
        }
        let inKey = { (x: FlowItem) in (x.category ?? "").isEmpty ? x.label : x.category! }
        let outKey = { (x: FlowItem) in x.kind == .savings ? "Savings" : ((x.category ?? "").isEmpty ? "Other" : x.category!) }
        let order: (FlowGroup, FlowGroup) -> Bool = { a, b in a.cents != b.cents ? a.cents > b.cents : a.label < b.label }
        func side(_ i: [FlowItem], _ o: [FlowItem], _ budget: Cents) -> FlowSide {
            let gi = groups(i, inKey).stableSorted(by: order)
            var go = groups(o, outKey)
            if budget > 0 { go.append(FlowGroup(label: "Everyday budgets left", cents: budget, count: 0, kind: "budget")) }
            go = go.stableSorted(by: order)
            return FlowSide(inCents: gi.reduce(0) { $0 + $1.cents }, outCents: go.reduce(0) { $0 + $1.cents }, ins: gi, outs: go)
        }
        let soFar = side(ins.filter { $0.when == .done }, outs.filter { $0.when == .done }, 0)
        let coming = ins.contains { $0.when != .done } || outs.contains { $0.when != .done } || budgetLeftCents > 0
        return FlowDetail(soFar: soFar, expected: coming ? side(ins, outs, max(0, budgetLeftCents)) : nil)
    }

    // MARK: - Spending per month (src/lib/view/budget.ts spendByBuckets, monthlyByCategory)

    static func monthlyByCategory(_ input: EngineInput, months: [Day]) -> [(month: Day, byCategory: Ordered)] {
        let today = input.today
        let loanRules = input.rules.filter { $0.isActive && $0.kind == .loanPayment }
        let bank = Set(input.accounts.filter { $0.balanceSource == .bank }.map(\.id))
        return months.map { start in
            let bucketEnd = start.endOfMonth
            let end = bucketEnd < today ? bucketEnd : today
            var map = Ordered()
            if start > today { return (start, map) }
            for t in spendingByCategory(input, from: start, to: bucketEnd) where !isNotSpending(t.category) && t.cents > 0 { map[t.category] = t.cents }
            // Loan payments are a need too.
            for r in loanRules {
                if bank.contains(r.accountId) { continue }
                let paid = Scheduler.occurrences(of: r, overrides: input.overrides, from: start.adding(days: -7), to: bucketEnd.adding(days: 7))
                    .filter { $0.originalDate >= start && $0.originalDate <= bucketEnd && $0.date <= end }
                    .reduce(0) { $0 + $1.amountCents }
                if paid != 0 { map["Debt"] = (map["Debt"] ?? 0) + paid }
            }
            return (start, map)
        }
    }

    // MARK: - Each category's budget (src/lib/view/budget.ts buildBudget)

    struct CategoryBudget {
        var category: String
        var group: String
        var budgetCents: Cents
        var spentCents: Cents
        /// The part of spentCents that's a one-off (budget.ts): cash covers it, it takes nothing from your days.
        var oneOffCents: Cents = 0
        /// The part of oneOffCents bought today.
        var oneOffTodayCents: Cents = 0
        var bill: Bool
    }

    static let billCategories: Set<String> = ["Housing", "Utilities", "Insurance", "Subscriptions", "Debt"]
    static let defaultGroup: [String: String] = [
        "Groceries": "needs", "Housing": "needs", "Utilities": "needs", "Transport": "needs", "Health": "needs", "Insurance": "needs", "Debt": "needs",
        "Fees": "needs", "Services": "needs", "Home": "needs", "Car": "needs", "Savings": "savings",
    ]

    static let ruleByKinds: Set<RuleKind> = [.bill, .subscription, .expense, .loanPayment]
    static let paidKinds: Set<RuleKind> = [.bill, .subscription, .loanPayment]

    private static func round5(_ c: Cents) -> Cents { ForecastEngine.jsRound(Double(c) / 500) * 500 }

    /// What you set up for your categories on the website (category settings and preferences).
    public struct Prefs: Codable, Sendable, Hashable {
        /// A budget for one month ("for", month "2026-12"), or from a month on ("from").
        public struct MonthBudget: Codable, Sendable, Hashable {
            public var kind: String
            public var month: String
            public var category: String
            public var cents: Cents
            public init(kind: String, month: String, category: String, cents: Cents) {
                self.kind = kind; self.month = month; self.category = category; self.cents = cents
            }
        }
        /// Needs, wants or savings, where you chose one.
        public var groups: [String: String]
        /// Categories you gave a symbol or colour: listed even before any spending.
        public var named: [String]
        /// Categories you set as not counted.
        public var excluded: [String]
        /// Your month-by-month budgets, newest change first (as the website reads them).
        public var monthly: [MonthBudget]
        public init(groups: [String: String] = [:], named: [String] = [], excluded: [String] = [], monthly: [MonthBudget] = []) {
            self.groups = groups; self.named = named; self.excluded = excluded; self.monthly = monthly
        }
    }

    /// budget.ts ownBudget: that month's own amount, else the latest "from this month on" at or before it, else the one in Settings.
    static func ownBudget(_ category: String, month: String, own: [String: Cents], prefs: Prefs) -> Cents? {
        var from: (m: String, cents: Cents)?
        for b in prefs.monthly where b.category == category {
            if b.kind == "for" && b.month == month { return b.cents }
            if b.kind == "from" && b.month <= month && (from == nil || b.month > from!.m) { from = (b.month, b.cents) }
        }
        return from?.cents ?? own[category]
    }

    /// This month's one-offs by category: the amounts Today, Budget and Activity all measure aside (budget.ts oneOffsOf).
    public static func oneOffs(_ input: EngineInput, own: [String: Cents], prefs: Prefs = Prefs()) -> [String: Cents] {
        var out: [String: Cents] = [:]
        for c in categoryBudgets(input, own: own, prefs: prefs) where c.oneOffCents > 0 { out[c.category] = c.oneOffCents }
        return out
    }

    /// Each category's budget this month: yours if you set one, else what this month will likely cost.
    static func categoryBudgets(_ input: EngineInput, own: [String: Cents], plans allPlans: [MonthPlan] = [], prefs: Prefs = Prefs(), asOf: Day? = nil) -> [CategoryBudget] {
        // A plan already paid for (its charge linked to it) is that charge, not also a plan still ahead.
        let paidPlans = Set(input.transactions.filter { !($0.calendarEventId ?? "").isEmpty && $0.status == .posted && $0.direction == .outflow }.compactMap(\.calendarEventId))
        let plans = allPlans.filter { !paidPlans.contains($0.id) }
        let today = input.today
        let month = today.startOfMonth
        // A month ahead is built from your habits as they stand on the real today (`asOf`): days that
        // haven't happened aren't days you spent nothing.
        let real = asOf.map { $0 < today ? $0 : today } ?? today
        // A month's suggested budgets are set on its 1st and stay put: this month's own spending can't
        // move its target. (With under 45 days of history on the 1st, they're set once, on day 45.)
        let firstSpend = input.transactions.filter { $0.direction == .outflow }.map(\.date).min()
        let enough = firstSpend.map { $0.adding(days: 45) }
        let lock = enough.map { $0 > month ? $0 : month } ?? month
        let learn = real < lock ? real : lock
        let past = [1, 2, 3].map { learn.startOfMonth.adding(months: -$0) }

        // A real charge for a repeating bill (the gym, a streaming service) is a fixed cost. It isn't
        // everyday spending in its category as well: counted once, with your bills.
        let fixedRules = input.rules.filter { $0.isActive && ($0.kind == .bill || $0.kind == .subscription) && $0.destination == nil }
        let fixedRuleIds = Set(fixedRules.map(\.id))
        let fixedCharges = Set(input.transactions.filter { t in t.direction == .outflow && fixedRules.contains { looksLike($0, t) } }.map(\.id))
        // Categories your bills pay (not planned everyday purchases like a weekly grocery run).
        var everydayIn: [String: Int] = [:]
        for t in input.transactions {
            guard t.direction == .outflow, t.flexible != false, t.date >= month.adding(months: -3), let c = t.category, !c.isEmpty, !fixedCharges.contains(t.id) else { continue }
            everydayIn[c, default: 0] += 1
        }
        let paidByBills = Set(input.rules
            .filter { $0.isActive && paidKinds.contains($0.kind) && $0.destination == nil }
            .map { $0.kind == .loanPayment ? "Debt" : ($0.category ?? $0.name) }
            .filter { billCategories.contains($0) || (everydayIn[$0] ?? 0) < 4 })
        // In a category that's still everyday (a gym bill beside other health purchases), the bill and its
        // charges are left out of that category's spending and budget.
        let billCat: (String) -> Bool = { paidByBills.contains($0) || billCategories.contains($0) }
        var e = input
        e.transactions = input.transactions.filter { t in
            let trimmed = (t.category ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            return !fixedCharges.contains(t.id) || billCat(trimmed.isEmpty ? "Uncategorized" : trimmed)
        }
        e.rules = input.rules.filter { !fixedRuleIds.contains($0.id) || billCat($0.category ?? $0.name) }

        // Calendar plans this month: plans with a category live in that category.
        var planBy = Ordered()
        for p in plans where p.date >= month && p.date <= month.endOfMonth && p.cents > 0 {
            if let c = p.category, !c.isEmpty, !isNotSpending(c) { planBy[c] = (planBy[c] ?? 0) + p.cents }
        }
        // A plan that's done keeps its money: what it really cost stays in its category's budget, so a
        // finished dinner isn't charged to your everyday spending. (Plans still ahead are counted above.)
        let planIds = Set(plans.map(\.id))
        for t in input.transactions {
            guard let ev = t.calendarEventId, !ev.isEmpty, t.status == .posted, t.direction == .outflow, t.date >= month, t.date <= today, !Patterns.notSpendingTxn(t) else { continue }
            if planIds.contains(ev) { continue }
            let trimmed = (t.category ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let row = trimmed.isEmpty ? "Uncategorized" : trimmed
            if !isNotSpending(row) { planBy[row] = (planBy[row] ?? 0) + t.amountCents }
        }

        // Usual month per category: the average over the last full months that had any spending.
        // Trips and one-offs you confirmed don't make a month "usual".
        var habitual = e
        habitual.transactions = e.transactions.filter { ($0.oneOff ?? "").isEmpty }
        habitual.today = learn
        var history = monthlyByCategory(habitual, months: past).filter { !$0.byCategory.isEmpty }
        let historyDays = firstSpend.map { $0.days(until: learn) } ?? 0
        for i in history.indices {
            let h = history[i]
            guard let first = firstSpend, first > h.month, first <= h.month.endOfMonth else { continue }
            let len = h.month.days(until: h.month.endOfMonth) + 1
            let covered = first.days(until: h.month.endOfMonth) + 1
            let scale = min(4, Double(len) / Double(max(1, covered)))
            for k in h.byCategory.keys { history[i].byCategory[k] = ForecastEngine.jsRound(Double(h.byCategory[k]!) * scale) }
        }
        let current = monthlyByCategory(e, months: [month])[0].byCategory
        var usual = Ordered()
        let oldestFirst = Array(history.reversed())
        var seen: [String] = []
        for h in history { for k in h.byCategory.keys where !seen.contains(k) { seen.append(k) } }
        for c in seen {
            guard let start = oldestFirst.firstIndex(where: { ($0.byCategory[c] ?? 0) > 0 }) else { continue }
            let months = oldestFirst[start...]
            usual[c] = ForecastEngine.jsRound(Double(months.reduce(0) { $0 + ($1.byCategory[c] ?? 0) }) / Double(months.count))
        }
        // Repeating bills are what's actually coming: they set the category's month.
        var ruleBy = Ordered()
        for r in e.rules {
            if !r.isActive || !ruleByKinds.contains(r.kind) || r.destination != nil { continue }
            let cat = r.kind == .loanPayment ? "Debt" : (r.category ?? r.name)
            // What really falls in this month when that's more (five weekly shops, not 4.33): never "over" before a cent is spent.
            let inMonth = Scheduler.occurrences(of: r, overrides: input.overrides, from: month, to: month.endOfMonth).reduce(0) { $0 + $1.amountCents }
            ruleBy[cat] = (ruleBy[cat] ?? 0) + max(Patterns.monthlyEquivalent(r) ?? 0, inMonth)
        }
        for c in ruleBy.keys { usual[c] = max(ruleBy[c]!, usual[c] ?? 0) }
        // Everyday categories: what your patterns say this month costs. Rare big costs: a monthly set-aside.
        var basisOf: [String: String] = [:]
        let learned = historyDays >= 45 ? Patterns.spendModel(e, today: learn) : nil
        if let model = learned {
            let p = Patterns.predict(model, start: month, end: month.endOfMonth)
            for c in p.byCategory {
                if c.cents <= 0 && (usual[c.category] ?? 0) > 0 { continue }
                usual[c.category] = c.cents
                basisOf[c.category] = "pattern"
            }
            for l in model.lumpy {
                usual[l.category] = l.monthlyCents
                basisOf[l.category] = "set-aside"
            }
        }
        for c in ruleBy.keys where basisOf[c] != nil && ruleBy[c]! >= (usual[c] ?? 0) {
            usual[c] = ruleBy[c]!
            basisOf[c] = nil
        }

        // Measured the way the budget was built: a big purchase counts at the category's cap, the rest is a one-off.
        var oneOff: [String: Cents] = [:]
        var oneOffToday: [String: Cents] = [:]
        // One-offs you marked yourself: these count even against a budget you set by hand.
        var marked: [String: Cents] = [:]
        var markedToday: [String: Cents] = [:]
        // Money back this month, by category: it comes off that category's one-offs first (a returned gift isn't a one-off).
        var refunded: [String: Cents] = [:]
        let cardIds = Set(input.accounts.filter { $0.kind == .creditCard }.map(\.id))
        for t in input.transactions {
            if t.status != .posted || t.direction != .inflow || t.date < month || t.date > today || Patterns.notSpendingTxn(t) { continue }
            if !cardIds.contains(t.accountId) && !isRefund(t) { continue }
            let trimmed = (t.category ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            refunded[trimmed.isEmpty ? "Uncategorized" : trimmed, default: 0] += t.amountCents
        }
        let rareCats = Set(learned?.rare ?? [])
        if let model = learned {
            for t in e.transactions {
                if t.status != .posted || t.direction != .outflow || t.date < month || t.date > today || !(t.calendarEventId ?? "").isEmpty || Patterns.notSpendingTxn(t) { continue }
                let c = t.category ?? "Other"
                // The row it's spent in (spending.ts names a purchase with no category "Uncategorized").
                let trimmed = (t.category ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                let row = trimmed.isEmpty ? "Uncategorized" : trimmed
                // A category with too little history for a range of its own: the larger of its budget and the top of
                // the range of all your everyday purchases.
                // Past that, it's aside down to the category's budget (all of it when it has none): the category isn't "over".
                let ownCap = model.caps[c]
                let u5 = round5(usual[row] ?? 0)
                let cap = ownCap ?? model.capAll.map { max(u5, $0) }
                let extra = !(t.oneOff ?? "").isEmpty || rareCats.contains(c) ? t.amountCents : (cap.map { t.amountCents > $0 ? t.amountCents - (ownCap != nil ? $0 : u5) : 0 } ?? 0)
                // A few dollars past the range is just a big day, not a one-off.
                if extra <= 0 || ((t.oneOff ?? "").isEmpty && extra < 2_500) { continue }
                oneOff[row, default: 0] += extra
                if t.date == today { oneOffToday[row, default: 0] += extra }
                if !(t.oneOff ?? "").isEmpty {
                    marked[row, default: 0] += extra
                    if t.date == today { markedToday[row, default: 0] += extra }
                }
            }
        }

        var names: [String] = []
        for k in usual.keys + planBy.keys + current.keys + (own.keys.sorted() + prefs.named) where !names.contains(k) { names.append(k) }
        let key = String(month.iso.prefix(7))
        let cats = names.filter { !isNotSpending($0) && !prefs.excluded.contains($0) }.map { c in
            let u = usual[c] ?? 0
            let mine = ownBudget(c, month: key, own: own, prefs: prefs)
            let spent = current[c] ?? 0
            // A rare, big category: what's past this month's set-aside is the one-off.
            let found = rareCats.contains(c) ? min(oneOff[c] ?? 0, spent - round5(u)) : (oneOff[c] ?? 0)
            // A budget you set by hand measures everything against it, except what you marked a one-off yourself.
            let extra = max(0, (mine != nil ? (marked[c] ?? 0) : found) - (refunded[c] ?? 0))
            let extraToday = mine != nil ? (markedToday[c] ?? 0) : (oneOffToday[c] ?? 0)
            return CategoryBudget(category: c, group: prefs.groups[c] ?? defaultGroup[c] ?? "wants", budgetCents: mine ?? (round5(u) + (planBy[c] ?? 0)), spentCents: spent,
                                  oneOffCents: max(0, min(extra, spent)),
                                  oneOffTodayCents: max(0, min(extra, spent, extraToday)),
                                  bill: paidByBills.contains(c) || billCategories.contains(c))
        }
        return cats.stableSorted { a, b in a.budgetCents != b.budgetCents ? a.budgetCents > b.budgetCents : a.spentCents > b.spentCents }
    }

    // MARK: - The month (src/lib/view/budget-month.ts)

    /// The repeating bills of a category among a month's fixed costs, named for its pop-up.
    public static func fixedIn(_ lines: [BudgetMonth.Line], _ category: String) -> BudgetMonth.Category.Fixed? {
        let mine = lines.filter { $0.ruleId != nil && $0.category == category && $0.cents > 0 }
        if mine.isEmpty { return nil }
        let label = mine.count == 1 ? mine[0].label : mine.count == 2 ? "\(mine[0].label) and \(mine[1].label)" : "\(mine.count) repeating bills"
        return .init(label: label, cents: mine.reduce(0) { $0 + $1.cents })
    }

    /// Your money without the charges (and repeating items) that are fixed costs: what an everyday budget
    /// is measured against, and what its pop-up shows. The full picture of a category is Activity's.
    public static func everydayOnly(_ input: EngineInput) -> EngineInput {
        let fixedRules = input.rules.filter { $0.isActive && ($0.kind == .bill || $0.kind == .subscription) && $0.destination == nil }
        if fixedRules.isEmpty { return input }
        let ids = Set(fixedRules.map(\.id))
        var out = input
        out.transactions = input.transactions.filter { t in !(t.direction == .outflow && fixedRules.contains { looksLike($0, t) }) }
        out.rules = input.rules.filter { !ids.contains($0.id) }
        return out
    }

    public static let planBill: Set<String> = ["Housing", "Utilities", "Insurance", "Subscriptions", "Fees"]
    public static let planSave: Set<String> = ["Savings", "Debt"]
    static let billKinds: [RuleKind] = [.bill, .subscription]
    static let saveKinds: [RuleKind] = [.loanPayment, .savingsTransfer]

    /// One month of Budget. `own`: the budgets you set, by category.
    public static func month(_ input: EngineInput, month: Day, own: [String: Cents] = [:], plans: [MonthPlan] = [], prefs: Prefs = Prefs()) -> BudgetMonth {
        let today = input.today
        let start = month.startOfMonth
        let end = start.endOfMonth
        let now = today.startOfMonth
        let mode: BudgetMonth.Mode = start > now ? .plan : start == now ? .now : .past
        let flow = flowItems(input, start: start, end: end, plans: plans)
        // Another month's budget is built as of that month.
        var asOf = input
        asOf.today = mode == .now ? today : mode == .plan ? start : end
        let cats0 = categoryBudgets(asOf, own: own, plans: plans, prefs: prefs, asOf: today)

        // Calendar plans for bills or savings belong with them, not with everyday spending.
        func planIn(_ set: Set<String>) -> (FlowItem) -> Bool {
            { i in i.kind == .plan && (i.category.map { set.contains($0) } ?? false) && (i.key.hasPrefix("p-") || i.key.hasPrefix("plan")) }
        }
        let billPlans = flow.outs.filter(planIn(planBill))
        let savePlans = flow.outs.filter(planIn(planSave))
        let billFlow = flow.outs.filter { $0.kind == .bill } + billPlans
        let saveFlow = flow.outs.filter { $0.kind == .savings } + savePlans

        func byRule(_ r: RecurringRule, _ list: [FlowItem]) -> [FlowItem] {
            list.filter { i in
                if i.key.hasPrefix("r-\(r.id)-") { return true }
                guard let id = i.txnId, let t = input.transactions.first(where: { $0.id == id }) else { return false }
                return looksLike(r, t)
            }
        }
        func lines(_ kinds: [RuleKind], _ list: [FlowItem]) -> [BudgetMonth.Line] {
            var claimed = Set<String>()
            var out: [BudgetMonth.Line] = []
            for r in input.rules where kinds.contains(r.kind) {
                let mine = byRule(r, list)
                if mine.isEmpty { continue }
                for i in mine { claimed.insert(i.key) }
                let coming = mine.filter { $0.when == .coming }.map(\.date).sorted()
                out.append(BudgetMonth.Line(key: r.id, label: r.name, cents: mine.reduce(0) { $0 + $1.cents },
                                            date: coming.first, done: coming.isEmpty,
                                            doneCents: mine.filter { $0.when == .done }.reduce(0) { $0 + $1.cents },
                                            category: r.category, ruleId: r.id))
            }
            for i in list {
                if claimed.contains(i.key) || input.rules.contains(where: { !byRule($0, [i]).isEmpty }) { continue }
                out.append(BudgetMonth.Line(key: i.key, label: stripPlanned(i.label), cents: i.cents, date: i.when == .done ? nil : i.date,
                                            done: i.when == .done, doneCents: i.when == .done ? i.cents : 0, category: i.category, ruleId: nil))
            }
            // Still due first, by date; then what's done.
            return out.stableSorted { x, y in
                if x.done != y.done { return !x.done }
                let dx = x.date?.iso ?? "", dy = y.date?.iso ?? ""
                if dx != dy { return dx < dy }
                return x.label.localizedCompare(y.label) == .orderedAscending
            }
        }

        // Everyday: each category with its budget, what's spent, and the plans still ahead inside it.
        let ahead = mode == .past ? [] : flow.outs.filter { i in i.kind == .plan && i.when == .coming && !billPlans.contains(i) && !savePlans.contains(i) }
        let cats = cats0.filter { !$0.bill && $0.group != "savings" }
        let known = Set(cats.map(\.category))
        func plannedIn(_ cat: String) -> [BudgetMonth.Planned] {
            ahead.filter { i in (i.category.map { known.contains($0) } == true ? i.category! : "Other") == cat }
                .map { BudgetMonth.Planned(key: $0.key, label: stripPlanned($0.label), cents: $0.cents, date: $0.date) }
        }
        var rows = cats.map { BudgetMonth.Category(category: $0.category, budgetCents: $0.budgetCents, spentCents: $0.spentCents - $0.oneOffCents, oneOffCents: $0.oneOffCents, oneOffTodayCents: $0.oneOffTodayCents, oneOffRow: nil, planned: plannedIn($0.category)) }
        // A category a repeating bill pays can still hold a purchase that isn't the bill (a guest pass at
        // the gym). That part is everyday: fixed costs and everyday together are everything you spent.
        for c in cats0 {
            if !c.bill || c.group == "savings" { continue }
            let rest = flow.outs.filter { i in
                let trimmed = (i.category ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                return i.kind == .spending && i.when == .done && (trimmed.isEmpty ? "Uncategorized" : trimmed) == c.category
            }.reduce(0) { $0 + $1.cents }
            if rest > 0 { rows.append(BudgetMonth.Category(category: c.category, budgetCents: 0, spentCents: rest, oneOffCents: 0, oneOffTodayCents: nil, oneOffRow: nil, planned: [])) }
        }
        if !known.contains("Other") {
            let pl = plannedIn("Other")
            if !pl.isEmpty { rows.append(BudgetMonth.Category(category: "Other", budgetCents: pl.reduce(0) { $0 + $1.cents }, spentCents: 0, oneOffCents: 0, oneOffTodayCents: nil, oneOffRow: nil, planned: pl)) }
        }
        rows = rows.stableSorted { $0.budgetCents > $1.budgetCents }
        // One-offs get a row of their own, last: the money is real and comes out of your pay, but no budget is "over" for it.
        let oneOffs = cats.reduce(0) { $0 + $1.oneOffCents }
        if oneOffs > 0 { rows.append(BudgetMonth.Category(category: "One-offs", budgetCents: oneOffs, spentCents: oneOffs, oneOffCents: nil, oneOffTodayCents: nil, oneOffRow: true, planned: [])) }
        // (A category that only holds a one-off stays, so every screen can see the one-off is aside.)
        let categories = rows.filter { $0.budgetCents > 0 || $0.spentCents > 0 || !$0.planned.isEmpty || ($0.oneOffCents ?? 0) > 0 }

        func sum(_ l: [FlowItem]) -> Cents { l.reduce(0) { $0 + $1.cents } }
        func doneOf(_ l: [FlowItem]) -> Cents { sum(l.filter { $0.when == .done }) }
        let everydayCents = categories.reduce(0) { $0 + max($1.budgetCents, $1.spentCents + $1.plannedCents) }
        let spent = categories.reduce(0) { $0 + $1.spentCents }
        let income = BudgetMonth.Part(cents: sum(flow.ins), done: doneOf(flow.ins), lines: lines([.income], flow.ins))
        let bills = BudgetMonth.Part(cents: sum(billFlow), done: doneOf(billFlow), lines: lines(billKinds, billFlow))
        let save = BudgetMonth.Part(cents: sum(saveFlow), done: doneOf(saveFlow), lines: lines(saveKinds, saveFlow))
        let planned = bills.cents + save.cents + everydayCents
        var named = categories
        for i in named.indices { named[i].fixed = fixedIn(bills.lines, named[i].category) }
        return BudgetMonth(
            start: start, end: end, mode: mode,
            pace: mode == .now ? Double(today.dayOfMonth) / Double(end.dayOfMonth) : mode == .past ? 1 : 0,
            income: income, bills: bills, save: save,
            everyday: .init(cents: everydayCents, spent: spent, planned: categories.reduce(0) { $0 + $1.plannedCents }, categories: named),
            plannedCents: planned,
            goneCents: mode == .plan ? 0 : bills.done + save.done + spent,
            freeCents: income.cents - planned
        )
    }

    private static func stripPlanned(_ s: String) -> String {
        s.hasSuffix(" (planned)") ? String(s.dropLast(" (planned)".count)) : s
    }

    // MARK: - A map that keeps insertion order, like a JS Map

    struct Ordered {
        private(set) var keys: [String] = []
        private var values: [String: Cents] = [:]
        var isEmpty: Bool { keys.isEmpty }
        subscript(_ k: String) -> Cents? {
            get { values[k] }
            set {
                if let v = newValue {
                    if values[k] == nil { keys.append(k) }
                    values[k] = v
                } else if values[k] != nil {
                    values[k] = nil
                    keys.removeAll { $0 == k }
                }
            }
        }
    }
}

extension Budget {
    /// A plan that tips its everyday category over budget this month: which category, and by how much (Today's plan rows).
    /// Port of src/lib/view/budget-month.ts planPutsOver.
    public struct Over: Codable, Sendable, Hashable { public var category: String; public var cents: Cents }
    public static func planPutsOver(_ bm: BudgetMonth, planId: String) -> Over? {
        let key = "p-\(planId)"
        guard let row = bm.everyday.categories.first(where: { $0.planned.contains { $0.key == key } }), row.budgetCents > 0 else { return nil }
        let over = row.spentCents + row.plannedCents - row.budgetCents
        return over > 50 ? Over(category: row.category, cents: over) : nil
    }

    /// A plan's everyday budget this month, when it still fits: what's left of it with the plan counted (the plan's sheet).
    /// Port of src/lib/view/budget-month.ts planBudgetRoom.
    public struct Room: Codable, Sendable, Hashable { public var category: String; public var budgetCents: Cents; public var leftCents: Cents }
    public static func planBudgetRoom(_ bm: BudgetMonth, planId: String) -> Room? {
        let key = "p-\(planId)"
        guard let row = bm.everyday.categories.first(where: { $0.planned.contains { $0.key == key } }), row.budgetCents > 0 else { return nil }
        let left = row.budgetCents - row.spentCents - row.plannedCents
        return left >= -50 ? Room(category: row.category, budgetCents: row.budgetCents, leftCents: max(0, left)) : nil
    }
}
