import Foundation

// Port of src/lib/view/plan-days.ts: Plan › Days. Every day ahead, one line each (its limit and where
// your balance lands), the lowest day, and, below your minimum, how much to move and by when.

public struct DayLimit: Codable, Sendable, Hashable {
    /// Left to spend (today: after what's already spent).
    public var cents: Cents
    /// This pay period's limit; later ones are a first look (~).
    public var firm: Bool
    public var reasons: [String]
    public var spent: Cents
}

/// A calendar plan on a day (none on the iPhone yet).
public struct DayPlan: Codable, Sendable, Hashable {
    public var id: String
    public var date: Day
    public var title: String
    public var cents: Cents
    public var capCents: Cents
    public var plannedCents: Cents

    public init(id: String, date: Day, title: String, cents: Cents, capCents: Cents, plannedCents: Cents) {
        self.id = id
        self.date = date
        self.title = title
        self.cents = cents
        self.capCents = capCents
        self.plannedCents = plannedCents
    }

    /// A plan as Day by day lists it (forecast-view.tsx): at the advisor's set-aside, else its estimate.
    public init(_ v: EventView) {
        self.init(id: v.event.id, date: v.event.date, title: v.event.title, cents: v.advice?.capCents ?? v.estimate.cents,
                  capCents: v.advice?.capCents ?? 0, plannedCents: v.plannedCents)
    }
}

public struct PlanDayRow: Codable, Sendable, Hashable, Identifiable {
    public var date: Day
    public var limit: DayLimit?
    /// End of day if you keep to your limits (card purchases leave cash with their statement).
    public var land: Cents?
    /// End of day at your usual pace.
    public var usualLand: Cents?
    /// What makes the day matter, in a few words: its plan, or its biggest bill or paycheck.
    public var label: String?
    public var plans: [DayPlan]
    public var hasIn: Bool
    public var hasOut: Bool
    public var tripLikely: Bool
    public var lean: Bool
    public var low: Bool
    /// Below your minimum from here: the move goes on this day.
    public var moveHere: Bool
    /// The day's everyday limit, plans aside (for its weekday history).
    public var everydayLimit: Cents
    public var id: Day { date }
}

public struct PlanDays: Codable, Sendable, Hashable {
    public struct Low: Codable, Sendable, Hashable {
        public var date: Day
        public var cents: Cents
    }

    public struct From: Codable, Sendable, Hashable {
        public var id: String
        public var name: String
    }

    public var rows: [PlanDayRow]
    /// The lowest day at your limits.
    public var limitsLow: Low
    /// To move so you stay above your minimum at your usual pace (0 when you do).
    public var need: Cents
    public var firstUnder: Day?
    public var moveBy: Day
    /// The savings to move it from (never a protected goal's account).
    public var from: From?
    /// The short list: two weeks, plus the lowest day when it's further out.
    public var short: [Day]
    /// A card bill not yet closed, at your limits: what's on it now and scheduled (the forecast item), plus
    /// the everyday spending and plans that go on it before it closes. By forecast item id.
    public var cardAtLimits: [String: CardBill] = [:]

    public struct CardBill: Codable, Sendable, Hashable {
        public var onCard: Cents
        public var toCome: Cents
    }

    /// What goes on a card's bill (due that day) at your limits: everyday spending and plans before it closes.
    static func toCome(_ cash: EverydayCash.Result, _ accountId: String, _ dueDate: Day) -> Cents {
        let k = EverydayCash.key(accountId, dueDate)
        return ForecastEngine.jsRound((cash.onStatement[k] ?? 0) + (cash.plansOnStatement[k] ?? 0))
    }

    /// plan-days.ts cardBillToCome: one card's bill at your limits, on top of what's on it now and scheduled.
    public static func cardBillToCome(_ input: EngineInput, _ f: Forecast, limits m: DayLimits, accountId: String, dueDate: Day) -> Cents {
        func baseOn(_ d: Day) -> Cents { m.plan.days.first { $0.date == d }?.baseCents ?? m.baselineByDay[d.iso] ?? 0 }
        return toCome(EverydayCash.compute(input, f, perDay: baseOn), accountId, dueDate)
    }

