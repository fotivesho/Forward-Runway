import Foundation

// Ports of what a plan will cost: src/lib/calendar/estimate.ts (normalizeTitle, similarity,
// estimateEventCost), src/lib/calendar/duplicates.ts (findDuplicates), src/lib/view/estimate.ts
// (readTitle, estimatePlan, planCategory), src/lib/view/explore.ts (exploreData's spending),
// src/lib/view/actuals.ts (planResults, accuracy, biasByCategory) and src/lib/view/dashboard.ts
// (categoryAverages, eventCorrections, buildEventViews).

// MARK: - Stored plans and corrections

/// A plan on your calendar (the website's CalendarEvent).
public struct CalendarEvent: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public var sourceId: String?
    public var date: Day
    public var title: String
    public var location: String?
    public var cancelled: Bool
    public var estimateCents: Cents?
    /// "your_correction", "user", "typical", … or nil.
    public var estimateSource: String?
    public var estimateConfirmed: Bool
    public var category: String?
    public var capCents: Cents?
    public var decision: Recommendation?
    public var essential: Bool
    public var paymentAccountId: String?
    public var duplicateOf: String?
    public var duplicateConfirmed: Bool
    public var notDuplicateOf: [String]
    public var userCorrected: Bool

    public init(id: String, sourceId: String? = nil, date: Day, title: String, location: String? = nil, cancelled: Bool = false,
                estimateCents: Cents? = nil, estimateSource: String? = nil, estimateConfirmed: Bool = false, category: String? = nil,
                capCents: Cents? = nil, decision: Recommendation? = nil, essential: Bool = false, paymentAccountId: String? = nil,
                duplicateOf: String? = nil, duplicateConfirmed: Bool = false, notDuplicateOf: [String] = [], userCorrected: Bool = false) {
        self.id = id
        self.sourceId = sourceId
        self.date = date
        self.title = title
        self.location = location
        self.cancelled = cancelled
        self.estimateCents = estimateCents
        self.estimateSource = estimateSource
        self.estimateConfirmed = estimateConfirmed
        self.category = category
        self.capCents = capCents
        self.decision = decision
        self.essential = essential
        self.paymentAccountId = paymentAccountId
        self.duplicateOf = duplicateOf
        self.duplicateConfirmed = duplicateConfirmed
        self.notDuplicateOf = notDuplicateOf
        self.userCorrected = userCorrected
    }

    enum CodingKeys: String, CodingKey {
        case id, sourceId, date, title, location, cancelled, estimateCents, estimateSource, estimateConfirmed, category, capCents
        case decision, essential, paymentAccountId, duplicateOf, duplicateConfirmed, notDuplicateOf, userCorrected
    }

    public init(from d: Decoder) throws {
        let c = try d.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        sourceId = try c.decodeIfPresent(String.self, forKey: .sourceId)
        date = try c.decode(Day.self, forKey: .date)
        title = try c.decode(String.self, forKey: .title)
        location = try c.decodeIfPresent(String.self, forKey: .location)
        cancelled = try c.decodeIfPresent(Bool.self, forKey: .cancelled) ?? false
        estimateCents = try c.decodeIfPresent(Cents.self, forKey: .estimateCents)
        estimateSource = try c.decodeIfPresent(String.self, forKey: .estimateSource)
        estimateConfirmed = try c.decodeIfPresent(Bool.self, forKey: .estimateConfirmed) ?? false
        category = try c.decodeIfPresent(String.self, forKey: .category)
        capCents = try c.decodeIfPresent(Cents.self, forKey: .capCents)
        decision = try c.decodeIfPresent(Recommendation.self, forKey: .decision)
        essential = try c.decodeIfPresent(Bool.self, forKey: .essential) ?? false
        paymentAccountId = try c.decodeIfPresent(String.self, forKey: .paymentAccountId)
        duplicateOf = try c.decodeIfPresent(String.self, forKey: .duplicateOf)
        duplicateConfirmed = try c.decodeIfPresent(Bool.self, forKey: .duplicateConfirmed) ?? false
        notDuplicateOf = try c.decodeIfPresent([String].self, forKey: .notDuplicateOf) ?? []
        userCorrected = try c.decodeIfPresent(Bool.self, forKey: .userCorrected) ?? false
    }
}

/// Something you told the app (the website's CorrectionRow): an estimate for a kind of plan, a
/// preference like a plan's category, or how a finished plan went.
public struct CorrectionRow: Codable, Sendable, Hashable, Identifiable {
    public struct Value: Codable, Sendable, Hashable {
        public var estimateCents: Cents?
        public var capCents: Cents?
        public var notSpending: Bool?
        public var category: String?
        public var ai: Bool?
        public var basis: String?
        /// plan_check: you confirmed the match (true) or said it wasn't it (false).
        public var ok: Bool?
        public var txnId: String?
        /// plan_check: every charge you said wasn't it, so it keeps looking (the real one may not have posted yet).
        public var not: [String]?

        public init(estimateCents: Cents? = nil, capCents: Cents? = nil, notSpending: Bool? = nil, category: String? = nil,
                    ai: Bool? = nil, basis: String? = nil, ok: Bool? = nil, txnId: String? = nil, not: [String]? = nil) {
            self.not = not
            self.estimateCents = estimateCents
            self.capCents = capCents
            self.notSpending = notSpending
            self.category = category
            self.ai = ai
            self.basis = basis
            self.ok = ok
            self.txnId = txnId
        }
    }

    /// "event_estimate", "category_rename" or "preference".
    public var id: String
    public var kind: String
    public var matchKey: String
    public var value: Value

    public init(id: String, kind: String, matchKey: String, value: Value) {
        self.id = id
        self.kind = kind
        self.matchKey = matchKey
        self.value = value
    }
}

public struct CalendarSourceName: Codable, Sendable, Hashable {
    public var id: String
    public var name: String
    public init(id: String, name: String) {
        self.id = id
        self.name = name
    }
}

// MARK: - JS-style regular expressions

enum RX {
    nonisolated(unsafe) private static var cache: [String: NSRegularExpression] = [:]
    private static let lock = NSLock()

    static func re(_ p: String) -> NSRegularExpression {
        lock.lock()
        defer { lock.unlock() }
        if let r = cache[p] { return r }
        let r = try! NSRegularExpression(pattern: p)
        cache[p] = r
        return r
    }

    static func test(_ p: String, _ s: String) -> Bool {
        re(p).firstMatch(in: s, range: NSRange(s.startIndex..., in: s)) != nil
    }

    /// The first match's groups ([0] is the whole match); nil when it doesn't match.
    static func match(_ p: String, _ s: String) -> [String?]? {
        guard let m = re(p).firstMatch(in: s, range: NSRange(s.startIndex..., in: s)) else { return nil }
        return (0..<m.numberOfRanges).map { i in Range(m.range(at: i), in: s).map { String(s[$0]) } }
    }

    static func replace(_ p: String, _ s: String, _ with: String) -> String {
        re(p).stringByReplacingMatches(in: s, range: NSRange(s.startIndex..., in: s), withTemplate: NSRegularExpression.escapedTemplate(for: with))
    }

    /// JS split by a regex.
    static func split(_ p: String, _ s: String) -> [String] {
        var out: [String] = []
        var last = s.startIndex
        for m in re(p).matches(in: s, range: NSRange(s.startIndex..., in: s)) {
            guard let r = Range(m.range, in: s) else { continue }
            out.append(String(s[last..<r.lowerBound]))
            last = r.upperBound
        }
        out.append(String(s[last...]))
        return out
    }
}

// MARK: - The simple estimate (calendar/estimate.ts)

public enum EstimateSource: String, Codable, Sendable {
    case yourCorrection = "your_correction", similarCorrection = "similar_correction", yourHistory = "your_history"
    case typical, smartGuess = "smart_guess", notSpending = "not_spending", unknown
}

