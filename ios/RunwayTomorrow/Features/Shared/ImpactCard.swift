import SwiftData
import SwiftUI
import RunwayKit

/// Live "what this does to your runway" while you edit: the low point and days of runway, before and after.
struct ImpactCard: View {
    /// Applies the draft to a copy of the current household.
    let apply: (inout EngineInput) -> Void

    @Query private var accounts: [AccountRecord]
    @Query private var rules: [RuleRecord]
    @Query private var transactions: [TransactionRecord]
    @Query private var statements: [StatementRecord]
    @Query private var goals: [GoalRecord]
    @Query private var settingsRows: [SettingsRecord]

    private struct Outlook: Equatable {
        let lowest: LowPoint
        let runwayDays: Int?
        let floorCents: Cents
    }

    private func outlook(_ input: EngineInput) -> Outlook {
        let days = ForecastViewModel.runwayHorizonDays
        let everyday = EverydaySpending.items(input: input, perDayCents: settingsRows.first?.everydayPerDayCents ?? 0, horizonDays: days)
        let long = ForecastEngine.build(input, horizonDays: days, extraItems: everyday)
        let lowest90 = long.days.prefix(90).min { $0.closingCents < $1.closingCents }
            .map { LowPoint(date: $0.date, cents: $0.closingCents) } ?? long.lowest
        return Outlook(lowest: lowest90, runwayDays: RunwaySummary(long).daysAboveFloor, floorCents: long.floorCents)
    }

    var body: some View {
        let base = EngineMapping.input(
            today: .today(), accounts: accounts, rules: rules, transactions: transactions,
            statements: statements, goals: goals, settings: settingsRows.first
        )
        var draft = base
        apply(&draft)
        let before = outlook(base)
        let after = outlook(draft)
        return content(before: before, after: after)
    }

    private func content(before: Outlook, after: Outlook) -> some View {
        let change = after.lowest.cents - before.lowest.cents
        let under = after.lowest.cents < after.floorCents
        let tint: Color = after.lowest.cents < 0 ? Theme.danger : under ? Theme.warn : Theme.brand
        return VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 8) {
                Image(systemName: change == 0 ? "equal.circle.fill" : change > 0 ? "arrow.up.circle.fill" : "arrow.down.circle.fill")
                    .foregroundStyle(tint)
                Text("Your next 3 months")
                    .font(.footnote.weight(.semibold))
                    .textCase(.uppercase)
                    .tracking(0.6)
                    .foregroundStyle(.secondary)
            }

            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(Format.dollars(before.lowest.cents))
                    .font(.title3.weight(.semibold))
                    .foregroundStyle(.secondary)
                    .strikethrough(change != 0, color: .secondary)
                if change != 0 {
                    Image(systemName: "arrow.right")
                        .font(.footnote.weight(.bold))
                        .foregroundStyle(.tertiary)
                    Text(Format.dollars(after.lowest.cents))
                        .font(.system(.title2, design: .rounded).weight(.bold))
                        .foregroundStyle(tint)
                        .contentTransition(.numericText(value: Double(after.lowest.cents)))
                }
                Spacer(minLength: 0)
            }
            .monospacedDigit()

            Text(sentence(before: before, after: after))
                .font(.callout)
                .foregroundStyle(.secondary)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(tint.opacity(0.08), in: .rect(cornerRadius: 18, style: .continuous))
        .animation(.snappy, value: after)
        .accessibilityElement(children: .combine)
    }

    private func sentence(before: Outlook, after: Outlook) -> String {
        let low = "Lowest point \(Format.shortDate(after.lowest.date))"
        if after.lowest.cents < 0 { return "\(low). Cash runs out." }
        if let days = after.runwayDays, days != before.runwayDays {
            return "\(low). Dips under your \(Format.dollars(after.floorCents)) cushion in \(days) days."
        }
        if after.lowest.cents < after.floorCents { return "\(low), under your \(Format.dollars(after.floorCents)) cushion." }
        if after.lowest.cents == before.lowest.cents { return "\(low). No change to your low point." }
        return "\(low). Still above your \(Format.dollars(after.floorCents)) cushion."
    }
}
