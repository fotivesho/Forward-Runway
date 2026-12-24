import Foundation

// Port of src/lib/view/day-shape.ts (dueTrips, dayShape, leanDays, weekdayHabits) and of the part of
// src/lib/view/dashboard.ts buildDashboard that turns them into daily limits (no calendar plans yet).
// How each day ahead is likely to go, from your own habits, so daily limits follow real life.

public struct DueTrip: Codable, Sendable, Hashable {
    public var category: String
    /// The day it's likely (today when it's overdue).
    public var date: Day
    public var cents: Cents
    public var everyDays: Int
    public var lastDate: Day
    public var overdue: Bool
}

public struct DayShapeResult: Codable, Sendable, Hashable {
    /// Relative weight per day (1 = an average day), keyed by ISO date.
    public var weights: [String: Double]
    /// Plain-words reasons a day is higher or lower than usual.
    public var reasons: [String: [String]]
}

public struct LeanDay: Codable, Sendable, Hashable {
    public var cents: Cents
    public var reasons: [String]
}

public struct WeekdayHabit: Sendable, Hashable {
    public var cat: String
    public var cents: Double
    public var seen: Int
}

public enum DayShape {
    static let routine: Set<String> = ["Groceries", "Transport", "Car", "Personal care", "Health", "Home", "Fitness", "Services"]
    /// Needs under this much a day are grouped as "Small needs".
    static let smallNeed = 1_000.0
    static let wd = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"]

    /// The upper middle value (day-shape.ts's own median).
    static func median(_ xs: [Double]) -> Double {
        let s = xs.sorted()
        return s.isEmpty ? 0 : s[s.count / 2]
    }

    static func eachDay(_ from: Day, _ to: Day) -> [Day] {
        var out: [Day] = []
        var d = from
        while d <= to {
            out.append(d)
            d = d.adding(days: 1)
        }
        return out
    }

    /// Everyday things you do every few days (groceries, gas, a haircut), and when each is next due.
    public static func dueTrips(_ input: EngineInput, today: Day, until: Day) -> [DueTrip] {
        let from = today.adding(days: -120)
        var byCat = Ordered<Ordered<Int>>()
        for t in input.transactions {
            if t.status != .posted || t.direction != .outflow || t.date < from || t.date >= today
                || !(t.calendarEventId ?? "").isEmpty || Patterns.notSpendingTxn(t) { continue }
            let c = t.category ?? "Other"
            // Routine needs you restock on a rhythm; wants (shopping, dining out) aren't "due".
            if !routine.contains(c) { continue }
            var days = byCat[c] ?? Ordered()
            days[t.date.iso] = (days[t.date.iso] ?? 0) + t.amountCents
            byCat[c] = days
        }
        let later = (input.tripLater ?? [:]).filter { $0.value > today }
        var out: [DueTrip] = []
        for (category, days) in byCat.pairs {
            let dates = days.keys.sorted().compactMap { Day(iso: $0) }
            if dates.count < 4 { continue }
            let gaps = (1..<dates.count).map { dates[$0 - 1].days(until: dates[$0]) }
            let every = Int(median(gaps.map(Double.init)))
            // Trips, not daily habits (coffee) and not rare one-offs.
            if every < 3 || every > 35 { continue }
            let near = gaps.filter { Double(abs($0 - every)) <= max(2, Double(every) * 0.5) }.count
            if Double(near) < Double(gaps.count) * 0.6 { continue }
            let cents = Int(median(days.pairs.map { Double($0.1) }))
            let last = dates[dates.count - 1]
            var next = last.adding(days: every)
            var overdue = next < today
            if overdue { next = today }
            // "Not today": you said it isn't happening until then, so it starts there instead.
            if let wait = later[category], next < wait {
                next = wait
                overdue = false
            }
            var d = next
            var first = true
            while d <= until {
                out.append(DueTrip(category: category, date: d, cents: cents, everyDays: every, lastDate: last, overdue: overdue && first))
                d = d.adding(days: every)
                first = false
            }
        }
        return out
    }

