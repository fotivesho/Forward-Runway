import Foundation

/// The day-by-day cash forecast. A line-for-line port of `src/lib/engine/forecast.ts`, tested against the
/// web engine's own results on the same inputs (Tests/RunwayKitTests/Fixtures).
public enum ForecastEngine {
    public static let horizons = [30, 60, 90]

    /// Cards and loans can never be spendable, whatever the stored flag says.
    public static func isCash(_ a: Account) -> Bool {
        !a.isArchived && a.isSpendable && !a.kind.isLiability
    }

    /// Assets positive, liabilities negative.
    public static func accountValue(_ a: Account) -> Cents {
        let b = a.balanceCents ?? 0
        return a.kind.isLiability ? -b : b
    }

    public static func primaryCashAccount(_ accounts: [Account]) -> Account? {
        let cash = accounts.filter(isCash)
        return cash.first { $0.kind == .checking } ?? cash.first
    }

    /// Builds the forecast for `horizonDays` days starting today (today counts as day one).
    /// - Parameters:
    ///   - extraItems: what-ifs (a purchase, everyday spending) merged in before cards are projected.
    ///   - includeGoalReserves: set aside planned goal contributions that no transfer funds yet.
    public static func build(_ input: EngineInput, horizonDays: Int, extraItems: [ForecastItem] = [], includeGoalReserves: Bool = true) -> Forecast {
        let start = input.today
        let end = start.adding(days: max(1, horizonDays) - 1)
        let accounts = input.accounts.filter { !$0.isArchived }
        var byId: [String: Account] = [:]
        for a in accounts { byId[a.id] = a }
        var cashAccountIds: [String] = []
        for a in accounts where isCash(a) && !cashAccountIds.contains(a.id) { cashAccountIds.append(a.id) }
        let cashIds = Set(cashAccountIds)
        let primary = primaryCashAccount(accounts)
        var assumptions: [String] = []

        // Effective "as of" per account: anything dated before it is already in the balance.
        var asOf: [String: Day] = [:]
        for a in accounts {
            if let d = a.balanceAsOf, d <= start { asOf[a.id] = d } else { asOf[a.id] = start }
        }
        let windowStart = asOf.values.reduce(start) { min($0, $1) }

        var items: [ForecastItem] = []
        func push(_ item: ForecastItem) {
            // Postings against accounts that don't exist (archived, deleted) are dropped.
            let postings = item.postings.filter { byId[$0.accountId] != nil && $0.deltaCents != 0 }
            if postings.isEmpty { return }
            var it = item
            it.postings = postings
            it.cashEffectCents = postings.reduce(0) { $0 + (cashIds.contains($1.accountId) ? $1.deltaCents : 0) }
            items.append(it)
        }

        // --- Repeating rules
        for rule in input.rules {
            for occ in Scheduler.occurrences(of: rule, overrides: input.overrides, from: windowStart, to: end) where !occ.posted {
                let amt = occ.amountCents
                let postings: [Posting]
                if let to = rule.destination {
                    postings = [Posting(accountId: rule.accountId, deltaCents: -amt), Posting(accountId: to, deltaCents: amt)]
                } else if rule.kind == .income {
                    postings = [Posting(accountId: rule.accountId, deltaCents: amt)]
                } else {
                    postings = [Posting(accountId: rule.accountId, deltaCents: -amt)]
                }
                let onCard = rule.destination == nil && byId[rule.accountId]?.kind == .creditCard && rule.kind != .income
                push(ForecastItem(
                    id: "rule:\(rule.id):\(occ.originalDate.iso)",
                    date: occ.date,
                    label: rule.name,
                    kind: onCard ? .cardPurchase : ItemKind(rule.kind),
                    source: .rule,
                    sourceId: rule.id,
                    category: rule.category,
                    postings: postings,
                    isEstimate: rule.isEstimate == true,
                    movedFrom: occ.movedFrom,
                    note: occ.note
                ))
            }
        }

        // --- One-time transactions
        for t in input.transactions {
            if t.cleared == true || t.date < windowStart || t.date > end { continue }
            let onCard = byId[t.accountId]?.kind == .creditCard
            let kind: ItemKind = onCard
                ? (t.direction == .outflow ? .cardPurchase : .refund)
                : (t.direction == .inflow ? .income : .expense)
            push(ForecastItem(
                id: "txn:\(t.id)",
                date: t.date,
                label: t.description,
                kind: kind,
                source: .oneTime,
                sourceId: t.id,
                category: t.category,
                postings: [Posting(accountId: t.accountId, deltaCents: t.direction == .inflow ? t.amountCents : -t.amountCents)],
                isEstimate: t.isEstimate == true || t.status == .planned
            ))
        }

        // --- One-time transfers
        for tr in input.transfers {
            if tr.cleared == true || tr.date < windowStart || tr.date > end { continue }
            let to = byId[tr.toAccountId]
            let label: String
            if let note = tr.note, !note.isEmpty { label = note } else { label = "Transfer to \(to?.name ?? "account")" }
            push(ForecastItem(
                id: "xfer:\(tr.id)",
                date: tr.date,
                label: label,
                kind: to?.kind == .creditCard ? .cardPayment : to?.kind == .loan ? .loanPayment : .transfer,
                source: .transfer,
                sourceId: tr.id,
                postings: [Posting(accountId: tr.fromAccountId, deltaCents: -tr.amountCents), Posting(accountId: tr.toAccountId, deltaCents: tr.amountCents)],
                isEstimate: tr.status == .planned
            ))
        }

        // --- Goal reserves: planned contributions with no transfer scheduled
        if includeGoalReserves, let primary {
            for g in input.goals {
                let contribution = g.monthlyContributionCents ?? 0
                guard contribution > 0, let goalAccount = g.accountId, !goalAccount.isEmpty, byId[goalAccount] != nil else { continue }
                let funded = input.rules.contains { $0.isActive && $0.toAccountId == goalAccount }
                if funded { continue }
                let firsts = Scheduler.rawOccurrences(Schedule(frequency: .monthly, startDate: start.adding(days: 1), dayOfMonth: 1), from: start, to: end)
                for d in firsts {
                    push(ForecastItem(
                        id: "goal:\(g.id):\(d.iso)",
                        date: d,
                        label: "Set aside for \(g.name)",
                        kind: .goalReserve,
                        source: .goalReserve,
                        sourceId: g.id,
                        category: "Savings",
                        postings: [Posting(accountId: primary.id, deltaCents: -contribution), Posting(accountId: goalAccount, deltaCents: contribution)],
                        isEstimate: true
                    ))
                }
                if !firsts.isEmpty {
                    assumptions.append("\(g.name): reserving \(Money.format(contribution)) on the 1st of each month (planned contribution; no transfer is scheduled yet).")
                }
            }
        }

        for extra in extraItems { push(extra) }

        // --- Opening values: the balance plus anything between its "as of" day and today
        var opening: [String: Cents] = [:]
        for a in accounts { opening[a.id] = accountValue(a) }
        var gapCount = 0
        var gapCash = 0
        for it in items where it.date < start {
            var touchedCash = false
            for p in it.postings {
                if let since = asOf[p.accountId], it.date >= since {
                    opening[p.accountId, default: 0] += p.deltaCents
                    if cashIds.contains(p.accountId) {
                        gapCash += p.deltaCents
                        touchedCash = true
                    }
                }
            }
            if touchedCash { gapCount += 1 }
        }

        // --- Credit cards: statements, projected statements, payments
        var issues: [ForecastIssue] = []
        var cards: [CardProjection] = []
        for card in accounts where card.kind == .creditCard {
            let (projection, autoItems) = projectCard(card, items: items, input: input, start: start, end: end, owedAtStart: -(opening[card.id] ?? 0), primary: primary, issues: &issues, assumptions: &assumptions)
            cards.append(projection)
            for auto in autoItems { push(auto) }
        }

        // --- The day-by-day ledger
        let future = items.filter { $0.date >= start }.sorted(by: itemOrder)
        var byDate: [Day: [ForecastItem]] = [:]
        for it in future { byDate[it.date, default: []].append(it) }

        var running = opening
        let startingCash = cashIds.reduce(0) { $0 + (running[$1] ?? 0) }
        let floor = input.settings.cashFloorCents
        var days: [ForecastDay] = []
        var cash = startingCash
        var totalIn = 0
        var totalOut = 0
        var lowest: LowPoint?
        var firstBelowFloor: Day?
        var firstNegative: Day?

        var d = start
        while d <= end {
            let todays = byDate[d] ?? []
            let openingCash = cash
            var inflow = 0
            var outflow = 0
            var cashItems: [ForecastItem] = []
            var nonCash: [ForecastItem] = []
            for it in todays {
                for p in it.postings { running[p.accountId, default: 0] += p.deltaCents }
                if it.cashEffectCents > 0 { inflow += it.cashEffectCents } else if it.cashEffectCents < 0 { outflow += -it.cashEffectCents }
                if it.cashEffectCents != 0 { cashItems.append(it) } else { nonCash.append(it) }
            }
            cash = openingCash + inflow - outflow
            totalIn += inflow
            totalOut += outflow
            if lowest == nil || cash < lowest!.cents { lowest = LowPoint(date: d, cents: cash) }
            if cash < floor && firstBelowFloor == nil { firstBelowFloor = d }
            if cash < 0 && firstNegative == nil { firstNegative = d }
            days.append(ForecastDay(date: d, openingCents: openingCash, inflowsCents: inflow, outflowsCents: outflow, closingCents: cash, items: cashItems, nonCashItems: nonCash, belowFloor: cash < floor, negative: cash < 0))
            d = d.adding(days: 1)
        }

        // --- Freshness, completeness, assumptions
        if gapCount > 0 {
            let s = gapCount == 1 ? "" : "s"
            assumptions.append("\(gapCount) scheduled item\(s) dated between your last balance update and today \(gapCount == 1 ? "is" : "are") assumed to have happened as planned (net \(Money.format(gapCash, sign: true))). Update balances or mark items as already posted to remove this assumption.")
            issues.append(ForecastIssue(code: .balanceGap, severity: .info, makesIncomplete: false, message: "\(gapCount) item\(s) since your last balance update are assumed to have posted."))
        }
        issues.append(contentsOf: completenessIssues(input, start: start, items: items, cashIds: cashIds))
        let estimateCount = future.filter { $0.isEstimate && $0.cashEffectCents != 0 }.count
        if estimateCount > 0 {
            issues.append(ForecastIssue(code: .estimatesPresent, severity: .info, makesIncomplete: false, message: "\(estimateCount) cash item\(estimateCount == 1 ? " is an estimate" : "s are estimates"), not confirmed amounts."))
        }
        let cashNames = accounts.filter(isCash).map(\.name).joined(separator: ", ")
        assumptions.append(contentsOf: [
            "Balances are treated as the opening balance at the start of their \"as of\" date.",
            "Cash = \(cashNames.isEmpty ? "no accounts yet" : cashNames). Savings, cards and loans are tracked separately and never counted as spendable cash.",
            "Card purchases only reduce cash when the card is paid; payments are scheduled on statement due dates.",
        ])

        return Forecast(
            startDate: start,
            endDate: end,
            horizonDays: days.count,
            cashAccountIds: cashAccountIds,
            startingCashCents: startingCash,
            endingCashCents: cash,
            totalInflowsCents: totalIn,
            totalOutflowsCents: totalOut,
            lowest: lowest ?? LowPoint(date: start, cents: startingCash),
            firstBelowFloor: firstBelowFloor,
            firstNegative: firstNegative,
            floorCents: floor,
            days: days,
            openingByAccount: opening,
            closingByAccount: running,
            cards: cards,
            assumptions: assumptions,
            issues: sortIssues(issues),
            complete: !issues.contains { $0.makesIncomplete }
        )
    }