public struct CostEstimate: Codable, Sendable, Hashable {
    public var cents: Cents
    public var source: EstimateSource
    public var category: String?
    /// Where the number came from, in plain words.
    public var basis: String
    /// No basis: ask, don't invent.
    public var needsInput: Bool
    /// From your own past visits to this exact place.
    public var fromPlace: Bool?
}

public struct Correction: Codable, Sendable, Hashable {
    public var matchKey: String
    public var estimateCents: Cents?
    public var capCents: Cents?
    public var notSpending: Bool?
    public var category: String?
    public var ai: Bool?
    public var basis: String?

    public init(matchKey: String, estimateCents: Cents? = nil, capCents: Cents? = nil, notSpending: Bool? = nil, category: String? = nil, ai: Bool? = nil, basis: String? = nil) {
        self.matchKey = matchKey
        self.estimateCents = estimateCents
        self.capCents = capCents
        self.notSpending = notSpending
        self.category = category
        self.ai = ai
        self.basis = basis
    }
}

public enum EventCost {
    static let stop: Set<String> = ["the", "a", "an", "at", "on", "in", "with", "and", "of", "for", "to", "my", "our", "re", "fwd", "tbd", "tentative"]

    /// Lowercase, strip punctuation, digits and filler so "Dinner w/ Sam 7pm!" ≈ "dinner with sam".
    public static func normalizeTitle(_ title: String) -> String {
        var s = title.lowercased()
        s = RX.replace("\\bw/", s, "with ")
        s = s.replacingOccurrences(of: "&", with: " and ")
        s = RX.replace("\\d{1,2}(:\\d{2})?\\s*(am|pm)\\b", s, " ")
        s = RX.replace("[^a-z\\s]", s, " ")
        return RX.split("\\s+", s).filter { $0.count > 1 && !stop.contains($0) }.joined(separator: " ").trimmingCharacters(in: .whitespaces)
    }

    static func tokens(_ title: String) -> Set<String> {
        Set(normalizeTitle(title).split(separator: " ").map(String.init).filter { !$0.isEmpty })
    }

    public static func similarity(_ a: String, _ b: String) -> Double {
        let ta = tokens(a)
        let tb = tokens(b)
        if ta.isEmpty || tb.isEmpty { return 0 }
        let inter = ta.filter { tb.contains($0) }.count
        return Double(inter) / Double(ta.count + tb.count - inter)
    }

    /// Typical-cost table: deliberately conservative US defaults, always labelled as estimates.
    static let typical: [(re: String, category: String, cents: Cents)] = [
        ("\\b(standup|stand up|sync|meeting|call|interview|review|deadline|focus|1 1|one on one|webinar|ooo|out of office|reminder|work|office hours|zoom|teams)\\b", "Not spending", 0),
        ("\\b(bachelor|bachelorette)\\b", "Celebrations", 30_000),
        ("\\bwedding\\b", "Celebrations", 20_000),
        ("\\b(flight|vacation|trip|hotel|airbnb|getaway)\\b", "Travel", 35_000),
        ("\\b(concert|tickets|festival|game|match|show|theater|theatre|comedy)\\b", "Entertainment", 8_000),
        ("\\b(shower)\\b", "Gifts", 6_000),
        ("\\b(birthday|bday|party|anniversary)\\b", "Gifts", 5_000),
        ("\\b(dinner|restaurant|date night|tasting)\\b", "Dining", 6_000),
        ("\\b(brunch)\\b", "Dining", 4_000),
        ("\\b(drinks|bar|happy hour|pub|wine)\\b", "Dining", 4_000),
        ("\\b(lunch)\\b", "Dining", 2_000),
        ("\\b(coffee|cafe)\\b", "Dining", 800),
        ("\\b(movie|movies|cinema)\\b", "Entertainment", 2_500),
        ("\\b(haircut|barber|salon)\\b", "Personal care", 4_500),
        ("\\b(nails|manicure|spa|massage|facial)\\b", "Personal care", 7_000),
        ("\\b(dentist|doctor|dr|appointment|checkup|clinic|therapy)\\b", "Health", 4_000),
        ("\\b(gym|yoga|pilates|class|spin)\\b", "Fitness", 2_500),
        ("\\b(groceries|grocery|costco|target|walmart|shopping|mall)\\b", "Shopping", 8_000),
        ("\\b(oil change|car wash|tires|mechanic|car service)\\b", "Car", 8_000),
        ("\\b(vet|grooming)\\b", "Pets", 9_000),
    ]

    public static let homeCookedBasis = "Cooking at home: your groceries already count it"
    static let cook = "\\b(cook|cooking|cooked|home ?cooked|homemade|home made|meal ?prep|leftovers|make dinner|making dinner|dinner at home|lunch at home|eat in|eating in|recipe)\\b"
    static let meal = "\\b(dinner|lunch|breakfast|brunch|supper|meal)\\b"
    static let food = "\\b(chicken|broccoli|rice|pasta|salmon|steak|beef|pork|tofu|eggs?|potato(es)?|veggies|vegetables|salad|beans|quinoa|shrimp|soup|noodles|tacos|curry|stir ?fry|chili|lentils|spinach|fish|turkey|burgers?)\\b"

    /// estimate.ts homeCooked: says so ("cook dinner", "homemade pizza", "meal prep"), or a meal named by
    /// what's in it ("Dinner for two: chicken, broccoli & rice") with no place to go ("at Carbone", "@ Nobu").
    public static func homeCooked(_ title: String) -> Bool {
        let t = title.lowercased()
        if RX.test("\\b(restaurant|takeout|take out|delivery|order in|doordash|uber ?eats|grubhub|seamless)\\b", t) { return false }
        if RX.test(cook, t) { return true }
        if RX.test("(\\bat\\s+[a-z]|@)", t) && !RX.test("\\bat home\\b", t) { return false }
        let foods = Set(RX.re(food).matches(in: t, range: NSRange(t.startIndex..., in: t)).compactMap { Range($0.range, in: t).map { String(t[$0]) } })
        return foods.count >= 2 || (foods.count >= 1 && RX.test(meal, t) && RX.test("[:,]", t))
    }

    /// Your own correction for this title, one for a very similar title, your average for the matching
    /// kind of plan, then a typical amount. Unknown plans get $0 and ask.
    public static func estimate(_ title: String, corrections: [Correction], averages: [String: Cents] = [:]) -> CostEstimate {
        let key = normalizeTitle(title)
        let exact = corrections.first(where: { $0.matchKey == key })
        if let exact, exact.ai != true { return fromCorrection(exact, .yourCorrection, "Your earlier correction for this event") }
        // Cooking at home costs nothing extra: your usual groceries already count it (a smart guess doesn't override that).
        if homeCooked(title) { return CostEstimate(cents: 0, source: .notSpending, category: nil, basis: homeCookedBasis, needsInput: false) }
        if let exact { return fromCorrection(exact, .yourCorrection, "Your earlier correction for this event") }
        var best: (c: Correction, s: Double)?
        for c in corrections {
            let s = similarity(c.matchKey, key)
            if s >= 0.6 && (best == nil || s > best!.s) { best = (c, s) }
        }
        if let best { return fromCorrection(best.c, .similarCorrection, "Based on your correction for \"\(best.c.matchKey)\"") }
        if let rule = typical.first(where: { RX.test($0.re, key) }) {
            if rule.cents == 0 {
                return CostEstimate(cents: 0, source: .notSpending, category: nil, basis: "Looks like a work or non-spending event", needsInput: false)
            }
            if let avg = averages[rule.category], avg > 0 {
                return CostEstimate(cents: avg, source: .yourHistory, category: rule.category, basis: "Your typical \(rule.category.lowercased()) spend", needsInput: false)
            }
            return CostEstimate(cents: rule.cents, source: .typical, category: rule.category, basis: "Typical \(rule.category.lowercased()) cost (estimate)", needsInput: false)
        }
        return CostEstimate(cents: 0, source: .unknown, category: nil, basis: "No basis for an estimate yet", needsInput: true)
    }