    public static func dayShape(_ input: EngineInput, today: Day, until: Day) -> DayShapeResult? {
        guard let m = Patterns.spendModel(input, today: today), m.perDayCents > 0 else { return nil }
        let trips = dueTrips(input, today: today, until: until)
        // The usual daily amount already includes these trips spread out; take them out, then put them on their day.
        let tripCats = Set(trips.map(\.category))
        let tripShare = min(0.8, m.byCategory.filter { tripCats.contains($0.category) }.reduce(0.0) { $0 + $1.perDayCents } / Double(m.perDayCents))
        var expected = Ordered<Double>()
        var reasons: [String: [String]] = [:]
        let usual = weekdayHabits(input, today: today) { _ in true }
        for d in eachDay(today, until) {
            let t = Patterns.typicalDay(m, d)
            let onDay = trips.filter { $0.date == d }
            expected[d.iso] = Double(t.cents) * (1 - tripShare) + Double(onDay.reduce(0) { $0 + $1.cents })
            var why: [String] = []
            if let w = t.why, let first = w.first { why.append(first.uppercased() + w.dropFirst()) }
            for x in onDay {
                let ago = x.lastDate.days(until: today)
                why.append(x.overdue ? "\(x.category) likely: last time was \(ago) days ago, usually every \(x.everyDays)" : "\(x.category) likely (about every \(x.everyDays) days)")
            }
            // What this weekday's money usually goes to (habits only), so the limit has a picture.
            let top = (usual[d.weekday] ?? []).filter { h in !onDay.contains { $0.category == h.cat } }.prefix(3)
            if !top.isEmpty { why.append("Usually: " + top.map { "\($0.cat) $\(ForecastEngine.jsRound($0.cents / 100))" }.joined(separator: " · ")) }
            if !why.isEmpty { reasons[d.iso] = why }
        }
        let vals = expected.pairs.map(\.1)
        var avg = vals.reduce(0, +) / Double(max(1, vals.count))
        if avg == 0 || avg.isNaN { avg = 1 }
        // Mostly your pattern (weekends and payday where you really spend), a little even so a quiet day isn't zero.
        var weights: [String: Double] = [:]
        let room = input.dayRoom ?? [:]
        for (d, v) in expected.pairs {
            let wd = Day(iso: d)?.weekday ?? 0
            let r = room[String(wd)] ?? 1
            weights[d] = (0.2 + 0.8 * (v / avg)) * r
            if r > 1 { reasons[d, default: []].append("More room on \(DayShape.wd[wd]): you chose this") }
        }
        return DayShapeResult(weights: weights, reasons: reasons)
    }

    /// Lean days: what each day ahead needs, and nothing else. Routine trips land on the day they're due;
    /// every other need follows the weekday (its average there over the last 12 weeks), and a one-off big
    /// need (a car repair) is trimmed so it can't inflate every week.
    public static func leanDays(_ input: EngineInput, today: Day, until: Day) -> [String: LeanDay] {
        let from = today.adding(days: -84)
        let needs = input.transactions.filter {
            $0.status == .posted && $0.direction == .outflow && $0.date >= from && $0.date < today && ($0.calendarEventId ?? "").isEmpty
                && $0.flexible != false && $0.excluded != true && !Patterns.notSpendingTxn($0) && Insights.isNeedTxn($0)
        }
        let trips = dueTrips(input, today: today, until: until).filter { Insights.isNeedCategory($0.category) }
        let tripCats = Set(trips.map(\.category))
        func label(_ t: OneTimeTransaction) -> String { (t.category ?? "").isEmpty ? "Needs" : t.category! }
        // Per need, per weekday: what each of those days came to.
        var days = Ordered<Ordered<Int>>()
        for t in needs {
            if tripCats.contains(t.category ?? "") { continue }
            let k = "\(label(t))|\(t.date.weekday)"
            var m = days[k] ?? Ordered()
            m[t.date.iso] = (m[t.date.iso] ?? 0) + t.amountCents
            days[k] = m
        }
        let weeks = Patterns.knownWeeks(input.transactions, today: today, max: 12)
        // A need is routine when it happened on 3+ days in the last 12 weeks (any weekday). Each day it
        // happened is trimmed to 3× its usual size, so one big repair doesn't count as a habit.
        var byCat = Ordered<[Double]>()
        for (k, m) in days.pairs {
            let cat = String(k.split(separator: "|", omittingEmptySubsequences: false)[0])
            byCat[cat] = (byCat[cat] ?? []) + m.pairs.map { Double($0.1) }
        }
        var habits: [(cat: String, wd: Int, cents: Double, seen: Int)] = []
        for (k, m) in days.pairs {
            let parts = k.split(separator: "|", omittingEmptySubsequences: false)
            let cat = String(parts[0]), wd = Int(parts[1]) ?? 0
            let all = byCat[cat]!
            if all.count < 3 { continue }
            let cap = median(all) * 3
            let cents = m.pairs.reduce(0.0) { $0 + min(Double($1.1), cap) } / weeks
            if cents >= 100 { habits.append((cat: cat, wd: wd, cents: cents, seen: m.keys.count)) }
        }
        func usd(_ c: Double) -> String { "$\(ForecastEngine.jsRound(c / 100))" }
        var out: [String: LeanDay] = [:]
        for d in eachDay(today, until) {
            let w = d.weekday
            var cents = 0.0
            var reasons: [String] = []
            // Small needs (under $10 each) are one line, so a lean day isn't a list of $3 crumbs.
            var small: [(cat: String, wd: Int, cents: Double, seen: Int)] = []
            for h in habits.filter({ $0.wd == w }).stableSorted(by: { $0.cents > $1.cents }) {
                cents += h.cents
                if h.cents < smallNeed { small.append(h) } else { reasons.append("\(h.cat) \(usd(h.cents)) · usual for \(wd[w])") }
            }
            if small.count == 1 {
                reasons.append("\(small[0].cat) \(usd(small[0].cents)) · usual for \(wd[w])")
            } else if small.count > 1 {
                let sum = small.reduce(0.0) { $0 + $1.cents }
                reasons.append("Small needs \(usd(sum)) · " + small.map { "\($0.cat.lowercased()) \(usd($0.cents))" }.joined(separator: ", "))
            }
            for t in trips where t.date == d {
                cents += Double(t.cents)
                reasons.append("\(t.category) \(usd(Double(t.cents))) · likely, you go about every \(t.everyDays) days")
            }
            out[d.iso] = LeanDay(cents: ForecastEngine.jsRound(cents / 100) * 100,
                                 reasons: reasons.isEmpty ? ["Lean: needs only. Nothing routine today"] : ["Lean: needs only"] + reasons)
        }
        return out
    }

