import Foundation

// Port of src/lib/view/patterns.ts fixedCategories, typicalDay and insights: which categories are fixed
// costs (not habits), and what your history says (payday splurges, your big day, rare costs, creeping
// categories, subscriptions and their prices).

public struct HabitInsight: Codable, Sendable, Hashable {
    public struct Price: Codable, Sendable, Hashable {
        public var name: String
        public var cents: Cents
        public var oldCents: Cents
    }

    public var id: String
    /// One short line.
    public var title: String
    /// The number that matters, shown big.
    public var stat: String
    public var detail: String
    public var tone: String
    public var price: Price?
}

/// A JavaScript Map: keys in the order first set.
struct Ordered<V> {
    private(set) var keys: [String] = []
    private var values: [String: V] = [:]

    subscript(key: String) -> V? {
        get { values[key] }
        set {
            if values[key] == nil, newValue != nil { keys.append(key) }
            values[key] = newValue
        }
    }

    var pairs: [(String, V)] { keys.compactMap { k in values[k].map { (k, $0) } } }
}

enum JS {
    /// Math.round(c / 100).toLocaleString("en-US"), with a dollar sign.
    static func usd(_ cents: Double) -> String {
        if cents.isNaN { return "$NaN" }
        return "$\(grouped(ForecastEngine.jsRound(cents / 100)))"
    }

    static func grouped(_ n: Int) -> String {
        let digits = String(abs(n))
        var out = ""
        for (i, ch) in digits.enumerated() {
            if i > 0 && (digits.count - i) % 3 == 0 { out.append(",") }
            out.append(ch)
        }
        return n < 0 ? "-\(out)" : out
    }

    static func median(_ xs: [Double]) -> Double {
        if xs.isEmpty { return 0 }
        let s = xs.sorted()
        let m = s.count / 2
        return s.count % 2 == 1 ? s[m] : (s[m - 1] + s[m]) / 2
    }

    static func fixed(_ x: Double, _ digits: Int) -> String { String(format: "%.\(digits)f", x) }

    static func test(_ pattern: String, _ s: String) -> Bool {
        guard let re = try? NSRegularExpression(pattern: pattern, options: .caseInsensitive) else { return false }
        return re.firstMatch(in: s, range: NSRange(s.startIndex..., in: s)) != nil
    }
}

extension Patterns {
    static let dow = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"]
    /// Words that mark a category as a fixed cost (bank categories included, like "Loans" or "Rent & Utilities").
    static let fixedWords = "\\b(loans?|mortgage|rent|insurance|utilities|subscriptions?|debt|bills?|housing|phone|internet|tuition|childcare|fees?|taxes|savings)\\b"

    /// Categories that are fixed costs, not habits: named that way, set up as a bill / subscription / loan,
    /// or mostly made of charges that repeat at about the same amount across months.
    public static func fixedCategories(_ input: EngineInput, today: Day) -> Set<String> {
        var out = Set<String>()
        for r in input.rules {
            if r.active == false || r.toAccountId != nil || ![.bill, .subscription, .loanPayment].contains(r.kind) { continue }
            out.insert(r.kind == .loanPayment ? "Debt" : (r.category ?? r.name))
        }
        let from = today.startOfMonth.adding(months: -6).startOfMonth
        var byCat = Ordered<Ordered<[OneTimeTransaction]>>()
        var totals: [String: Int] = [:]
        for t in input.transactions {
            if t.status != .posted || t.direction != .outflow || notSpendingTxn(t) || t.date < from || t.date > today { continue }
            let c = Noticed.cat(t)
            if JS.test(fixedWords, c) { out.insert(c) }
            totals[c, default: 0] += t.amountCents
            var m = byCat[c] ?? Ordered()
            let clean = Budget.cleanName(t.description)
            let key = clean.isEmpty ? t.description.lowercased() : clean
            m[key] = (m[key] ?? []) + [t]
            byCat[c] = m
        }
        for (c, groups) in byCat.pairs {
            var repeating = 0
            for (_, list) in groups.pairs {
                let months = Set(list.map { "\($0.date.year)-\($0.date.month)" })
                let amounts = list.map(\.amountCents)
                if months.count >= 3 && list.count <= months.count + 1 && Double(amounts.max()!) <= Double(amounts.min()!) * 1.15 {
                    repeating += amounts.reduce(0, +)
                }
            }
            if Double(repeating) >= Double(totals[c] ?? 0) * 0.7 { out.insert(c) }
        }
        return out
    }