    static func fromCorrection(_ c: Correction, _ source: EstimateSource, _ basis: String) -> CostEstimate {
        // Smart help's guess: labelled as a guess, and the first thing you change replaces it.
        if c.ai == true {
            if c.notSpending == true { return CostEstimate(cents: 0, source: .notSpending, category: nil, basis: "Smart guess: usually costs nothing", needsInput: false) }
            return CostEstimate(cents: c.estimateCents ?? 0, source: .smartGuess, category: c.category,
                                basis: c.basis.map { "\($0) (smart guess)" } ?? "Smart guess from the title (estimate)", needsInput: c.estimateCents == nil)
        }
        if c.notSpending == true { return CostEstimate(cents: 0, source: .notSpending, category: nil, basis: "You marked this as not a spending event", needsInput: false) }
        return CostEstimate(cents: c.estimateCents ?? 0, source: source, category: c.category, basis: basis, needsInput: c.estimateCents == nil)
    }
}

// MARK: - Duplicates (calendar/duplicates.ts)

public struct DuplicateMatch: Codable, Sendable, Hashable {
    public var id: String
    public var duplicateOf: String
    public var reason: String
}

public enum Duplicates {
    public struct Candidate: Codable, Sendable, Hashable {
        public var id: String
        public var title: String
        public var date: Day
        public var sourceId: String?
        public var userCorrected: Bool?
    }

    /// The same plan entered twice: same day with a similar title, or a day apart on different calendars
    /// with the same title (time-zone drift). Pairs you said are different never match.
    public static func find(_ events: [Candidate], notDuplicates: [(String, String)] = []) -> [DuplicateMatch] {
        let blocked = Set(notDuplicates.map { pairKey($0.0, $0.1) })
        let sorted = events.sorted { a, b in
            let ua = a.userCorrected == true, ub = b.userCorrected == true
            if ua != ub { return ua }
            if a.date != b.date { return a.date < b.date }
            return a.id < b.id
        }
        var keepers: [Candidate] = []
        var matches: [DuplicateMatch] = []
        for e in sorted {
            let keyE = EventCost.normalizeTitle(e.title)
            var found: (keeper: Candidate, reason: String)?
            for k in keepers {
                if blocked.contains(pairKey(e.id, k.id)) { continue }
                let gap = abs(k.date.days(until: e.date))
                let keyK = EventCost.normalizeTitle(k.title)
                let sameTitle = !keyE.isEmpty && keyE == keyK
                let contains = keyE.count >= 4 && keyK.count >= 4 && (keyE.contains(keyK) || keyK.contains(keyE))
                let sim = EventCost.similarity(e.title, k.title)
                if gap == 0 && (sameTitle || contains || sim >= 0.6) {
                    found = (k, sameTitle ? "Same title on the same day" : "Similar title on the same day")
                    break
                }
                if gap == 1 && sameTitle && e.sourceId != k.sourceId {
                    found = (k, "Same title one day apart on different calendars (likely a time-zone difference)")
                    break
                }
            }
            if let found { matches.append(DuplicateMatch(id: e.id, duplicateOf: found.keeper.id, reason: found.reason)) } else { keepers.append(e) }
        }
        return matches
    }

    static func pairKey(_ a: String, _ b: String) -> String { a < b ? "\(a)|\(b)" : "\(b)|\(a)" }
}

// MARK: - The smart estimate (view/estimate.ts)

public enum Meal: String, Codable, Sendable {
    case dinner, lunch, brunch, drinks, dessert, coffee
}

public struct PlanFacts: Codable, Sendable, Hashable {
    public var category: String
    public var people: Int
    public var place: String?
    public var nights: Int?
    public var meal: Meal?
    /// The title said what kind of plan it is (or we know the place). False: we'd only be guessing.
    public var known: Bool?

    public init(category: String, people: Int, place: String? = nil, nights: Int? = nil, meal: Meal? = nil, known: Bool? = nil) {
        self.category = category
        self.people = people
        self.place = place
        self.nights = nights
        self.meal = meal
        self.known = known
    }
}

public enum Confidence: String, Codable, Sendable {
    case high, medium, starter

    public var label: String {
        switch self {
        case .high: return "Based on your own spending"
        case .medium: return "Based on a few past purchases"
        case .starter: return "Starting from typical amounts"
        }
    }
}

public struct PlanEstimate: Codable, Sendable, Hashable {
    public struct Option: Codable, Sendable, Hashable {
        public var label: String
        public var cents: Cents
    }

    public var cents: Cents
    public var low: Cents
    public var high: Cents
    public var perPersonCents: Cents
    public var people: Int
    public var confidence: Confidence
    /// One short line each, for "How we estimated".
    public var reasons: [String]
    /// How many past purchases it's based on (0 = typical amounts).
    public var basedOn: Int
    public var fromPlace: Bool?
    /// Based on what your past plans with this person or place really cost.
    public var fromPlans: Bool?
    /// Usual, nicer, treat (already for this many people).
    public var options: [Option]
}

/// One past purchase (explore.ts Txn).
public struct SpendTxn: Codable, Sendable, Hashable {
    public var d: Day
    public var c: Cents
    public var cat: String
    public var desc: String
}

public enum SmartEstimate {
    static let meals: [Meal: (per: Int, band: (Int, Int))] = [
        .dinner: (45, (25, 250)), .drinks: (30, (12, 150)), .brunch: (30, (15, 120)),
        .lunch: (18, (8, 45)), .dessert: (14, (6, 50)), .coffee: (6, (3, 20)),
    ]
    /// Typical per-person amounts (dollars) when there's no history: small / usual / treat.
    static let typical: [String: (Int, Int, Int)] = [
        "Dining": (25, 40, 75), "Entertainment": (35, 80, 150), "Celebrations": (40, 80, 160), "Travel": (180, 300, 550),
        "Gifts": (30, 55, 120), "Shopping": (40, 80, 180), "Personal care": (30, 55, 110), "Home": (40, 120, 300),
        "Health": (30, 75, 180), "Car": (80, 250, 600), "Coffee": (5, 7, 12), "Other": (25, 60, 150),
    ]
    /// One purchase, whatever the number of people.
    static let shared: Set<String> = ["Home", "Car", "Health", "Shopping", "Personal care"]
    /// Tax and tip on top of the menu price (history already includes them).
    static let taxTip: [String: Double] = ["Dining": 0.28]

    static func round5(_ c: Double) -> Cents { max(500, ForecastEngine.jsRound(c / 500) * 500) }

    /// Per person or one purchase: false for kinds of plan that are one purchase whatever the number of people.
    public static func scalesWithPeople(_ category: String) -> Bool { !shared.contains(category) }

    /// A typical amount that one odd charge can't drag around (estimate.ts typicalAmount).
    public struct Typical: Codable, Sendable, Hashable {
        public var cents: Cents
        public var n: Int
        public var trimmedHigh: Int
        public var trimmedLow: Int
    }

    /// The p-quantile of sorted amounts, read between neighbours.
    static func quantile(_ sorted: [Double], _ p: Double) -> Double {
        let h = Double(sorted.count - 1) * p
        let lo = Int(h.rounded(.down))
        let hi = min(sorted.count - 1, lo + 1)
        return sorted[lo] + (sorted[hi] - sorted[lo]) * (h - Double(lo))
    }

