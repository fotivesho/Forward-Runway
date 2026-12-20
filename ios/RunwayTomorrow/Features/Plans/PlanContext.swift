import SwiftData
import SwiftUI
import RunwayKit

/// Everything a plan screen needs, worked out once off the main thread: your money with your plans in it,
/// the limits with each plan set aside, and the context "Can I afford it?" uses (dashboard.ts PlanCtx).
nonisolated struct PlanState: Sendable {
    let input: EngineInput
    let book: PlanBook
    let limits: DayLimits
    let nextPayday: Day?
    /// Today's number and the budget's pace, so each day shows the same limit as Today (spend-today.ts).
    var spend: SpendToday? = nil
    /// Your wish list, soonest to fit first, and the first day each one fits.
    var someday: [SomedayItem] = []
    var somedayFits: [String: Day] = [:]
    /// For one that doesn't fit as is: what would make it fit today ("Needs $876 from Emergency fund.").
    var somedayWays: [String: String] = [:]
    /// One that fits but slows a goal that's behind: that goal's name (as on the website).
    var somedaySlows: [String: String] = [:]
    /// Plans that tip their budget this month, and what's left when they fit: their sheets say so wherever they open (as on Today).
    var overs: [String: Budget.Over] = [:]
    var rooms: [String: Budget.Room] = [:]

    var today: Day { input.today }
    /// Plans as the advisor sees them, duplicates left out.
    var views: [EventView] { limits.events.filter { $0.duplicate == nil } }
    var duplicates: [EventView] { limits.events.filter { $0.duplicate != nil } }
    var cards: [(id: String, name: String)] {
        input.accounts.filter { $0.kind == .creditCard && $0.archived != true }.map { ($0.id, $0.name) }
    }

    /// The afford check's context; leave a plan out to check it as if it were new (changing or moving it).
    func context(without id: String? = nil) -> AffordContext {
        AffordContext(input: input, events: id == nil ? limits.planned : limits.planned.filter { $0.id != id },
                      calendarIncomplete: PlanStore.calendarIncomplete, nextPayday: nextPayday, usualByDay: limits.usualByDay)
    }

    nonisolated static func build(_ input: EngineInput, _ book: PlanBook, own: [String: Cents] = [:], prefs: Budget.Prefs? = nil) -> PlanState {
        let limits = PlanStore.limits(input, book)
        let nextPayday = limits.forecast90.days.first { $0.date > input.today && $0.items.contains { $0.kind == .income && $0.cashEffectCents > 0 } }?.date
        var state = PlanState(input: input, book: book, limits: limits, nextPayday: nextPayday)
        if let prefs {
            state.spend = PlanStore.spendToday(input, limits, own: own, prefs: prefs)
            let bm = Budget.month(input, month: input.today, own: own, plans: PlanStore.budgetPlans(limits), prefs: prefs)
            state.overs = Dictionary(uniqueKeysWithValues: limits.events.compactMap { v in Budget.planPutsOver(bm, planId: v.event.id).map { (v.event.id, $0) } })
            state.rooms = Dictionary(uniqueKeysWithValues: limits.events.compactMap { v in Budget.planBudgetRoom(bm, planId: v.event.id).map { (v.event.id, $0) } })
        }
        if !book.someday.isEmpty {
            let fits = Someday.fits(state.context(), book.someday, paydays: limits.payPeriods.map(\.start), today: input.today)
            state.somedayFits = fits
            state.somedayWays = Someday.ways(state.context(), book.someday, fits: fits, today: input.today)
            state.somedaySlows = Someday.slows(state.context(), book.someday, fits: fits)
            state.someday = Someday.sorted(book.someday, fits)
        }
        return state
    }
}

/// Reads your records and plans, and hands the content a fresh PlanState whenever either changes.
struct PlanStateReader<Content: View>: View {
    @ViewBuilder let content: (PlanState) -> Content

    @Query(sort: \AccountRecord.sortOrder) private var accounts: [AccountRecord]
    @Query private var rules: [RuleRecord]
    @Query private var transactions: [TransactionRecord]
    @Query private var statements: [StatementRecord]
    @Query private var goals: [GoalRecord]
    @Query private var overrides: [OverrideRecord]
    @Query private var transfers: [TransferRecord]
    @Query private var settingsRows: [SettingsRecord]
    @AppStorage(PlanStore.key) private var plansData = Data()
    @Query(sort: \CategoryBudgetRecord.name) private var budgets: [CategoryBudgetRecord]
    @Environment(\.scenePhase) private var scenePhase
    @State private var today = Day.today()
    @State private var state: PlanState?

    nonisolated private struct Key: Equatable {
        let input: EngineInput
        let plans: Data
        let own: [String: Cents]
    }

    private var own: [String: Cents] { Dictionary(budgets.map { ($0.name, $0.monthlyCents) }, uniquingKeysWith: { _, last in last }) }

    private var input: EngineInput {
        EngineMapping.input(today: today, accounts: accounts, rules: rules, transactions: transactions, statements: statements,
                            goals: goals, overrides: overrides, transfers: transfers, settings: settingsRows.first,
                            plans: PlanStore.decode(plansData).events)
    }

    var body: some View {
        Group {
            if let state {
                content(state)
            } else {
                ProgressView().frame(maxWidth: .infinity, minHeight: 200)
            }
        }
        .task(id: Key(input: input, plans: plansData, own: own)) {
            let snapshot = self.input
            let book = PlanStore.decode(plansData)
            let own = self.own, prefs = CloudSync.budgetPrefs()
            let next = await Task.detached(priority: .userInitiated) { PlanState.build(snapshot, book, own: own, prefs: prefs) }.value
            if Task.isCancelled { return }
            withAnimation(.smooth) { state = next }
        }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active { today = Day.today() }
        }
    }
}
