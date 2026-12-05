import Foundation
import SwiftData
import Testing
import RunwayKit
@testable import RunwayTomorrow

@MainActor
struct ForecastViewModelTests {
    private let today = Day(iso: "2026-03-02")!

    private func loaded(horizon: Int = 90) -> ForecastViewModel {
        let model = ForecastViewModel()
        model.load(SampleHousehold.input(today: today), horizonDays: horizon)
        return model
    }

    @Test func oneChartPointPerDay() {
        let model = loaded()
        #expect(model.points.count == 90)
        #expect(model.points.first?.day == today)
        #expect(model.summary?.horizonDays == 90)
    }

    @Test func switchingTheRangeRebuilds() {
        let model = loaded()
        model.setHorizon(.oneMonth)
        #expect(model.points.count == 30)
        #expect(model.summary?.horizonDays == 30)
    }

    @Test func runwayHeadlineIgnoresTheChartRange() {
        let model = loaded()
        let before = model.runway
        model.setHorizon(.oneMonth)
        #expect(model.runway == before)
        #expect(model.runway?.horizonDays == ForecastViewModel.runwayHorizonDays)
    }

    @Test func scrubbingSnapsToADayInRange() {
        let model = loaded(horizon: 30)
        model.select(date: today.adding(days: 5).date())
        #expect(model.selectedDay == today.adding(days: 5))
        model.select(date: today.adding(days: 400).date())
        #expect(model.selectedDay == today.adding(days: 29))
        model.select(date: nil)
        #expect(model.selectedDay == nil)
    }

    @Test func everydaySpendingIsLearnedLikeTheWebsite() throws {
        let model = loaded(horizon: 30)
        let input = SampleHousehold.input(today: today)
        let line = RealLine.compute(input, ForecastEngine.build(input, horizonDays: 30))
        #expect(model.hasEverydayModel)
        #expect(model.everydayCents == line.everyday)
        #expect(model.points.map(\.cents) == line.real)
        #expect(model.summary?.lowest == line.low)
        let last = try #require(model.points.last)
        #expect(last.cents < last.scheduledCents)
    }

    @Test func storedRecordsMapToTheSameForecast() throws {
        let container = try ModelContainer(for: Schema(AppSchema.models), configurations: ModelConfiguration(isStoredInMemoryOnly: true))
        let context = container.mainContext
        SampleSeeder.seed(context, input: SampleHousehold.input(today: today))
        let stored = try context.fetch(FetchDescriptor<AccountRecord>())
        let fromStore = EngineMapping.input(today: today, accounts: stored, rules: try context.fetch(FetchDescriptor<RuleRecord>()), transactions: try context.fetch(FetchDescriptor<TransactionRecord>()), statements: try context.fetch(FetchDescriptor<StatementRecord>()), goals: try context.fetch(FetchDescriptor<GoalRecord>()), overrides: try context.fetch(FetchDescriptor<OverrideRecord>()), transfers: try context.fetch(FetchDescriptor<TransferRecord>()), settings: try context.fetch(FetchDescriptor<SettingsRecord>()).first)
        let direct = ForecastEngine.build(SampleHousehold.input(today: today), horizonDays: 90)
        let viaStore = ForecastEngine.build(fromStore, horizonDays: 90)
        #expect(viaStore.days.map(\.closingCents) == direct.days.map(\.closingCents))
        #expect(viaStore.lowest == direct.lowest)
        // The history round-trips too, so everyday spending is learned the same from the store.
        #expect(fromStore.transactions.count == SampleHousehold.input(today: today).transactions.count)
        #expect(RealLine.compute(fromStore, viaStore) == RealLine.compute(SampleHousehold.input(today: today), direct))
    }

    @Test func anOlderSampleIsSwappedForTheWebDemo() throws {
        let container = try ModelContainer(for: Schema(AppSchema.models), configurations: ModelConfiguration(isStoredInMemoryOnly: true))
        let context = container.mainContext
        context.insert(AccountRecord(id: "sample-checking", name: "Checking", kindRaw: "checking", balanceCents: 100_000, balanceAsOfISO: today.iso, isSpendable: true, sortOrder: 0))
        context.insert(AccountRecord(id: "mine", name: "My checking", kindRaw: "checking", balanceCents: 5_000, balanceAsOfISO: today.iso, isSpendable: true, sortOrder: 1))
        try context.save()
        SampleSeeder.upgradeOldSample(context, today: today)
        let ids = Set(try context.fetch(FetchDescriptor<AccountRecord>()).map(\.id))
        #expect(!ids.contains("sample-checking"))
        #expect(ids.contains("mine"))
        #expect(ids.contains(SampleHousehold.ID.checking))
        #expect(try context.fetchCount(FetchDescriptor<TransactionRecord>()) > 100)
        #expect(try context.fetchCount(FetchDescriptor<SettingsRecord>()) == 1)
    }

    @Test func clearingTheSampleLeavesAnEmptyStoreThatStaysEmpty() throws {
        let container = try ModelContainer(for: Schema(AppSchema.models), configurations: ModelConfiguration(isStoredInMemoryOnly: true))
        let context = container.mainContext
        SampleSeeder.seed(context, input: SampleHousehold.input(today: today))
        let defaults = try #require(UserDefaults(suiteName: "runway-tests-\(UUID().uuidString)"))
        SampleSeeder.removeSample(context, defaults: defaults)
        #expect(try context.fetchCount(FetchDescriptor<AccountRecord>()) == 0)
        #expect(try context.fetchCount(FetchDescriptor<RuleRecord>()) == 0)
        #expect(try context.fetch(FetchDescriptor<SettingsRecord>()).first?.everydayPerDayCents == 0)
        SampleSeeder.seedIfEmpty(context, today: today, defaults: defaults)
        #expect(try context.fetchCount(FetchDescriptor<AccountRecord>()) == 0)
    }

    @Test func monthlyTotalsNormaliseFrequencies() throws {
        let container = try ModelContainer(for: Schema(AppSchema.models), configurations: ModelConfiguration(isStoredInMemoryOnly: true))
        let r = RuleRecord(id: "x", name: "Pay", kindRaw: "income", amountCents: 120_000, accountId: "a", frequencyRaw: "biweekly", startISO: "2026-01-02")
        container.mainContext.insert(r)
        #expect(r.monthlyCents == 260_000)
        r.frequencyRaw = "semimonthly"
        #expect(r.monthlyCents == 240_000)
        r.frequencyRaw = "once"
        #expect(r.monthlyCents == 0)
    }

    @Test func amountTypingKeepsAValidNumber() {
        #expect(AmountField.sanitize("1500") == "1500")
        #expect(AmountField.sanitize("0015") == "15")
        #expect(AmountField.sanitize("12,5") == "12.5")
        #expect(AmountField.sanitize("3.999") == "3.99")
        #expect(AmountField.sanitize("1.2.3") == "1.23")
        #expect(AmountField.sanitize(".5") == "0.5")
        #expect(AmountField.sanitize("$1,000") == "1000")
    }
}