    /// 1–2 amounts: their average. 3–4: the median. 5+: the average once anything far outside the usual
    /// range (the middle half, widened 1.5× its width each way, that width at least a quarter of the
    /// median) is pulled back to its edge.
    public static func typicalAmount(_ xs: [Cents]) -> Typical {
        let s = xs.sorted().map(Double.init)
        let n = s.count
        if n == 0 { return Typical(cents: 0, n: 0, trimmedHigh: 0, trimmedLow: 0) }
        if n <= 2 { return Typical(cents: ForecastEngine.jsRound(s.reduce(0, +) / Double(n)), n: n, trimmedHigh: 0, trimmedLow: 0) }
        if n <= 4 { return Typical(cents: ForecastEngine.jsRound(quantile(s, 0.5)), n: n, trimmedHigh: 0, trimmedLow: 0) }
        let q1 = quantile(s, 0.25)
        let q3 = quantile(s, 0.75)
        let spread = max(q3 - q1, quantile(s, 0.5) * 0.25)
        let lo = q1 - 1.5 * spread
        let hi = q3 + 1.5 * spread
        var sum = 0.0
        var high = 0
        var low = 0
        for c in s {
            if c > hi { high += 1 }
            if c < lo { low += 1 }
            sum += min(hi, max(lo, c))
        }
        return Typical(cents: ForecastEngine.jsRound(sum / Double(n)), n: n, trimmedHigh: high, trimmedLow: low)
    }

    /// Above this, an amount is far outside the usual range (typicalAmount's upper edge); nil under 5 amounts.
    public static func highFence(_ xs: [Cents]) -> Double? {
        if xs.count < 5 { return nil }
        let s = xs.sorted().map(Double.init)
        let q1 = quantile(s, 0.25)
        let q3 = quantile(s, 0.75)
        return q3 + 1.5 * max(q3 - q1, quantile(s, 0.5) * 0.25)
    }

    /// "Evened out one unusually big amount so it doesn't skew this", or nil when nothing was.
    public static func trimNote(high: Int, low: Int) -> String? {
        let k = high + low
        if k == 0 { return nil }
        let what = high != 0 && low != 0 ? "unusual" : high != 0 ? "unusually big" : "unusually small"
        return k == 1 ? "Evened out one \(what) amount so it doesn't skew this" : "Evened out \(k) \(what) amounts so they don't skew this"
    }

    /// A word that only says what kind of plan it is ("dinner", "concert"), not who or where.
    public static func isKindWord(_ w: String) -> Bool {
        let t = " \(w) "
        return mealWords.contains { RX.test($0.0, t) } || kindWords.contains { RX.test($0.0, t) }
    }

    static func pct(_ xs: [Cents], _ p: Double) -> Cents {
        let s = xs.sorted()
        if s.isEmpty { return 0 }
        return s[min(s.count - 1, max(0, ForecastEngine.jsRound(Double(s.count - 1) * p)))]
    }

    static func norm(_ s: String) -> String {
        RX.replace("\\s+", RX.replace("[^a-z0-9 ]", s.lowercased(), " "), " ").trimmingCharacters(in: .whitespaces)
    }

    static let mealWords: [(String, Meal)] = [
        ("\\b(coffee|cafe|espresso|latte)\\b", .coffee),
        ("\\b(dessert|ice cream|gelato|bakery|cake)\\b", .dessert),
        ("\\b(brunch|breakfast)\\b", .brunch),
        ("\\b(lunch)\\b", .lunch),
        ("\\b(drinks|bar|wine|vin|vino|cocktails?|happy hour|pub|tavern|brewery|beers?)\\b", .drinks),
        ("\\b(dinner|restaurant|tasting|omakase|steakhouse|steak|sushi|ramen|tapas|trattoria|italiano|italian|bistro|brasserie|grill|kitchen|osteria|pizzeria|pizza|bbq|tacos?|taqueria|mexican|thai|indian|french|korean|date night)\\b", .dinner),
    ]

    static let kindWords: [(String, String)] = [
        ("\\b(flight|flights|trip|weekend away|getaway|hotel|airbnb|vacation|travel)\\b", "Travel"),
        ("\\b(concert|show|tickets?|game|movie|theat(er|re)|festival|museum|comedy)\\b", "Entertainment"),
        ("\\b(birthday|wedding|shower|party|anniversary|graduation|bachelor(ette)?)\\b", "Celebrations"),
        ("\\b(gift|present)\\b", "Gifts"),
        ("\\b(haircut|nails|spa|massage|salon)\\b", "Personal care"),
        ("\\b(dentist|doctor|physio|therapy|pharmacy)\\b", "Health"),
        ("\\b(oil change|tires?|car|mechanic|service)\\b", "Car"),
    ]

    /// "for Maya", "for mom": for a person (not "for 4", "for the house", "for work").
    static let forSomeone = "\\bfor (?!the |a |an |my |our |me |us |work |home |fun |now |sure |real |free |sale |rent |\\d)[a-z]+ "
    static let occasion = "\\b(birthday|anniversary|date night|valentine)"

    /// "Dinner with Sam and Priya at Lucia's" → Dining, 3 people, at "lucia s".
    public static func readTitle(_ title: String, fallbackCategory: String? = nil) -> PlanFacts {
        let raw = title.lowercased()
        let t = " \(norm(RX.replace("\\bw\\s+(?=[a-z])", RX.replace("\\bw/\\s?", raw, "with "), "with "))) "
        // What the title says wins over a category guessed elsewhere ("Coffee with Bobby" is coffee).
        let meal = mealWords.first { RX.test($0.0, t) }?.1
        let fromWords: String? = meal.map { $0 == .coffee ? "Coffee" : "Dining" } ?? kindWords.first { RX.test($0.0, t) }?.1
        let fallback = (fallbackCategory?.isEmpty ?? true) ? nil : fallbackCategory
        let category = fromWords ?? fallback ?? "Other"
        var people = 1
        let forN = RX.match("\\b(?:for|party of|x)\\s?(\\d{1,2})\\b", t)
            ?? RX.match("[(,]\\s*(\\d{1,2})\\s*(?:ppl|people|guests)?\\s*\\)", raw)
            ?? RX.match("\\b(\\d{1,2})\\s*(?:ppl|people|guests)\\b", raw)
        let withPart = RX.match("\\bwith ([a-z ]+?)(?: at | on | in | for |$)", t)
        if let forN, let n = forN[1].flatMap({ Int($0) }) {
            people = min(20, max(1, n))
        } else if let w = withPart?[1] {
            let names = RX.split("\\band\\b|,", w).map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
            let group = RX.test("\\b(friends|family|team|everyone|crew|guys|girls)\\b", w)
            people = group ? 4 : 1 + max(1, names.count)
        } else if (category == "Dining" || category == "Coffee") && (RX.test(forSomeone, t) || RX.test(occasion, t)) {
            // "Birthday dinner for Maya", "Anniversary dinner": you and at least one more.
            people = 2
        }
        let place = RX.match("\\bat ([a-z0-9 ]{2,30}?)(?: on | with | for |$)", t)?[1].map { $0.trimmingCharacters(in: .whitespaces) }
        let n = RX.match("\\b(\\d)\\s?nights?\\b", t)?[1].flatMap { Int($0) } ?? 0
        let nights: Int? = n != 0 ? n : (RX.test("\\bweekend\\b", t) && category == "Travel" ? 2 : nil)
        return PlanFacts(category: category, people: people, place: place, nights: nights,
                         meal: category == "Dining" || category == "Coffee" ? meal : nil, known: fromWords != nil || fallback != nil)
    }

    /// One-off occasions: your everyday charges in the category say nothing about what one costs.
    static let eventKinds: Set<String> = ["Entertainment", "Celebrations", "Travel", "Gifts"]