    /// A typical amount for one day, with the reason it's higher or lower.
    public static func typicalDay(_ m: SpendModel, _ d: Day) -> (cents: Cents, why: String?) {
        let n = norm(m)
        let pd = m.paydays.contains { d >= $0 && $0.days(until: d) < paydayWindow }
        let w = dayWeight(m, d)
        let why: String? = pd && m.payday >= 1.25 ? "right after payday" : w >= 1.25 ? "\(dow[d.weekday]) run high" : w <= 0.75 ? "\(dow[d.weekday]) run quiet" : nil
        return (ForecastEngine.jsRound(Double(m.perDayCents) * weightOf(m, d) / n), why)
    }

    static func times(_ x: Double) -> String {
        var s = JS.fixed(x, 1)
        if s.hasSuffix(".0") { s.removeLast(2) }
        return "\(s)×"
    }

    /// What your history says, most useful first. Short on purpose.
    public static func insights(_ input: EngineInput, today: Day, model m: SpendModel?) -> [HabitInsight] {
        var out: [(HabitInsight, Double)] = []
        func usd(_ c: Double) -> String { JS.usd(c) }
        if let m {
            if m.payday >= 1.3 {
                let pd = ForecastEngine.jsRound(Double(m.perDayCents) * m.payday * Double(paydayWindow) / norm(m))
                let usual = ForecastEngine.jsRound(Double(m.perDayCents) * Double(paydayWindow) / norm(m))
                out.append((HabitInsight(id: "payday", title: "Payday splurge", stat: "+\(JS.usd(Double(pd - usual)))",
                    detail: "In the 3 days after you get paid, you usually spend about \(usd(Double(pd))), compared with \(usd(Double(usual))) over 3 normal days. It's very common. Planning one payday treat ahead of time keeps the rest of the pay period comfortable.",
                    tone: "warn"), m.payday * 2))
            }
            // Busiest weekday: the same typical day as Your week (the middle of your last 12 of it), so both say one number.
            let shape = Insights.weekdayShape(input.transactions, today: today)
            if let first = shape.first {
                let big = shape.reduce(first) { $1.typical > $0.typical ? $1 : $0 }
                let avgDay = Double(shape.reduce(0) { $0 + $1.typical }) / Double(shape.count)
                let ratio = avgDay > 0 ? Double(big.typical) / avgDay : 0
                if ratio >= 1.3 {
                    let name = dow[big.wd]
                    let one = name.hasSuffix("s") ? String(name.dropLast()) : name
                    out.append((HabitInsight(id: "weekday", title: "\(name) are your big day", stat: "~\(usd(Double(big.typical)))",
                        detail: "A typical \(one) comes to about \(usd(Double(big.typical))), \(times(ratio)) your average day. That's fine: your budget and calendar already expect it, so it won't catch you off guard.",
                        tone: "info"), ratio * 1.5))
                }
            }
            for l in m.lumpy.prefix(2) {
                let soon = today.days(until: l.nextAround) <= 45
                out.append((HabitInsight(id: "lumpy-\(l.category)", title: "\(l.category) every ~\(ForecastEngine.jsRound(Double(l.everyDays) / 30.4)) mo", stat: "~\(usd(Double(l.avgCents)))",
                    detail: "This cost shows up about every \(l.everyDays) days and is usually around \(usd(Double(l.avgCents))). The next one is likely around \(l.nextAround.short). Setting aside \(usd(Double(l.monthlyCents))) a month means it's already covered when it comes.",
                    tone: soon ? "warn" : "info"), soon ? 3 : 1.2))
            }
        }

        // Creeping categories: up over the last three full months (and not down last month).
        let months = [3, 2, 1].map { today.startOfMonth.adding(months: -$0).startOfMonth }
        let fixed = fixedCategories(input, today: today)
        let rare = Set(m?.lumpy.map(\.category) ?? [])
        var sums = Ordered<[Int]>()
        var counts = Ordered<[Int]>()
        for t in input.transactions {
            if t.status != .posted || t.direction != .outflow || notSpendingTxn(t) { continue }
            guard let i = months.firstIndex(where: { t.date >= $0 && t.date <= $0.endOfMonth }) else { continue }
            let c = t.category ?? "Other"
            var arr = sums[c] ?? [0, 0, 0]
            arr[i] += t.amountCents
            sums[c] = arr
            var n = counts[c] ?? [0, 0, 0]
            n[i] += 1
            counts[c] = n
        }
        typealias Creep = (cat: String, pct: Double, a: Int, c: Int)
        var found: [Creep] = []
        for (cat, v) in sums.pairs {
            if fixed.contains(cat) || rare.contains(cat) || !(counts[cat] ?? []).allSatisfy({ $0 >= 2 }) { continue }
            let a = Double(v[0]), b = Double(v[1]), c = Double(v[2])
            let up = a >= 5_000 && b >= a * 0.9 && c >= b && c >= a * 1.2 && c - a >= 3_000
            if up { found.append((cat: cat, pct: (c - a) / a, a: v[0], c: v[2])) }
        }
        let creeping = found.stableSorted { $0.c - $0.a > $1.c - $1.a }
        for k in creeping.prefix(2) {
            out.append((HabitInsight(id: "creep-\(k.cat)", title: "\(k.cat) is creeping up", stat: "+\(usd(Double(k.c - k.a))) in 3 mo",
                detail: "Up three months in a row: \(usd(Double(k.a))), then more, then \(usd(Double(k.c))) last month.",
                tone: "warn"), 2 + min(1, k.pct)))
        }

        // Subscriptions: what they add up to, and any that quietly went up.
        let price = { (c: Cents) -> String in c % 100 == 0 ? "$\(c / 100)" : "$\(JS.fixed(Double(c) / 100, 2))" }
        let subs = input.rules.filter { $0.active != false && $0.kind == .subscription }
        let subNames = subs.map { Budget.cleanName($0.name) }
        var charges = Ordered<[OneTimeTransaction]>()
        for t in input.transactions {
            if t.status != .posted || t.direction != .outflow || t.date < today.adding(days: -200) { continue }
            let key = Budget.cleanName(t.description)
            guard t.category == "Subscriptions" || subNames.contains(key) else { continue }
            charges[key] = (charges[key] ?? []) + [t]
        }
        for (_, list) in charges.pairs {
            let sorted = list.stableSorted { $0.date < $1.date }
            guard sorted.count >= 3 else { continue }
            let last = sorted[sorted.count - 1], prev = sorted[sorted.count - 2], first = sorted[0]
            if Double(last.amountCents) > Double(first.amountCents) * 1.03 && last.amountCents >= prev.amountCents {
                out.append((HabitInsight(id: "price-\(Budget.cleanName(last.description))", title: "\(last.description) went up",
                    // Said per year, so a $1 rise reads as the $12 it is; a small one ranks below real trends.
                    stat: "+$\(ForecastEngine.jsRound(Double((last.amountCents - first.amountCents) * 12) / 100))/yr",
                    detail: "This charge used to be \(price(first.amountCents)) and is now \(price(last.amountCents)) a month. Subscription prices often rise without notice. If you don't use it much anymore, cancelling saves that every month.",
                    tone: "warn", price: .init(name: last.description, cents: last.amountCents, oldCents: first.amountCents)), (last.amountCents - first.amountCents) * 12 >= 3_000 ? 2.5 : 0.5))
            }
        }
        let unscheduled = charges.pairs.map(\.1).filter { l in l.count >= 2 && !subNames.contains(Budget.cleanName(l[0].description)) }
        let subMonthly = Double(subs.reduce(0) { $0 + (monthlyEquivalent($1) ?? 0) })
            + Double(unscheduled.reduce(0) { $0 + ($1.stableSorted { $0.date > $1.date }.first?.amountCents ?? 0) })
        let subCount = subs.count + unscheduled.count
        if subCount >= 2 {
            out.append((HabitInsight(id: "subs", title: "\(subCount) subscriptions", stat: "\(usd(subMonthly * 12))/yr",
                detail: "Your subscriptions add up to \(usd(subMonthly)) a month. If there's one you don't use, cancelling it adds that money straight back to what you can spend.",
                tone: "info"), 1.4))
        }

        return out.stableSorted { $0.1 > $1.1 }.map(\.0)
    }
}
