import Foundation
import SwiftData
import RunwayKit

/// Stored records → the engine's input. Anything unreadable is skipped rather than crashing the forecast.
enum EngineMapping {
    static func input(
        today: Day,
        accounts: [AccountRecord],
        rules: [RuleRecord],
        transactions: [TransactionRecord],
        statements: [StatementRecord],
        goals: [GoalRecord],
        overrides: [OverrideRecord],
        transfers: [TransferRecord],
        settings: SettingsRecord?,
        plans: [CalendarEvent] = []
    ) -> EngineInput {
        var input = EngineInput(
            today: today,
            accounts: accounts.sorted { $0.sortOrder < $1.sortOrder }.compactMap(account),
            rules: rules.compactMap(rule),
            overrides: overrides.compactMap(override),
            transactions: transactions.compactMap(transaction),
            transfers: transfers.compactMap(transfer),
            statements: statements.compactMap(statement),
            goals: goals.compactMap(goal),
            settings: ForecastSettings(
                cashFloorCents: settings?.cashFloorCents ?? 50_000,
                defaultHorizonDays: settings?.horizonDays ?? 90,
                staleAfterDays: settings?.staleAfterDays ?? 3,
                autoPayStatements: settings?.autoPayStatements ?? true,
                unseenPlansBufferPct: CloudSync.bufferPct()
            ),
            everydayPay: CloudSync.everydayPay()
        )
        input.strictYes = CloudSync.strictYes()
        // Charges you paired with a plan by hand carry their plan, as on the website (load.ts planLinks).
        input.transactions = LoadSteps.planLinks(input.transactions, corrections: PlanStore.load().corrections)
        // Bank names in capitals read "Total Checking ••5468", as the website shows them (load.ts niceName).
        // Only here, for what you see: your records keep the bank's name.
        input.accounts = input.accounts.map { a in
            var x = a
            x.name = LoadSteps.niceName(a.name)
            return x
        }
        // Categories you set as not counted on the website (exclude_category), as load.ts applies them.
        let excluded = CloudSync.excludedCategories()
        if !excluded.isEmpty {
            input.transactions = input.transactions.map { t in
                guard let c = t.category, excluded.contains(c) else { return t }
                var x = t
                x.excluded = true
                return x
            }
        }
        // A repeating item's real charge marks that date as done, so it isn't counted twice (load.ts autoPosted).
        input.overrides += LoadSteps.autoPosted(rules: input.rules, transactions: input.transactions, overrides: input.overrides, today: today)
        // "My pay varies": those paychecks are planned at the amount you chose (the website's pay_varies).
        let floors = PayVariesStore.load()
        if !floors.isEmpty { input.rules = PayVaries.withFloors(input.rules, floors) }
        // "Not today" on a likely trip, as the website's trip_later corrections.
        let later = TripLaterStore.load().filter { $0.value > today }
        if !later.isEmpty { input.tripLater = later }
        // "More room on Saturdays", as the website's day_room corrections.
        let room = DayRoomStore.load()
        if !room.isEmpty { input.dayRoom = room }
        // Your budgets, so each day's limit places every category on the days it happens (category-days.ts).
        if let context = accounts.first?.modelContext ?? settings?.modelContext {
            let rows = (try? context.fetch(FetchDescriptor<CategoryBudgetRecord>())) ?? []
            if !rows.isEmpty { input.budgets = Dictionary(rows.map { ($0.name, $0.monthlyCents) }, uniquingKeysWith: { _, last in last }) }
        }
        input.budgetPrefs = CloudSync.budgetPrefs()
        // Your plans count in the forecast, as on the website (toEngineInput's plans).
        // Each plan at the amount the app shows for it (plan-costs.ts), auto-priced ones included.
        return plans.isEmpty ? input : input.withPlans(plans, corrections: PlanStore.load().corrections, sources: PlanStore.calendarSources())
    }