    static func history(_ x: [SpendTxn]?, _ f: PlanFacts) -> (cat: [SpendTxn], place: [SpendTxn]) {
        guard let x else { return ([], []) }
        let band = f.meal.flatMap { meals[$0]?.band }
        let cat = x.filter { t in
            (t.cat == f.category || (f.meal == .coffee && t.cat == "Coffee")) && (band.map { t.c >= $0.0 * 100 && t.c <= $0.1 * 100 } ?? true)
        }
        // The place itself: every word of its name, as whole words, in charges of the same kind.
        let key = f.place.map { norm($0).split(separator: " ").map(String.init).filter { $0.count > 2 && $0 != "the" && $0 != "and" } } ?? []
        func sameKind(_ t: SpendTxn) -> Bool {
            t.cat == f.category || (f.meal == .coffee && t.cat == "Coffee") || t.cat.isEmpty || t.cat == "Uncategorized" || t.cat == "Other"
        }
        let place = key.isEmpty ? [] : x.filter { t in
            let words = Set(norm(t.desc).split(separator: " ").map(String.init))
            return sameKind(t) && key.allSatisfy { words.contains($0) }
        }
        return (cat, place)
    }

    /// What a plan will realistically cost, with a range and the reasons. `bias`: how your finished
    /// plans of this kind compared with their estimates (1.06 = they usually ran 6% over).
    public static func estimate(_ f: PlanFacts, _ x: [SpendTxn]?, bias: Double = 1, learned: LearnedCost? = nil) -> PlanEstimate {
        let people = max(1, f.people)
        let scales = !shared.contains(f.category)
        let (cat, place) = history(x, f)
        var reasons: [String] = []
        var per: Double
        var low: Double
        var high: Double
        var confidence: Confidence
        var basedOn = 0
        let typ: (Int, Int, Int) = f.meal.flatMap { m in meals[m].map { (ForecastEngine.jsRound(Double($0.per) * 0.6), $0.per, ForecastEngine.jsRound(Double($0.per) * 1.8)) } }
            ?? typical[f.category] ?? typical["Other"]!
        var trim: String?
        // A past charge at the place was the whole bill: it is not multiplied by the people again.
        var whole = false
        let learnedOne = learned.flatMap { $0.count >= 2 ? $0 : nil }
        if let l = learnedOne {
            // What your past plans with this person or place really came to: the most specific evidence there is.
            per = Double(l.perPersonCents)
            low = Double(l.lowCents)
            high = Double(l.highCents)
            confidence = .high
            basedOn = l.count
            reasons.append("Your last \(l.count) plans \(l.at ? "at" : "with") \(titleCase(l.word)) came to about $\(ForecastEngine.jsRound(per / 100))\(scales ? " a person" : "")")
            trim = trimNote(high: l.trimmedHigh, low: l.trimmedLow)
        } else if place.count >= 2 {
            whole = true
            let a = place.map(\.c)
            let t = typicalAmount(a)
            per = Double(t.cents)
            low = Double(pct(a, 0.2))
            high = Double(pct(a, 0.85))
            confidence = .high
            basedOn = place.count
            reasons.append("You've been to \(titleCase(f.place!)) \(place.count)×, usually about $\(ForecastEngine.jsRound(per / 100))")
            trim = trimNote(high: t.trimmedHigh, low: t.trimmedLow)
        } else if !eventKinds.contains(f.category) && cat.count >= 3 {
            let a = cat.map(\.c)
            let t = typicalAmount(a)
            per = Double(t.cents)
            low = Double(pct(a, 0.3))
            high = Double(pct(a, 0.75))
            confidence = cat.count >= 8 ? .high : .medium
            basedOn = cat.count
            reasons.append("Your last \(cat.count) \(f.category.lowercased()) purchases were usually about $\(ForecastEngine.jsRound(per / 100))")
            trim = trimNote(high: t.trimmedHigh, low: t.trimmedLow)
        } else {
            per = Double(typ.1 * 100)
            low = Double(typ.0 * 100)
            high = Double(typ.2 * 100)
            confidence = .starter
            reasons.append("No \(f.category.lowercased()) history yet, so this starts from typical amounts")
            if let tip = taxTip[f.category] {
                per = Double(ForecastEngine.jsRound(per * (1 + tip)))
                low = Double(ForecastEngine.jsRound(low * (1 + tip)))
                high = Double(ForecastEngine.jsRound(high * (1 + tip)))
                reasons.append("Tax and tip included")
            }
        }
        if let trim { reasons.append(trim) }
        if basedOn != 0 && taxTip[f.category] != nil { reasons.append("Tax and tip are already in your past totals") }
        // Learned from your plans' real charges already: the estimate-vs-actual adjustment would count it twice.
        if bias != 1 && learnedOne == nil {
            per = Double(ForecastEngine.jsRound(per * bias))
            low = Double(ForecastEngine.jsRound(low * bias))
            high = Double(ForecastEngine.jsRound(high * bias))
            let off = abs(ForecastEngine.jsRound((bias - 1) * 100))
            reasons.append("Your \(f.category.lowercased()) plans usually end up \(off)% \(bias > 1 ? "over" : "under") the estimate, so this is adjusted \(bias > 1 ? "up" : "down")")
        }
        let n = Double(scales && !whole ? people : 1)
        if scales && !whole && people > 1 { reasons.append("\(people) people, so about $\(ForecastEngine.jsRound(per / 100)) a person × \(people)") }
        if f.category == "Travel", let nights = f.nights, nights != 0 { reasons.append("\(nights) night\(nights == 1 ? "" : "s") away") }
        // The usual amount is a two-night trip: one night is less, more nights are more.
        let travelMult = f.category == "Travel" && (f.nights ?? 0) != 0 ? (f.nights! == 1 ? 0.6 : max(1, Double(f.nights!) / 2)) : 1
        let cents = round5(per * n * travelMult)
        let lo = round5(max(low, per * 0.6) * n * travelMult)
        let hi = round5(min(max(high, per * 1.2), per * 1.8) * n * travelMult)
        let options = [
            PlanEstimate.Option(label: "Usual", cents: cents),
            PlanEstimate.Option(label: "Nicer", cents: round5(max(Double(hi), Double(cents) * 1.4))),
            PlanEstimate.Option(label: "Treat", cents: round5(max(Double(hi) * 1.5, Double(cents) * 2))),
        ]
        return PlanEstimate(cents: cents, low: min(lo, cents), high: max(hi, cents), perPersonCents: Int(per), people: people,
                            confidence: confidence, reasons: reasons, basedOn: basedOn, fromPlace: learnedOne == nil && place.count >= 2, fromPlans: learnedOne != nil,
                            options: options.enumerated().filter { $0.offset == 0 || $0.element.cents > options[$0.offset - 1].cents }.map(\.element))
    }

    static func titleCase(_ s: String) -> String {
        var out = ""
        var prevWord = false
        for ch in s {
            let isWord = ch.isASCII && (ch.isLetter || ch.isNumber || ch == "_")
            out.append(!prevWord && ch >= "a" && ch <= "z" ? Character(ch.uppercased()) : ch)
            prevWord = isWord
        }
        if let m = RX.re(" S\\b").firstMatch(in: out, range: NSRange(out.startIndex..., in: out)), let range = Range(m.range, in: out) {
            out.replaceSubrange(range, with: "'s")
        }
        return out
    }

    /// Which budget category a plan counts in: the one you chose, else its estimate's, else what its title
    /// says. Nil when there's no clue (it goes in Other).
    public static func planCategory(title: String, category: String?, estimateCategory: String? = nil) -> String? {
        if let category, !category.isEmpty { return category }
        if let c = estimateCategory, !c.isEmpty, c != "Not spending" { return c }
        let f = readTitle(title)
        return f.known == true ? f.category : nil
    }

    /// The spending a plan's estimate learns from: money out over the last ~6 months (explore.ts).
    public static func spending(_ input: EngineInput) -> [SpendTxn] {
        let today = input.today
        let from = today.adding(days: -183)
        return input.transactions
            .filter { $0.status == .posted && $0.direction == .outflow && $0.date >= from && $0.date < today && !Patterns.notSpendingTxn($0) }
            .map { SpendTxn(d: $0.date, c: $0.amountCents, cat: $0.category ?? "Other", desc: $0.description) }
            .stableSorted { $0.d < $1.d }
    }
}

