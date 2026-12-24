import Foundation

// Port of src/lib/view/noticed.ts: the few things worth knowing about your money, ranked by the dollars
// at stake. Each one carries its evidence (months, the charges behind it) and one-tap answers.

public struct Noticed: Codable, Sendable, Hashable, Identifiable {
    public struct Bar: Codable, Sendable, Hashable {
        public var key: String
        public var label: String
        public var title: String
        public var cents: Cents
        /// "past" or "now".
        public var kind: String
        /// For "now": the part already spent.
        public var doneCents: Cents?
    }

    public struct Action: Codable, Sendable, Hashable {
        public var label: String
        public var path: String
    }

    public struct Cap: Codable, Sendable, Hashable {
        public var category: String
        public var cents: Cents
    }

    public struct Plan: Codable, Sendable, Hashable {
        public var title: String
        public var date: Day
        public var cents: Cents
        public var category: String?
    }

    /// A one-tap answer: "exclude" (txnId), "snooze" (days), "plan" (plan) or "link" (path).
    public struct Quick: Codable, Sendable, Hashable {
        public var kind: String
        public var label: String
        public var txnId: String?
        public var days: Int?
        public var plan: Plan?
        public var path: String?
        public var primary: Bool?
    }

    public var id: String
    /// hot, creep, pace, often, basket, mix, small, regular, win, unusual, spike, double, net,
    /// price, payday, lumpy, subs, weekday.
    public var kind: String
    public var icon: String
    /// good, warn or info.
    public var tone: String
    public var title: String
    public var stat: String
    public var detail: String
    /// Dollars a month at stake: what ranks it. Not always whole cents, as on the web.
    public var impactCents: Double
    public var category: String?
    public var merchant: String?
    public var bars: [Bar]?
    public var avgCents: Cents?
    public var txnIds: [String]?
    public var actions: [Action]
    public var cap: Cap?
    public var quick: [Quick]?
    public var price: HabitInsight.Price?

    init(id: String, kind: String, icon: String, tone: String, title: String, stat: String, detail: String, impactCents: Double,
         category: String? = nil, merchant: String? = nil, bars: [Bar]? = nil, avgCents: Cents? = nil, txnIds: [String]? = nil,
         actions: [Action] = [], cap: Cap? = nil, quick: [Quick]? = nil, price: HabitInsight.Price? = nil) {
        self.id = id; self.kind = kind; self.icon = icon; self.tone = tone; self.title = title; self.stat = stat
        self.detail = detail; self.impactCents = impactCents; self.category = category; self.merchant = merchant
        self.bars = bars; self.avgCents = avgCents; self.txnIds = txnIds; self.actions = actions; self.cap = cap
        self.quick = quick; self.price = price
    }

