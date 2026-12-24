import Foundation

// Port of src/lib/view/accounts.ts: what you have and what you owe, the lowest your cash gets in the
// next month, and one short line per account and goal.

public struct NetWorth: Codable, Sendable, Hashable {
    public struct Low: Codable, Sendable, Hashable {
        public var cents: Cents
        public var date: Day
    }

    /// Spendable cash.
    public var cash: Cents
    /// Cash set aside (savings).
    public var saved: Cents
    public var cardsOwed: Cents
    public var loans: Cents
    public var assets: Cents
    public var owed: Cents
    /// The lowest your cash gets in the next 30 days, with your usual everyday spending (as Plan leads with).
    public var lowAhead: Low?

    public static func of(_ input: EngineInput, forecast: Forecast) -> NetWorth {
        let active = input.accounts.filter { $0.archived != true }
        func fam(_ k: AccountKind) -> String { k == .creditCard ? "card" : k == .loan ? "loan" : "cash" }
        func sum(_ f: (Account) -> Bool) -> Cents { active.filter(f).reduce(0) { $0 + ($1.balanceCents ?? 0) } }
        let cash = sum { $0.isSpendable && fam($0.kind) == "cash" }
        let saved = sum { !$0.isSpendable && fam($0.kind) == "cash" }
        let cardsOwed = sum { $0.kind == .creditCard }
        let loans = sum { $0.kind == .loan }
        var lowAhead: Low?
        // Over the same range Plan opens on (your setting), so its "Lowest" and this one agree.
        let span = input.settings.defaultHorizonDays + 1
        let days = Array(forecast.days.prefix(max(61, span)))
        if days.count >= 2 && active.contains(where: \.isSpendable) {
            let p = Patterns.spendModel(input, today: input.today).map { Patterns.predict($0, start: input.today, end: days[days.count - 1].date) }
            let spent = p.map { p in EverydayCash.compute(input, forecast) { p.byDay[$0] ?? 0 } }
            let line = Array((spent.map { s in days.enumerated().map { $1.closingCents - s.cumulative[$0] } } ?? days.map(\.closingCents)).prefix(span))
            var k = 0
            for i in line.indices where line[i] < line[k] { k = i }
            lowAhead = Low(cents: line[k], date: days[k].date)
        }
        return NetWorth(cash: cash, saved: saved, cardsOwed: cardsOwed, loans: loans, assets: cash + saved, owed: cardsOwed + loans, lowAhead: lowAhead)
    }
}

public enum AccountsView {
    /// A balance you entered that's old enough to update (cards weekly, savings and loans monthly).
    public static func isStale(_ a: Account, today: Day, staleAfterDays: Int) -> Bool {
        guard let asOf = a.balanceAsOf else { return true }
        let age = asOf.days(until: today)
        return age > (a.kind == .creditCard ? max(7, staleAfterDays) : a.isSpendable ? staleAfterDays : 30)
    }
}

public struct AccountLine: Codable, Sendable, Hashable, Identifiable {
    public struct Due: Codable, Sendable, Hashable {
        public var cents: Cents
        public var due: Day
    }

    public struct Next: Codable, Sendable, Hashable {
        public var cents: Cents
        public var date: Day
    }

    public var id: String
    /// Owed shows as negative.
    public var cents: Cents?
    public var stale: Bool
    /// How much of a card's limit is used, 0–100+.
    public var usedPct: Double?
    /// A card's next bill against the most you can pay from cash on its due date.
    public var room: CardRoomResult?
    /// A card's latest statement still to pay.
    public var unpaid: Due?
    /// A loan's next payment.
    public var loanNext: Next?