    /// Inflows first within a day, then larger outflows first; the id breaks ties so the order never wobbles.
    static func itemOrder(_ a: ForecastItem, _ b: ForecastItem) -> Bool {
        if a.date != b.date { return a.date < b.date }
        let ka = kindRank(a.kind)
        let kb = kindRank(b.kind)
        if ka != kb { return ka < kb }
        if a.cashEffectCents != b.cashEffectCents { return a.cashEffectCents > b.cashEffectCents }
        return a.id.utf16.lexicographicallyPrecedes(b.id.utf16)
    }

    private static func kindRank(_ k: ItemKind) -> Int {
        switch k {
        case .income: return 0
        case .refund: return 1
        default: return 2
        }
    }

    /// Most severe first, then the ones that make the forecast incomplete; otherwise in the order found.
    public static func sortIssues(_ issues: [ForecastIssue]) -> [ForecastIssue] {
        issues.stableSorted { a, b in
            if a.severity.rank != b.severity.rank { return a.severity.rank < b.severity.rank }
            return a.makesIncomplete && !b.makesIncomplete
        }
    }

    /// The single most important question to ask next, if any.
    public static func topQuestion(_ issues: [ForecastIssue]) -> ForecastIssue? {
        sortIssues(issues).first { $0.question != nil }
    }

