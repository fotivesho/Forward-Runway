import Foundation

// Port of src/lib/engine/afford.ts (checkAffordability, previewOption), card-room.ts (cardRoomFor),
// everyday-cash.ts (everydayPaySplit, everydayCash) and spending.ts avgDailyCardSpend. Line for line,
// checked against the web with golden fixtures (AffordTests).

// MARK: - Card spending and when everyday money leaves cash

extension Spending {
    /// Average everyday spending per day on one card over the lookback (at least a 14-day span).
    public static func avgDailyCardSpend(_ input: EngineInput, cardId: String, lookbackDays: Int = 56) -> Cents {
        let from = input.today.adding(days: -lookbackDays)
        let to = input.today.adding(days: -1)
        let txns = input.transactions.filter { $0.accountId == cardId && isFlexibleSpend($0) && $0.date >= from && $0.date <= to }
        if txns.isEmpty { return 0 }
        let first = txns.reduce(to) { $1.date < $0 ? $1.date : $0 }
        let span = max(14, first.days(until: to) + 1)
        return ForecastEngine.jsRound(Double(txns.reduce(0) { $0 + $1.amountCents }) / Double(span))
    }
}

public enum EverydayCash {
    public struct Share: Sendable, Hashable {
        public var accountId: String
        public var share: Double
    }

    /// How everyday purchases are paid: each card's share (the rest is debit, leaving cash that day).
    public static func paySplit(_ input: EngineInput) -> [Share] {
        let pref = input.everydayPay ?? "auto"
        let cards = input.accounts.filter { $0.kind == .creditCard && $0.archived != true }
        if pref == "debit" { return [] }
        if let chosen = cards.first(where: { $0.id == pref }) { return [Share(accountId: chosen.id, share: 1)] }
        let total = Spending.baseline(input).avgDailyCents
        if total <= 0 { return [] }
        let split = cards
            .map { Share(accountId: $0.id, share: min(1, Double(Spending.avgDailyCardSpend(input, cardId: $0.id)) / Double(total))) }
            .filter { $0.share > 0.02 }
        let sum = split.reduce(0.0) { $0 + $1.share }
        return sum > 1 ? split.map { Share(accountId: $0.accountId, share: $0.share / sum) } : split
    }

    public struct Result: Sendable {
        /// Running total taken out of cash by each forecast day (everyday spending and plans).
        public var cumulative: [Cents]
        public var plansCumulative: [Cents]
        /// "cardId|YYYY-MM-DD due date" → everyday spending landing on that statement.
        public var onStatement: [String: Double]
        public var plansOnStatement: [String: Double]
    }

    static func key(_ accountId: String, _ due: Day) -> String { accountId + "|" + due.iso }

    /// When everyday spending and calendar plans actually leave cash: debit the same day, card purchases on
    /// the due date of the statement they land on.
    public static func compute(_ input: EngineInput, _ f: Forecast, perDay: (Day) -> Cents) -> Result {
        let split = paySplit(input)
        let cardShare = split.reduce(0.0) { $0 + $1.share }
        var index: [Day: Int] = [:]
        for (i, d) in f.days.enumerated() { index[d.date] = i }
        var out = [Double](repeating: 0, count: f.days.count)
        var onStatement: [String: Double] = [:]
        for (i, d) in f.days.enumerated() {
            let amt = perDay(d.date)
            if amt == 0 { continue }
            out[i] += Double(amt) * (1 - cardShare)
            for x in split {
                guard let st = f.cards.first(where: { $0.accountId == x.accountId })?.statements.first(where: { $0.closingDate >= d.date }) else { continue }
                let part = Double(amt) * x.share
                let k = key(x.accountId, st.dueDate)
                onStatement[k] = (onStatement[k] ?? 0) + part
                if let j = index[st.payDate] { out[j] += part }
            }
        }
        var plansOut = [Double](repeating: 0, count: f.days.count)
        var plansOnStatement: [String: Double] = [:]
        func toCard(_ accountId: String, _ date: Day, _ cents: Double) {
            guard let st = f.cards.first(where: { $0.accountId == accountId })?.statements.first(where: { $0.closingDate >= date }) else { return }
            let k = key(accountId, st.dueDate)
            plansOnStatement[k] = (plansOnStatement[k] ?? 0) + cents
            if let j = index[st.payDate] { plansOut[j] += cents }
        }
        for p in input.plans ?? [] {
            guard let i = index[p.date] else { continue }
            let own = p.paymentAccountId.flatMap { id in id.isEmpty ? nil : input.accounts.first { $0.id == id } }
            if let own, own.kind == .creditCard {
                toCard(own.id, p.date, Double(p.cents))
            } else if own != nil {
                plansOut[i] += Double(p.cents)
            } else {
                plansOut[i] += Double(p.cents) * (1 - cardShare)
                for x in split { toCard(x.accountId, p.date, Double(p.cents) * x.share) }
            }
        }
        var run = 0.0
        var runPlans = 0.0
        var cumulative: [Cents] = []
        var plansCumulative: [Cents] = []
        for k in out.indices {
            run += out[k] + plansOut[k]
            cumulative.append(ForecastEngine.jsRound(run))
            runPlans += plansOut[k]
            plansCumulative.append(ForecastEngine.jsRound(runPlans))
        }
        return Result(cumulative: cumulative, plansCumulative: plansCumulative, onStatement: onStatement, plansOnStatement: plansOnStatement)
    }

    /// Everyday spending for a day, the same estimate the web's max and usual-low use.
    static func perDay(_ input: EngineInput) -> (Day) -> Cents {
        let b = Spending.baseline(input)
        return { d in b.reliable ? b.byWeekday[d.weekday] : b.avgDailyCents }
    }
}

// MARK: - Card room (max card bill)