    /// One line per active account that doesn't hold a goal (those show once, as the goal).
    public static func all(_ input: EngineInput) -> [AccountLine] {
        let today = input.today
        let goalAccounts = Set(input.goals.compactMap(\.accountId).filter { !$0.isEmpty })
        let usual = CardRoom.usualDays(input)
        return input.accounts.filter { $0.archived != true && !goalAccounts.contains($0.id) }.map { a in
            let owedSide = a.kind == .creditCard || a.kind == .loan
            let latest = input.statements.filter { $0.accountId == a.id }.stableSorted { $0.closingDate > $1.closingDate }.first
            let room = a.kind == .creditCard ? CardRoom.forCard(input, accountId: a.id, usualByDay: usual).first : nil
            // A loan's next payment: the repeating payment that goes to it (or is named for it).
            let loanRule = a.kind == .loan
                ? input.rules.first { $0.active != false && $0.kind == .loanPayment && ($0.toAccountId == a.id || $0.accountId == a.id) }
                    ?? input.rules.first { $0.active != false && $0.kind == .loanPayment }
                : nil
            let loanOcc = loanRule.flatMap { r in Scheduler.occurrences(of: r, overrides: input.overrides, from: today, to: today.adding(days: 62)).first { $0.date >= today } }
            return AccountLine(
                id: a.id,
                cents: a.balanceCents.map { owedSide ? -$0 : $0 },
                stale: AccountsView.isStale(a, today: today, staleAfterDays: input.settings.staleAfterDays),
                usedPct: a.kind == .creditCard && (a.creditLimitCents ?? 0) != 0 ? Double(a.balanceCents ?? 0) / Double(a.creditLimitCents!) * 100 : nil,
                room: room,
                unpaid: a.kind == .creditCard && latest != nil && latest!.status != .paid ? Due(cents: latest!.statementBalanceCents - latest!.paidCents, due: latest!.dueDate) : nil,
                loanNext: loanOcc.map { Next(cents: $0.amountCents, date: $0.date) }
            )
        }
    }
}

public struct GoalLine: Codable, Sendable, Hashable, Identifiable {
    public var id: String
    public var balance: Cents
    public var pct: Double
    /// Where the regular moves get it by the target date (nil without both).
    public var reach: Double?
    /// The next move into it.
    public var next: AccountLine.Next?

    /// Each goal's progress and pace: the next move into it, and whether the moves get there by the target date.
    /// With no repeating transfer into it, the goal's planned monthly amount is the pace (the forecast sets it
    /// aside on the 1st).
    public static func all(_ input: EngineInput, forecast: Forecast) -> [GoalLine] {
        let today = input.today
        return input.goals.map { g in
            let balance = g.accountId.map { forecast.openingByAccount[$0] ?? 0 } ?? 0
            let move = g.accountId.flatMap { id in input.rules.first { $0.active != false && $0.kind == .savingsTransfer && $0.toAccountId == id } }
            let occ = move.flatMap { r in Scheduler.occurrences(of: r, overrides: input.overrides, from: today, to: today.adding(days: 62)).first { $0.date >= today } }
            let planned = move != nil ? 0 : (g.monthlyContributionCents ?? 0)
            let months = g.targetDate.map { max(0, Double(today.days(until: $0)) / 30.4) }
            let perMonth: Cents? = move.map(dashboardMonthly) ?? (planned > 0 ? planned : nil)
            // The next 1st, as the forecast's set-aside.
            var first = today.adding(days: 1)
            while first.dayOfMonth != 1 { first = first.adding(days: 1) }
            var reach: Double?
            if let perMonth, let months { reach = Double(balance) + Double(perMonth) * months }
            let next = occ.map { AccountLine.Next(cents: $0.amountCents, date: $0.date) } ?? (planned > 0 ? AccountLine.Next(cents: planned, date: first) : nil)
            return GoalLine(id: g.id, balance: balance, pct: g.targetCents != 0 ? Double(balance) / Double(g.targetCents) * 100 : 0,
                            reach: reach, next: next)
        }
    }

    /// dashboard.ts monthlyEquivalent (0 for one-time; never undefined).
    static func dashboardMonthly(_ r: RecurringRule) -> Cents { Patterns.monthlyEquivalent(r) ?? 0 }
}

/// A card's bill (src/lib/view/card-room.ts cardBills): the bill against the most you can pay from cash on
/// its due date, when its statement closes, and how much of it is already on the card.
public struct CardBill: Codable, Sendable, Hashable, Identifiable {
    public var room: CardRoomResult
    /// When its statement closes (nil when the forecast doesn't know).
    public var closes: Day?
    /// The day after the previous statement closed: where its spending starts.
    public var from: Day?
    /// What's on the card for it already (the open statement only; a closed bill is all on it).
    public var onCard: Cents
    public var id: Day { room.due }