    static let mon = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
    public static let monthNames = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]

    static func cat(_ t: OneTimeTransaction) -> String {
        let c = (t.category ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        return c.isEmpty ? "Uncategorized" : c
    }

    static func usd(_ c: Double) -> String { JS.usd(abs(c)) }

    static func ordinal(_ n: Int) -> String {
        let s = n % 10 == 1 && n != 11 ? "st" : n % 10 == 2 && n != 12 ? "nd" : n % 10 == 3 && n != 13 ? "rd" : "th"
        return "\(n)\(s)"
    }

    /// Everything you might want to know, most worth it first. `snoozed`: id → hidden until (ISO day).
    /// `ratings`: kind → net votes (useful +1, not useful −1).
    public static func of(_ input: EngineInput, today: Day, limit: Int = 8, snoozed: [String: String] = [:], ratings: [String: Int] = [:]) -> [Noticed] {
        if limit <= 0 { return [] }
        var out: [Noticed] = []
        let thisMonth = today.startOfMonth
        let (y, m, d) = today.components
        let starts = [6, 5, 4, 3, 2, 1, 0].map { thisMonth.adding(months: -$0) }
        func idx(_ date: Day) -> Int { starts.firstIndex { date >= $0 && date <= $0.endOfMonth } ?? -1 }
        let spend = input.transactions.filter {
            $0.status == .posted && ($0.oneOff ?? "").isEmpty && !Patterns.notSpendingTxn($0) && $0.date >= starts[0] && $0.date <= today
        }
        let model = Patterns.spendModel(input, today: today)
        let fixed = Patterns.fixedCategories(input, today: today)
        let rare = Set(model?.lumpy.map(\.category) ?? [])
        func habit(_ c: String) -> Bool { !fixed.contains(c) && !rare.contains(c) }
        var by = Ordered<[Int]>()
        var counts = Ordered<[Int]>()
        var byNow = Ordered<[Int]>()
        for t in spend {
            let i = idx(t.date)
            if i < 0 { continue }
            let sign = t.direction == .outflow ? 1 : Budget.isRefund(t) ? -1 : 0
            if sign == 0 { continue }
            let c = cat(t)
            var arr = by[c] ?? Array(repeating: 0, count: 7)
            arr[i] += sign * t.amountCents
            by[c] = arr
            if t.date.dayOfMonth <= d {
                var e = byNow[c] ?? Array(repeating: 0, count: 7)
                e[i] += sign * t.amountCents
                byNow[c] = e
            }
            if sign > 0 {
                var n = counts[c] ?? Array(repeating: 0, count: 7)
                n[i] += 1
                counts[c] = n
            }
        }
        func barsFor(_ arr: [Int], _ projected: Int? = nil) -> [Bar] {
            let first = arr.firstIndex { $0 > 0 } ?? -1
            return starts.enumerated().filter { $0.offset >= max(0, first) || $0.offset == 6 }.map { i, st in
                let mm = st.month - 1
                if i == 6 {
                    let likely = projected != nil && projected != 0
                    return Bar(key: st.iso, label: mon[mm], title: likely ? "\(monthNames[mm]), likely" : "\(monthNames[mm]) so far",
                               cents: max(0, projected ?? arr[6]), kind: "now", doneCents: max(0, arr[6]))
                }
                return Bar(key: st.iso, label: mon[mm], title: monthNames[mm], cents: max(0, arr[i]), kind: "past")
            }
        }
        func monthName(_ i: Int) -> String { monthNames[starts[i].month - 1] }
        // No cap at or under what's already spent this month: it would be broken the moment you set it.
        func capAt(_ c: String, _ avg: Double, _ arr: [Int]) -> Cap? {
            let cents = max(1_000, ForecastEngine.jsRound(avg / 1_000) * 1_000)
            return arr[6] >= cents ? nil : Cap(category: c, cents: cents)
        }
        func dbl(_ xs: ArraySlice<Int>) -> [Double] { xs.map(Double.init) }
        func slice(_ a: [Int], _ from: Int, _ to: Int) -> ArraySlice<Int> { from < to ? a[from..<to] : [] }
        let r = { (x: Double) in ForecastEngine.jsRound(x) }
        var told = Set<String>()

        for (c, arr) in by.pairs {
            if !habit(c) { continue }
            let n = counts[c] ?? Array(repeating: 0, count: 7)
            guard let first = arr.firstIndex(where: { $0 > 0 }), first <= 5 else { continue }
            let full = dbl(arr[first..<6])
            let fullN = dbl(n[first..<6])

            // Running hot: two or three months in a row well above what was usual before.
            for run in [3, 2] {
                let before = dbl(slice(arr, first, 6 - run))
                if before.count < 2 { continue }
                let usual = JS.median(before)
                if usual < 2_000 { continue }
                let months = arr[(6 - run)..<6]
                let high = months.allSatisfy { Double($0) >= max(usual * 1.25, usual + 4_000) } && n[(6 - run)..<6].allSatisfy { $0 >= 2 }
                if !high { continue }
                let extra = r(Double(months.reduce(0, +)) / Double(run) - usual)
                out.append(Noticed(id: "hot-\(c)-\(starts[5].iso)", kind: "hot", icon: c, tone: "warn", title: "\(c) has run high for \(run) months",
                    stat: "+\(usd(Double(extra)))/mo",
                    detail: { let each = months.enumerated().map { j, v in "\(monthName(6 - run + j)) \(usd(Double(v)))" }; return each.dropLast().joined(separator: ", ") + " and " + each.last! }() + ", against about \(usd(usual)) a month from \(monthName(first)) to \(monthName(5 - run)). That's about \(usd(Double(extra))) more a month.",
                    impactCents: Double(extra), category: c, bars: barsFor(arr), avgCents: r(usual), cap: capAt(c, usual, arr)))
                told.insert("hot-\(c)")
                break
            }

            // Creeping up: three months in a row, each higher, from a real starting point.
            let (a, b, last) = (arr[3], arr[4], arr[5])
            if !told.contains("hot-\(c)") && first <= 3 && a >= 5_000 && Double(b) >= Double(a) * 0.9 && last >= b && Double(last) >= Double(a) * 1.2
                && last - a >= 3_000 && n[3..<6].allSatisfy({ $0 >= 2 }) {
                out.append(Noticed(id: "creep-\(c)-\(starts[5].iso)", kind: "creep", icon: c, tone: "warn", title: "\(c) keeps creeping up",
                    stat: "+\(usd(Double((ForecastEngine.jsRound(Double(last) / 100) - ForecastEngine.jsRound(Double(a) / 100)) * 100))) since \(monthName(3).prefix(3))",
                    detail: "It's climbed three months running, from about \(usd(Double(a))) in \(monthName(3)) to \(usd(Double(last))) last month.",
                    impactCents: Double(last - a), category: c, bars: barsFor(arr), avgCents: r(JS.median(full)), cap: capAt(c, JS.median(full), arr)))
            }

            // This month against past months, like for like: what you'd spent by this same day.
            let usualN = JS.median(fullN)
            let monthEnd = Day.daysInMonth(year: y, month: m)
            if full.count >= 3 && usualN >= 4 && d >= 8 && d <= monthEnd - 2 {
                let pastByNow = byNow[c].map { dbl($0[first..<6]) } ?? [0]
                let usualByNow = JS.median(pastByNow)
                let highestByNow = pastByNow.max() ?? 0
                let nowList = spend.filter { $0.direction == .outflow && $0.date >= thisMonth && cat($0) == c }
                let soFar = Double(byNow[c]?[6] ?? 0)
                let biggest = Double(max(0, nowList.map(\.amountCents).max() ?? 0))
                let breaks = soFar > highestByNow && soFar >= usualByNow * 1.3 && soFar - usualByNow >= 5_000 && nowList.count >= 3 && biggest <= soFar * 0.5
                if breaks {
                    let usual = JS.median(full)
                    let rest = JS.median(full.enumerated().map { k, v in max(0, v - (k < pastByNow.count ? pastByNow[k] : .nan)) })
                    let projected = r(soFar + rest)
                    let late = d * 2 >= monthEnd && Double(projected) >= usual * 1.25 && Double(projected) - usual >= 5_000
                    out.append(Noticed(id: "pace-\(c)-\(thisMonth.iso)", kind: "pace", icon: c, tone: "warn",
                        title: late ? "\(c) is heading for a big month" : "\(c) is ahead of usual",
                        stat: late ? "~\(usd(Double(projected)))" : "+\(usd(soFar - usualByNow))",
                        detail: late
                            ? "\(usd(soFar)) already, more than you'd normally spend by the \(ordinal(d)) (about \(usd(usualByNow))). An ordinary rest of \(monthNames[m - 1]) puts it near \(usd(Double(projected))), against a usual \(usd(usual))."
                            : "\(usd(soFar)) already across \(nowList.count) charges. By now you'd usually be near \(usd(usualByNow)).",
                        impactCents: late ? Double(projected - r(usual)) : soFar - usualByNow, category: c,
                        bars: barsFor(arr, late ? projected : nil), avgCents: r(usual), txnIds: nowList.map(\.id), cap: capAt(c, usual, arr)))
                }
            }

            // A win: last month well under usual.
            let pastFive = dbl(slice(arr, first, 5))
            let usualBefore = JS.median(pastFive)
            if pastFive.count >= 2 && JS.median(dbl(slice(n, first, 5))) >= 2 && last > 0 && Double(last) <= usualBefore * 0.75 && usualBefore - Double(last) >= 5_000 {
                out.append(Noticed(id: "win-\(c)-\(starts[5].iso)", kind: "win", icon: c, tone: "good", title: "\(c) down last month",
                    stat: "\(usd(usualBefore - Double(last))) less",
                    detail: "\(usd(Double(last))) last month, against a usual \(usd(usualBefore)). You kept \(usd(usualBefore - Double(last))).",
                    impactCents: usualBefore - Double(last), category: c, bars: barsFor(arr), avgCents: r(usualBefore)))
            }
        }

        // Habits that changed: going more often, or each trip costing more. Last 30 days against the 90 before.
        let outs = spend.filter { $0.direction == .outflow && habit(cat($0)) }
        let longEnough = spend.contains { $0.date <= today.adding(days: -100) }
        if longEnough {
            let recentFrom = today.adding(days: -29)
            let priorFrom = today.adding(days: -119)
            var stats = Ordered<(now: [Double], before: [Double])>()
            for t in outs where t.date >= priorFrom {
                var e = stats[cat(t)] ?? (now: [], before: [])
                if t.date >= recentFrom { e.now.append(Double(t.amountCents)) } else { e.before.append(Double(t.amountCents)) }
                stats[cat(t)] = e
            }
            let ym = String(today.iso.prefix(7))
            for (c, e) in stats.pairs {
                let usualN = Double(e.before.count) / 3
                let nowN = Double(e.now.count)
                let each = JS.median(e.now)
                let was = JS.median(e.before)
                if usualN >= 2 && nowN >= usualN * 1.5 && nowN - usualN >= 4 {
                    let extra = r((nowN - usualN) * each)
                    if extra >= 3_000 {
                        out.append(Noticed(id: "often-\(c)-\(ym)", kind: "often", icon: c, tone: "warn", title: "\(c) more often", stat: "\(e.now.count)×",
                            detail: "\(e.now.count) times in the last 30 days, against about \(r(usualN)) usually. At about \(usd(each)) each, the extra ones came to \(usd(Double(extra))).",
                            impactCents: Double(extra), category: c))
                    }
                }
                if nowN >= 4 && e.before.count >= 6 && each >= was * 1.25 && each - was >= 1_000 {
                    let same = nowN <= usualN * 1.25 && nowN >= usualN * 0.75
                    out.append(Noticed(id: "basket-\(c)-\(ym)", kind: "basket", icon: c, tone: "warn", title: "\(c) costs more each time",
                        stat: "+\(usd(each - was))",
                        detail: "A typical one is \(usd(each)) lately, up from \(usd(was)). \(same ? "You're going about as often (\(e.now.count) in 30 days), so it's what's in each one that grew." : "\(e.now.count) in the last 30 days, against about \(r(usualN)) before.")",
                        impactCents: Double(r((each - was) * nowN)), category: c))
                }
            }

            // Eating out vs cooking: the share of food money going to restaurants, last 60 days against the 120 before.
            let eatOut = "dining|restaurant|takeout|take-out|fast food|bars|nightlife|coffee|food & drink|food and drink"
            let cook = "grocer|supermarket"
            func share(_ from: Day, _ to: Day) -> (o: Double, g: Double, total: Double, pct: Double) {
                var o = 0.0, g = 0.0
                for t in outs where t.date >= from && t.date <= to {
                    if JS.test(eatOut, cat(t)) { o += Double(t.amountCents) } else if JS.test(cook, cat(t)) { g += Double(t.amountCents) }
                }
                return (o, g, o + g, o + g > 0 ? o / (o + g) : 0)
            }
            let nowMix = share(today.adding(days: -59), today)
            let wasMix = share(today.adding(days: -179), today.adding(days: -60))
            if nowMix.g > 0 && wasMix.g > 0 && nowMix.total >= 20_000 && wasMix.total >= 40_000 {
                let shift = nowMix.pct - wasMix.pct
                let monthly = nowMix.total / 2
                // Eating out more says the same as an eating-out category already running high (noticed.ts).
                let said = shift > 0 && out.contains { ($0.kind == "creep" || $0.kind == "hot") && JS.test(eatOut, $0.category ?? "") && $0.category != nil }
                if abs(shift) >= 0.1 && !said {
                    let more = shift > 0
                    out.append(Noticed(id: "mix-\(ym)", kind: "mix", icon: more ? "Dining" : "Groceries", tone: more ? "warn" : "good",
                        title: more ? "Eating out more, cooking less" : "Cooking more, eating out less",
                        stat: "\(more ? "+" : "−")\(usd(abs(shift) * monthly))/mo",
                        detail: "\(r(nowMix.pct * 100))% of your food money went to eating out in the last two months, \(more ? "up" : "down") from \(r(wasMix.pct * 100))% before. That's about \(usd(abs(shift) * monthly)) a month \(more ? "more on restaurants than your old mix" : "kept compared with your old mix").",
                        impactCents: Double(r(abs(shift) * monthly))))
                }
            }
        }

        // Small things that add up: under $20 each, last 30 days.
        let ym = String(today.iso.prefix(7))
        let small = outs.filter { $0.date > today.adding(days: -30) && $0.amountCents < 2_000 }
        let smallCents = small.reduce(0) { $0 + $1.amountCents }
        if small.count >= 15 && smallCents >= 15_000 {
            var tally = Ordered<Int>()
            for t in small { tally[cat(t)] = (tally[cat(t)] ?? 0) + 1 }
            let top = tally.pairs.stableSorted { $0.1 > $1.1 }.prefix(2).map { "\($0.0.lowercased()) (\($0.1))" }
            let everyday = outs.filter { $0.date > today.adding(days: -30) }.reduce(0) { $0 + $1.amountCents }
            out.append(Noticed(id: "small-\(ym)", kind: "small", icon: "spend", tone: "info", title: "\(small.count) small buys added up",
                stat: usd(Double(smallCents)),
                detail: "Under $20 each, \(small.count) of them in the last 30 days, mostly \(top.joined(separator: " and ")). That's \(r(Double(smallCents) / Double(max(1, everyday)) * 100))% of your everyday spending, and easy to miss one at a time.",
                impactCents: Double(r(Double(smallCents) / 4)), txnIds: small.map(\.id)))
        }

        // A new regular: a place you'd never been before the last two months and now go to a lot.
        var firstSeen: [String: Day] = [:]
        for t in input.transactions where t.status == .posted && t.direction == .outflow {
            let key = Budget.cleanName(t.description)
            if !key.isEmpty, firstSeen[key].map({ t.date < $0 }) ?? true { firstSeen[key] = t.date }
        }
        var regulars = Ordered<[OneTimeTransaction]>()
        for t in outs {
            let key = Budget.cleanName(t.description)
            if key.isEmpty || !longEnough || (firstSeen[key] ?? today) < today.adding(days: -60) { continue }
            regulars[key] = (regulars[key] ?? []) + [t]
        }
        for (key, list) in regulars.pairs {
            let total = list.reduce(0) { $0 + $1.amountCents }
            if list.count < 4 || total < 4_000 { continue }
            out.append(Noticed(id: "regular-\(key)", kind: "regular", icon: cat(list[0]), tone: "info", title: "New regular: \(list[0].description)",
                stat: "\(list.count) visits",
                detail: "First on \(firstSeen[key]!.short), and \(list.count) times since for \(usd(Double(total))).",
                impactCents: Double(r(Double(total) / 2)), category: cat(list[0]), merchant: list[0].description, txnIds: list.map(\.id)))
        }

        // An unusually big charge in the last 30 days, for its category.
        let recentOut = spend.filter { $0.direction == .outflow && $0.date > today.adding(days: -30) }
        for t in recentOut {
            if fixed.contains(cat(t)) { continue }
            let peers = spend.filter { $0.direction == .outflow && cat($0) == cat(t) && $0.id != t.id }.map { Double($0.amountCents) }
            if peers.count < 4 { continue }
            let med = JS.median(peers)
            if Double(t.amountCents) >= max(10_000, med * 3) {
                out.append(Noticed(id: "unusual-\(t.id)", kind: "unusual", icon: cat(t), tone: "info", title: "Big one: \(t.description)",
                    stat: usd(Double(t.amountCents)),
                    detail: "\(t.date.short), about \(r(Double(t.amountCents) / max(1, med)))× a typical \(cat(t)) charge (\(usd(med))). Work or reimbursed? Exclude it.",
                    impactCents: Double(r((Double(t.amountCents) - med) / 3)), category: cat(t), txnIds: [t.id],
                    quick: [Quick(kind: "exclude", label: "Exclude", txnId: t.id, primary: true), Quick(kind: "snooze", label: "Looks right", days: 3650)]))
            }
        }

        // A merchant you're visiting a lot more than usual this month.
        var merchants = Ordered<(name: String, now: [OneTimeTransaction], before: Int, beforeCents: Int)>()
        for t in spend where t.direction == .outflow {
            let key = Budget.cleanName(t.description)
            if key.isEmpty { continue }
            var e = merchants[key] ?? (name: t.description, now: [], before: 0, beforeCents: 0)
            if t.date >= thisMonth { e.now.append(t) } else if t.date >= starts[3] {
                e.before += 1
                e.beforeCents += t.amountCents
            }
            merchants[key] = e
        }
        for (key, e) in merchants.pairs {
            let usualCount = Double(e.before) / 3
            let nowCents = e.now.reduce(0) { $0 + $1.amountCents }
            let cat0 = e.now.first.map(cat)
            if let cat0, out.contains(where: { $0.category == cat0 && ($0.kind == "pace" || $0.kind == "often") }) { continue }
            if e.now.count >= 4 && Double(e.now.count) >= usualCount * 2 && nowCents >= 5_000 {
                out.append(Noticed(id: "spike-\(key)-\(thisMonth.iso)", kind: "spike", icon: e.now[0].category ?? "spend", tone: "warn",
                    title: "\(e.name), \(e.now.count) times", stat: usd(Double(nowCents)),
                    detail: "\(e.now.count) charges this month for \(usd(Double(nowCents)))\(usualCount >= 0.5 ? ", against about \(r(usualCount)) a month before" : ", more than ever before").",
                    impactCents: Double(nowCents - r(Double(e.beforeCents) / 3)), category: e.now[0].category, merchant: e.name, txnIds: e.now.map(\.id)))
            }
        }

        // The same charge twice within two days: worth checking it wasn't billed twice.
        var seen = Set<String>()
        for t in recentOut {
            if t.amountCents < 500 || seen.contains(t.id) { continue }
            let name = Budget.cleanName(t.description)
            guard let twin = recentOut.first(where: { x in
                x.id != t.id && !seen.contains(x.id) && x.amountCents == t.amountCents && Budget.cleanName(x.description) == name && abs(x.date.days(until: t.date)) <= 2
            }) else { continue }
            // A habit at a set price (the same coffee most days) isn't a double charge.
            let same = spend.filter { $0.direction == .outflow && $0.amountCents == t.amountCents && Budget.cleanName($0.description) == name && $0.date > today.adding(days: -90) }
            if same.count > 3 { continue }
            seen.insert(t.id)
            seen.insert(twin.id)
            let (early, late) = twin.date < t.date ? (twin.date, t.date) : (t.date, twin.date)
            out.append(Noticed(id: "double-\(t.id)-\(twin.id)", kind: "double", icon: "card", tone: "warn", title: "Charged twice? \(t.description)",
                stat: usd(Double(t.amountCents)),
                detail: "\(usd(Double(t.amountCents))) on \(early.short) and again on \(late.short). Bought it once? Ask your bank to reverse one.",
                impactCents: Double(t.amountCents), txnIds: [t.id, twin.id],
                quick: [Quick(kind: "snooze", label: "I'll check it", days: 14, primary: true), Quick(kind: "snooze", label: "Not a double", days: 3650)]))
        }

        // Last month, money out beat money in.
        if let flow = CashFlow.of(input, today: today, buckets: CashFlow.monthBuckets(today, count: 2)).first,
           flow.inCents > 0, flow.outCents - flow.savingsCents > flow.inCents {
            let gap = flow.outCents - flow.savingsCents - flow.inCents
            out.append(Noticed(id: "net-\(flow.start.iso)", kind: "net", icon: "cash", tone: "warn",
                title: "\(monthNames[flow.start.month - 1]) spent more than it earned", stat: "−\(usd(Double(gap)))",
                detail: "\(usd(Double(flow.inCents))) came in and \(usd(Double(flow.outCents - flow.savingsCents))) went out, not counting savings.",
                impactCents: Double(gap), actions: [Action(label: "See the month", path: "/spend")]))
        }

        // Habits from the spending model: payday splurges, big rare costs, subscriptions and their prices.
        for h in Patterns.insights(input, today: today, model: model) {
            let kind: String? = h.id.hasPrefix("lumpy") ? "lumpy" : h.id.hasPrefix("price") ? "price" : h.id == "subs" ? "subs" : h.id == "payday" ? "payday" : h.id == "weekday" ? "weekday" : nil
            guard let kind else { continue }
            let number = Double(String(h.stat.filter { $0.isASCII && ($0.isNumber || $0 == ".") })) ?? 0
            let dollars = number * 100
            let impact: Double = kind == "lumpy" ? dollars / 4 : kind == "price" ? dollars : kind == "subs" ? dollars / 12 / 6 : kind == "payday" ? 3_000 : 500
            let lumpy = kind == "lumpy" ? model?.lumpy.first(where: { h.id == "lumpy-\($0.category)" }) : nil
            let when = lumpy.map { $0.nextAround > today ? $0.nextAround : today.adding(days: 7) }
            var quick: [Quick] = []
            if kind == "price" {
                quick = [Quick(kind: "link", label: "Review subscription", path: "/spend#bills", primary: true), Quick(kind: "snooze", label: "Hide", days: 3650)]
            } else if let lumpy, let when {
                quick = [Quick(kind: "plan", label: "Plan for it · \(when.short)",
                               plan: Plan(title: "\(lumpy.category) (expected)", date: when, cents: r(Double(lumpy.avgCents) / 100) * 100, category: lumpy.category), primary: true)]
            }
            let icon = kind == "price" || kind == "subs" ? "Subscriptions" : kind == "lumpy" ? (lumpy?.category ?? "save") : kind == "payday" ? "income" : "plan"
            out.append(Noticed(id: h.id, kind: kind, icon: icon, tone: h.tone, title: h.title, stat: h.stat, detail: h.detail, impactCents: Double(r(impact)),
                actions: kind == "subs" ? [Action(label: "See your bills", path: "/spend#bills")] : [], quick: quick, price: h.price))
        }

        // Money in and out that changed: a paycheck off from usual or missing, a new monthly charge.
        for c in MoneyChange.of(input, today: today) {
            let quick: [Quick] = c.kind == "pay"
                ? [Quick(kind: "link", label: "Update it", path: "/spend#bills", primary: true), Quick(kind: "snooze", label: "It's fine", days: 3650)]
                : [Quick(kind: "link", label: "Add as a bill", path: "/spend#found", primary: true), Quick(kind: "snooze", label: "Hide", days: 3650)]
            out.append(Noticed(id: c.id, kind: c.kind, icon: c.kind == "pay" ? "income" : (c.category ?? "Subscriptions"), tone: c.tone, title: c.title, stat: c.stat,
                detail: c.detail, impactCents: Double(c.impactCents), merchant: c.merchant, txnIds: c.txnIds, actions: [], quick: quick))
        }

        // Bills that come once a year or every three months: too far apart for the repeating-bill finder.
        // Yearly from one charge 10–12 months back that reads like a renewal; quarterly from three or more, evenly apart.
        var farKeys: [String] = []
        var far: [String: [OneTimeTransaction]] = [:]
        let farFrom = today.adding(days: -400)
        for t in input.transactions {
            if t.status != .posted || t.direction != .outflow || t.amountCents < 5_000 || t.date < farFrom || t.date >= today
                || !(t.calendarEventId ?? "").isEmpty || Patterns.notSpendingTxn(t) { continue }
            let k = Budget.cleanName(t.description)
            if k.isEmpty { continue }
            if far[k] == nil { farKeys.append(k) }
            far[k, default: []].append(t)
        }
        let ruleNames = input.rules.filter { $0.active != false }.map { Budget.cleanName($0.name) }.filter { !$0.isEmpty }
        // Money back from the same name (a refunded renewal) means there's nothing to expect.
        let refunded = Set(input.transactions.filter { $0.direction == .inflow && $0.date >= farFrom }.map { Budget.cleanName($0.description) })
        for name in farKeys {
            if ruleNames.contains(where: { $0.contains(name) || name.contains($0) }) || refunded.contains(name) { continue }
            let raw = far[name]!
            if raw.contains(where: { notBills.contains($0.category ?? "") }) { continue }
            // A repeating item in the same category at about the same amount already covers it, whatever it's called.
            let rawAmt = raw[raw.count - 1].amountCents
            if input.rules.contains(where: { $0.active != false && $0.kind != .income && !($0.category ?? "").isEmpty && $0.category == raw[0].category
                && Double(abs($0.amountCents - rawAmt)) <= Double(rawAmt) * 0.1 }) { continue }
            let list = far[name]!.stableSorted { $0.date < $1.date }
            let last = list[list.count - 1]
            let age = last.date.days(until: today)
            let amounts = list.map(\.amountCents)
            let yearly = list.count == 1 && age >= 300 && age <= 365 && JS.test(yearlyWords, "\(last.description) \(last.category ?? "")")
            let quarterly = list.count >= 3 && age <= 100 && Double(amounts.max()!) <= Double(amounts.min()!) * 1.2
                && zip(list, list.dropFirst()).allSatisfy { let g = $0.date.days(until: $1.date); return g >= 80 && g <= 100 }
            let span = list[0].date.days(until: last.date)
            let half = list.count == 2 && age <= 195 && Double(amounts.max()!) <= Double(amounts.min()!) * 1.2 && span >= 170 && span <= 195
            if !yearly && !quarterly && !half { continue }
            let next = yearly ? last.date.adding(months: 12) : half ? last.date.adding(months: 6) : last.date.adding(days: 91)
            let when = next < today ? today : next
            let amt = Double(last.amountCents)
            out.append(Noticed(id: "far-\(name)-\(when.iso)", kind: "renewal", icon: last.category ?? "Subscriptions", tone: "info",
                title: yearly ? "\(last.description) may renew soon" : half ? "\(last.description) comes twice a year" : "\(last.description) comes every 3 months",
                stat: usd(amt),
                detail: yearly
                    ? "You paid \(usd(amt)) about a year ago (\(last.date.short)) and nothing since. If it's yearly, it comes again around \(when.short)."
                    : "\(list.count) charges about \(half ? 6 : 3) months apart, around \(usd(amt)) each. The next is likely around \(when.short).",
                impactCents: Double(r(amt / 3)), txnIds: list.map(\.id), actions: [],
                quick: [Quick(kind: "plan", label: "Plan for it · \(when.short)",
                              plan: Plan(title: "\(last.description) (expected)", date: when, cents: r(amt / 100) * 100, category: last.category), primary: true),
                        Quick(kind: "snooze", label: "Not repeating", days: 3650)]))
        }

        // Yearly memory you can see: a category that ran well above its usual month this time last year
        // (December gifts). Said as a card, with a plan to tap, instead of quietly raising the forecast.
        let target = today.dayOfMonth <= 20 ? today.startOfMonth : today.startOfMonth.adding(months: 1).startOfMonth
        let lastYear = target.adding(months: -12).startOfMonth
        let since = (0..<10).map { lastYear.adding(months: $0 + 1).startOfMonth }.filter { $0.endOfMonth < today }
        if since.count >= 8 {
            let ms = [lastYear] + since
            var keys: [String] = []
            var totals: [String: [Double]] = [:]
            for t in input.transactions {
                let c = cat(t)
                if t.status != .posted || t.direction != .outflow || !(t.oneOff ?? "").isEmpty || Patterns.notSpendingTxn(t)
                    || (t.category ?? "").trimmingCharacters(in: .whitespaces).isEmpty || fixed.contains(c) { continue }
                guard let k = ms.firstIndex(where: { t.date >= $0 && t.date <= $0.endOfMonth }) else { continue }
                if totals[c] == nil { keys.append(c); totals[c] = [Double](repeating: 0, count: ms.count) }
                totals[c]![k] += Double(t.amountCents)
            }
            let name = monthNames[target.month - 1]
            var found: [(c: String, was: Double, usual: Double)] = []
            for c in keys {
                let arr = totals[c]!
                let usual = JS.median(Array(arr.dropFirst()))
                let floor = max(usual * 1.75, usual + 10_000)
                // (Not a category a renewal card above already speaks for.)
                let told = out.contains { $0.kind == "renewal" && $0.icon == c }
                if arr[0] >= floor && !told { found.append((c: c, was: arr[0], usual: usual)) }
            }
            let high = found.stableSorted { a, b in (a.was - a.usual) > (b.was - b.usual) }.prefix(2)
            for x in high {
                let usualText: String = x.usual < 1_000 ? "almost nothing" : "about \(usd(x.usual))"
                let extraText: String = usd(Double(r((x.was - x.usual) / 1_000) * 1_000))
                let extra = r((x.was - x.usual) / 1_000) * 1_000
                let tenth = target.adding(days: 9)
                let when = tenth < today ? today : tenth
                out.append(Noticed(id: "season-\(x.c)-\(target.iso)", kind: "season", icon: x.c, tone: "info",
                    title: "Last \(name) ran high on \(x.c)",
                    stat: usd(x.was),
                    detail: "You spent \(usd(x.was)) on \(x.c) last \(name), against \(usualText) in a usual month. If it's coming again, planning \(extraText) for it keeps the month on track.",
                    impactCents: Double(r((x.was - x.usual) / 3)), actions: [],
                    quick: [Quick(kind: "plan", label: "Plan \(extraText) for it",
                                  plan: Plan(title: "\(x.c) (\(name))", date: when, cents: extra, category: x.c), primary: true),
                            Quick(kind: "snooze", label: "Not this year", days: 330)]))
            }
        }

        // Snoozed ones stay away until their time is up; kinds you've said aren't useful rank lower.
        let weight = ["warn": 1.0, "info": 0.6, "good": 0.55]
        var storied = Set<String>()
        let ranked = out
            .filter { n in !(snoozed[n.id].map { !$0.isEmpty && $0 >= today.iso } ?? false) }
            .map { n in (n, n.impactCents * (weight[n.tone] ?? 1) * pow(1.4, Double(max(-3, min(3, ratings[n.kind] ?? 0))))) }
            .stableSorted { $0.1 > $1.1 }
        var result: [Noticed] = []
        for (n, _) in ranked {
            if let c = n.category, n.kind != "unusual", n.kind != "double" {
                if storied.contains(c) { continue }
                storied.insert(c)
            }
            result.append(n)
            if result.count == limit { break }
        }
        return result
    }

    /// Snoozes and ratings, as kept on the phone (the web keeps them as corrections).
    public struct Memory: Codable, Sendable, Hashable {
        public var snoozed: [String: String] = [:]
        public var ratings: [String: Int] = [:]
        public init() {}
    }
}

