import SwiftData
import SwiftUI
import RunwayKit

/// Today's limit: what you can spend today with every bill, card payment and savings move still covered
/// until payday. The numbers come from the web's own advisor (Advisor.planDailySpending).
struct TodayScreen: View {
    @Environment(\.scenePhase) private var scenePhase
    @Query(sort: \AccountRecord.sortOrder) private var accounts: [AccountRecord]
    @Query private var rules: [RuleRecord]
    @Query private var transactions: [TransactionRecord]
    @Query private var statements: [StatementRecord]
    @Query private var goals: [GoalRecord]
    @Query private var overrides: [OverrideRecord]
    @Query private var settingsRows: [SettingsRecord]

    @State private var today = Day.today()
    @State private var plan: DailyPlan?
    @State private var showingWhy = false
    @State private var showingAfford = false

    private var engineInput: EngineInput {
        EngineMapping.input(today: today, accounts: accounts, rules: rules, transactions: transactions,
                            statements: statements, goals: goals, overrides: overrides, settings: settingsRows.first)
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 24) {
                    if let plan {
                        hero(plan)
                        PeriodCard(plan: plan, today: today)
                        DayCapsStrip(days: plan.days, today: today)
                        if !plan.notes.isEmpty { notes(plan) }
                    }
                }
                .padding(.horizontal, 20)
                .padding(.bottom, 32)
            }
            .scrollIndicators(.hidden)
            .background(Theme.background.ignoresSafeArea())
            .navigationTitle("Today")
            .refreshable { today = Day.today() }
        }
        .task(id: engineInput) { recompute() }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active { today = Day.today() }
        }
    }

    private func recompute() {
        let input = engineInput
        // Same as the web: a 90-day forecast without everyday spending (the caps are what fund it), and no
        // calendars connected yet, so a small buffer is held back for plans we can't see.
        let forecast = ForecastEngine.build(input, horizonDays: 90)
        withAnimation(.smooth) {
            plan = Advisor.planDailySpending(input, forecast: forecast, events: [], options: PlanOptions(calendarIncomplete: true))
        }
    }

    // MARK: Hero

    private func hero(_ plan: DailyPlan) -> some View {
        let a = plan.allowance
        return VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text("Today's limit")
                    .font(.footnote.weight(.semibold))
                    .textCase(.uppercase)
                    .tracking(0.6)
                    .foregroundStyle(.secondary)
                Spacer()
                StatusPill(status: a.status)
            }
            Text(Format.dollars(plan.todayCap.capCents))
                .font(.system(size: 76, weight: .bold, design: .serif))
                .monospacedDigit()
                .foregroundStyle(a.status == .shortfall ? Theme.danger : Theme.display)
                .contentTransition(.numericText(value: Double(plan.todayCap.capCents)))
                .minimumScaleFactor(0.5)
                .lineLimit(1)
            Text(subline(plan))
                .font(.callout)
                .foregroundStyle(.secondary)
            Button { showingAfford = true } label: {
                Label("Can I afford it?", systemImage: "cart.badge.questionmark")
                    .font(.headline)
                    .foregroundStyle(Theme.onBrand)
                    .padding(.horizontal, 6)
            }
            .buttonStyle(.glassProminent)
            .tint(Theme.brand)
            .padding(.top, 6)
            .sheet(isPresented: $showingAfford) {
                AffordSheet(payday: a.periods.dropFirst().first(where: \.startsWithIncome)?.start)
            }
            if a.status == .shortfall {
                Button { showingWhy = true } label: {
                    Label("Why, and how to fix it", systemImage: "questionmark.circle.fill")
                        .font(.subheadline.weight(.semibold))
                }
                .buttonStyle(.glass)
                .tint(Theme.danger)
                .sheet(isPresented: $showingWhy) { WhySheet(lines: a.explanation) }
            }
        }
        .padding(20)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background { HeroGlow(tint: Theme.tone(tone(a.status))).clipShape(.rect(cornerRadius: 28, style: .continuous)) }
        .overlay(RoundedRectangle(cornerRadius: 28, style: .continuous).strokeBorder(Theme.hairline.opacity(0.6), lineWidth: 0.5))
        .shadow(color: Theme.display.opacity(0.06), radius: 18, y: 8)
        .padding(.top, 4)
        .accessibilityElement(children: .combine)
    }

    private func subline(_ plan: DailyPlan) -> String {
        let a = plan.allowance
        if a.status == .shortfall, let date = a.shortfallDate {
            return "\(Format.dollars(a.shortfallCents)) short on \(date.short)"
        }
        var text = "\(Format.dollars(plan.poolCents)) left to \(a.current.end.short)"
        if let next = a.periods.dropFirst().first(where: \.startsWithIncome) {
            text += " · payday in \(today.days(until: next.start))d"
        }
        return text
    }

    private func notes(_ plan: DailyPlan) -> some View {
        let list = plan.notes.filter { $0 != plan.allowance.explanation.first }
        return SurfaceCard {
            ForEach(Array(list.enumerated()), id: \.element) { i, note in
                HStack(alignment: .top, spacing: 12) {
                    Glyph(style: Self.noteStyle(note), size: 30)
                    Text(note)
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                        .fixedSize(horizontal: false, vertical: true)
                    Spacer(minLength: 0)
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 12)
                if i < list.count - 1 { Divider().overlay(Theme.hairline).padding(.leading, 56) }
            }
        }
    }

    /// An icon for each kind of note: money held back, money already spent, anything else.
    private static func noteStyle(_ note: String) -> GlyphStyle {
        if note.contains("kept aside") { return GlyphStyle(symbol: "lock.shield.fill", tint: CategoryStyle.savings.tint) }
        if note.contains("already spent") { return CategoryStyle.shopping }
        return GlyphStyle(symbol: "info", tint: Theme.brand)
    }

    private func tone(_ s: AllowanceStatus) -> RunwayTone {
        switch s {
        case .ok: return .calm
        case .tight: return .tight
        case .shortfall: return .short
        }
    }
}