    // MARK: - Credit cards

    private struct Stmt {
        var closingDate: Day
        var dueDate: Day
        var balanceCents: Cents
        /// Known paid before the forecast.
        var paidCents: Cents
        /// Explicit scheduled payments in the window.
        var allocatedCents: Cents
        var isProjected: Bool
        var statementId: String?
        var minimumDueCents: Cents?
    }

    private struct Payment {
        var date: Day
        var left: Cents
    }

    private static func projectCard(
        _ card: Account,
        items: [ForecastItem],
        input: EngineInput,
        start: Day,
        end: Day,
        owedAtStart: Cents,
        primary: Account?,
        issues: inout [ForecastIssue],
        assumptions: inout [String]
    ) -> (CardProjection, [ForecastItem]) {
        var payFrom = primary
        if let pid = card.paymentAccountId, !pid.isEmpty, let a = input.accounts.first(where: { $0.id == pid && !$0.isArchived }) { payFrom = a }
        let payInFull = card.payInFull != false
        let known = input.statements.filter { $0.accountId == card.id }.stableSorted { $0.closingDate < $1.closingDate }
        let lastKnown = known.last

        let closeDay = card.statementCloseDay ?? lastKnown?.closingDate.dayOfMonth
        let dueDay = card.paymentDueDay ?? lastKnown?.dueDate.dayOfMonth

        // Charges (purchases minus refunds) and explicit payments on this card, from today on.
        var charges: [(date: Day, cents: Cents)] = []
        var payments: [Payment] = []
        for it in items where it.date >= start {
            for p in it.postings where p.accountId == card.id {
                let isPayment = p.deltaCents > 0 && (it.source == .rule || it.source == .transfer)
                if isPayment { payments.append(Payment(date: it.date, left: p.deltaCents)) } else { charges.append((it.date, -p.deltaCents)) }
            }
        }
        payments = payments.stableSorted { $0.date < $1.date }
        let projectedChargesCents = charges.filter { $0.date <= end }.reduce(0) { $0 + $1.cents }

        var stmts: [Stmt] = known
            .filter { $0.status != .paid && $0.statementBalanceCents - $0.paidCents > 0 }
            .map { Stmt(closingDate: $0.closingDate, dueDate: $0.dueDate, balanceCents: $0.statementBalanceCents, paidCents: $0.paidCents, allocatedCents: 0, isProjected: false, statementId: $0.id, minimumDueCents: $0.minimumDueCents) }
        let knownRemaining = stmts.reduce(0) { $0 + ($1.balanceCents - $1.paidCents) }
        var unbilled = owedAtStart - knownRemaining

        var payIdx = 0
        func processPayments(through date: Day) {
            while payIdx < payments.count && payments[payIdx].date <= date {
                // A payment between a statement's close and its due date pays that statement down.
                for i in stmts.indices {
                    if payments[payIdx].left <= 0 { break }
                    let pay = payments[payIdx]
                    if !(pay.date > stmts[i].closingDate && pay.date <= stmts[i].dueDate) { continue }
                    let remaining = stmts[i].balanceCents - stmts[i].paidCents - stmts[i].allocatedCents
                    if remaining <= 0 { continue }
                    let take = min(remaining, pay.left)
                    stmts[i].allocatedCents += take
                    payments[payIdx].left -= take
                }
                // The rest pays down the balance that will be on the next statement.
                if payments[payIdx].left > 0 {
                    unbilled -= payments[payIdx].left
                    payments[payIdx].left = 0
                }
                payIdx += 1
            }
        }

        if let closeDay {
            func dueFor(_ close: Day) -> Day {
                if let dueDay { return Day.nextDayOfMonth(after: close, day: dueDay) }
                return close.adding(days: 25)
            }
            var boundary: Day
            if let lastKnown, lastKnown.closingDate >= start.adding(days: -1) { boundary = lastKnown.closingDate } else { boundary = start.adding(days: -1) }
            // Project the statements whose due date can fall inside the horizon.
            var close = Day.nextDayOfMonth(after: boundary, day: closeDay)
            while close <= end {
                processPayments(through: close)
                let lower = boundary
                let cycleCharges = charges.filter { $0.date > lower && $0.date <= close }.reduce(0) { $0 + $1.cents }
                let balance = unbilled + cycleCharges
                unbilled = balance < 0 ? balance : 0 // a credit carries forward
                stmts.append(Stmt(closingDate: close, dueDate: dueFor(close), balanceCents: max(0, balance), paidCents: 0, allocatedCents: 0, isProjected: true))
                boundary = close
                close = Day.nextDayOfMonth(after: close, day: closeDay)
            }
            if dueDay == nil && owedAtStart > 0 {
                assumptions.append("\(card.name): due date unknown, assumed 25 days after each statement closes.")
            }
        } else if owedAtStart > 0 && lastKnown == nil {
            // No dates at all: assume the whole balance is due in 25 days (an estimate) and ask.
            let due = start.adding(days: 24)
            stmts.append(Stmt(closingDate: start.adding(days: -1), dueDate: due, balanceCents: owedAtStart, paidCents: 0, allocatedCents: 0, isProjected: true))
            unbilled = 0
            assumptions.append("\(card.name): statement dates unknown, so the full \(Money.format(owedAtStart)) balance is assumed due \(due.short).")
        }
        processPayments(through: end)

        var autoItems: [ForecastItem] = []
        var projection = CardProjection(accountId: card.id, name: card.name, currentOwedCents: owedAtStart, creditLimitCents: card.creditLimitCents, statements: [], projectedChargesCents: projectedChargesCents)

        for s in stmts {
            let remaining = s.balanceCents - s.paidCents - s.allocatedCents
            var auto = 0
            let overdue = s.dueDate < start
            // A payment due on a weekend or bank holiday leaves checking the next business day.
            let payDate = overdue ? start : s.dueDate.nextBusinessDay
            if remaining > 0, let payFrom, input.settings.autoPayStatements, payDate <= end {
                if payInFull {
                    auto = remaining
                } else {
                    let minimum = s.minimumDueCents ?? max(2_500, jsRound(Double(s.balanceCents) * 0.02))
                    auto = max(0, min(remaining, minimum - s.paidCents - s.allocatedCents))
                }
                if auto > 0 {
                    let suffix = overdue ? " \u{2014} overdue" : ""
                    let label = s.paidCents > 0 && payInFull
                        ? "\(card.name) rest of the statement (\(Money.format(auto)) left after your payment)\(suffix)"
                        : "\(card.name) \(payInFull ? "statement payment (in full)" : "minimum payment")\(suffix)"
                    autoItems.append(ForecastItem(
                        id: "card:\(card.id):\(s.closingDate.iso)",
                        date: payDate,
                        label: label,
                        kind: .cardPayment,
                        source: s.isProjected ? .cardProjected : .cardStatement,
                        sourceId: s.statementId ?? card.id,
                        category: "Card payment",
                        postings: [Posting(accountId: payFrom.id, deltaCents: -auto), Posting(accountId: card.id, deltaCents: auto)],
                        isEstimate: s.isProjected,
                        note: s.isProjected ? "Projected statement closing \(s.closingDate.short)" : "Statement closed \(s.closingDate.short)"
                    ))
                }
            }
            if overdue && remaining > 0 {
                issues.append(ForecastIssue(
                    code: .cardNoStatement,
                    severity: .warning,
                    makesIncomplete: true,
                    message: "\(card.name) statement was due \(s.dueDate.short) and isn't marked paid.",
                    question: "Did you pay the \(card.name) statement that was due \(s.dueDate.short)?",
                    accountId: card.id
                ))
            }
            projection.statements.append(CardStatementProjection(
                closingDate: s.closingDate,
                dueDate: s.dueDate,
                payDate: s.dueDate < start ? start : s.dueDate.nextBusinessDay,
                balanceCents: s.balanceCents,
                paidOrScheduledCents: s.paidCents + s.allocatedCents,
                autoPaymentCents: auto,
                isProjected: s.isProjected,
                status: s.isProjected ? .projected : s.paidCents > 0 ? .partial : .unpaid,
                statementId: s.statementId
            ))
        }

        // In transit: the card already shows a payment that hasn't left checking yet (banks take a day or two).
        if let payFrom {
            let cashLike = Set(input.accounts.filter { !$0.isArchived && ($0.kind == .checking || $0.kind == .savings || $0.kind == .cash) }.map(\.id))
            let recent = input.transactions.filter { $0.date >= start.adding(days: -12) && $0.date <= start.adding(days: 1) }
            let cardPayments = recent.filter {
                $0.accountId == card.id && $0.direction == .inflow
                    && ($0.category == "Card payment" || $0.description.range(of: "payment|thank you|autopay", options: [.regularExpression, .caseInsensitive]) != nil)
            }
            for p in cardPayments {
                if p.date < start.adding(days: -4) { continue } // older than a few days: it has cleared by now
                let matched = recent.contains {
                    cashLike.contains($0.accountId) && $0.direction == .outflow && abs($0.amountCents - p.amountCents) <= 100 && abs($0.date.days(until: p.date)) <= 7
                }
                if matched { continue }
                autoItems.append(ForecastItem(
                    id: "transit:\(p.id)",
                    date: start.nextBusinessDay,
                    label: "\(card.name) payment (on its way out of checking)",
                    kind: .cardPayment,
                    source: .cardStatement,
                    sourceId: p.id,
                    category: "Card payment",
                    postings: [Posting(accountId: payFrom.id, deltaCents: -p.amountCents)],
                    isEstimate: true,
                    note: "Paid on the card \(p.date.short); not out of checking yet"
                ))
            }
        }
        if !payInFull && !stmts.isEmpty {
            assumptions.append("\(card.name): set to pay less than the full statement, so interest will accrue.")
        }
        return (projection, autoItems)
    }