    /// Your everyday habits by weekday: a category counts on a weekday when it happened on that weekday in
    /// at least 4 of the last 12 weeks, at its typical (median) amount scaled by how often. Biggest first.
    public static func weekdayHabits(_ input: EngineInput, today: Day, keep: (String) -> Bool) -> [Int: [WeekdayHabit]] {
        let from = today.adding(days: -84)
        let bills: Set<String> = ["Housing", "Utilities", "Insurance", "Subscriptions", "Debt", "Savings", "Fees"]
        var days = Ordered<Ordered<Int>>()
        for t in input.transactions {
            let c = t.category ?? "Other"
            if t.status != .posted || t.direction != .outflow || t.date < from || t.date >= today || !(t.calendarEventId ?? "").isEmpty
                || t.flexible == false || Patterns.notSpendingTxn(t) || bills.contains(c) || !keep(c) { continue }
            let k = "\(c)|\(t.date.weekday)"
            var m = days[k] ?? Ordered()
            m[t.date.iso] = (m[t.date.iso] ?? 0) + t.amountCents
            days[k] = m
        }
        var out: [Int: [WeekdayHabit]] = [:]
        for (k, m) in days.pairs {
            if m.keys.count < 4 { continue }
            let parts = k.split(separator: "|", omittingEmptySubsequences: false)
            let cat = String(parts[0]), wd = Int(parts[1]) ?? 0
            let cents = median(m.pairs.map { Double($0.1) }) * min(1, Double(m.keys.count) / 12)
            if cents < 100 { continue }
            out[wd, default: []].append(WeekdayHabit(cat: cat, cents: cents, seen: m.keys.count))
        }
        for k in out.keys { out[k] = out[k]!.stableSorted { $0.cents > $1.cents } }
        return out
    }
}

/// Daily limits as Today and Plan show them (dashboard.ts buildDashboard, with no calendar plans yet):
/// this pay period's days from the advisor, shaped by your habits; each later pay period's days as a
/// first look; and lean days (needs only) wherever nothing is free.
public struct DayLimits: Sendable {
    public var plan: DailyPlan
    /// Each day's everyday limit (before plans), keyed by ISO date, for every day of the 90-day forecast.
    public var baselineByDay: [String: Cents]
    public var leanDates: Set<Day>
    public var leanReasons: [String: [String]]
    public var forecast90: Forecast
    /// Plans from today to the end of the forecast, with their advice and "Can I afford it?" answer
    /// (duplicates included, marked).
    public var events: [EventView] = []
    public var planned: [PlannedEvent] = []
    /// Each later pay period's free everyday money (after bills, savings and plans) and what that is per day.
    public var payPeriods: [PayPeriodFree] = []
    /// Usual everyday spending by day (Plan's line), for "Can I afford it?" to share Plan's lowest point.
    public var usualByDay: [Day: Cents]? = nil
    /// When today is lean: until when, and why (dashboard.ts's lean).
    public var lean: LeanWhy? = nil
    /// Your budgets day by day, category by category (CategoryDays); nil without everyday budgets.
    public var budgetDays: BudgetDays? = nil
    /// Today's number with both rules in it (dashboard.ts's spendToday), and this month's budget behind it.
    public var spend: SpendToday? = nil
    public var budgetNow: BudgetMonth? = nil