public struct CardRoomLine: Codable, Sendable, Hashable {
    public var label: String
    public var cents: Cents
    public var note: String?

    public init(label: String, cents: Cents, note: String? = nil) {
        self.label = label
        self.cents = cents
        self.note = note
    }
}

public struct CardRoomResult: Codable, Sendable, Hashable {
    public var due: Day
    /// The bill as scheduled (actual statement, or the expected one if it hasn't closed).
    public var billCents: Cents
    public var projected: Bool
    public var lines: [CardRoomLine]
    /// The biggest bill you can pay that day from the money you'll have. The sum of `lines`.
    public var maxCents: Cents
    public struct Parts: Codable, Sendable, Hashable {
        public var scheduledCents: Cents
        public var plansCents: Cents
        public var everydayCents: Cents
    }
    /// The bill's parts: as scheduled (on the card, and card bills and subscriptions due on it), plans on it, everyday spending on it.
    public var parts: Parts
    /// Money you've planned to move in from savings before the due date (counted, on its own line).
    public var savingsInCents: Cents
}

public enum CardRoom {
    /// view/card-room.ts usualDays: usual everyday spending by day for the 90 days ahead; nil without enough history.
    public static func usualDays(_ input: EngineInput) -> [Day: Cents]? {
        Patterns.spendModel(input, today: input.today).map { Patterns.predict($0, start: input.today, end: input.today.adding(days: 90)).byDay }
    }

    /// The one "max card bill": cash, plus paychecks before the due date, minus every other bill, card payment
    /// and plan before then, usual everyday spending until then, what's still needed until the next payday,
    /// and your minimum.
    public static func forCard(_ input: EngineInput, accountId: String, forecast: Forecast? = nil, usualByDay: [Day: Cents]? = nil) -> [CardRoomResult] {
        let f = forecast ?? ForecastEngine.build(input, horizonDays: 90)
        guard let card = f.cards.first(where: { $0.accountId == accountId }) else { return [] }
        // Usual everyday spending by day: the one model Plan and "Can I afford it?" use when there is one (it leaves
        // out categories that already repeat as bills); else the plain weekday average.
        let cash = EverydayCash.compute(input, f, perDay: usualByDay.map { m in { m[$0] ?? 0 } } ?? EverydayCash.perDay(input))
        let real = f.days.enumerated().map { i, d in d.closingCents - cash.cumulative[i] }
        var out: [CardRoomResult] = []
        let statements = card.statements.filter { $0.dueDate >= input.today && $0.payDate <= f.endDate && $0.autoPaymentCents > 0 }.prefix(3)
        for st in statements {
            let pay = st.payDate
            guard let di = f.days.firstIndex(where: { $0.date == pay }) else { continue }
            func isBill(_ it: ForecastItem) -> Bool {
                it.kind == .cardPayment && it.date == pay && it.postings.contains { $0.accountId == accountId } && it.postings.count > 1
            }
            let k = EverydayCash.key(accountId, st.dueDate)
            let onCard = ForecastEngine.jsRound(cash.onStatement[k] ?? 0)
            let plansOnCard = ForecastEngine.jsRound(cash.plansOnStatement[k] ?? 0)
            let scheduled = -f.days[di].items.filter(isBill).reduce(0) { $0 + $1.cashEffectCents }
            let bill = scheduled + onCard + plansOnCard
            var paydays = 0
            var savingsIn = 0
            var bills = 0
            for i in 0...di {
                for it in f.days[i].items {
                    if isBill(it) { continue }
                    // Money coming in counts whatever its source; moves from savings get their own line.
                    if it.cashEffectCents > 0 && (it.kind == .transfer || it.kind == .savingsTransfer) { savingsIn += it.cashEffectCents }
                    else if it.cashEffectCents > 0 { paydays += it.cashEffectCents } else { bills += -it.cashEffectCents }
                }
            }
            let plansBy = max(0, cash.plansCumulative[di] - plansOnCard)
            let usual = max(0, cash.cumulative[di] - cash.plansCumulative[di] - onCard)
            let beforeBill = f.startingCashCents + paydays + savingsIn - bills - usual
            // Your minimum has to hold for the rest of the forecast (as "Can I afford it?" checks), not just to the next payday.
            let lowAfter = real[di...].min()!
            // The lowest day is already net of plans, so plans before the bill (their own line below) come off here, not twice.
            let stillNeeded = max(0, beforeBill - plansBy - bill - lowAfter)
            let md = st.dueDate.short
            let lines = [
                CardRoomLine(label: "Cash now", cents: f.startingCashCents),
                CardRoomLine(label: "Paychecks by \(md)", cents: paydays),
            ] + (savingsIn > 0 ? [CardRoomLine(label: "Moving in from savings", cents: savingsIn)] : []) + [
                CardRoomLine(label: "Bills & card payments before then", cents: -bills),
                CardRoomLine(label: "Plans before then", cents: -plansBy),
                CardRoomLine(label: "Everyday until then", cents: -usual),
                CardRoomLine(label: "Kept for your lowest day ahead", cents: -stillNeeded),
                CardRoomLine(label: "Your minimum", cents: -f.floorCents),
            ]
            out.append(CardRoomResult(due: st.dueDate, billCents: bill, projected: st.isProjected, lines: lines, maxCents: lines.reduce(0) { $0 + $1.cents },
                                      parts: .init(scheduledCents: scheduled, plansCents: plansOnCard, everydayCents: onCard), savingsInCents: savingsIn))
        }
        return out
    }
}

// MARK: - Can I afford it?

public enum AffordVerdict: String, Codable, Sendable {
    case yes
    case yesWithPlan = "yes_with_plan"
    case notYet = "not_yet"
}

