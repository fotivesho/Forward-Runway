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
        seed(context, input: SampleHousehold.input(today: today))
    }

    /// The sample uses the website demo's ids; older builds used "sample-" ids.
    static func isSample(_ id: String) -> Bool {
        id.hasPrefix(SampleHousehold.ID.prefix) || id.hasPrefix("sample-")
    }

    /// An older build's sample (made-up spending as a fixed amount a day) is swapped for the website's demo
    /// household, with its history, so everyday spending is learned the same way.
    static func upgradeOldSample(_ context: ModelContext, today: Day = .today(), defaults: UserDefaults = .standard) {
        let accounts = (try? context.fetch(FetchDescriptor<AccountRecord>())) ?? []
        guard accounts.contains(where: { $0.id.hasPrefix("sample-") }) else { return }
        removeRecords(context)
        if let settings = try? context.fetch(FetchDescriptor<SettingsRecord>()).first { context.delete(settings) }
        try? context.save()
        seed(context, input: SampleHousehold.input(today: today))
    }

    /// The sample's last two weeks of mornings, as the website demo has them, so streaks show from the start.
    /// Runs once, for a sample seeded before streaks existed (or just now).
    static func seedLimitLogs(_ context: ModelContext, today: Day = .today(), defaults: UserDefaults = .standard) {
        guard !defaults.bool(forKey: removedKey), !defaults.bool(forKey: "sampleLimitLogs") else { return }
        let accounts = (try? context.fetch(FetchDescriptor<AccountRecord>())) ?? []
        guard accounts.contains(where: { isSample($0.id) }) else { return }
        let input = EngineMapping.input(
            today: today, accounts: accounts,
            rules: [],
            transactions: (try? context.fetch(FetchDescriptor<TransactionRecord>())) ?? [],
            statements: [], goals: [], overrides: [], transfers: [], settings: nil
        )
        LimitLogStore.merge(SampleHousehold.limitLogs(input), defaults: defaults)
        defaults.set(true, forKey: "sampleLimitLogs")
    }

    /// The sample's plans (the website demo's), once.
    static func seedPlans(_ context: ModelContext, today: Day = .today(), defaults: UserDefaults = .standard) {
        let accounts = (try? context.fetch(FetchDescriptor<AccountRecord>())) ?? []
        PlanStore.seedSample(today: today, hasSample: accounts.contains { isSample($0.id) }, defaults: defaults)
        PlanStore.seedSampleSomeday(hasSample: accounts.contains { isSample($0.id) }, defaults: defaults)
    }

    static func seed(_ context: ModelContext, input: EngineInput) {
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
        // The sample's varied past paychecks (the web demo's overrides).
        for o in input.overrides {
            context.insert(OverrideRecord(ruleId: o.ruleId, originalDateISO: o.originalDate.iso, actionRaw: o.action.rawValue,
                                          newDateISO: o.newDate?.iso, amountCents: o.amountCents))
        }
        for t in input.transactions {
            let r = TransactionRecord(id: t.id, dateISO: t.date.iso, amountCents: t.amountCents, directionRaw: t.direction.rawValue, accountId: t.accountId, title: t.description, statusRaw: t.status.rawValue)
            r.category = t.category
            r.cleared = t.cleared ?? false
            r.isEstimate = t.isEstimate
            r.flexible = t.flexible
            r.excluded = t.excluded
            r.note = t.note
            r.calendarEventId = t.calendarEventId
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
        context.insert(SettingsRecord(cashFloorCents: input.settings.cashFloorCents, everydayPerDayCents: 0, horizonDays: 90))
        try? context.save()
    }

    /// Clears the fictional household so you can start with your own numbers. Your settings stay.
    static func removeSample(_ context: ModelContext, defaults: UserDefaults = .standard) {
        removeRecords(context)
        if let settings = try? context.fetch(FetchDescriptor<SettingsRecord>()).first {
            settings.everydayPerDayCents = 0
        }
        try? context.save()
        PlanStore.removeSample(defaults)
        defaults.set(true, forKey: removedKey)
    }

    private static func removeRecords(_ context: ModelContext) {
        for r in (try? context.fetch(FetchDescriptor<AccountRecord>())) ?? [] where isSample(r.id) { context.delete(r) }
        for r in (try? context.fetch(FetchDescriptor<RuleRecord>())) ?? [] where isSample(r.id) { context.delete(r) }
        for r in (try? context.fetch(FetchDescriptor<TransactionRecord>())) ?? [] where isSample(r.id) { context.delete(r) }
        for r in (try? context.fetch(FetchDescriptor<StatementRecord>())) ?? [] where isSample(r.id) { context.delete(r) }
        for r in (try? context.fetch(FetchDescriptor<GoalRecord>())) ?? [] where isSample(r.id) { context.delete(r) }
        for r in (try? context.fetch(FetchDescriptor<OverrideRecord>())) ?? [] where isSample(r.ruleId) { context.delete(r) }
        for r in (try? context.fetch(FetchDescriptor<TransferRecord>())) ?? [] where isSample(r.fromAccountId) || isSample(r.toAccountId) { context.delete(r) }
    }
}