    public static func of(_ input: EngineInput, _ f: Forecast, real: [Cents], limits m: DayLimits, plans: [DayPlan] = [], spend st: SpendToday? = nil) -> PlanDays {
        let today = input.today
        var capOf: [Day: DayCap] = [:]
        for d in m.plan.days where capOf[d.date] == nil { capOf[d.date] = d }
        var indexOf: [Day: Int] = [:]
        for (i, d) in f.days.enumerated() where indexOf[d.date] == nil { indexOf[d.date] = i }
        func realOn(_ d: Day) -> Cents? { indexOf[d].map { real[$0] } }
        // Lands at: your balance that night if you keep to your limits (the plan), with card purchases
        // leaving cash when their statement is paid. With a budget, a day's everyday amount is the lower of
        // cash's and the budget's pace (spend-today.ts).
        func cashBase(_ d: Day) -> Cents { m.plan.days.first { $0.date == d }?.baseCents ?? m.baselineByDay[d.iso] ?? 0 }
        let todayEvents = m.plan.days.first { $0.date == today }?.eventCents ?? 0
        func baseOn(_ d: Day) -> Cents {
            d == today ? max(0, SpendToday.paceLimit(st, today: today, date: d, base: cashBase(d), event: todayEvents) - todayEvents)
                : SpendToday.paceLimit(st, today: today, date: d, base: cashBase(d), event: 0)
        }
        let cash = EverydayCash.compute(input, f, perDay: baseOn)
        var atLimits: [Day: Cents] = [:]
        var low: (Day, Double) = (f.days[0].date, .infinity)
        for (i, d) in f.days.enumerated() {
            let v = d.closingCents - cash.cumulative[i]
            if atLimits[d.date] == nil { atLimits[d.date] = v }
            if Double(v) < low.1 { low = (d.date, Double(v)) }
        }
        // Below your minimum at your usual pace (the cautious view): how much to move, from where, by when.
        var usualLow: Low?
        for d in f.days {
            if let v = realOn(d.date), usualLow == nil || v < usualLow!.cents { usualLow = Low(date: d.date, cents: v) }
        }
        // The first day under your minimum is when money has to be there; it's sized to cover the lowest
        // point after it, so one move covers every dip.
        var firstUnder: Day?
        if let u = usualLow, u.cents < f.floorCents {
            firstUnder = f.days.first { realOn($0.date).map { $0 < f.floorCents } ?? false }?.date ?? u.date
        }
        let need = firstUnder != nil && usualLow != nil ? Int((Double(f.floorCents - usualLow!.cents) / 5_000).rounded(.up)) * 5_000 : 0
        let protectedIds = Set(input.goals.filter { $0.protected == true }.compactMap(\.accountId))
        let fromAcct = need != 0
            ? input.accounts.filter { $0.kind == .savings && $0.archived != true && !protectedIds.contains($0.id) && ($0.balanceCents ?? 0) > 0 }
                .stableSorted { ($0.balanceCents ?? 0) > ($1.balanceCents ?? 0) }.first
            : nil
        var moveBy = firstUnder.map { $0.adding(days: -1) } ?? today
        while moveBy > today && moveBy.nextBusinessDay != moveBy { moveBy = moveBy.adding(days: -1) }
        if moveBy < today { moveBy = today }
        func plansOn(_ d: Day) -> [DayPlan] { plans.filter { $0.date == d } }
        func limit(_ d: Day) -> DayLimit? {
            if let c = capOf[d] {
                return DayLimit(cents: SpendToday.paceLimit(st, today: today, date: d, base: c.baseCents, event: c.eventCents), firm: true,
                                reasons: c.reasons ?? [], spent: c.date == today ? c.spentCents : 0)
            }
            guard let base = m.baselineByDay[d.iso] else { return nil }
            return DayLimit(cents: SpendToday.paceLimit(st, today: today, date: d, base: base, event: plansOn(d).reduce(0) { $0 + $1.capCents }),
                            firm: false, reasons: m.leanReasons[d.iso] ?? [], spent: 0)
        }
        let rows = f.days.map { d -> PlanDayRow in
            let l = limit(d.date)
            let ps = plansOn(d.date)
            let big = d.items.stableSorted { abs($0.cashEffectCents) > abs($1.cashEffectCents) }.first
            let bigLabel = big.flatMap { abs($0.cashEffectCents) >= 2_500 ? $0.label : nil }
            return PlanDayRow(
                date: d.date,
                limit: l,
                land: atLimits[d.date] ?? realOn(d.date),
                usualLand: realOn(d.date),
                label: ps.first { $0.plannedCents > 0 }?.title ?? bigLabel,
                plans: ps.filter { $0.plannedCents > 0 || $0.capCents > 0 },  // a work meeting is not a money item
                hasIn: d.items.contains { $0.cashEffectCents > 0 },
                // A bill or payment, not everyday spending already done (a lunch isn't a bill).
                hasOut: d.items.contains { $0.cashEffectCents < 0 && !($0.source == .oneTime && $0.kind == .expense) },
                // A likely shop, unless that day already has it scheduled: the open day shows the same.
                tripLikely: l?.reasons.contains { reason in
                    guard let at = reason.range(of: " likely") else { return false }
                    let what = reason[..<at.lowerBound].lowercased()
                    return !(d.items + d.nonCashItems).contains { ($0.category ?? "").lowercased() == what || $0.label.lowercased().contains(what) }
                } ?? false,
                lean: m.leanDates.contains(d.date),
                low: d.date == low.0,
                moveHere: need > 0 && firstUnder == d.date,
                everydayLimit: l.map { max(0, $0.cents + $0.spent - ps.reduce(0) { $0 + $1.capCents }) } ?? 0
            )
        }
        // The short list always shows the lowest day, even when it's further out.
        let lowIdx = f.days.firstIndex { $0.date == low.0 } ?? -1
        let short = (lowIdx >= 14 ? Array(f.days.prefix(13)) + [f.days[lowIdx]] : Array(f.days.prefix(14))).map(\.date)
        var cardAtLimits: [String: CardBill] = [:]
        let items = f.days.flatMap(\.items)
        for c in f.cards {
            for st in c.statements {
                let more = toCome(cash, c.accountId, st.dueDate)
                let id = "card:\(c.accountId):\(st.closingDate.iso)"
                if let item = items.first(where: { $0.id == id }), more > 0 { cardAtLimits[id] = CardBill(onCard: -item.cashEffectCents, toCome: more) }
            }
        }
        return PlanDays(rows: rows, limitsLow: Low(date: low.0, cents: Int(low.1)), need: need, firstUnder: firstUnder, moveBy: moveBy,
                        from: fromAcct.map { From(id: $0.id, name: $0.name) }, short: short, cardAtLimits: cardAtLimits)
    }
}