/// On track / Tight / Shortfall, like the web's status pill.
private struct StatusPill: View {
    let status: AllowanceStatus

    var body: some View {
        let (text, symbol, color): (String, String, Color) = switch status {
        case .ok: ("On track", "checkmark.circle.fill", Theme.brand)
        case .tight: ("Tight", "exclamationmark.circle.fill", Theme.warn)
        case .shortfall: ("Shortfall", "xmark.octagon.fill", Theme.danger)
        }
        Label(text, systemImage: symbol)
            .font(.caption.weight(.bold))
            .foregroundStyle(color)
            .padding(.horizontal, 10)
            .padding(.vertical, 5)
            .background(color.opacity(0.14), in: .capsule)
    }
}

/// This pay period at a glance: how far through it you are and what's left to spread.
private struct PeriodCard: View {
    let plan: DailyPlan
    let today: Day

    var body: some View {
        let p = plan.allowance.current
        let progress = Advisor.periodProgress(plan, today: today)
        let share = Double(progress.dayOf) / Double(max(1, p.days))
        return VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .firstTextBaseline) {
                Text("This pay period")
                    .font(.headline)
                    .foregroundStyle(Theme.display)
                Spacer()
                Text("\(p.start.short) – \(p.end.short)")
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
            }
            GeometryReader { geo in
                ZStack(alignment: .leading) {
                    Capsule().fill(Theme.hairline)
                    Capsule()
                        .fill(Theme.brand.gradient)
                        .frame(width: max(10, geo.size.width * min(1, share)))
                }
            }
            .frame(height: 8)
            HStack {
                Text("Day \(progress.dayOf) of \(p.days)")
                Spacer()
                Text("\(progress.daysLeft) \(progress.daysLeft == 1 ? "day" : "days") left")
            }
            .font(.footnote.weight(.medium))
            .foregroundStyle(.secondary)
            .monospacedDigit()
        }
        .padding(18)
        .background(Theme.surface, in: .rect(cornerRadius: 22, style: .continuous))
        .accessibilityElement(children: .combine)
    }
}

/// Each day's limit until payday, today first.
private struct DayCapsStrip: View {
    let days: [DayCap]
    let today: Day

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            SectionTitle(text: "Day by day")
            ScrollView(.horizontal) {
                HStack(spacing: 10) {
                    ForEach(days, id: \.date) { day in
                        tile(day)
                    }
                }
                .padding(.vertical, 2)
            }
            .scrollIndicators(.hidden)
        }
    }

    private func tile(_ d: DayCap) -> some View {
        let isToday = d.date == today
        return VStack(spacing: 6) {
            Text(isToday ? "Today" : d.date.date().formatted(.dateTime.weekday(.abbreviated)))
                .font(.caption.weight(.semibold))
                .foregroundStyle(isToday ? Theme.onBrand.opacity(0.85) : .secondary)
            Text(Format.dollars(d.capCents))
                .font(.system(.headline, design: .serif).weight(.bold))
                .monospacedDigit()
                .foregroundStyle(isToday ? Theme.onBrand : Theme.display)
            Text(d.date.short)
                .font(.caption2)
                .foregroundStyle(isToday ? Theme.onBrand.opacity(0.75) : .secondary)
            if d.eventCents > 0 {
                Image(systemName: "calendar.badge.clock")
                    .font(.caption2)
                    .foregroundStyle(isToday ? Theme.onBrand : Theme.brand)
            }
        }
        .frame(width: 76)
        .padding(.vertical, 12)
        .background(isToday ? AnyShapeStyle(Theme.brand.gradient) : AnyShapeStyle(Theme.surface), in: .rect(cornerRadius: 18, style: .continuous))
        .accessibilityElement(children: .combine)
    }
}

/// The web's plain-language explanation of a shortfall.
private struct WhySheet: View {
    let lines: [String]
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    ForEach(lines, id: \.self) { Text($0).font(.body) }
                }
                .padding(20)
            }
            .background(Theme.background.ignoresSafeArea())
            .navigationTitle("Why it's short")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done", systemImage: "checkmark") { dismiss() }
                }
            }
        }
        .presentationDetents([.medium, .large])
    }
}