    /// JavaScript's Math.round: halves round up.
    private static func jsRound(_ x: Double) -> Int {
        Int((x + 0.5).rounded(.down))
    }

    // MARK: - Completeness

    private static func completenessIssues(_ input: EngineInput, start: Day, items: [ForecastItem], cashIds: Set<String>) -> [ForecastIssue] {
        var out: [ForecastIssue] = []
        let accounts = input.accounts.filter { !$0.isArchived }
        let stale = input.settings.staleAfterDays

        if cashIds.isEmpty {
            out.append(ForecastIssue(code: .noCashAccount, severity: .critical, makesIncomplete: true, message: "No spendable cash account yet.", question: "Which account do your bills come out of, and what's in it right now?"))
        }
        for a in accounts {
            if !cashIds.contains(a.id) && a.kind != .creditCard { continue }
            guard a.balanceCents != nil else {
                out.append(ForecastIssue(
                    code: .missingBalance, severity: .critical, makesIncomplete: true,
                    message: "\(a.name) has no balance.",
                    question: a.kind == .creditCard ? "How much do you currently owe on \(a.name)?" : "What is the current balance of \(a.name)?",
                    accountId: a.id
                ))
                continue
            }
            // nil = undated, which counts as older than any limit.
            let age = a.balanceAsOf.map { $0.days(until: start) }
            let limit = a.kind == .creditCard ? max(stale, 7) : stale
            if age == nil || age! > limit {
                out.append(ForecastIssue(
                    code: a.kind == .creditCard ? .cardStaleBalance : .staleBalance, severity: .warning, makesIncomplete: true,
                    message: "\(a.name) balance is \(age.map { "\($0) days old" } ?? "undated").",
                    question: a.kind == .creditCard ? "What's the current balance owed on \(a.name)?" : "What's in \(a.name) today?",
                    accountId: a.id
                ))
            }
        }

        let incomeAhead = items.contains { $0.date >= start && $0.date <= start.adding(days: 45) && $0.kind == .income && $0.cashEffectCents > 0 }
        let hasIncomeRule = input.rules.contains { $0.isActive && $0.kind == .income }
        if !incomeAhead {
            out.append(ForecastIssue(
                code: .noIncome, severity: hasIncomeRule ? .warning : .critical, makesIncomplete: true,
                message: hasIncomeRule ? "No income lands in your cash accounts in the next 45 days." : "No income has been added.",
                question: "When is your next payday, and about how much will it be?"
            ))
        }

        for c in accounts where c.kind == .creditCard {
            let owed = c.balanceCents ?? 0
            let cardStatements = input.statements.filter { $0.accountId == c.id }
            let hasDates = (c.statementCloseDay != nil && c.paymentDueDay != nil) || !cardStatements.isEmpty
            if !hasDates && (owed > 0 || items.contains { $0.postings.contains { $0.accountId == c.id } }) {
                out.append(ForecastIssue(
                    code: .cardMissingDates, severity: .critical, makesIncomplete: true,
                    message: "\(c.name) is missing its statement closing day and due day.",
                    question: "On what day of the month does \(c.name) close its statement, and when is the payment due?",
                    accountId: c.id
                ))
            } else if owed > 0 {
                let latest = cardStatements.map(\.closingDate).max()
                if latest == nil || latest!.days(until: start) > 40 {
                    out.append(ForecastIssue(
                        code: .cardNoStatement, severity: .warning, makesIncomplete: false,
                        message: "No recent \(c.name) statement; the next payment is estimated from the current balance.",
                        question: "What was the balance on your latest \(c.name) statement, and when is it due?",
                        accountId: c.id
                    ))
                }
            }
        }

        for g in input.goals where g.accountId == nil || g.accountId!.isEmpty {
            out.append(ForecastIssue(
                code: .goalNoAccount, severity: .info, makesIncomplete: false,
                message: "\(g.name) isn't linked to a savings account, so progress can't be tracked.",
                question: "Which account holds the money for \(g.name)?",
                goalId: g.id
            ))
        }
        return out
    }
}

extension Array {
    /// Sorts keeping equal elements in their original order (JavaScript's sort is stable too).
    func stableSorted(by areInIncreasingOrder: (Element, Element) -> Bool) -> [Element] {
        enumerated()
            .sorted { a, b in
                if areInIncreasingOrder(a.element, b.element) { return true }
                if areInIncreasingOrder(b.element, a.element) { return false }
                return a.offset < b.offset
            }
            .map(\.element)
    }
}
