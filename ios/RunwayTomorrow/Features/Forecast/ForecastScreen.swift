import SwiftData
import SwiftUI
import RunwayKit

/// The main screen: days of runway, the chart you can scrub, and what's coming up.
struct ForecastScreen: View {
    @Environment(\.scenePhase) private var scenePhase
    @Query(sort: \AccountRecord.sortOrder) private var accounts: [AccountRecord]
    @Query private var rules: [RuleRecord]
    @Query private var transactions: [TransactionRecord]
    @Query private var statements: [StatementRecord]
    @Query private var goals: [GoalRecord]
    @Query private var overrides: [OverrideRecord]
    @Query private var transfers: [TransferRecord]
    @Query private var settingsRows: [SettingsRecord]
    @Query(sort: \CategoryBudgetRecord.name) private var budgets: [CategoryBudgetRecord]
    @AppStorage(PlanStore.key) private var plansData = Data()
    /// "Not today" on a likely trip: changing it re-reads the forecast.
    @AppStorage(TripLaterStore.key) private var tripLaterData = Data()
    @AppStorage(DayRoomStore.key) private var dayRoomData = Data()

    @State private var model = ForecastViewModel()
    @State private var today = Day.today()

    private var settings: SettingsRecord? { settingsRows.first }

    @Environment(\.modelContext) private var context
    @State private var addingAccount = false
    @State private var addingPlan = false
    /// Plan's views, as the website's tabs: Days (the forecast and each day), Calendar (your plans) and What if.
    @AppStorage("rt.planView") private var section = "days"
    @State private var confirmingFreshStart = false

    private var hasSample: Bool { accounts.contains { SampleSeeder.isSample($0.id) } }

    nonisolated private struct ReloadKey: Equatable {
        let input: EngineInput
        let plans: Data
    }

    /// Everything the forecast depends on; any edit to a record changes it and triggers a reload.
    private var engineInput: EngineInput {
        _ = tripLaterData // re-read when "Not today" moves a trip
        _ = dayRoomData // and when a weekday gets more room
        return EngineMapping.input(
            today: today,
            accounts: accounts,
            rules: rules,
            transactions: transactions,
            statements: statements,
            goals: goals, overrides: overrides, transfers: transfers,
            settings: settings,
            plans: PlanStore.decode(plansData).events
        )
    }