public struct AffordAction: Codable, Sendable, Hashable {
    public enum Kind: String, Codable, Sendable {
        case go, move, lean, goal, cheaper, wait
        case skipPlan = "skip_plan"
        case holdOff = "none"
    }

    public struct Move: Codable, Sendable, Hashable {
        public var fromAccountId: String
        public var cents: Cents
    }

    /// What doing it changes, so the app can do it in one tap.
    public struct Apply: Codable, Sendable, Hashable {
        public var moves: [Move]?
        public var date: Day?
        public var skipEventIds: [String]?
        public var freesCents: Cents?
        public var capCents: Cents?
        public var newDate: Day?
        public var paymentAccountId: String?

        public init(moves: [Move]? = nil, date: Day? = nil, skipEventIds: [String]? = nil, freesCents: Cents? = nil, capCents: Cents? = nil, newDate: Day? = nil, paymentAccountId: String? = nil) {
            self.moves = moves
            self.date = date
            self.skipEventIds = skipEventIds
            self.freesCents = freesCents
            self.capCents = capCents
            self.newDate = newDate
            self.paymentAccountId = paymentAccountId
        }
    }

    public var kind: Kind
    public var title: String
    /// The trade-off, in plain words.
    public var detail: String
    public var apply: Apply?
}

public struct AffordCheck: Codable, Sendable, Hashable {
    public struct Room: Codable, Sendable, Hashable {
        public var start: Day
        public var end: Day
        public var before: Cents
        public var after: Cents
        public var shortfall: Cents
        /// A small amount taken from the next pay period(s) in a plain "yes".
        public var borrowed: Cents
        /// In cash: your usual everyday spending from today to the end of this pay period.
        public var usualAhead: Cents?
        /// In cash: the part of a savings move that keeps half of that for everyday things (on top of the shortfall).
        public var keep: Cents? = nil
        /// In cash: the part covered by the extra money already in checking (past spare cash, at your minimum or above).
        public var cushion: Cents? = nil
    }

    public struct Lows: Codable, Sendable, Hashable {
        public var before: LowPoint
        public var after: LowPoint
    }

    public struct Cash: Codable, Sendable, Hashable {
        public var date: Day
        public var viaCard: String?
        public var statementCloses: Day?
        public var beyondHorizon: Bool
    }

    public struct Card: Codable, Sendable, Hashable {
        public var name: String
        public var due: Day
        public var closes: Day
        /// Already on the card for this statement.
        public var onCardCents: Cents
        /// Usual everyday card spending still to come before it closes.
        public var typicalCents: Cents
        public var usualCents: Cents
        public var withCents: Cents
        /// The biggest statement you can pay in full on the due date without savings.
        public var capCents: Cents
        /// How max adds up, line by line.
        public var capLines: [CardRoomLine]?
    }

    public var verdict: AffordVerdict
    public var headline: String
    /// Free flexible money in the pay period when the cash leaves, before and after.
    public var room: Room
    public var lowest: Lows
    /// The same, with usual everyday spending in it.
    public var lowestUsual: Lows?
    public var floorCents: Cents
    /// Cash already dips under your minimum without this purchase (not this purchase's doing).
    public var alreadyShort: LowPoint?
    /// With this purchase and your usual everyday spending: the first day checking goes below $0 (an overdraft), if any.
    public var belowZero: LowPoint? = nil
    /// The biggest thing going out that day, so the overdraft date has a reason ("the Visa Rewards bill").
    public var zeroCause: ZeroCause? = nil
    public struct ZeroCause: Codable, Sendable, Hashable {
        public var label: String
        public var kind: String
        public var cents: Cents
        public var date: Day?
    }
    /// When the money actually leaves cash.
    public var cash: Cash
    public var card: Card?
    public var action: AffordAction
    public var alternatives: [AffordAction]
    public var plan: PurchasePlan
    /// What was already set aside for it in your daily limits (the request's reservedCents), for showing spare cash with it.
    public var reservedCents: Cents? = nil
}

public struct AffordContext: Sendable, Hashable {
    public var input: EngineInput
    public var events: [PlannedEvent]
    public var calendarIncomplete: Bool
    public var nextPayday: Day?
    /// Usual everyday spending by day, as Plan's "with usual spending" line has it: when given, the
    /// lowest point here is the same one Plan shows.
    public var usualByDay: [Day: Cents]?

    public init(input: EngineInput, events: [PlannedEvent] = [], calendarIncomplete: Bool, nextPayday: Day? = nil, usualByDay: [Day: Cents]? = nil) {
        self.input = input
        self.events = events
        self.calendarIncomplete = calendarIncomplete
        self.nextPayday = nextPayday
        self.usualByDay = usualByDay
    }
}

public struct AffordRequest: Codable, Sendable, Hashable {
    public var amountCents: Cents
    public var date: Day
    public var paymentAccountId: String?
    /// Checking one of your own calendar plans: the amount its cap already sets aside.
    public var reservedCents: Cents?
    /// Checking one of your own calendar plans: its id, so the lowest point is worked out without it, then with it (never twice).
    public var planId: String?

    public init(amountCents: Cents, date: Day, paymentAccountId: String? = nil, reservedCents: Cents? = nil, planId: String? = nil) {
        self.amountCents = amountCents
        self.date = date
        self.paymentAccountId = paymentAccountId
        self.reservedCents = reservedCents
        self.planId = planId
    }
}

public enum Afford {
    /// "$790" when the amount is whole dollars, "$66.52" otherwise.
    static func money(_ c: Cents) -> String {
        if c % 100 == 0 { return "$" + (c < 0 ? "-" : "") + Money.grouped((c / 100).magnitude) }
        return Money.format(c)
    }

    static func range(_ a: Day, _ b: Day) -> String { a == b ? a.short : "\(a.short)–\(b.short)" }

