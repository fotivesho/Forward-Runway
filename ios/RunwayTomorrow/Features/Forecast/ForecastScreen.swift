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
    @Query private var settingsRows: [SettingsRecord]

    @State private var model = ForecastViewModel()
    @State private var today = Day.today()

    private var settings: SettingsRecord? { settingsRows.first }

    /// Changes whenever anything the forecast depends on changes.
    private var reloadKey: String {
        [
            today.iso,
            "\(accounts.count)", "\(rules.count)", "\(transactions.count)", "\(statements.count)", "\(goals.count)",
            "\(settings?.cashFloorCents ?? 0)", "\(settings?.everydayPerDayCents ?? 0)",
            accounts.map { "\($0.balanceCents ?? 0)" }.joined(separator: ","),
        ].joined(separator: "|")
    }

    var body: some View {
        NavigationStack {
            Group {
                if accounts.isEmpty {
                    ContentUnavailableView(
                        "No accounts yet",
                        systemImage: "banknote",
                        description: Text("Add the account your bills come out of to see your runway.")
                    )
                } else {
                    content
                }
            }
            .background(Theme.background.ignoresSafeArea())
            .navigationTitle("Forecast")
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    ForecastOptionsMenu(settings: settings)
                }
            }
        }
        .task(id: reloadKey) { reload() }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active { today = Day.today() }
        }
        // Haptics: a tick per day while scrubbing, a firmer tap on days money moves, a warning crossing the cushion.
        .sensoryFeedback(trigger: model.selectedDay) { old, new in feedback(from: old, to: new) }
        .sensoryFeedback(.selection, trigger: model.horizon)
    }

    private var content: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 28) {
                RunwayHeadline(model: model)
                    .padding(.top, 4)

                VStack(spacing: 18) {
                    RunwayChart(
                        points: model.points,
                        floorCents: model.floorCents,
                        lowest: model.lowestPoint,
                        selected: model.selectedPoint,
                        showScheduled: model.everydayPerDayCents > 0,
                        tint: Theme.tone(model.tone),
                        onSelect: { model.select(date: $0) }
                    )

                    Picker("Range", selection: horizonBinding) {
                        ForEach(Horizon.allCases) { h in
                            Text(h.label).tag(h)
                        }
                    }
                    .pickerStyle(.segmented)
                }

                StatTiles(model: model)

                ComingUpList(items: model.comingUp, today: today)

                footer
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

    private var footer: some View {
        VStack(alignment: .leading, spacing: 4) {
            if model.everydayPerDayCents > 0 {
                Label("Includes about \(Format.dollars(model.everydayPerDayCents)) a day of everyday spending. The dashed line is bills and pay only.", systemImage: "info.circle")
            }
            if accounts.contains(where: { $0.id.hasPrefix("sample-") }) {
                Label("Sample household with fictional numbers.", systemImage: "sparkles")
            }
        }
        .font(.footnote)
        .foregroundStyle(.secondary)
        .labelStyle(.titleAndIcon)
    }

    private var horizonBinding: Binding<Horizon> {
        Binding(
            get: { model.horizon },
            set: { newValue in
                withAnimation(.smooth(duration: 0.45)) { model.setHorizon(newValue) }
            }
        )
    }

    private func reload() {
        let input = EngineMapping.input(
            today: today,
            accounts: accounts,
            rules: rules,
            transactions: transactions,
            statements: statements,
            goals: goals,
            settings: settings
        )
        model.load(input, everydayPerDayCents: settings?.everydayPerDayCents ?? 0, horizonDays: model.horizon.rawValue)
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

/// Cushion and everyday spending, one tap from the toolbar.
struct ForecastOptionsMenu: View {
    let settings: SettingsRecord?

    private static let cushions = [0, 25_000, 50_000, 100_000, 200_000]
    private static let everyday = [0, 2_500, 4_500, 6_500, 10_000]

    var body: some View {
        Menu {
            Picker("Cushion", selection: binding(\.cashFloorCents)) {
                ForEach(Self.cushions, id: \.self) { cents in
                    Text(cents == 0 ? "No cushion" : Format.dollars(cents)).tag(cents)
                }
            }
            .pickerStyle(.menu)

            Picker("Everyday spending", selection: binding(\.everydayPerDayCents)) {
                ForEach(Self.everyday, id: \.self) { cents in
                    Text(cents == 0 ? "Don't include" : "\(Format.dollars(cents)) a day").tag(cents)
                }
            }
            .pickerStyle(.menu)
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