// MARK: - How finished plans went (view/actuals.ts)

/// What past plans with the same person or place really cost (actuals.ts learnedCost), per person where
/// the cost grows with people.
public struct LearnedCost: Codable, Sendable, Hashable {
    /// The shared word ("sam", "nove").
    public var word: String
    /// It's a place ("at Nove"), not a person ("with Sam").
    public var at: Bool
    public var count: Int
    public var perPersonCents: Cents
    public var lowCents: Cents
    public var highCents: Cents
    public var trimmedHigh: Int
    public var trimmedLow: Int
}

public struct PlanResult: Codable, Sendable, Hashable {
    public struct Actual: Codable, Sendable, Hashable {
        public var cents: Cents
        public var description: String
        public var date: Day
        public var txnId: String
    }

    public var eventId: String
    public var title: String
    public var date: Day
    public var category: String
    public var plannedCents: Cents
    public var actual: Actual?
    public var confirmed: Bool?
    /// actual − planned (negative = under plan).
    public var diffCents: Cents?
    /// Priced automatically: its "planned" is a stand-in, so it teaches what plans cost, not how far off you run.
    public var auto: Bool? = nil
}

/// A charge you could pair a plan with (actuals.ts PairOption).
public struct PairOption: Codable, Sendable, Hashable {
    public var id: String
    public var description: String
    public var date: Day
    public var cents: Cents
}

/// Past plans like this one (same person or place) and what they really cost (actuals.ts LikeLastTime).
public struct LikeLastTime: Codable, Sendable, Hashable {
    /// The shared word that ties them ("sam", "osteria").
    public var word: String
    public var count: Int
    public var avgActualCents: Cents
    public var avgPlannedCents: Cents
    /// A rounder number to plan this one at (nearest $5).
    public var suggestCents: Cents
}

public struct PlanAccuracy: Codable, Sendable, Hashable {
    public var category: String
    public var plans: Int
    public var withinPct: Double
    /// Median actual / planned: 1.06 = plans usually run 6% over.
    public var bias: Double
}

public enum PlanResults {
    static let stop: Set<String> = ["with", "and", "the", "for", "dinner", "lunch", "night", "trip", "plan", "party"]

    /// Each finished plan (last `days` days) matched to the real charge.
    public static func of(_ input: EngineInput, events: [CalendarEvent], corrections: [CorrectionRow], days: Int = 60) -> [PlanResult] {
        let today = input.today
        let from = today.adding(days: -days)
        var used = Set<String>()
        var out: [PlanResult] = []
        let past = events.filter { !$0.cancelled && ($0.duplicateOf ?? "").isEmpty && $0.decision != .skip && $0.date >= from && $0.date < today }
            .stableSorted { $0.date < $1.date }
        // Your answers to "How did it go?": a confirmed match, or a charge that wasn't it.
        var checks: [String: CorrectionRow.Value] = [:]
        for c in corrections where c.kind == "preference" && c.matchKey.hasPrefix("plan_check:") { checks[String(c.matchKey.dropFirst(11))] = c.value }
        // Charges you paired by hand: each belongs to its plan, whatever its name, date or amount, and no other plan takes it.
        var pinned: [String: String] = [:]
        for (eventId, c) in checks where c.ok == true { if let id = c.txnId { pinned[id] = eventId } }
        for e in past {
            // A plan priced automatically (no amount of its own) still teaches: its title's plain estimate stands in.
            let facts = e.capCents == nil && e.estimateCents == nil && e.estimateSource != "not_spending" ? SmartEstimate.readTitle(e.title, fallbackCategory: e.category) : nil
            let planned = e.capCents ?? e.estimateCents ?? (facts?.known == true ? SmartEstimate.estimate(facts!, nil).cents : nil)
            let check = checks[e.id]
            if check?.ok == false && check?.txnId == nil { continue }
            guard let planned, planned > 0, e.estimateSource != "not_spending" else { continue }
            let category = e.category ?? SmartEstimate.readTitle(e.title).category
            let words = SmartEstimate.norm("\(e.title) \(e.location ?? "")").split(separator: " ").map(String.init).filter { $0.count > 3 && !stop.contains($0) }
            var best: (id: String, score: Double, cents: Cents, description: String, date: Day)?
            let own = check?.ok == true ? check?.txnId.flatMap { id in input.transactions.first { $0.id == id && $0.direction == .outflow } } : nil
            if let own { best = (own.id, .infinity, own.amountCents, own.description, own.date) }
            for t in own == nil ? input.transactions : [] {
                if let p = pinned[t.id], p != e.id { continue }
                if check?.ok == false && check?.txnId == t.id { continue }
                if check?.not?.contains(t.id) == true { continue }
                if check?.ok == true, let id = check?.txnId, id != t.id { continue }
                if used.contains(t.id) || t.status != .posted || t.direction != .outflow || Patterns.notSpendingTxn(t) { continue }
                let gap = e.date.days(until: t.date)
                if gap < -1 || gap > 2 { continue }
                let ratio = Double(t.amountCents) / Double(planned)
                if ratio < 0.4 || ratio > 2.5 { continue }
                let nameHit = words.contains { SmartEstimate.norm(t.description).contains($0) }
                let catHit = (t.category ?? "") == category
                if !nameHit && !catHit { continue }
                let score = (nameHit ? 3.0 : 0) + (catHit ? 2 : 0) + (gap == 0 ? 1 : 0) - abs(log(ratio))
                if best == nil || score > best!.score { best = (t.id, score, t.amountCents, t.description, t.date) }
            }
            if let best { used.insert(best.id) }
            out.append(PlanResult(eventId: e.id, title: e.title, date: e.date, category: category, plannedCents: planned,
                                  actual: best.map { PlanResult.Actual(cents: $0.cents, description: $0.description, date: $0.date, txnId: $0.id) },
                                  confirmed: check?.ok == true, diffCents: best.map { $0.cents - planned }, auto: facts != nil ? true : nil))
        }
        return out.reversed()
    }

    /// actuals.ts pairOptions: charges near a plan's date (ten days either side), closest day first, then closest amount.
    public static func pairOptions(_ input: EngineInput, date: Day, plannedCents: Cents, n: Int = 6) -> [PairOption] {
        let near = input.transactions.filter { t in
            t.status == .posted && t.direction == .outflow && !Patterns.notSpendingTxn(t) && abs(date.days(until: t.date)) <= 10
        }
        let sorted = near.enumerated().sorted { x, y in
            let a = x.element, b = y.element
            let da = abs(date.days(until: a.date)), db = abs(date.days(until: b.date))
            if da != db { return da < db }
            let ga = abs(a.amountCents - plannedCents), gb = abs(b.amountCents - plannedCents)
            if ga != gb { return ga < gb }
            return x.offset < y.offset
        }
        return sorted.prefix(n).map { PairOption(id: $0.element.id, description: $0.element.description, date: $0.element.date, cents: $0.element.amountCents) }
    }

    public static func accuracy(_ results: [PlanResult]) -> [PlanAccuracy] {
        var by = Ordered<[PlanResult]>()
        for r in results where r.actual != nil && r.auto != true { by[r.category] = (by[r.category] ?? []) + [r] }
        return by.pairs.map { category, rs in
            let ratios = rs.map { Double($0.actual!.cents) / Double($0.plannedCents) }.sorted()
            return PlanAccuracy(category: category, plans: rs.count,
                                withinPct: rs.reduce(0.0) { $0 + Double(abs($1.diffCents!)) / Double($1.plannedCents) } / Double(rs.count),
                                bias: ratios.count % 2 == 1 ? ratios[ratios.count / 2] : (ratios[ratios.count / 2 - 1] + ratios[ratios.count / 2]) / 2)
        }.stableSorted { $0.plans > $1.plans }
    }