extension Noticed.Bar {
    /// The same bar in the shape the app's history chart draws.
    public var historyBar: History.Bar {
        History.Bar(key: key, label: label, title: title, cents: cents, kind: kind == "now" ? .now : .past, doneCents: doneCents, occurrence: nil)
    }
}

extension Noticed.Memory {
    /// Hide one until `days` from today (the web's snoozeInsight).
    public mutating func snooze(_ id: String, days: Int, today: Day) {
        snoozed[id] = today.adding(days: days).iso
    }

    /// "Useful?" yes or no: kinds you find useful rank higher next time.
    public mutating func rate(_ kind: String, useful: Bool) {
        ratings[kind, default: 0] += useful ? 1 : -1
    }
}

// Port of src/lib/view/changes.ts: a paycheck smaller or larger than the one you set up, one that hasn't
// shown up, and a new charge that's started repeating every month. The app asks; nothing changes on its own.
public struct MoneyChange: Codable, Sendable, Hashable {
    public var id: String
    /// "pay" or "newcharge".
    public var kind: String
    public var tone: String
    public var title: String
    public var stat: String
    public var detail: String
    public var impactCents: Cents
    public var merchant: String?
    public var category: String?
    public var txnIds: [String]

    static func usd(_ c: Cents) -> String { JS.usd(Double(abs(c))) }