    var body: some View {
        NavigationStack {
            Group {
                if accounts.filter({ !$0.archived }).isEmpty {
                    ScrollView {
                        EmptyPrompt(
                            symbol: "chart.line.uptrend.xyaxis",
                            title: "See your runway",
                            message: "Add the account your bills come out of and its balance today. Then add your pay and bills.",
                            action: "Add account"
                        ) { addingAccount = true }
                        .padding(20)
                    }
                } else {
                    content
                }
            }
            .background(Theme.background.ignoresSafeArea())
            .navigationTitle("Plan")
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    ForecastOptionsMenu(settings: settings, hasSample: hasSample) { confirmingFreshStart = true }
                }
            }
            .sheet(isPresented: $addingAccount) { AccountEditor(account: nil) }
            .sheet(isPresented: $addingPlan) { AddPlanSheet() }
            .confirmationDialog("Start with your own numbers?", isPresented: $confirmingFreshStart, titleVisibility: .visible) {
                Button("Clear sample household", role: .destructive) {
                    withAnimation { SampleSeeder.removeSample(context) }
                }
            } message: {
                Text("The fictional accounts, bills and plans are removed. Then add your own.")
            }
        }
        .task(id: ReloadKey(input: engineInput, plans: plansData)) { reload() }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active { today = Day.today() }
        }
        // Haptics: a tick per day while scrubbing, a firmer tap on days money moves, a warning crossing your minimum.
        .sensoryFeedback(trigger: model.selectedDay) { old, new in feedback(from: old, to: new) }
        .sensoryFeedback(.selection, trigger: model.horizon)
    }

    private var content: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 28) {
                PillSwitch(options: [PillOption(value: "days", label: "Days"), PillOption(value: "calendar", label: "Calendar"),
                                     PillOption(value: "whatif", label: "What if")],
                           selection: $section.animation(.snappy))
                if section == "whatif" {
                    WhatIfView(input: engineInput,
                               payday: model.limits?.plan.allowance.periods.dropFirst().first(where: \.startsWithIncome)?.start)
                        .transition(.opacity)
                } else if section == "calendar" {
                    PlanStateReader { state in
                        PlanCalendarView(state: state) { addingPlan = true }
                    }
                    .transition(.opacity)
                } else {
                    days
                }
            }
            .padding(.horizontal, 20)
            .padding(.bottom, 32)
        }
        .scrollIndicators(.hidden)
        .refreshable {
            today = Day.today()
            reload()
        }
    }

    @ViewBuilder private var days: some View {
            VStack(alignment: .leading, spacing: 18) {
                RunwayHeadline(model: model)
                RunwayChart(
                    points: model.points,
                    floorCents: model.floorCents,
                    lowest: model.lowestPoint,
                    selected: model.selectedPoint,
                    showScheduled: model.everydayCents > 0,
                    tint: Theme.tone(model.tone),
                    onSelect: { model.select(date: $0) }
                )

                HorizonSwitch(selection: model.horizon) { newValue in
                    withAnimation(.smooth(duration: 0.45)) { model.setHorizon(newValue) }
                }
            }
            .heroCard()
            .padding(.top, 4)

            StatTiles(model: model)

            if let days = model.planDays, let today = model.today {
                DayByDayCard(days: days, forecastDays: model.points, floorCents: model.floorCents, today: today, transactions: model.transactions, lowDate: model.lowestPoint?.day, limits: model.limits, sheetBills: model.sheetBills, startingCash: model.startingCash, nudges: model.nudges)
            }

            ComingUpList(items: model.comingUp, today: today)

            footer
    }

    private var footer: some View {
        VStack(alignment: .leading, spacing: 4) {
            if model.everydayCents > 0 {
                Label("Includes your usual everyday spending, about \(Format.dollars(model.everydayCents)) over this range, learned from your history. The dashed line is bills and pay only.", systemImage: "info.circle")
            }
            if hasSample {
                Label("Sample household with fictional numbers.", systemImage: "sparkles")
            }
        }
        .font(.footnote)
        .foregroundStyle(.secondary)
        .labelStyle(.titleAndIcon)
    }

    private func reload() {
        model.load(engineInput, horizonDays: model.horizon.rawValue, plans: PlanStore.decode(plansData),
                   own: Dictionary(budgets.map { ($0.name, $0.monthlyCents) }, uniquingKeysWith: { _, last in last }))
    }

    private func feedback(from old: Day?, to new: Day?) -> SensoryFeedback? {
        guard let new, let point = model.points.first(where: { $0.day == new }) else { return nil }
        if let old, let before = model.points.first(where: { $0.day == old }),
           (before.cents >= model.floorCents) != (point.cents >= model.floorCents) {
            return .warning
        }
        return point.items.isEmpty ? .selection : .impact(weight: .medium, intensity: 0.7)
    }
}

/// The cushion, one tap from the toolbar. Everyday spending is learned from your history, as on the website.
struct ForecastOptionsMenu: View {
    let settings: SettingsRecord?
    let hasSample: Bool
    let onFreshStart: () -> Void

    private static let cushions = [0, 25_000, 50_000, 100_000, 200_000]

    var body: some View {
        Menu {
            Picker("Minimum", selection: binding(\.cashFloorCents)) {
                ForEach(Self.cushions, id: \.self) { cents in
                    Text(cents == 0 ? "No minimum" : Format.dollars(cents)).tag(cents)
                }
            }
            .pickerStyle(.menu)

            if hasSample {
                Divider()
                Button(role: .destructive, action: onFreshStart) {
                    Label("Start with my own numbers", systemImage: "sparkles")
                }
            }
        } label: {
            Label("Options", systemImage: "slider.horizontal.3")
        }
        .disabled(settings == nil)
    }

    private func binding(_ keyPath: ReferenceWritableKeyPath<SettingsRecord, Int>) -> Binding<Int> {
        Binding(
            get: { settings?[keyPath: keyPath] ?? 0 },
            set: { settings?[keyPath: keyPath] = $0 }
        )
    }
}