    /// "Dinners with Sam came to $91 on average; you planned $70." Finished plans sharing a name or place word
    /// with this one, matched to real charges (2+ needed); only when this plan is off by 10% and $5 or more.
    /// A suggestion only: the plan keeps its amount until you change it.
    public static func likeLastTime(_ results: [PlanResult], title: String, location: String?, plannedCents: Cents, eventId: String? = nil) -> LikeLastTime? {
        let words = SmartEstimate.norm("\(title) \(location ?? "")").split(separator: " ").map(String.init).filter { $0.count > 2 && !stop.contains($0) }
        var best: LikeLastTime?
        for word in words {
            let rs = results.filter { $0.actual != nil && $0.eventId != eventId && SmartEstimate.norm($0.title).split(separator: " ").map(String.init).contains(word) }
            guard rs.count >= 2 else { continue }
            // Typical, not the plain average: one unusual night out doesn't move it.
            let avgActual = SmartEstimate.typicalAmount(rs.map { $0.actual!.cents }).cents
            let avgPlanned = ForecastEngine.jsRound(Double(rs.reduce(0) { $0 + $1.plannedCents }) / Double(rs.count))
            if best == nil || rs.count > best!.count {
                best = LikeLastTime(word: word, count: rs.count, avgActualCents: avgActual, avgPlannedCents: avgPlanned,
                                    suggestCents: max(500, ForecastEngine.jsRound(Double(avgActual) / 500) * 500))
            }
        }
        guard let best, plannedCents > 0 else { return nil }
        let off = best.avgActualCents - plannedCents
        return abs(off) >= 500 && Double(abs(off)) / Double(plannedCents) >= 0.1 ? best : nil
    }

    /// What your past plans with the same person or place really cost, for a new plan's estimate: words in
    /// its title and place that aren't just the kind of plan, matched against finished plans with a real
    /// charge (2+ needed; the word with the most wins). Per person where the cost grows with people, and
    /// typical, so one unusual night doesn't skew it.
    public static func learnedCost(_ results: [PlanResult], title: String, location: String?, eventId: String? = nil) -> LearnedCost? {
        var seen = Set<String>()
        let words = SmartEstimate.norm("\(title) \(location ?? "")").split(separator: " ").map(String.init)
            .filter { $0.count > 2 && !stop.contains($0) && !SmartEstimate.isKindWord($0) && seen.insert($0).inserted }
        let places = Set(SmartEstimate.norm("\(SmartEstimate.readTitle(title).place ?? "") \(location ?? "")").split(separator: " ").map(String.init))
        var best: LearnedCost?
        for word in words {
            let rs = results.filter { $0.actual != nil && $0.eventId != eventId && SmartEstimate.norm($0.title).split(separator: " ").map(String.init).contains(word) }
            if rs.count < 2 { continue }
            if let b = best, rs.count <= b.count { continue }
            let per = rs.map { r -> Cents in
                let f = SmartEstimate.readTitle(r.title, fallbackCategory: r.category)
                return ForecastEngine.jsRound(Double(r.actual!.cents) / Double(SmartEstimate.scalesWithPeople(f.category) ? max(1, f.people) : 1))
            }
            let t = SmartEstimate.typicalAmount(per)
            let sorted = per.sorted()
            func at(_ p: Double) -> Cents { sorted[min(sorted.count - 1, max(0, ForecastEngine.jsRound(Double(sorted.count - 1) * p)))] }
            best = LearnedCost(word: word, at: places.contains(word), count: rs.count, perPersonCents: t.cents, lowCents: at(0.2), highCents: at(0.85), trimmedHigh: t.trimmedHigh, trimmedLow: t.trimmedLow)
        }
        return best
    }

    /// How much to adjust new estimates per kind of plan (only once there are 2+ finished plans).
    public static func bias(_ input: EngineInput, events: [CalendarEvent], corrections: [CorrectionRow]) -> [String: Double] {
        var out: [String: Double] = [:]
        for a in accuracy(of(input, events: events, corrections: corrections)) where a.plans >= 2 && abs(a.bias - 1) >= 0.03 {
            out[a.category] = min(1.5, max(0.67, a.bias))
        }
        return out
    }
}

// MARK: - Plans with their estimates (view/dashboard.ts buildEventViews)

public struct EventView: Codable, Sendable, Hashable, Identifiable {
    public struct Duplicate: Codable, Sendable, Hashable {
        public var ofId: String
        public var ofTitle: String
        public var reason: String
    }

    public var event: CalendarEvent
    public var estimate: CostEstimate
    /// The number used for planning: your cap, else the estimate.
    public var plannedCents: Cents
    public var duplicate: Duplicate?
    public var sourceName: String
    /// The advisor's advice for it (with its cap at what you plan to spend).
    public var advice: EventAdvice? = nil
    /// The same answer "Can I afford it?" gives (nil for duplicates, free and skipped plans).
    public var check: AffordCheck? = nil
    /// The same answer paid by debit and by your main credit card, to compare.
    public var checkDebit: AffordCheck? = nil
    public var checkCredit: AffordCheck? = nil
    public var creditCardId: String? = nil
    public var id: String { event.id }
}

public extension EngineInput {
    /// plan-costs.ts planCosts (toEngineInput's plans): what each plan ahead costs, and the card it goes on.
    /// A plan counts at the amount the app shows for it (your limit, the amount you set, or its estimate), so
    /// "Can I afford it?", the Plan chart and a card's biggest bill see the same plans as Today.
    func withPlans(_ events: [CalendarEvent], corrections: [CorrectionRow] = [], sources: [CalendarSourceName] = []) -> EngineInput {
        var copy = self
        copy.plans = EventViews.build(self, events: events, corrections: corrections, sources: sources, from: today, to: today.adding(days: 400))
            .filter { $0.duplicate == nil && ($0.event.duplicateOf ?? "").isEmpty && $0.event.decision != .skip && $0.event.decision != .postpone
                && $0.event.estimateSource != "not_spending" && $0.estimate.source != .notSpending }
            .map { PlanCost(id: $0.event.id, date: $0.event.date, cents: max(0, $0.plannedCents), paymentAccountId: $0.event.paymentAccountId) }
            .filter { $0.cents > 0 }
        return copy
    }
}

public enum EventViews {
    /// Average everyday purchase per category over 90 days (3+ purchases).
    public static func categoryAverages(_ input: EngineInput) -> [String: Cents] {
        let today = input.today
        let from = today.adding(days: -90)
        var by: [String: [Cents]] = [:]
        for t in input.transactions {
            guard t.status == .posted, t.direction == .outflow, t.flexible != false, let c = t.category, !c.isEmpty, t.date >= from, t.date < today else { continue }
            by[c, default: []].append(t.amountCents)
        }
        // Typical, not the plain average: one big charge doesn't move a plan's starting estimate.
        return by.filter { $0.value.count >= 3 }.mapValues { SmartEstimate.typicalAmount($0).cents }
    }

    public static func corrections(_ rows: [CorrectionRow]) -> [Correction] {
        rows.filter { $0.kind == "event_estimate" }.map {
            Correction(matchKey: $0.matchKey, estimateCents: $0.value.estimateCents, capCents: $0.value.capCents, notSpending: $0.value.notSpending ?? false,
                       category: $0.value.category, ai: $0.value.ai ?? false, basis: $0.value.basis)
        }
    }