    /// dashboard.ts leanWhy: the biggest payment up to your tightest day, and about how much more cash
    /// would let every day until then run at your usual pace with your minimum intact.
    public struct LeanWhy: Codable, Sendable, Hashable {
        public struct Cause: Codable, Sendable, Hashable {
            public var label: String
            public var cents: Cents
            public var date: Day
        }
        public struct From: Codable, Sendable, Hashable {
            public var id: String
            public var name: String
        }
        public var until: Day
        public var shortCents: Cents
        /// The biggest payment before your tightest day (only one worth naming: $50 or more).
        public var cause: Cause?
        /// About how much more cash would bring back limits at your usual pace (0 when we can't tell).
        public var moveCents: Cents
        /// Where it could come from (never a protected goal's account), and by when.
        public var from: From?
        public var moveBy: Day

        static func of(_ input: EngineInput, f: Forecast, shortCents: Cents, until: Day, bindDate: Day, split: [EverydayCash.Share]) -> LeanWhy {
            let today = input.today
            let days = f.days
            // The bill today's limit has to leave room for (with card spending paid on its bill's due date).
            let low = max(0, days.firstIndex { $0.date == bindDate } ?? -1)
            let big = days.prefix(low + 1).flatMap { $0.items.filter { $0.cashEffectCents < 0 } }
                .stableSorted { $0.cashEffectCents < $1.cashEffectCents }.first
            // Only a payment worth naming (a $12 lunch on a tight day isn't the reason).
            let named = big.flatMap { -$0.cashEffectCents >= 5_000 ? $0 : nil }
            let moveBy = named.map { $0.date > today ? $0.date.adding(days: -1) : today } ?? today
            // The smallest move (in $50s) by that day that brings this pay period back to your usual pace.
            let pace = Patterns.spendModel(input, today: today)?.perDayCents ?? 0
            func rateWith(_ x: Int) -> Cents {
                var g = f
                g.days = days.map { d in
                    guard d.date >= moveBy else { return d }
                    var e = d
                    e.closingCents += x
                    return e
                }
                return Advisor.computeAllowance(g, split: split).current.dailyRateCents
            }
            var moveCents = 0
            if pace > 0 && rateWith(0) < pace {
                var lo = 0
                var hi = 1
                while hi < 4_000 && rateWith(hi * 5_000) < pace { hi *= 2 }
                while hi - lo > 1 {
                    let mid = (lo + hi) / 2
                    if rateWith(mid * 5_000) >= pace { hi = mid } else { lo = mid }
                }
                moveCents = rateWith(hi * 5_000) >= pace ? hi * 5_000 : 0
            }
            let protectedIds = Set(input.goals.filter { $0.protected == true }.compactMap(\.accountId))
            let from = input.accounts
                .filter { $0.kind == .savings && $0.archived != true && !protectedIds.contains($0.id) && ($0.balanceCents ?? 0) > 0 }
                .stableSorted { ($0.balanceCents ?? 0) > ($1.balanceCents ?? 0) }.first
            return LeanWhy(until: until, shortCents: shortCents,
                           cause: named.map { Cause(label: $0.label, cents: -$0.cashEffectCents, date: $0.date) },
                           moveCents: moveCents, from: from.map { From(id: $0.id, name: $0.name) },
                           moveBy: moveBy)
        }
    }

    public struct PayPeriodFree: Codable, Sendable, Hashable {
        public var start: Day
        public var end: Day
        public var freeCents: Cents
        public var perDayCents: Cents
    }