/// plan-days.ts roomSuggestion: a weekday that keeps running over its limit (4+ of the last 6, by $15+ and a
/// quarter more) is offered more room, taken a little from the other days. Only a suggestion; a weekday you
/// answered (yes or no) isn't offered again. The biggest gap in the week ahead wins.
public struct RoomSuggestion: Codable, Sendable, Hashable {
    /// 0 = Sunday.
    public var weekday: Int
    /// The next one of them.
    public var date: Day
    /// What that weekday usually comes to (your last six).
    public var typical: Cents
    /// Its everyday limit now.
    public var limit: Cents
    /// How much more of a share it would get.
    public var mult: Double

    public static func of(_ input: EngineInput, today: Day, rows: [PlanDayRow]) -> RoomSuggestion? {
        let room = input.dayRoom ?? [:]
        var best: RoomSuggestion?
        for r in rows.dropFirst().prefix(7) {
            if r.limit == nil || r.lean || r.everydayLimit <= 0 { continue }
            let wd = r.date.weekday
            if room[String(wd)] != nil { continue }
            guard let pw = PastWeekdays.of(input.transactions, today: today, date: r.date, everydayLimit: r.everydayLimit), pw.within <= 2 else { continue }
            let gap = pw.typical - r.everydayLimit
            if gap < 1_500 || Double(pw.typical) < Double(r.everydayLimit) * 1.25 { continue }
            if let b = best, gap <= b.typical - b.limit { continue }
            let mult = min(2, Double(ForecastEngine.jsRound(Double(pw.typical) / Double(r.everydayLimit) * 10)) / 10)
            best = RoomSuggestion(weekday: wd, date: r.date, typical: pw.typical, limit: r.everydayLimit, mult: mult)
        }
        return best
    }

    /// "Saturdays", for the copy.
    public var dayName: String { DayShape.wd[weekday] }
}

/// How that weekday usually goes: your last six of them, against this day's everyday limit (plans aside).
public struct PastWeekdays: Codable, Sendable, Hashable {
    public struct Entry: Codable, Sendable, Hashable, Identifiable {
        public var date: Day
        public var needs: Cents
        public var extras: Cents
        public var total: Cents
        public var id: Day { date }
    }

    public var days: [Entry]
    /// The typical day: the median, so one big day doesn't set it.
    public var typical: Cents
    /// How many of the six stayed within the limit.
    public var within: Int
    /// Bars are scaled to this: ordinary days, so one far bigger day reaches the top.
    public var scale: Double

    /// Null when none of them had any spending.
    public static func of(_ txns: [OneTimeTransaction], today: Day, date: Day, everydayLimit: Cents) -> PastWeekdays? {
        var last = today.adding(days: -1)
        while last.weekday != date.weekday { last = last.adding(days: -1) }
        let dates = (0..<6).map { k in last.adding(days: -7 * (5 - k)) }
        func counts(_ t: OneTimeTransaction) -> Bool {
            t.status == .posted && t.direction == .outflow && t.flexible != false && (t.calendarEventId ?? "").isEmpty && t.excluded != true && !Patterns.notSpendingTxn(t)
        }
        let days = dates.map { d -> Entry in
            let on = txns.filter { $0.date == d && counts($0) }
            let needs = on.filter(Insights.isNeedTxn).reduce(0) { $0 + $1.amountCents }
            let total = on.reduce(0) { $0 + $1.amountCents }
            return Entry(date: d, needs: needs, extras: total - needs, total: total)
        }
        if days.allSatisfy({ $0.total == 0 }) { return nil }
        let v = days.map(\.total).sorted()
        let typical = ForecastEngine.jsRound(Double(v[2] + v[3]) / 2)
        let sorted = days.map(\.total).sorted(by: >)
        let scale = max(Double(everydayLimit) * 1.25, Double(sorted[0] > sorted[1] * 2 ? sorted[1] : sorted[0]), 1)
        return PastWeekdays(days: days, typical: typical, within: days.filter { $0.total <= everydayLimit + 100 }.count, scale: scale)
    }
}