    static let months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]

    static func ceilDiv(_ x: Double) -> Int { Int(x.rounded(.up)) }

    private struct Pot {
        var start: Day
        var end: Day
        var days: Int
        var free: Cents
        var plans: [(advice: EventAdvice, event: PlannedEvent)]
    }

    public static func check(_ ctx: AffordContext, _ req: AffordRequest) -> AffordCheck {
        // One of your own plans is already in the usual line (cash and card): check it with that left out, so it
        // isn't counted twice (once there, once as the purchase).
        let ownIndex = req.planId.flatMap { id in ctx.input.plans?.firstIndex { $0.id == id } }
        var input = ctx.input
        if let ownIndex { input.plans?.remove(at: ownIndex) }
        let reserved = max(0, req.reservedCents ?? 0)
        let amt = max(0, req.amountCents - reserved)
        let plan = Purchase.plan(input, PurchaseRequest(label: "Purchase", amountCents: max(1, amt), date: req.date, paymentAccountId: req.paymentAccountId))
        let item = Purchase.item(input, PurchaseRequest(label: "Purchase", amountCents: amt, date: req.date, paymentAccountId: req.paymentAccountId))
        let floor = input.settings.cashFloorCents

        // The pots: free flexible money per pay period (after plans already budgeted).
        let base = ForecastEngine.build(input, horizonDays: 90)
        let dp = Advisor.planDailySpending(input, forecast: base, events: ctx.events, options: PlanOptions(calendarIncomplete: ctx.calendarIncomplete))
        let periods = dp.allowance.periods
        let pct = ctx.calendarIncomplete ? min(50, max(0, input.settings.unseenPlansBufferPct)) : 0
        let eventsById = Dictionary(ctx.events.map { ($0.id, $0) }, uniquingKeysWith: { _, b in b })
        // Each plan counts at what you plan to spend (as Today, Plan and Add a plan count it), not at a lower
        // suggestion: a plan the advisor would skip still takes its money until you skip it.
        let planned = dp.advice.compactMap { a in eventsById[a.eventId].map { e -> (advice: EventAdvice, event: PlannedEvent) in
            var a = a
            a.capCents = e.decision == .skip || e.decision == .postpone ? 0 : max(a.capCents, e.userCapCents ?? e.estimateCents)
            return (advice: a, event: e)
        } }.filter { $0.advice.capCents > 0 }
        let pots: [Pot] = periods.enumerated().map { i, p in
            let pool = i == 0 ? dp.poolCents : p.budgetCents - ForecastEngine.jsRound(Double(p.budgetCents * pct) / 100)
            let plans = planned.filter { $0.event.date >= p.start && $0.event.date <= p.end }
            let reservedForPlans = plans.reduce(0) { $0 + $1.advice.capCents }
            return Pot(start: i == 0 ? max(p.start, input.today) : p.start, end: p.end, days: p.days, free: max(0, pool - reservedForPlans), plans: plans)
        }

        // When does the cash leave?
        let payAcct = req.paymentAccountId.flatMap { id in id.isEmpty ? nil : input.accounts.first { $0.id == id } }
        var cash = AffordCheck.Cash(date: req.date, viaCard: nil, statementCloses: nil, beyondHorizon: false)
        var card: AffordCheck.Card?
        if let payAcct, payAcct.kind == .creditCard {
            cash.viaCard = payAcct.name
            if let stmtNow = base.cards.first(where: { $0.accountId == payAcct.id })?.statements.first(where: { $0.closingDate >= req.date }) {
                cash.date = stmtNow.payDate
                cash.statementCloses = stmtNow.closingDate
                cash.beyondHorizon = stmtNow.payDate > base.endDate
                let daysLeftInCycle = max(0, input.today.days(until: stmtNow.closingDate))
                let typical = Spending.avgDailyCardSpend(input, cardId: payAcct.id) * daysLeftInCycle
                let usual = stmtNow.balanceCents + typical
                card = AffordCheck.Card(name: payAcct.name, due: stmtNow.dueDate, closes: stmtNow.closingDate, onCardCents: stmtNow.balanceCents,
                                        typicalCents: typical, usualCents: usual, withCents: usual + req.amountCents, capCents: usual, capLines: nil)
            } else {
                cash.beyondHorizon = true
            }
        }

        let found = pots.firstIndex { cash.date >= $0.start && cash.date <= $0.end }
        let potIndex = cash.beyondHorizon || found == nil ? pots.count - 1 : found!
        let pot = pots[potIndex]
        let withPurchase = ForecastEngine.build(input, horizonDays: 90, extraItems: [item])
        let floorShortBefore = max(0, floor - base.lowest.cents)
        let floorShort = max(0, floor - withPurchase.lowest.cents - floorShortBefore)
        let onCard = card != nil && !cash.beyondHorizon
        if onCard, let payAcct {
            let r = CardRoom.forCard(input, accountId: payAcct.id, forecast: base, usualByDay: ctx.usualByDay).first { $0.due == card!.due }
            if let r {
                // The bill as Accounts shows it, so "becomes $X" is that bill plus this purchase.
                card!.usualCents = r.billCents
                card!.typicalCents = max(0, r.billCents - card!.onCardCents)
                card!.withCents = r.billCents + req.amountCents
            }
            card!.capCents = (r.map(\.maxCents) ?? card!.usualCents + pot.free) + reserved
            if let r {
                card!.capLines = reserved != 0 ? r.lines + [CardRoomLine(label: "Already set aside for this plan", cents: reserved)] : r.lines
            }
        }
        // In cash it also has to fit the cash that's spare that day: everyday spending on a card is paid later,
        // so the money in the pot isn't all in your account yet.
        let di = base.days.firstIndex { $0.date == req.date }
        let spareCash = payAcct?.kind == .creditCard || di == nil ? pot.free : (dp.allowance.cashRoomCents[di!] ?? pot.free)
        let free = min(pot.free, spareCash)
        let shortfall = onCard ? max(0, card!.withCents - card!.capCents) : max(0, amt - free)
        var room = AffordCheck.Room(start: pot.start, end: pot.end, before: free, after: max(0, free - amt), shortfall: shortfall, borrowed: 0)
        // In cash, what you usually spend on everyday things until this pay period ends: a yes that leaves less
        // than that only holds if you spend less, so it's shown as needing a change (AffordText.shownVerdict).
        if !onCard {
            let per: (Day) -> Cents = ctx.usualByDay.map { m in { m[$0] ?? 0 } } ?? EverydayCash.perDay(input)
            var usual: Cents = 0
            var d = max(pot.start, input.today)
            while d <= pot.end { usual += per(d); d = d.adding(days: 1) }
            room.usualAhead = usual
        }
        // In cash, a purchase has to leave half your usual everyday spending until payday to be a clean fit; what it
        // leaves short of that (on top of any shortfall) is part of the change: from savings, or by spending less.
        let keepHalf: Cents = room.usualAhead.map { !(reserved > 0 && amt == 0) ? Cents((Double($0) / 2).rounded(.up)) : 0 } ?? 0
        let keepShort = max(0, keepHalf - max(0, free - amt))
        let lowest = AffordCheck.Lows(before: base.lowest, after: withPurchase.lowest)
        // Your own plan: "before" is without it, and "after" puts it back in full, counted the way Plan counts it
        // (so "after" is Plan's own lowest point).
        let usualIn = input
        var usualAfterIn = input
        var usualWith = withPurchase
        if let ownIndex, var mine = ctx.input.plans?[ownIndex] {
            mine.date = req.date
            mine.cents = req.amountCents
            mine.paymentAccountId = req.paymentAccountId
            usualAfterIn.plans = (input.plans ?? []) + [mine]
            usualWith = base
        }
        let lowestUsual = AffordCheck.Lows(before: usualLow(usualIn, base, ctx.usualByDay), after: usualLow(usualAfterIn, usualWith, ctx.usualByDay))

        let belowZero = lowestUsual.after.cents < 0 ? firstBelowZero(usualAfterIn, usualWith, ctx.usualByDay) : nil
        func result(_ verdict: AffordVerdict, _ headline: String, _ action: AffordAction, _ alternatives: [AffordAction]) -> AffordCheck {
            AffordCheck(verdict: verdict, headline: headline, room: room, lowest: lowest, lowestUsual: lowestUsual, floorCents: floor,
                        alreadyShort: floorShortBefore > 0 ? LowPoint(date: base.lowest.date, cents: floorShortBefore) : nil,
                        belowZero: belowZero,
                        // (Not on the day of the purchase itself: that's the reason.)
                        zeroCause: belowZero.flatMap { $0.date != req.date ? biggestOut(usualAfterIn, usualWith, $0.date, ctx.usualByDay) : nil },
                        cash: cash, card: card, action: action, alternatives: alternatives, plan: plan,
                        reservedCents: reserved > 0 ? reserved : nil)
        }

        // Already budgeted in full.
        if reserved > 0 && amt == 0 {
            return result(.yes, "Yes, it's already planned.", AffordAction(
                kind: .go, title: "Go ahead",
                detail: "The \(Money.format(reserved)) for this is already set aside in your daily spending limits, so nothing else changes."
            ), [])
        }

        // Fits in this period's free money and keeps cash above the floor.
        if shortfall == 0 && floorShort == 0 && keepShort == 0 {
            let daysLeft = max(1, max(pot.start, input.today).days(until: pot.end) + 1)
            let left = free - amt
            if onCard, let card {
                let typicalText = card.typicalCents > 0
                    ? " That already counts about \(money(ForecastEngine.jsRound(Double(card.typicalCents) / 100) * 100)) of your normal card spending (groceries, gas, lunch) before the statement closes \(card.closes.short)."
                    : ""
                return result(.yes, "Yes, it fits.", AffordAction(
                    kind: .go, title: "Go ahead",
                    detail: "Your card bill on \(card.due.short) can be up to about \(money(ForecastEngine.jsRound(Double(card.capCents) / 100) * 100)) and still be paid off in full when it's due.\(typicalText)"
                ), [])
            }
            let perDay = daysLeft > 1 ? ", about \(Money.format(Advisor.floorDiv(left, daysLeft))) a day" : ""
            return result(.yes, "Yes, it fits.", AffordAction(
                kind: .go, title: "Go ahead",
                detail: "After this you'll still have \(Money.format(left)) for everyday spending from \(range(pot.start, pot.end))\(perDay). Bills and savings stay covered."
            ), [])
        }

        // More than this pay period's spare cash, but checking already holds a cushion above your minimum that
        // covers it: at your usual pace (every bill, plan and everyday cost counted) the balance never goes under
        // your minimum. That's money already there, so it's a plain yes: no move, and your daily limits don't change.
        // On a card too: past its max bill, the money is still there when the bill is paid.
        if input.strictYes != true && floorShort == 0 && (shortfall > 0 || keepShort > 0) && lowestUsual.after.cents >= floor {
            room.cushion = shortfall + keepShort
            if keepShort > 0 { room.keep = keepShort }
            room.shortfall = 0
            return result(.yes, "Yes, it fits.", AffordAction(
                kind: .go, title: "Go ahead",
                detail: "It's more than \(onCard ? "what checking can cover on that card bill" : "this pay period's spare cash"), so \(money(ceilDiv(Double(shortfall + keepShort) / 100) * 100)) comes from your cushion above your minimum. At your usual pace your balance stays at least \(money(Advisor.floorDiv(lowestUsual.after.cents - floor, 100) * 100)) above your minimum."
            ), [])
        }

        // A small shortfall that costs only a little everyday money over the next few weeks is a plain yes.
        let next = Array(pots[min(pots.count, potIndex + 1)..<min(pots.count, potIndex + 3)])
        let nextFree = next.reduce(0) { $0 + $1.free }
        let nextDays = next.reduce(0) { $0 + $1.days }
        let normalPerDay = nextDays > 0 ? Advisor.floorDiv(nextFree, nextDays) : 0
        let leanPerDay = nextDays > 0 ? Advisor.floorDiv(nextFree - shortfall, nextDays) : 0
        let perDayCost = normalPerDay - leanPerDay
        if floorShort == 0, keepShort == 0, !onCard, let lastNext = next.last, Double(shortfall) <= Double(nextFree) * 0.6,
           Double(perDayCost) <= max(200, Double(normalPerDay) * 0.1) {
            room.borrowed = shortfall
            room.shortfall = 0
            return result(.yes, "Yes, it fits.", AffordAction(
                kind: .go, title: "Go ahead",
                detail: "This is a little more than this pay period's spending money. The extra \(money(ceilDiv(Double(shortfall) / 100) * 100)) comes out of your next paycheck: about \(Money.format(max(1, perDayCost))) a day less to spend until \(lastNext.end.short). Bills and savings aren't touched."
            ), [])
        }

        // Options, each with its trade-off.
        var options: [(action: AffordAction, rank: Double)] = []
        let spanDays = max(1, pots[0].start.days(until: pots[pots.count - 1].end) + 1)
        let monthlyFree = Double(pots.reduce(0) { $0 + $1.free }) / Double(spanDays) * 30
        func rebuildMonths(_ cents: Cents) -> Int { [2, 3, 6, 12].first { Double(cents) / Double($0) <= monthlyFree * 0.25 } ?? 12 }
        func round10(_ c: Double) -> Cents { ceilDiv(c / 1_000) * 1_000 }
        // Savings moves are the exact gap, to the dollar, as on the website.
        func round1(_ c: Double) -> Cents { ceilDiv(c / 100) * 100 }

        // Unprotected savings only: protected goals are never suggested.
        let unprotected = plan.sources.filter { !$0.protected && $0.availableCents > 0 }
        let available = unprotected.reduce(0) { $0 + $1.availableCents }
        func savingsTitle(_ cents: Cents) -> String {
            var parts: [String] = []
            var left = cents
            for s in unprotected {
                if left <= 0 { break }
                let take = min(left, s.availableCents)
                parts.append("\(money(take)) from \(s.name)")
                left -= take
            }
            return parts.joined(separator: " and ")
        }
        func movesFor(_ cents: Cents) -> [AffordAction.Move] {
            var out: [AffordAction.Move] = []
            var left = cents
            for s in unprotected {
                if left <= 0 { break }
                let take = min(left, s.availableCents)
                out.append(.init(fromAccountId: s.accountId, cents: take))
                left -= take
            }
            return out
        }
        func rebuildText(_ cents: Cents) -> String {
            let m = rebuildMonths(cents)
            return "rebuild it with \(money(ceilDiv(Double(cents) / Double(m) / 100) * 100))/month for \(m) months"
        }

        // 1. Use savings.
        // In cash the move also keeps half your usual everyday spending until payday (when savings allow it).
        let withKeep = shortfall + keepShort
        let keepIt = keepShort > 0 && available >= max(withKeep, floorShort)
        // In cash, the extra money already in checking covers part of it: savings only has to keep your balance at your
        // minimum at your usual pace (when that's less).
        let potGap = max(keepIt ? withKeep : shortfall, floorShort)
        let cushionGap = max(floorShort, floor - lowestUsual.after.cents)
        let usesCushion = input.strictYes != true && cushionGap > 0 && cushionGap < potGap
        // A little room above your minimum too ($100, never more than covering it all) (afford.ts).
        let gap = usesCushion ? min(potGap, cushionGap + 10_000) : potGap
        let needFromSavings = min(available, round1(Double(gap)))
        let savingsCovers = gap > 0 && available >= gap
        let buffered = usesCushion && cushionGap + 10_000 < potGap && needFromSavings == round1(Double(gap))
        if usesCushion && savingsCovers {
            room.cushion = max(0, withKeep - needFromSavings)
            if keepShort > 0 { room.keep = keepShort }
        }
        else if keepIt && savingsCovers && floorShort <= withKeep { room.keep = needFromSavings - round1(Double(shortfall)) }
        if savingsCovers {
            options.append((AffordAction(
                kind: .move, title: "Move \(savingsTitle(needFromSavings)) \(cash.date <= input.today ? "today" : "by \(cash.date.short)")",
                detail: "Move \(savingsTitle(needFromSavings)) into checking \(cash.date <= input.today ? "today" : "by \(cash.date.short)"), so this is paid without squeezing your everyday spending.\(buffered ? " That includes $100 so you don't land right on your minimum." : "") Afterwards, \(rebuildText(needFromSavings)) to refill your savings.",
                apply: .init(moves: movesFor(needFromSavings), date: cash.date)
            ), 3))
        }

        // The flexible-money options can't fix a floor breach.
        if floorShort == 0 {
            // 2. Run lean.
            // Not on a card (its max bill already counts every pay period until it's due). It means $0 for everyday
            // things until payday, so it leads only when that's a day or two; otherwise savings or waiting come first.
            let zeroDays = max(0, max(pot.start, input.today).days(until: pot.end) + 1)
            if shortfall == 0 && keepShort > 0 {
                // It fits, but leaves less than half your usual everyday spending: spending less is the change.
                options.append((AffordAction(
                    kind: .lean, title: "Keep to about \(AffordText.dollars(Cents(ForecastEngine.jsRound(Double(max(0, free - amt)) / Double(max(1, zeroDays)) / 100)) * 100)) a day until \(pot.end.short)",
                    detail: "It leaves \(Money.format(max(0, free - amt))) for everyday things until \(pot.end.short), and you usually spend about \(Money.format(room.usualAhead ?? 0)). Spend less until then and nothing else changes.",
                    apply: nil
                ), 1))
            } else if !onCard, let lastNext = next.last, nextDays > 0, Double(shortfall) <= Double(nextFree) * 0.6 {
                options.append((AffordAction(
                    kind: .lean, title: "Run lean until \(lastNext.end.short)",
                    detail: "Spend nothing extra until \(pot.end.short). After that, keep everyday spending about \(Money.format(max(100, perDayCost))) a day lower until \(lastNext.end.short). That small trim pays for it, and savings stay untouched.",
                    apply: nil
                ), Double(shortfall) <= Double(nextFree) * 0.25 && zeroDays <= 2 ? 1 : 4))
            }

            // 3. Skip a plan already budgeted in that pay period.
            let cuttable = pot.plans.filter { $0.event.essential != true }.stableSorted { $0.advice.capCents < $1.advice.capCents }
            let need = shortfall + keepShort
            let single = cuttable.first { $0.advice.capCents >= need }
            let pair = single == nil && cuttable.count >= 2 ? Array(cuttable.suffix(2)) : nil
            if let single {
                options.append((AffordAction(
                    kind: .skipPlan, title: "Skip \(single.event.title)",
                    detail: "Cancel or move \(single.event.title) (\(single.event.date.short)). The \(money(single.advice.capCents)) set aside for it pays for this instead. Nothing else changes.",
                    apply: .init(skipEventIds: [single.event.id], freesCents: single.advice.capCents)
                ), shortfall == 0 ? 5 : 2))
            } else if let pair, pair[0].advice.capCents + pair[1].advice.capCents >= need {
                let freed = pair[0].advice.capCents + pair[1].advice.capCents
                options.append((AffordAction(
                    kind: .skipPlan, title: "Skip \(pair[0].event.title) and \(pair[1].event.title)",
                    detail: "Cancel or move both. The \(money(freed)) set aside for them that pay period pays for this instead. Nothing else changes.",
                    apply: .init(skipEventIds: [pair[0].event.id, pair[1].event.id], freesCents: freed)
                ), 5))
            } else if let biggest = cuttable.last, savingsCovers, shortfall > 0, round1(Double(shortfall - biggest.advice.capCents)) < needFromSavings {
                let rest = min(available, round1(Double(shortfall - biggest.advice.capCents)))
                options.append((AffordAction(
                    kind: .skipPlan, title: "Skip \(biggest.event.title) and move \(money(rest))",
                    detail: "Cancel or move \(biggest.event.title): its \(money(biggest.advice.capCents)) goes toward this. The other \(money(rest)) comes from savings. Afterwards, \(rebuildText(rest)) to refill them.",
                    apply: .init(moves: movesFor(rest), date: cash.date, skipEventIds: [biggest.event.id], freesCents: biggest.advice.capCents)
                ), 3.5))
            }

            // 4. Wait for the next pay period (debit only).
            if cash.viaCard == nil, potIndex + 1 < pots.count, amt <= pots[potIndex + 1].free {
                let following = pots[potIndex + 1]
                options.append((AffordAction(
                    kind: .wait, title: "Wait until \(following.start.short)",
                    detail: "Buy it on or after \(following.start.short), when your next paycheck lands. That pay period's spending money covers it, with nothing else changing.",
                    apply: .init(newDate: following.start)
                ), 6))
            }
        }

        // 5. Too big for savings: save up for it.
        if !savingsCovers && (shortfall > 0 || floorShort > 0) && monthlyFree > 0 {
            let monthly = max(1_000, round10(min(monthlyFree * 0.4, Double(req.amountCents))))
            let monthsNeeded = max(1, ceilDiv(Double(amt) / Double(monthly)))
            let ready = input.today.adding(months: monthsNeeded)
            options.append((AffordAction(
                kind: .goal, title: "Save up: \(money(monthly))/month",
                detail: "Instead of buying it now, set aside \(money(monthly)) a month and you'll have it by \(months[ready.month - 1]) \(ready.year). That's about \(Money.format(ceilDiv(Double(monthly) / 30))) a day less to spend, and your savings stay untouched.",
                apply: nil
            ), 0))
        }

        // 6. Cut it down to what fits as is.
        // In cash it also leaves half your usual everyday spending until payday, so the smaller amount is a clean fit.
        // On a card, to the dollar, so it matches the card's "room for $X more".
        let keep: Cents = room.usualAhead.map { Cents((Double($0) / 2).rounded(.up)) } ?? 0
        // In cash, the extra money already in checking counts too: the most that keeps your usual line at your minimum.
        let cashFits = max(min(free - keep, max(0, base.lowest.cents - floor)), min(lowestUsual.before.cents - floor, max(0, base.lowest.cents - floor)))
        let fitsAsIs = onCard ? max(card!.capCents - card!.usualCents, min(lowestUsual.before.cents - floor, max(0, base.lowest.cents - floor))) : reserved + cashFits
        // In cash, from the cushion: keep the same $100 above your minimum a savings move would, so the two options agree.
        let fromCushion = !onCard && cashFits > free - keep
        let cheaper = Advisor.floorDiv(max(0, fitsAsIs - (fromCushion ? 10_000 : 0)), 100) * 100
        if cheaper >= 500 && cheaper < req.amountCents {
            options.append((AffordAction(
                kind: .cheaper, title: "Cut it to \(money(cheaper))",
                detail: "Spend at most \(money(cheaper)) on it. That keeps your balance \(fromCushion ? "at least $100 above" : "at or above") your minimum without moving anything.",
                apply: .init(capCents: cheaper)
            ), 7))
        }

        let sorted = options.stableSorted { $0.rank < $1.rank }.map(\.action)
        if sorted.contains(where: { $0.kind != .cheaper && $0.kind != .goal }) {
            let ordered = sorted.filter { $0.kind != .goal } + sorted.filter { $0.kind == .goal }
            return result(.yesWithPlan, "Yes, with a plan.", ordered[0], Array(ordered.dropFirst()))
        }
        return result(
            .notYet, "Not yet.",
            sorted.first ?? AffordAction(kind: .holdOff, title: "Hold off for now", detail: "It doesn't fit yet, even using the savings you're free to use. Protected goals are never touched.", apply: nil),
            Array(sorted.dropFirst())
        )
    }

    /// What the answer would look like after doing one option. Nil when an option changes nothing the numbers
    /// can show (running lean is a daily habit).
    public static func preview(_ ctx: AffordContext, _ req: AffordRequest, option: AffordAction) -> AffordCheck? {
        guard let a = option.apply else { return nil }
        var r = req
        if let cap = a.capCents { r.amountCents = min(r.amountCents, cap) }
        if let d = a.newDate { r.date = d }
        if let p = a.paymentAccountId { r.paymentAccountId = p }
        let skips = a.skipEventIds ?? []
        var c2 = ctx
        if !skips.isEmpty && a.freesCents == nil { c2.events = ctx.events.filter { !skips.contains($0.id) } }
        var c = check(c2, r)
        let moved = (a.moves ?? []).reduce(0) { $0 + $1.cents }
        let extra = moved + (skips.isEmpty ? 0 : (a.freesCents ?? 0))
        if extra == 0 { return c }
        let shortfall = max(0, c.room.shortfall - extra)
        c.room.after += max(0, extra - c.room.shortfall)
        c.room.shortfall = shortfall
        c.card?.capCents += extra
        c.lowest.after.cents += extra
        c.lowestUsual?.after.cents += extra
        // In cash, the extra money already in checking covers the rest when your balance stays at your minimum.
        let cushion = ctx.input.strictYes != true && shortfall > 0 && (c.lowestUsual.map { $0.after.cents >= c.floorCents } ?? false)
        if cushion {
            c.room.cushion = shortfall + (c.room.keep ?? 0)
            c.room.shortfall = 0
        }
        let fits = (shortfall == 0 || cushion) && (cushion || (c.card.map { $0.withCents <= $0.capCents } ?? true)) && c.lowest.after.cents >= c.floorCents
        if fits { c.verdict = .yes }
        return c
    }

    /// The lowest the balance gets with usual everyday spending in it.
    /// The first day the balance (with your usual everyday spending) goes under $0, and how far.
    /// The biggest single thing taking cash out on a day (at least $25), if any.
    /// That day or in the week before it: what pushed the balance down (the latest, of the same size).
    /// A card bill counts your usual card spending and plans on it too: the whole bill, worked out the way the
    /// card's details work it out (card room), so the two say the same amount (afford.ts biggestOut).
    static func biggestOut(_ input: EngineInput, _ f: Forecast, _ date: Day, _ byDay: [Day: Cents]? = nil) -> AffordCheck.ZeroCause? {
        let cash = byDay.map { m in EverydayCash.compute(input, f) { m[$0] ?? 0 } } ?? EverydayCash.compute(input, f, perDay: EverydayCash.perDay(input))
        func out(_ it: ForecastItem, _ day: Day) -> Cents {
            var cents = -it.cashEffectCents
            if it.kind == .cardPayment, let cardId = it.postings.first(where: { $0.deltaCents > 0 })?.accountId,
               let st = f.cards.first(where: { $0.accountId == cardId })?.statements.first(where: { $0.payDate == day }) {
                let k = EverydayCash.key(cardId, st.dueDate)
                cents += ForecastEngine.jsRound((cash.onStatement[k] ?? 0) + (cash.plansOnStatement[k] ?? 0))
            }
            return cents
        }
        var big: (it: ForecastItem, date: Day, cents: Cents)?
        let from = date.adding(days: -6)
        for d in f.days where d.date >= from && d.date <= date {
            for it in d.items {
                let c = out(it, d.date)
                if c >= (big?.cents ?? 0) { big = (it, d.date, c) }
            }
        }
        guard let big, big.cents >= 2_500 else { return nil }
        return .init(label: big.it.label, kind: big.it.kind.rawValue, cents: big.cents, date: big.date)
    }

    static func firstBelowZero(_ input: EngineInput, _ f: Forecast, _ byDay: [Day: Cents]? = nil) -> LowPoint? {
        let cash = byDay.map { m in EverydayCash.compute(input, f) { m[$0] ?? 0 } } ?? EverydayCash.compute(input, f, perDay: EverydayCash.perDay(input))
        for (i, d) in f.days.enumerated() {
            let c = d.closingCents - cash.cumulative[i]
            if c < 0 { return LowPoint(date: d.date, cents: c) }
        }
        return nil
    }

    static func usualLow(_ input: EngineInput, _ f: Forecast, _ byDay: [Day: Cents]? = nil) -> LowPoint {
        let cash = byDay.map { m in EverydayCash.compute(input, f) { m[$0] ?? 0 } } ?? EverydayCash.compute(input, f, perDay: EverydayCash.perDay(input))
        var low: LowPoint?
        for (i, d) in f.days.enumerated() {
            let c = d.closingCents - cash.cumulative[i]
            if low == nil || c < low!.cents { low = LowPoint(date: d.date, cents: c) }
        }
        return low ?? LowPoint(date: f.startDate, cents: f.startingCashCents)
    }
}