    /// dashboard.ts buildDashboard's limits: the advisor's plan with your plans set aside at what you plan to
    /// spend, everyday money shaped by your habits, later pay periods, and lean days when nothing's free.
    /// Without calendars connected, upcoming plans are unknown and a buffer is held back for them.
    public static func of(_ base: EngineInput, events cal: [CalendarEvent] = [], corrections: [CorrectionRow] = [],
                          sources: [CalendarSourceName] = [], calendarIncomplete: Bool = true) -> DayLimits {
        let input = cal.isEmpty ? base : base.withPlans(cal, corrections: corrections, sources: sources)
        let today = input.today
        let forecast90 = ForecastEngine.build(input, horizonDays: 90)
        var events = cal.isEmpty ? [] : EventViews.build(input, events: cal, corrections: corrections, sources: sources, from: today, to: forecast90.endDate)
        let planned = events.map { v in
            PlannedEvent(id: v.event.id, title: v.event.title, date: v.event.date, estimateCents: v.estimate.cents, estimateConfirmed: v.event.estimateConfirmed,
                         userCapCents: v.event.capCents, decision: v.event.decision, essential: v.event.essential, paymentAccountId: v.event.paymentAccountId,
                         duplicateOf: v.duplicate?.ofId, needsEstimate: v.estimate.needsInput)
        }
        let shape = DayShape.dayShape(input, today: today, until: forecast90.endDate)
        let leanMap = DayShape.leanDays(input, today: today, until: forecast90.endDate)
        var leanDates = Set<Day>()
        // Your budgets, day by day: each category's money on the days it really happens (category-days.ts).
        // Cash is still the ceiling: a pay period's free money follows this shape, and never gives a day more.
        let rhythms = CategoryDays.monthRhythms(input, today: today)
        var spentTodayBy: [String: Cents] = [:]
        for t in input.transactions {
            if t.date != today || t.status != .posted || t.direction != .outflow || t.flexible == false || t.excluded == true || Patterns.notSpendingTxn(t) { continue }
            spentTodayBy[CategoryDays.nameOf(t), default: 0] += t.amountCents
        }
        var monthStarts: [Day] = []
        var ms = today.startOfMonth
        while ms <= forecast90.endDate {
            monthStarts.append(ms)
            ms = ms.adding(months: 1)
        }
        let own = input.budgets ?? [:]
        let prefs = input.budgetPrefs ?? Budget.Prefs()
        func planCategory(_ v: EventView) -> String? {
            SmartEstimate.planCategory(title: v.event.title, category: v.event.category, estimateCategory: v.estimate.category)
        }
        let firstOut = input.transactions.filter { $0.direction == .outflow && $0.status == .posted }.map(\.date).min()
        let knownDays = firstOut.map { $0.days(until: today) } ?? 0
        func byCategory(_ plans: [Budget.MonthPlan]) -> (now: BudgetMonth, days: BudgetDays?) {
            let months = monthStarts.map { Budget.month(input, month: $0, own: own, plans: plans, prefs: prefs) }
            // Under six weeks of spending there's no rhythm to read yet: limits stay on the cash path.
            let has = knownDays >= 42 && months[0].everyday.categories.contains { $0.budgetCents > 0 }
            // A one-off bought today doesn't come off today's number: cash covers it (budget.ts).
            var spentToday = spentTodayBy
            for c in months[0].everyday.categories { if let o = c.oneOffTodayCents, o != 0 { spentToday[c.category] = max(0, (spentToday[c.category] ?? 0) - o) } }
            return (months[0], has ? CategoryDays.budgetDays(months, rhythms: rhythms, today: today, until: forecast90.endDate, spentToday: spentToday,
                                                             room: input.dayRoom ?? [:], later: (input.tripLater ?? [:]).filter { $0.value > today }) : nil)
        }
        // A first pass with each plan at what you plan to spend, to shape the cash; the final one follows the advisor below.
        let firstPass = byCategory(events.filter { $0.duplicate == nil }.map {
            Budget.MonthPlan(id: $0.event.id, title: $0.event.title, date: $0.event.date, cents: $0.plannedCents, category: planCategory($0))
        }).days
        var budgetWeights: [String: Double]?
        if let firstPass {
            var w: [String: Double] = [:]
            for (d, v) in firstPass.days { w[d] = Double(d == today.iso ? max(v.cents, firstPass.todayStartCents) : v.cents) }
            budgetWeights = w
        }
        var plan = Advisor.planDailySpending(input, forecast: forecast90, events: planned,
                                             options: PlanOptions(calendarIncomplete: calendarIncomplete, dayWeights: budgetWeights ?? shape?.weights, dayReasons: shape?.reasons))
        // The advisor's own set-aside per plan (the affordability check keeps it, so it can still say "tight").
        var suggestedCap: [String: Cents] = [:]
        for a in plan.advice { suggestedCap[a.eventId] = a.capCents }
        // A plan counts at what you plan to spend, everywhere (the cash forecast already does), not at the
        // advisor's suggested cap: that suggestion still shows as its status. On the website each plan's
        // advice is the advisor's own object, so this changes the plan's advice too.
        var adviceIndex: [String: Int] = [:]
        for (i, a) in plan.advice.enumerated() where adviceIndex[a.eventId] == nil { adviceIndex[a.eventId] = i }
        for v in events where v.duplicate == nil {
            guard let i = adviceIndex[v.event.id] else { continue }
            let d = v.event.decision
            plan.advice[i].capCents = d == .skip || d == .postpone ? 0 : max(plan.advice[i].capCents, v.plannedCents)
        }
        for k in events.indices { events[k].advice = adviceIndex[events[k].event.id].map { plan.advice[$0] } }
        do {
            var byDate: [Day: (cents: Cents, ids: [String])] = [:]
            for v in events {
                guard let a = v.advice, v.duplicate == nil else { continue }
                var e = byDate[v.event.date] ?? (0, [])
                e.cents += a.capCents
                if a.capCents > 0 { e.ids.append(v.event.id) }
                byDate[v.event.date] = e
            }
            let extra = plan.days.reduce(0) { $0 + max(0, (byDate[$1.date]?.cents ?? 0) - $1.eventCents) }
            let baseTotal = plan.days.reduce(0) { $0 + $1.baseCents }
            // What the plans now take comes out of the everyday money, in the same shape.
            let bases = extra > 0 ? Money.allocate(max(0, baseTotal - extra), weights: plan.days.map { Double(max(1, $0.baseCents)) }) : plan.days.map(\.baseCents)
            for i in plan.days.indices {
                let e = byDate[plan.days[i].date]
                plan.days[i].baseCents = bases[i]
                plan.days[i].eventCents = e?.cents ?? 0
                plan.days[i].eventIds = e?.ids ?? []
                plan.days[i].capCents = plan.days[i].baseCents + plan.days[i].eventCents
                plan.days[i].remainingCents = plan.days[i].capCents
            }
        }

        // Plan's usual everyday spending by day, so every answer's lowest point is the one Plan shows.
        let usualByDay = Patterns.spendModel(input, today: today).map { Patterns.predict($0, start: today, end: forecast90.endDate).byDay }
        // Each plan gets the same answer as "Can I afford it?", with its own cap already set aside.
        if !events.isEmpty {
            let nextPayday = forecast90.days.first { $0.date > today && $0.items.contains { $0.kind == .income && $0.cashEffectCents > 0 } }?.date
            let ctx = AffordContext(input: input, events: planned, calendarIncomplete: calendarIncomplete, nextPayday: nextPayday, usualByDay: usualByDay)
            let mainCard = input.accounts.first { $0.kind == .creditCard && $0.archived != true }
            for k in events.indices {
                let v = events[k]
                if v.duplicate != nil || v.plannedCents <= 0 || v.event.decision == .skip { continue }
                let reserved = suggestedCap[v.event.id] ?? 0
                let payCard = input.accounts.first { $0.id == v.event.paymentAccountId && $0.kind == .creditCard }
                events[k].checkDebit = Afford.check(ctx, AffordRequest(amountCents: v.plannedCents, date: v.event.date, paymentAccountId: payCard != nil ? nil : v.event.paymentAccountId, reservedCents: reserved, planId: v.event.id))
                let card = payCard ?? mainCard
                events[k].creditCardId = card?.id
                events[k].checkCredit = card.map { Afford.check(ctx, AffordRequest(amountCents: v.plannedCents, date: v.event.date, paymentAccountId: $0.id, reservedCents: reserved, planId: v.event.id)) }
                events[k].check = payCard != nil ? events[k].checkCredit : events[k].checkDebit
            }
        }

        var baselineByDay: [String: Cents] = [:]
        let pct = calendarIncomplete ? min(50, max(0, input.settings.unseenPlansBufferPct)) : 0
        var capOf: [String: Cents] = [:]
        var payPeriods: [PayPeriodFree] = []
        for a in plan.advice { capOf[a.eventId] = a.capCents }
        // A plan in a later pay period is saved up for across the pay periods up to it, by their days (dashboard.ts).
        let fut = Array(plan.allowance.periods.dropFirst())
        var spread = Array(repeating: 0, count: fut.count)
        for e in planned where (e.duplicateOf ?? "").isEmpty {
            let cap = capOf[e.id] ?? 0
            guard cap > 0, let k = fut.firstIndex(where: { e.date >= $0.start && e.date <= $0.end }) else { continue }
            let total = fut[0...k].reduce(0) { $0 + $1.days }
            var given = 0
            for j in 0..<k {
                let part = Advisor.floorDiv(cap * fut[j].days, max(1, total))
                spread[j] += part
                given += part
            }
            spread[k] += cap - given
        }
        // Then one steady level across the pay periods ahead, by days; the cut-short last stretch stays out (dashboard.ts).
        let shortLast = fut.count > 1 && fut[fut.count - 1].days < fut[fut.count - 2].days
        let evenN = shortLast ? fut.count - 1 : fut.count
        func poolOf(_ j: Int) -> Cents { max(0, fut[j].budgetCents - ForecastEngine.jsRound(Double(fut[j].budgetCents * pct) / 100) - spread[j]) }
        var evenPool = 0
        var evenDays = 0
        for j in 0..<evenN { evenPool += poolOf(j); evenDays += fut[j].days }
        let evened = fut.indices.map { j in j < evenN ? Advisor.floorDiv(evenPool * fut[j].days, max(1, evenDays)) : poolOf(j) }
        // Only when cash allows it: at each pay period's end, checking stays at or above your minimum (dashboard.ts).
        func closeOn(_ d: Day) -> Cents { forecast90.days.last(where: { $0.date <= d })?.closingCents ?? forecast90.startingCashCents }
        var spentSoFar = plan.days.reduce(0) { $0 + $1.baseCents + $1.eventCents }
        var fits = true
        for j in 0..<evenN {
            spentSoFar += evened[j]
            if closeOn(fut[j].end) - spentSoFar < forecast90.floorCents { fits = false; break }
        }
        let evenFree = fits ? evened : fut.indices.map { poolOf($0) }
        for (i, p) in plan.allowance.periods.enumerated() where i > 0 {
            let pool = evenFree[i - 1]
            let reserved = 0
            // The forecast's last stretch (cut short by the horizon) gets no more a day than the pay period before it.
            var free = max(0, pool - reserved)
            if i == plan.allowance.periods.count - 1, let prev = payPeriods.last, p.days < prev.start.days(until: prev.end) + 1 {
                free = min(free, prev.perDayCents * p.days)
            }
            payPeriods.append(PayPeriodFree(start: p.start, end: p.end, freeCents: free, perDayCents: Int((Double(free) / Double(max(1, p.days))).rounded(.down))))
            // Shaped by your weekday rhythm too (weekends where you really spend), and lean when nothing's free.
            var ds: [Day] = []
            var d = p.start
            while d <= p.end && d <= forecast90.endDate {
                ds.append(d)
                d = d.adding(days: 1)
            }
            let lean = free < 100 * ds.count
            // By your budgets' days when you have budgets (each category on the days it happens); otherwise even.
            let bw = ds.map { budgetWeights?[$0.iso] ?? 0 }
            let w = bw.contains(where: { $0 > 0 }) ? bw.map { max(0.1, $0) } : ds.map { _ in 1.0 }
            var tw = w.reduce(0, +)
            if tw == 0 { tw = 1 }
            // Lean: your usual needs for the stretch, spread evenly, so no day reads $0 beside a $69 one.
            let leanEach = Advisor.floorDiv(ds.reduce(0) { $0 + (leanMap[$1.iso]?.cents ?? 0) }, max(1, ds.count))
            for (k, d) in ds.enumerated() {
                baselineByDay[d.iso] = lean ? leanEach : Int((Double(free) * w[k] / tw).rounded(.down))
                if lean { leanDates.insert(d) }
            }
        }
        // This pay period with nothing free (under $1 a day): lean days, needs only, instead of $0.
        let curFree = plan.days.reduce(0) { $0 + $1.baseCents }
        if !plan.days.isEmpty && curFree < 100 * plan.days.count {
            let leanEach = Advisor.floorDiv(plan.days.reduce(0) { $0 + (leanMap[$1.date.iso]?.cents ?? 0) }, plan.days.count)
            for i in plan.days.indices {
                let d = plan.days[i]
                let l = leanMap[d.date.iso]
                let spent = d.date == today ? d.spentCents : 0
                plan.days[i].baseCents = max(0, leanEach - spent)
                plan.days[i].capCents = plan.days[i].baseCents + plan.days[i].eventCents
                plan.days[i].remainingCents = plan.days[i].capCents
                plan.days[i].reasons = l?.reasons
                plan.days[i].lean = true
                leanDates.insert(d.date)
            }
        }
        for d in plan.days { baselineByDay[d.date.iso] = d.baseCents }
        if let first = plan.days.first, let last = plan.days.last {
            payPeriods.insert(PayPeriodFree(start: first.date, end: last.date, freeCents: plan.days.reduce(0) { $0 + $1.baseCents }, perDayCents: last.baseCents), at: 0)
        }
        // On the website, today's cap is the first day itself, so it follows these changes.
        if let first = plan.days.first { plan.todayCap = first }
        let monthPlans = events.filter { $0.duplicate == nil }.map {
            Budget.MonthPlan(id: $0.event.id, title: $0.event.title, date: $0.event.date, cents: $0.advice?.capCents ?? 0, category: planCategory($0))
        }
        let final = byCategory(monthPlans)
        let st = SpendToday.of(final.now, today: today, cashCents: plan.todayCap.capCents,
                               cashTight: leanDates.contains(today) || plan.allowance.status == .shortfall,
                               spentTodayCents: plan.todayCap.spentCents, room: input.dayRoom ?? [:], byCategory: final.days)
        // Each day's limit in words: what each category gives it, and why (lean days keep their needs-only lines).
        var leanReasons: [String: [String]] = [:]
        if let b = final.days {
            for (d, v) in b.days where !v.parts.isEmpty {
                if let day = Day(iso: d), leanDates.contains(day) { continue }
                let limit = d == today.iso ? max(0, st.cents - st.plannedTodayCents) : baselineByDay[d]
                let why = CategoryDays.reasons(v, limit: limit)
                if !why.isEmpty { leanReasons[d] = why }
            }
            for i in plan.days.indices where plan.days[i].lean != true {
                if let why = leanReasons[plan.days[i].date.iso] { plan.days[i].reasons = why }
            }
            if let first = plan.days.first { plan.todayCap = first }
        }
        for d in leanDates { leanReasons[d.iso] = leanMap[d.iso]?.reasons ?? [] }
        let lean = leanDates.contains(today)
            ? LeanWhy.of(input, f: forecast90, shortCents: plan.allowance.shortfallCents,
                         until: forecast90.days.first { $0.date > today && !leanDates.contains($0.date) }?.date ?? forecast90.endDate,
                         bindDate: plan.allowance.bindDate, split: EverydayCash.paySplit(input))
            : nil
        return DayLimits(plan: plan, baselineByDay: baselineByDay, leanDates: leanDates, leanReasons: leanReasons, forecast90: forecast90,
                         events: events, planned: planned, payPeriods: payPeriods, usualByDay: usualByDay, lean: lean,
                         budgetDays: final.days, spend: st, budgetNow: final.now)
    }
}