    public static func all(_ input: EngineInput, accountId: String) -> [CardBill] {
        let today = input.today
        let f = ForecastEngine.build(input, horizonDays: 90)
        let rooms = CardRoom.forCard(input, accountId: accountId, forecast: f, usualByDay: CardRoom.usualDays(input))
        let proj = f.cards.first { $0.accountId == accountId }
        let stmts = proj?.statements ?? []
        // What's already on the card for the statement that hasn't closed yet.
        let prev = input.statements.filter { $0.accountId == accountId && $0.closingDate <= today }.stableSorted { $0.closingDate > $1.closingDate }.first
        let onCardNow = max(0, (proj?.currentOwedCents ?? 0) - (prev.map { $0.status != .paid ? $0.statementBalanceCents - $0.paidCents : 0 } ?? 0))
        var openTaken = false
        var prevClose = prev?.closingDate
        return rooms.map { r in
            let closes = stmts.first { $0.dueDate == r.due }?.closingDate
            let from = prevClose.map { $0.adding(days: 1) }
            if let closes { prevClose = closes }
            if !r.projected { return CardBill(room: r, closes: closes, from: from, onCard: r.billCents) }
            let isOpen = !openTaken && (closes == nil || closes! >= today)
            if isOpen { openTaken = true }
            return CardBill(room: r, closes: closes, from: from, onCard: isOpen ? min(onCardNow, r.billCents) : 0)
        }
    }

    /// card-room.ts plansOnBill: your plans that land on this bill, by name, biggest first: the ones on this card
    /// and the ones with no card picked yet (the same plans withPlans counts).
    public func plansOnBill(_ events: [CalendarEvent], plans: [EngineInput.PlanCost], accountId: String) -> [String] {
        guard let closes else { return [] }
        // The same plans, at the same amounts, as the bill itself counts (plan-costs.ts): auto-priced ones too.
        let titles = Dictionary(events.map { ($0.id, $0.title) }, uniquingKeysWith: { a, _ in a })
        return plans
            .filter { $0.paymentAccountId == accountId || ($0.paymentAccountId ?? "").isEmpty }
            .filter { (from == nil || $0.date >= from!) && $0.date <= closes }
            .enumerated()
            .sorted { $0.element.cents != $1.element.cents ? $0.element.cents > $1.element.cents : $0.offset < $1.offset }
            .map { titles[$0.element.id ?? ""] ?? "" }
    }

    /// card-room.ts roomWithCushion: a bill that fits, its room from cash, and the most a purchase on this card
    /// can be with the extra money already in checking counted too (what "Cut it to $X" uses on a card).
    /// Whole dollars, rounded down; the bill's own room is the floor.
    public func roomWithCushion(_ ctx: AffordContext, accountId: String) -> Cents {
        let room = self.room.maxCents - self.room.billCents
        guard room >= 0, let closes else { return max(0, room) / 100 * 100 }
        let date = from.map { $0 > ctx.input.today ? $0 : ctx.input.today } ?? ctx.input.today
        if date > closes { return room / 100 * 100 }
        let c = Afford.check(ctx, AffordRequest(amountCents: 100, date: date, paymentAccountId: accountId))
        let usual = (c.lowestUsual ?? c.lowest).before.cents
        let cushion = min(usual - c.floorCents, max(0, c.lowest.before.cents - c.floorCents))
        // Rounded like the "extra already in checking" everywhere else (card-room.ts).
        return (max(room, cushion) + 50) / 100 * 100
    }
}