    static func transfer(_ r: TransferRecord) -> Transfer? {
        guard let date = Day(iso: r.dateISO), let status = TxnStatus(rawValue: r.statusRaw), r.amountCents > 0 else { return nil }
        return Transfer(id: r.id, date: date, fromAccountId: r.fromAccountId, toAccountId: r.toAccountId, amountCents: r.amountCents, note: r.note, cleared: r.cleared, status: status)
    }

    static func override(_ r: OverrideRecord) -> OccurrenceOverride? {
        guard let original = Day(iso: r.originalDateISO), let action = OverrideAction(rawValue: r.actionRaw) else { return nil }
        return OccurrenceOverride(id: r.id, ruleId: r.ruleId, originalDate: original, action: action,
                                  newDate: r.newDateISO.flatMap { Day(iso: $0) }, amountCents: r.amountCents)
    }

    static func account(_ r: AccountRecord) -> Account? {
        guard let kind = AccountKind(rawValue: r.kindRaw) else { return nil }
        return Account(
            id: r.id, name: r.name, kind: kind, balanceCents: r.balanceCents,
            balanceAsOf: r.balanceAsOfISO.flatMap(Day.init(iso:)),
            balanceSource: r.balanceSourceRaw.flatMap(BalanceSource.init(rawValue:)) ?? .manual, isSpendable: r.isSpendable,
            creditLimitCents: r.creditLimitCents, statementCloseDay: r.statementCloseDay, paymentDueDay: r.paymentDueDay,
            paymentAccountId: r.paymentAccountId, payInFull: r.payInFull, aprBps: r.aprBps,
            minimumPaymentCents: r.minimumPaymentCents, archived: r.archived, bankConnectionId: r.bankConnectionId
        )
    }

    static func rule(_ r: RuleRecord) -> RecurringRule? {
        guard let kind = RuleKind(rawValue: r.kindRaw), let frequency = Frequency(rawValue: r.frequencyRaw), let start = Day(iso: r.startISO) else { return nil }
        let schedule = Schedule(
            frequency: frequency, startDate: start, endDate: r.endISO.flatMap(Day.init(iso:)),
            dayOfMonth: r.dayOfMonth, secondDayOfMonth: r.secondDayOfMonth,
            weekendAdjust: r.weekendAdjustRaw.flatMap(WeekendAdjust.init(rawValue:))
        )
        return RecurringRule(id: r.id, name: r.name, kind: kind, amountCents: r.amountCents, accountId: r.accountId, toAccountId: r.toAccountId, category: r.category, schedule: schedule, isEstimate: r.isEstimate, active: r.active)
    }

    static func transaction(_ r: TransactionRecord) -> OneTimeTransaction? {
        guard let date = Day(iso: r.dateISO), let direction = TxnDirection(rawValue: r.directionRaw), let status = TxnStatus(rawValue: r.statusRaw) else { return nil }
        return OneTimeTransaction(id: r.id, date: date, amountCents: r.amountCents, direction: direction, accountId: r.accountId, description: r.title, category: r.category, status: status, cleared: r.cleared, isEstimate: r.isEstimate, flexible: r.oneOff == nil ? r.flexible : false, pending: r.pending, excluded: r.excluded, note: r.note, calendarEventId: r.calendarEventId,
                                  oneOff: r.oneOff)
    }

    static func statement(_ r: StatementRecord) -> CardStatement? {
        guard let closing = Day(iso: r.closingISO), let due = Day(iso: r.dueISO), let status = StatementStatus(rawValue: r.statusRaw) else { return nil }
        return CardStatement(id: r.id, accountId: r.accountId, closingDate: closing, statementBalanceCents: r.balanceCents, minimumDueCents: r.minimumDueCents, dueDate: due, paidCents: r.paidCents, status: status)
    }

    static func goal(_ r: GoalRecord) -> SavingsGoal? {
        guard let kind = GoalKind(rawValue: r.kindRaw) else { return nil }
        return SavingsGoal(id: r.id, name: r.name, kind: kind, accountId: r.accountId, targetCents: r.targetCents, targetDate: r.targetISO.flatMap(Day.init(iso:)), monthlyContributionCents: r.monthlyContributionCents, protected: r.isProtected)
    }
}
