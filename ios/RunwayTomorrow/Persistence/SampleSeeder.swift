import Foundation
import SwiftData
import RunwayKit

/// Fills an empty store with the fictional sample household, so the first launch has a forecast to explore.
enum SampleSeeder {
    /// Set once the sample has been cleared, so it never comes back.
    static let removedKey = "sampleRemoved"

    static func seedIfEmpty(_ context: ModelContext, today: Day = .today(), defaults: UserDefaults = .standard) {
        guard !defaults.bool(forKey: removedKey) else { return }
        let existing = (try? context.fetchCount(FetchDescriptor<AccountRecord>())) ?? 0
        guard existing == 0 else { return }
        seed(context, input: SampleHousehold.input(today: today), everydayPerDayCents: SampleHousehold.everydayPerDayCents)
    }

    static func seed(_ context: ModelContext, input: EngineInput, everydayPerDayCents: Int) {
        for (i, a) in input.accounts.enumerated() {
            let r = AccountRecord(id: a.id, name: a.name, kindRaw: a.kind.rawValue, balanceCents: a.balanceCents, balanceAsOfISO: a.balanceAsOf?.iso, isSpendable: a.isSpendable, sortOrder: i)
            r.creditLimitCents = a.creditLimitCents
            r.statementCloseDay = a.statementCloseDay
            r.paymentDueDay = a.paymentDueDay
            r.paymentAccountId = a.paymentAccountId
            r.payInFull = a.payInFull ?? true
            r.aprBps = a.aprBps
            r.minimumPaymentCents = a.minimumPaymentCents
            r.archived = a.archived ?? false
            context.insert(r)
        }
        for rule in input.rules {
            let r = RuleRecord(id: rule.id, name: rule.name, kindRaw: rule.kind.rawValue, amountCents: rule.amountCents, accountId: rule.accountId, frequencyRaw: rule.schedule.frequency.rawValue, startISO: rule.schedule.startDate.iso)
            r.toAccountId = rule.toAccountId
            r.category = rule.category
            r.endISO = rule.schedule.endDate?.iso
            r.dayOfMonth = rule.schedule.dayOfMonth
            r.secondDayOfMonth = rule.schedule.secondDayOfMonth
            r.weekendAdjustRaw = rule.schedule.weekendAdjust?.rawValue
            r.isEstimate = rule.isEstimate ?? false
            r.active = rule.active ?? true
            context.insert(r)
        }
        for t in input.transactions {
            let r = TransactionRecord(id: t.id, dateISO: t.date.iso, amountCents: t.amountCents, directionRaw: t.direction.rawValue, accountId: t.accountId, title: t.description, statusRaw: t.status.rawValue)
            r.category = t.category
            r.cleared = t.cleared ?? false
            context.insert(r)
        }
        for s in input.statements {
            let r = StatementRecord(id: s.id, accountId: s.accountId, closingISO: s.closingDate.iso, balanceCents: s.statementBalanceCents, dueISO: s.dueDate.iso, paidCents: s.paidCents, statusRaw: s.status.rawValue)
            r.minimumDueCents = s.minimumDueCents
            context.insert(r)
        }
        for g in input.goals {
            let r = GoalRecord(id: g.id, name: g.name, kindRaw: g.kind.rawValue, accountId: g.accountId, targetCents: g.targetCents)
            r.targetISO = g.targetDate?.iso
            r.monthlyContributionCents = g.monthlyContributionCents
            r.isProtected = g.protected ?? false
            context.insert(r)
        }
        context.insert(SettingsRecord(cashFloorCents: input.settings.cashFloorCents, everydayPerDayCents: everydayPerDayCents, horizonDays: 90))
        try? context.save()
    }

    /// Clears the fictional household so you can start with your own numbers. Your settings stay.
    static func removeSample(_ context: ModelContext, defaults: UserDefaults = .standard) {
        let isSample: (String) -> Bool = { $0.hasPrefix("sample-") }
        for r in (try? context.fetch(FetchDescriptor<AccountRecord>())) ?? [] where isSample(r.id) { context.delete(r) }
        for r in (try? context.fetch(FetchDescriptor<RuleRecord>())) ?? [] where isSample(r.id) { context.delete(r) }
        for r in (try? context.fetch(FetchDescriptor<TransactionRecord>())) ?? [] where isSample(r.id) { context.delete(r) }
        for r in (try? context.fetch(FetchDescriptor<StatementRecord>())) ?? [] where isSample(r.id) { context.delete(r) }
        for r in (try? context.fetch(FetchDescriptor<GoalRecord>())) ?? [] where isSample(r.id) { context.delete(r) }
        if let settings = try? context.fetch(FetchDescriptor<SettingsRecord>()).first {
            settings.everydayPerDayCents = 0
        }
        try? context.save()
        defaults.set(true, forKey: removedKey)
    }
}
