import SwiftData
import SwiftUI
import RunwayKit

/// Live What-if while you edit: your lowest point and daily limit, before and after. Uses the web's own
/// What-if comparison (WhatIf.compare, a port of compareScenario) over 90 days.
struct ImpactCard: View {
    /// Applies the draft to a copy of the current household.
    let apply: (inout EngineInput) -> Void

    @Query private var accounts: [AccountRecord]
    @Query private var rules: [RuleRecord]
    @Query private var transactions: [TransactionRecord]
    @Query private var statements: [StatementRecord]
    @Query private var goals: [GoalRecord]
    @Query private var overrides: [OverrideRecord]
    @Query private var transfers: [TransferRecord]
    @Query private var settingsRows: [SettingsRecord]
    @AppStorage(PlanStore.key) private var plansData = Data()

    var body: some View {
        let base = EngineMapping.input(
            today: .today(), accounts: accounts, rules: rules, transactions: transactions,
            statements: statements, goals: goals, overrides: overrides, transfers: transfers, settings: settingsRows.first, plans: PlanStore.decode(plansData).events
        )
        var draft = base
        apply(&draft)
        return ImpactSummary(comparison: WhatIf.compare(base: base, scenario: draft, horizonDays: 90))
    }
}

/// Before → after for the low point and today's daily limit.
struct ImpactSummary: View {
    let comparison: ScenarioComparison

    var body: some View {
        let c = comparison
        let floor = c.scenario.floorCents
        let low = c.scenario.lowest
        let tint: Color = low.cents < 0 ? Theme.danger : low.cents < floor ? Theme.warn : Theme.brand
        return VStack(alignment: .leading, spacing: 14) {
            Text("What this changes")
                .font(.footnote.weight(.semibold))
                .textCase(.uppercase)
                .tracking(0.6)
                .foregroundStyle(.secondary)
            row(title: "Lowest in 90 days", before: c.base.lowest.cents, after: low.cents, tint: tint,
                detail: low.cents < floor ? "Under your \(Format.dollars(floor)) minimum on \(low.date.short)" : "On \(low.date.short)")
            row(title: "Daily limit", before: c.baseDailyAllowanceCents, after: c.scenarioDailyAllowanceCents,
                tint: c.scenarioDailyAllowanceCents == 0 ? Theme.danger : Theme.brand, detail: "This pay period")
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(tint.opacity(0.08), in: .rect(cornerRadius: 18, style: .continuous))
        .animation(.snappy, value: c.scenario.lowest.cents)
        .accessibilityElement(children: .combine)
    }

    private func row(title: String, before: Cents, after: Cents, tint: Color, detail: String) -> some View {
        HStack(alignment: .firstTextBaseline) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.subheadline.weight(.semibold))
                Text(detail).font(.caption).foregroundStyle(.secondary)
            }
            Spacer(minLength: 8)
            if before != after {
                Text(Format.dollars(before))
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                    .strikethrough(color: .secondary)
                Image(systemName: "arrow.right")
                    .font(.caption.weight(.bold))
                    .foregroundStyle(.tertiary)
            }
            Text(Format.dollars(after))
                .font(.system(.title3, design: .serif).weight(.bold))
                .foregroundStyle(before == after ? Theme.display : tint)
                .contentTransition(.numericText(value: Double(after)))
        }
        .monospacedDigit()
    }
}