/// The spending guardrail for a card (card-room.ts cardGuard): the bill that's still open (what you buy now
/// lands on it) against the most you can pay. Under it, you're on track; over it, spending
/// less until it closes keeps savings out of it.
public struct CardGuard: Codable, Sendable, Hashable {
    public var due: Day
    public var closes: Day?
    /// On the card for this bill already.
    public var onCardCents: Cents
    /// Still to come before it closes: your usual card spending, card bills and plans on it.
    public var comingCents: Cents
    /// The bill at that pace.
    public var billCents: Cents
    /// The most the money you'll have can pay on its due date.
    public var maxCents: Cents
    /// max − bill: room to spare (positive) or over (negative).
    public var gapCents: Cents
    /// Days until it closes, today included (nil when we don't know the close).
    public var daysLeft: Int?
    /// The gap spread over those days: a day's extra room, or how much less a day keeps savings out of it.
    public var perDayCents: Cents?
    /// How the bill adds up: on the card now, card bills and subscriptions still to post, plans, everyday spending.
    public var billLines: [CardRoomLine]
    /// How the max adds up (the same lines as Accounts and What if).
    public var maxLines: [CardRoomLine]
    /// Planned moves in from savings before it's due (counted in the max, on their own line).
    public var savingsInCents: Cents

    public static func of(_ bills: [CardBill], today: Day) -> CardGuard? {
        guard let open = bills.first(where: { $0.room.projected && ($0.closes == nil || $0.closes! >= today) }) else { return nil }
        // Each bill's room already looks ahead to your lowest day after it, so a shortfall caused later shows on
        // every bill before it. The bill to name is the last one still that short: the one nearest the low day.
        func gapOf(_ x: CardBill) -> Cents { x.room.maxCents - x.room.billCents }
        let later = gapOf(open) <= -100 ? bills.last { $0.room.projected && $0.room.due > open.room.due && gapOf($0) <= gapOf(open) + 100 } : nil
        let b = later ?? open
        let daysLeft = b.closes.map { today.days(until: $0) + 1 }
        let gap = b.room.maxCents - b.room.billCents
        return CardGuard(
            due: b.room.due, closes: b.closes, onCardCents: b.onCard, comingCents: max(0, b.room.billCents - b.onCard),
            billCents: b.room.billCents, maxCents: b.room.maxCents, gapCents: gap, daysLeft: daysLeft,
            perDayCents: daysLeft.flatMap { $0 != 0 ? abs(gap) / $0 : nil },
            billLines: [
                CardRoomLine(label: "On the card now", cents: b.onCard),
                CardRoomLine(label: "Card bills & subscriptions still to post", cents: max(0, b.room.parts.scheduledCents - b.onCard)),
                CardRoomLine(label: "Your plans on it", cents: b.room.parts.plansCents),
                CardRoomLine(label: b.closes.map { "Everyday spending at your usual pace, to " + String($0.iso.dropFirst(5)).replacingOccurrences(of: "-", with: "/") } ?? "Everyday spending at your usual pace",
                             cents: b.room.parts.everydayCents),
            ],
            maxLines: b.room.lines.map { CardRoomLine(label: $0.label, cents: $0.cents) },
            savingsInCents: b.room.savingsInCents
        )
    }

    /// card-room.ts billAtBudgets: the open bill if you spend your budgets instead of your usual pace. The
    /// everyday part of the bill scaled by budgets over usual, across the days until it closes.
    public func billAtBudgets(today: Day, budgetByDay: [String: BudgetDay]?, usualByDay: [Day: Cents]?) -> Cents? {
        guard let closes, let budgetByDay, let usualByDay else { return nil }
        var budget = 0
        var usual = 0
        var d = today
        while d <= closes {
            budget += budgetByDay[d.iso]?.cents ?? 0
            usual += usualByDay[d] ?? 0
            d = d.adding(days: 1)
        }
        if usual <= 0 { return nil }
        let everyday = billLines.count > 3 ? billLines[3].cents : 0
        return billCents - everyday + ForecastEngine.jsRound(Double(everyday) * min(3, Double(budget) / Double(usual)))
    }