extension DayLimits {
    /// One day in Today's strip: a firm limit this pay period, or a later estimate.
    public struct CapDay: Sendable, Hashable {
        public var cap: DayCap
        public var estimate: Bool
        public init(cap: DayCap, estimate: Bool) {
            self.cap = cap
            self.estimate = estimate
        }
    }

    /// dashboard.ts capDays: this pay period's firm days, then each later day's everyday limit plus what its
    /// plans set aside (an estimate until that pay period starts).
    public func capDays() -> [CapDay] {
        let firm = plan.days.map { CapDay(cap: $0, estimate: false) }
        let lastFirm = plan.days.last?.date ?? forecast90.startDate
        let shown = events.filter { $0.duplicate == nil }
        let later = forecast90.days.compactMap { d -> CapDay? in
            guard d.date > lastFirm, let base = baselineByDay[d.date.iso] else { return nil }
            let plans = shown.filter { $0.event.date == d.date && ($0.advice?.capCents ?? 0) > 0 }
            let eventCents = plans.reduce(0) { $0 + ($1.advice?.capCents ?? 0) }
            return CapDay(cap: DayCap(date: d.date, baseCents: base, eventCents: eventCents, capCents: base + eventCents, spentCents: 0,
                                      remainingCents: base + eventCents, eventIds: plans.map(\.event.id), reasons: leanReasons[d.date.iso],
                                      lean: leanDates.contains(d.date)),
                          estimate: true)
        }
        return firm + later
    }
}