    /// Plans in [from, to] with their estimates and duplicates, by date then title.
    public static func build(_ input: EngineInput, events: [CalendarEvent], corrections rows: [CorrectionRow], sources: [CalendarSourceName], from: Day, to: Day) -> [EventView] {
        let corrections = corrections(rows)
        let averages = categoryAverages(input)
        let explore = SmartEstimate.spending(input)
        let catPrefs: [(key: String, category: String)] = rows
            .filter { $0.kind == "preference" && $0.matchKey.hasPrefix("plan_category:") }
            .map { (String($0.matchKey.dropFirst(14)), $0.value.category ?? "") }
            .filter { !$0.1.isEmpty }
        func remembered(_ title: String) -> String? {
            let k = EventCost.normalizeTitle(title)
            var best: (category: String, s: Double)?
            for c in catPrefs {
                let sc = c.key == k ? 1 : EventCost.similarity(c.key, k)
                if sc >= 0.6 && (best == nil || sc > best!.s) { best = (c.category, sc) }
            }
            return best?.category
        }
        let bias = PlanResults.bias(input, events: events, corrections: rows)
        // What past plans with the same person or place really cost: learned from your finished plans.
        let finished = PlanResults.of(input, events: events, corrections: rows, days: 180)
        func smart(_ event: CalendarEvent, _ category: String?) -> (f: PlanFacts, e: PlanEstimate)? {
            let f = SmartEstimate.readTitle(event.title, fallbackCategory: category)
            let learned = PlanResults.learnedCost(finished, title: event.title, location: event.location, eventId: event.id)
            return f.known == true ? (f, SmartEstimate.estimate(f, explore, bias: bias[f.category] ?? 1, learned: learned)) : nil
        }
        let names = Dictionary(sources.map { ($0.id, $0.name) }, uniquingKeysWith: { a, _ in a })
        let inRange = events.filter { !$0.cancelled && !$0.duplicateConfirmed && $0.date >= from && $0.date <= to }
        var blocked: [(String, String)] = []
        for e in inRange { for other in e.notDuplicateOf { blocked.append((e.id, other)) } }
        var dups: [String: DuplicateMatch] = [:]
        for m in Duplicates.find(inRange.map { Duplicates.Candidate(id: $0.id, title: $0.title, date: $0.date, sourceId: $0.sourceId, userCorrected: $0.userCorrected) }, notDuplicates: blocked) {
            dups[m.id] = m
        }
        let byId = Dictionary(inRange.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        return inRange.map { raw -> EventView in
            var event = raw
            if (raw.category ?? "").isEmpty { event.category = remembered(raw.title) }
            var estimate: CostEstimate
            if event.estimateConfirmed, let cents = event.estimateCents {
                estimate = CostEstimate(cents: cents, source: .yourCorrection, category: event.category, basis: "You set this amount", needsInput: false)
            } else {
                estimate = EventCost.estimate(event.title, corrections: corrections, averages: averages)
                // From your history or typical amounts: use the smart estimate (the right meal, the people).
                if estimate.source == .yourHistory || estimate.source == .typical || estimate.source == .unknown {
                    if let sm = smart(event, estimate.category) {
                        // A typical amount for this very occasion (a wedding, a flight) beats the typical amount for its whole category.
                        estimate = CostEstimate(cents: sm.e.basedOn != 0 || estimate.source != .typical ? sm.e.cents : max(sm.e.cents, estimate.cents), source: sm.e.basedOn != 0 ? .yourHistory : .typical, category: sm.f.category,
                                                basis: sm.e.reasons.first ?? estimate.basis, needsInput: false, fromPlace: sm.e.fromPlace ?? false)
                    }
                } else if estimate.source == .smartGuess {
                    // Your own visits to this place, or your past plans with this person or place, beat a guess about it.
                    if let sm = smart(event, estimate.category), sm.e.fromPlace == true || sm.e.fromPlans == true {
                        estimate = CostEstimate(cents: sm.e.cents, source: .yourHistory, category: sm.f.category, basis: sm.e.reasons.first ?? estimate.basis, needsInput: false, fromPlace: sm.e.fromPlace ?? false)
                    }
                }
            }
            let d = dups[event.id]
            return EventView(event: event, estimate: estimate, plannedCents: event.capCents ?? estimate.cents,
                             duplicate: d.map { EventView.Duplicate(ofId: $0.duplicateOf, ofTitle: byId[$0.duplicateOf]?.title ?? "another event", reason: $0.reason) },
                             sourceName: event.sourceId.map { names[$0] ?? "Calendar" } ?? "Added by you")
        }.stableSorted { a, b in
            if a.event.date != b.event.date { return a.event.date < b.event.date }
            return a.event.title.localizedCompare(b.event.title) == .orderedAscending
        }
    }
}

// MARK: - One category, profiled (view/explore.ts profileCategory)

public struct CategoryProfile: Codable, Sendable, Hashable {
    public struct Month: Codable, Sendable, Hashable {
        public var month: Day
        public var cents: Cents
        public var current: Bool
    }
    public struct Top: Codable, Sendable, Hashable {
        public var desc: String
        public var cents: Cents
        public var n: Int
    }

    public var cat: String
    public var count: Int
    public var perWeek: Double
    public var perWeekCents: Cents
    public var avgCents: Cents
    /// Typical range: the middle half of purchases.
    public var lowCents: Cents
    public var highCents: Cents
    public var treatCents: Cents
    public var months: [Month]
    /// Change over the last three full months.
    public var trendPct: Double?
    public var weekday: [Cents]
    public var busiestDow: Int?
    /// Likely next 30 days at your usual pace.
    public var next30Cents: Cents
    /// What one fewer purchase a week would free up per month.
    public var oneLessPerMonthCents: Cents
    public var top: [Top]
}

extension SmartEstimate {
    /// profileCategory without the payday share: how much and how often you spend on one category.
    /// `txns` is `spending(input)`, oldest first.
    public static func profileCategory(_ txns: [SpendTxn], today: Day, _ cat: String) -> CategoryProfile? {
        let list = txns.filter { $0.cat == cat }
        guard !list.isEmpty else { return nil }
        let amounts = list.map(\.c)
        let total = amounts.reduce(0, +)
        let from = txns.first?.d ?? today
        let span = Double(max(1, from.days(until: today.adding(days: -1)) + 1))
        let w = span / 7
        let thisMonth = today.startOfMonth
        let months = (0..<6).map { i -> CategoryProfile.Month in
            let m = thisMonth.adding(months: i - 5)
            let end = m.endOfMonth
            return CategoryProfile.Month(month: m, cents: list.filter { $0.d >= m && $0.d <= end }.reduce(0) { $0 + $1.c }, current: m == thisMonth)
        }
        let full = Array(months.filter { !$0.current }.suffix(3))
        let trendPct: Double? = full.count == 3 && full[0].cents > 0 ? Double(full[2].cents - full[0].cents) / Double(full[0].cents) : nil
        let weekday = (0..<7).map { d in list.filter { $0.d.weekday == d }.reduce(0) { $0 + $1.c } }
        let mx = weekday.max() ?? 0
        var order: [String] = []
        var tops: [String: (c: Cents, n: Int)] = [:]
        for t in list {
            let trimmed = t.desc.trimmingCharacters(in: .whitespacesAndNewlines)
            let k = trimmed.isEmpty ? cat : trimmed
            if tops[k] == nil { order.append(k) }
            let e = tops[k] ?? (0, 0)
            tops[k] = (e.c + t.c, e.n + 1)
        }
        let avg = ForecastEngine.jsRound(Double(total) / Double(list.count))
        let perWeek = Double(list.count) / w
        return CategoryProfile(
            cat: cat, count: list.count, perWeek: perWeek, perWeekCents: ForecastEngine.jsRound(Double(total) / w), avgCents: avg,
            lowCents: pct(amounts, 0.25), highCents: pct(amounts, 0.75), treatCents: pct(amounts, 0.92), months: months, trendPct: trendPct,
            weekday: weekday, busiestDow: mx > 0 ? weekday.firstIndex(of: mx) : nil,
            next30Cents: ForecastEngine.jsRound(Double(total) / span * 30),
            oneLessPerMonthCents: perWeek >= 1 ? ForecastEngine.jsRound(Double(avg) * 4.3) : 0,
            top: Array(order.map { CategoryProfile.Top(desc: $0, cents: tops[$0]!.c, n: tops[$0]!.n) }.stableSorted { $0.cents > $1.cents }.prefix(3))
        )
    }
}