    /// card-room.ts cardPill: the card bill in one small pill. Red: past what cash can pay at your usual pace.
    /// Yellow: it fits at your usual pace, but not if you spend your budgets in full. Nil when it fits.
    public func pill(card: String, atBudgetsCents: Cents?) -> BudgetPill? {
        func usd(_ c: Cents) -> String { JS.usd(Double(c)) }
        func day(_ d: Day) -> String { "\(d.month)/\(d.dayOfMonth)" }
        if gapCents <= -100 {
            let over = -gapCents
            // Short by more than the whole bill: cash itself runs short around then, and no card habit fixes that.
            if over - billCents >= 100 {
                return BudgetPill(tone: .red, label: "Card bill over · expect a transfer", details: [
                    "\(card) bill about \(usd(billCents)), due \(day(due))", "Cash can't cover it",
                    "Cash runs about \(usd(over - billCents)) short around then even without this bill",
                ])
            }
            var details = ["\(card) bill about \(usd(billCents)), due \(day(due))", "Cash can pay \(usd(max(0, maxCents)))", "\(usd(over)) more than cash can pay"]
            // "Less a day" only when everyday spending on this bill could really give that much.
            let everyday = billLines.count > 3 ? billLines[3].cents : 0
            if let per = perDayCents, per != 0, let closes, let left = daysLeft, left != 0, per * left * 2 <= everyday { details.append("Or about \(usd(per)) less a day until \(day(closes))") }
            return BudgetPill(tone: .red, label: "Card bill over · expect a transfer", details: details)
        }
        if let at = atBudgetsCents, at - maxCents >= 100 {
            return BudgetPill(tone: .yellow, label: "Budgets run past your card bill", details: [
                "Spend your budgets in full and the \(card) bill is about \(usd(at)), due \(day(due))",
                "Cash can pay \(usd(maxCents))",
                "At your usual pace it's about \(usd(billCents)), which fits",
            ])
        }
        return nil
    }
}

/// card-room.ts nudges: every nudge for today, as pills. The next card bills first (at most two cards), then
/// the month's budgets. Empty when all is well.
public enum Nudges {
    public static func of(_ input: EngineInput, budgetDays: BudgetDays?, usualByDay: [Day: Cents]?, monthName: String) -> [BudgetPill] {
        let cards: [BudgetPill] = input.accounts.filter { $0.kind == .creditCard && $0.archived != true }.compactMap { a in
            guard let g = CardGuard.of(CardBill.all(input, accountId: a.id), today: input.today), g.billCents > 0 else { return nil }
            return g.pill(card: a.name, atBudgetsCents: g.billAtBudgets(today: input.today, budgetByDay: budgetDays?.days, usualByDay: usualByDay))
        }
        let budget = budgetDays.flatMap { CategoryDays.budgetPill(over: $0.over, monthOver: $0.monthOver, month: input.today.startOfMonth, monthName: monthName) }
        return Array(cards.prefix(2)) + (budget.map { [$0] } ?? [])
    }
}

/// accounts.ts goalDelays / goalTime: what a purchase is worth in goal time, as days of saving toward each goal
/// still short of its target with a regular pace.
public enum GoalDelay {
    public struct Item: Codable, Sendable, Hashable { public let id: String; public let name: String; public let days: Int }

    public static func of(_ input: EngineInput, balances: [String: Cents], amountCents: Cents) -> [Item] {
        guard amountCents > 0 else { return [] }
        let items: [Item] = input.goals.compactMap { g in
            let move = g.accountId.flatMap { id in input.rules.first { $0.active != false && $0.kind == .savingsTransfer && $0.toAccountId == id } }
            let perMonth = move.map(GoalLine.dashboardMonthly) ?? (g.monthlyContributionCents ?? 0)
            let balance = g.accountId.map { balances[$0] ?? 0 } ?? 0
            if perMonth <= 0 || balance >= g.targetCents { return nil }
            return Item(id: g.id, name: g.name, days: max(1, Int((Double(amountCents) / Double(perMonth) * 30.4).rounded(.toNearestOrAwayFromZero))))
        }
        // Stable, as the web's sort: most days first.
        return items.enumerated().sorted { $0.element.days != $1.element.days ? $0.element.days > $1.element.days : $0.offset < $1.offset }.map(\.element)
    }

    /// "12 days", "about 3 weeks", "about 2 months".
    public static func time(_ days: Int) -> String {
        if days < 14 { return "\(days) \(days == 1 ? "day" : "days")" }
        if days < 60 { return "about \(Int((Double(days) / 7).rounded(.toNearestOrAwayFromZero))) weeks" }
        return "about \(Int((Double(days) / 30.4).rounded(.toNearestOrAwayFromZero))) months"
    }
}