    public static func of(_ input: EngineInput, today: Day) -> [MoneyChange] {
        var out: [MoneyChange] = []
        let posted = input.transactions.filter { $0.status == .posted && $0.pending != true }

        // Paychecks: the last one each repeating income expected (at least 4 days ago, so it's had time to land).
        for rule in input.rules {
            if !rule.isActive || rule.kind != .income || !(rule.toAccountId ?? "").isEmpty || rule.amountCents < 10_000 { continue }
            guard let due = Scheduler.rawOccurrences(rule.schedule, from: today.adding(days: -40), to: today.adding(days: -4)).last else { continue }
            let handled = input.overrides.contains { $0.ruleId == rule.id && $0.originalDate == due && ($0.action == .skip || $0.action == .modify) }
            if handled { continue }
            func near(_ t: OneTimeTransaction) -> Bool {
                let g = due.days(until: t.date)
                return t.accountId == rule.accountId && t.direction == .inflow && g >= -6 && g <= 4
            }
            let named = posted.filter { near($0) && Budget.looksLike(rule, $0) }.stableSorted { abs(due.days(until: $0.date)) < abs(due.days(until: $1.date)) }.first
            let hit = named ?? posted.filter { t in
                near(t) && !Patterns.notSpendingTxn(t) && ((t.category ?? "").isEmpty || Budget.incomeCategories.contains(t.category!))
                    && Double(t.amountCents) >= Double(rule.amountCents) * 0.5 && Double(t.amountCents) <= Double(rule.amountCents) * 1.5
            }.stableSorted { $0.amountCents > $1.amountCents }.first
            if let hit {
                let diff = hit.amountCents - rule.amountCents
                if Double(abs(diff)) < max(5_000, Double(rule.amountCents) * 0.1) { continue }
                let less = diff < 0
                out.append(MoneyChange(id: "pay-\(rule.id)-\(due.iso)", kind: "pay", tone: less ? "warn" : "good",
                    title: less ? "\(rule.name) came in \(usd(diff)) less" : "\(rule.name) came in \(usd(diff)) more",
                    stat: "\(less ? "−" : "+")\(usd(diff))",
                    detail: "\(usd(hit.amountCents)) on \(hit.date.short), where you usually get \(usd(rule.amountCents)). Your forecast still counts on \(usd(rule.amountCents)) each time: update it if this is the new normal.",
                    impactCents: abs(diff), txnIds: [hit.id]))
                continue
            }
            // Missing: only when earlier ones did show up, and the bank has shown newer activity on that account.
            let seenBefore = posted.contains { Budget.looksLike(rule, $0) && $0.date < due.adding(days: -6) && $0.date >= due.adding(days: -100) }
            let fresh = posted.contains { $0.accountId == rule.accountId && $0.date > due.adding(days: 3) }
            if !seenBefore || !fresh { continue }
            out.append(MoneyChange(id: "pay-\(rule.id)-\(due.iso)", kind: "pay", tone: "warn",
                title: "\(rule.name) hasn't shown up", stat: usd(rule.amountCents),
                detail: "It was due \(due.short), about \(usd(rule.amountCents)). If it moved or stopped, update it so your forecast stays right.",
                impactCents: rule.amountCents, txnIds: []))
        }

        // A new monthly charge: started in the last 75 days, the same amount about a month apart, and not set up yet.
        let known = input.rules.filter { $0.isActive && $0.kind != .income }.map { Budget.cleanName($0.name) }.filter { !$0.isEmpty }
        var firstSeen: [String: Day] = [:]
        var recent = Ordered<[OneTimeTransaction]>()
        for t in posted {
            if t.direction != .outflow || Patterns.notSpendingTxn(t) { continue }
            let key = Budget.cleanName(t.description)
            if key.isEmpty { continue }
            if firstSeen[key].map({ t.date < $0 }) ?? true { firstSeen[key] = t.date }
            if t.date >= today.adding(days: -100) && t.date <= today { recent[key] = (recent[key] ?? []) + [t] }
        }
        for (key, list) in recent.pairs {
            if firstSeen[key]! < today.adding(days: -75) || known.contains(where: { $0.contains(key) || key.contains($0) }) { continue }
            let xs = list.stableSorted { $0.date < $1.date }
            if xs.count < 2 || xs.count > 3 { continue }
            let gapsOk = (1..<xs.count).allSatisfy { i in
                let g = xs[i - 1].date.days(until: xs[i].date)
                return g >= 26 && g <= 35
            }
            let lo = xs.map(\.amountCents).min()!, hi = xs.map(\.amountCents).max()!
            if !gapsOk || Double(hi) > Double(lo) * 1.1 || lo < 300 { continue }
            let last = xs.last!
            let c = (last.category ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            out.append(MoneyChange(id: "newcharge-\(key)", kind: "newcharge", tone: "info",
                title: "New monthly charge: \(last.description)", stat: "\(usd(last.amountCents))/mo",
                detail: "It started \(xs[0].date.short) and has charged \(usd(last.amountCents)) \(xs.count == 2 ? "twice" : "3 times"), about a month apart. Add it as a bill so your forecast expects it, or cancel it if you didn't mean to keep it.",
                impactCents: last.amountCents, merchant: last.description, category: c.isEmpty ? "Uncategorized" : c, txnIds: xs.map(\.id)))
        }
        return out
    }
}

// Port of noticed.ts noticedFrame / digest: each card says which window its number is about.
extension Noticed {
    /// Words that mark a charge as the kind that comes once a year.
    static let yearlyWords = "\\b(annual|yearly|renew(al)?|membership|insurance|registration|licen[cs]e|domain|tuition|dues)\\b"
    /// Outings and shopping are never a bill, however evenly they fall.
    static let notBills: Set<String> = ["Dining", "Coffee", "Groceries", "Shopping", "Entertainment", "Travel", "Transport", "Personal care", "Gifts"]

    static let frames: [String: String] = [
        "hot": "Last few months", "creep": "Last few months", "pace": "This month", "often": "This month", "basket": "This month",
        "mix": "This month", "small": "This month", "regular": "New pattern", "win": "Last month", "unusual": "This month",
        "spike": "This month", "double": "Check this", "net": "In vs out", "price": "Price change", "payday": "Around payday",
        "lumpy": "Coming up", "renewal": "Coming up", "season": "This time last year", "subs": "Subscriptions", "weekday": "Your week", "pay": "Your pay", "newcharge": "New charge",
    ]

    /// The card's eyebrow: its time frame, and the category when there is one ("This month · Dining").
    public var frame: String {
        let when = Self.frames[kind] ?? ""
        if let c = category, !when.lowercased().contains(c.lowercased()) { return "\(when) · \(c)" }
        return when
    }

    /// The weekly digest: the top few insights as cards (the full list stays below).
    public static func digest(_ items: [Noticed], max: Int = 6) -> [Noticed] { Array(items.prefix(max)) }
}
