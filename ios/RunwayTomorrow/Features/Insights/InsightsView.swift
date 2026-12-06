import SwiftData
import SwiftUI
import RunwayKit

/// Money › Insights, as on the website's Trends page: what we noticed, your week, where fixed money
/// goes, and money in vs out. Every number comes from the web's own logic (Noticed, Insights, CashFlow).
struct InsightsView: View {
    @Query(sort: \AccountRecord.sortOrder) private var accounts: [AccountRecord]
    @Query private var rules: [RuleRecord]
    @Query private var transactions: [TransactionRecord]
    @Query private var statements: [StatementRecord]
    @Query private var goals: [GoalRecord]
    @Query private var overrides: [OverrideRecord]
    @Query private var transfers: [TransferRecord]
    @Query private var settingsRows: [SettingsRecord]
    @AppStorage(PlanStore.key) private var plansData = Data()
    @AppStorage(NoticedStore.key) private var noticedData = Data()

    let today: Day

    nonisolated struct Cards: Sendable {
        var noticed: [Noticed] = []
        var week: [WeekdayShape] = []
        var fixed: FixedCosts?
        var months: [FlowBucket] = []
        var periods: [FlowBucket]?
        /// The last six months by category, and everything counted in each.
        var report: [SpendingMonth] = []
        var items: [String: [CategoryItem]] = [:]
        /// Trips and one-offs you kept out of your usual.
        var kept: [ConfirmedOneOff] = []
    }

    @State private var cards: Cards?

    private var input: EngineInput {
        EngineMapping.input(today: today, accounts: accounts, rules: rules, transactions: transactions,
                            statements: statements, goals: goals, overrides: overrides, transfers: transfers, settings: settingsRows.first, plans: PlanStore.decode(plansData).events)
    }

    nonisolated private struct Key: Equatable {
        let input: EngineInput
        let memory: Data
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 28) {
            if let cards {
                VStack(alignment: .leading, spacing: 12) {
                    SectionTitle(text: "Noticed")
                    NoticedSection(items: cards.noticed, today: today)
                }
                if !cards.kept.isEmpty { KeptOutCard(kept: cards.kept) }
                CategoriesCard(report: cards.report, items: cards.items, today: today)
                WeekCard(days: cards.week)
                if let fixed = cards.fixed { FixedCostsCard(fixed: fixed) }
                CashFlowCard(months: cards.months, periods: cards.periods)
            } else {
                ProgressView()
                    .frame(maxWidth: .infinity, minHeight: 200)
            }
        }
        .navigationDestination(for: Noticed.self) { NoticedDetail(n: $0, today: today) }
        .task(id: Key(input: input, memory: noticedData)) {
            let input = input
            let memory = NoticedStore.decode(noticedData)
            // Months of history: read off the main thread.
            let built = await Task.detached(priority: .userInitiated) {
                let today = input.today
                let periods = CashFlow.payPeriodBuckets(input, today: today)
                let report = CategoryHistory.report(input)
                return Cards(
                    noticed: Noticed.of(input, today: today, snoozed: memory.snoozed, ratings: memory.ratings),
                    week: Insights.weekdayShape(input.transactions, today: today),
                    fixed: Insights.fixedCosts(input),
                    months: CashFlow.of(input, today: today, buckets: CashFlow.monthBuckets(today)),
                    periods: periods.map { CashFlow.of(input, today: today, buckets: $0) },
                    report: report,
                    items: report.first.map { Budget.categoryItems(input, from: $0.month) } ?? [:],
                    kept: OneOffs.confirmed(input.transactions)
                )
            }.value
            withAnimation(.smooth) { cards = built }
        }
    }
}

/// "$459", "$1.4k": short enough to sit above a bar.
private func compact(_ cents: Cents) -> String {
    if cents >= 100_000 {
        var s = String(format: "%.1f", Double(cents) / 100_000)
        if s.hasSuffix(".0") { s.removeLast(2) }
        return "$\(s)k"
    }
    return Format.dollars(cents)
}

/// A card's title with an ⓘ that explains it.
private struct CardTitle: View {
    let title: String
    let info: String
    @State private var showing = false

    var body: some View {
        HStack(spacing: 6) {
            Text(title).font(.title3.weight(.bold)).foregroundStyle(Theme.display)
            Button { showing = true } label: { Image(systemName: "info.circle").foregroundStyle(.secondary) }
                .buttonStyle(.plain)
                .accessibilityLabel("About \(title)")
                .popover(isPresented: $showing) {
                    Text(info).font(.footnote).padding().frame(width: 290).presentationCompactAdaptation(.popover)
                }
        }
    }
}

private extension View {
    func card() -> some View {
        padding(18)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.surface, in: .rect(cornerRadius: 24, style: .continuous))
    }
}

// MARK: - Your week

private struct WeekCard: View {
    let days: [WeekdayShape]
    @State private var picked: Int?

    private static let names = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
    /// Extras: the website's gold.
    private static let gold = Color(light: 0xB7841F, dark: 0xD6A136)

    var body: some View {
        if !days.allSatisfy({ $0.active == 0 }) {
            let top = max(1, days.map(\.typical).max() ?? 1)
            let big = days.reduce(days[0]) { $1.typical > $0.typical ? $1 : $0 }
            VStack(alignment: .leading, spacing: 14) {
                HStack {
                    CardTitle(title: "Your week", info: "A typical day for each weekday: the middle of your last 12 of that day (so one big day doesn't set it), counting everyday spending, not bills or plans. Green is needs (groceries, gas, transit…), gold is everything else. Card purchases count on the day you made them.")
                    Spacer()
                    legend
                }
                Text("\(Self.names[big.wd])s are your biggest day, usually \(Format.dollars(big.typical)).")
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                HStack(alignment: .bottom, spacing: 8) {
                    ForEach(days) { d in column(d, top: top) }
                }
                .sensoryFeedback(.selection, trigger: picked)
                if let p = days.first(where: { $0.wd == picked }) {
                    detail(p).transition(.opacity.combined(with: .move(edge: .top)))
                } else {
                    Text("Tap a day to see what it usually goes on.")
                        .font(.caption)
                        .foregroundStyle(.tertiary)
                        .frame(maxWidth: .infinity)
                }
            }
            .card()
        }
    }

    private var legend: some View {
        HStack(spacing: 10) {
            Label { Text("needs") } icon: { RoundedRectangle(cornerRadius: 2).fill(Theme.brand).frame(width: 8, height: 8) }
            Label { Text("extras") } icon: { RoundedRectangle(cornerRadius: 2).fill(Self.gold).frame(width: 8, height: 8) }
        }
        .labelStyle(.titleAndIcon)
        .font(.caption2)
        .foregroundStyle(.secondary)
    }

    private func column(_ d: WeekdayShape, top: Cents) -> some View {
        let on = picked == d.wd
        let full: CGFloat = 96
        let h = d.typical > 0 ? max(8, full * CGFloat(d.typical) / CGFloat(top)) : 3
        return Button {
            withAnimation(.snappy) { picked = on ? nil : d.wd }
        } label: {
            VStack(spacing: 5) {
                Text(d.typical > 0 ? Format.dollars(d.typical) : "–")
                    .font(.caption2.weight(on ? .bold : .regular))
                    .monospacedDigit()
                    .foregroundStyle(on ? .primary : .secondary)
                    .lineLimit(1)
                    .minimumScaleFactor(0.6)
                VStack(spacing: 0) {
                    Self.gold.frame(height: h * (1 - d.needShare))
                    Theme.brand.frame(height: h * d.needShare)
                }
                .frame(width: 20, height: h)
                .clipShape(.capsule)
                .opacity(picked == nil || on ? 1 : 0.45)
                .shadow(color: on ? Theme.brand.opacity(0.4) : .clear, radius: 6)
                .frame(height: full, alignment: .bottom)
                Text(String(Self.names[d.wd].prefix(3)))
                    .font(.caption2.weight(on ? .bold : .regular))
                    .foregroundStyle(on ? .primary : .secondary)
            }
            .frame(maxWidth: .infinity)
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Typical \(Self.names[d.wd]): \(Format.dollars(d.typical))")
    }

    private func detail(_ p: WeekdayShape) -> some View {
        let name = Self.names[p.wd]
        return VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .firstTextBaseline) {
                Text("Typical \(name)").font(.subheadline.weight(.semibold))
                Spacer()
                Text(Format.dollars(p.typical))
                    .font(.system(.title3, design: .serif).weight(.bold))
                    .monospacedDigit()
                    .foregroundStyle(Theme.display)
            }
            Text("You spent something on \(p.active) of your last \(p.of) \(name)s.")
                .font(.caption)
                .foregroundStyle(.secondary)
            ForEach(p.top, id: \.c) { t in
                HStack(spacing: 8) {
                    Glyph(style: CategoryStyle.of(t.c) ?? CategoryStyle.other, size: 24)
                    Text(t.c).font(.footnote)
                    Spacer()
                    Text("about \(Format.dollars(t.per)) a \(name)")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
            }
        }
        .padding(14)
        .background(Theme.background.opacity(0.6), in: .rect(cornerRadius: 18, style: .continuous))
    }
}

// MARK: - Where fixed money goes

private struct FixedCostsCard: View {
    let fixed: FixedCosts

    enum View2: Hashable { case share, time }
    @State private var view: View2 = .share
    @State private var selected: String?

    private var sorted: [BillShare] { fixed.bills.stableSortedDesc }
    private var total: Cents { fixed.bills.reduce(0) { $0 + $1.monthlyCents } }
    private var free: Cents { fixed.incomeCents - total }

    private func pct(_ c: Cents) -> Int {
        fixed.incomeCents > 0 ? Int((Double(c) / Double(fixed.incomeCents) * 100).rounded()) : 0
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            CardTitle(title: "Where fixed money goes", info: "Everything that repeats (rent, loans, utilities, subscriptions, savings moves) as a monthly amount, whichever account pays it. Card statements aren't counted: they pay for things already here. What's left is what you have for everyday life. Over time shows what fixed costs came to each month, with the next ones ahead. Tap a month to see what made it up.")
            PillSwitch(options: [PillOption(value: View2.share, label: "% of income"), PillOption(value: .time, label: "Over time")], selection: $view.animation(.smooth))
            if view == .share { share } else { overTime }
        }
        .card()
        .onAppear { selected = selected ?? fixed.bars.first { $0.kind == .now }?.key }
    }

    @ViewBuilder private var share: some View {
        let scale = CGFloat(max(1, fixed.incomeCents, total))
        if fixed.incomeCents > 0 {
            Text("\(Format.dollars(fixed.incomeCents)) in a month · \(Format.dollars(total)) fixed · \(Format.dollars(free)) left")
                .font(.caption)
                .foregroundStyle(.secondary)
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Text("Fixed costs take").font(.subheadline).foregroundStyle(.secondary)
                Text("\(pct(total))%")
                    .font(.system(size: 34, weight: .bold, design: .serif))
                    .monospacedDigit()
                    .foregroundStyle(pct(total) > 60 ? Theme.warn : Theme.display)
                Text("of your income").font(.subheadline).foregroundStyle(.secondary)
            }
        } else {
            Text("Add your paycheck as repeating to see this as a share of income.")
                .font(.subheadline)
                .foregroundStyle(.secondary)
        }
        GeometryReader { g in
            HStack(spacing: 1.5) {
                ForEach(Array(sorted.enumerated()), id: \.offset) { i, b in
                    Theme.outflow.opacity(max(0.35, 0.95 - Double(i) * 0.09))
                        .frame(width: max(0, g.size.width * CGFloat(b.monthlyCents) / scale))
                }
                if free > 0 { Theme.brand.frame(width: g.size.width * CGFloat(free) / scale) }
                Spacer(minLength: 0)
            }
        }
        .frame(height: 14)
        .background(Theme.hairline.opacity(0.5))
        .clipShape(.capsule)
        .accessibilityHidden(true)
        VStack(spacing: 10) {
            ForEach(Array(sorted.enumerated()), id: \.offset) { _, b in
                HStack(spacing: 10) {
                    Glyph(style: glyph(b), size: 30)
                    VStack(alignment: .leading, spacing: 5) {
                        HStack(alignment: .firstTextBaseline) {
                            Text(b.name).font(.subheadline).lineLimit(1)
                            if let note = b.note { Text("· \(note)").font(.caption2).foregroundStyle(.tertiary) }
                            Spacer(minLength: 6)
                            Text(Format.dollars(b.monthlyCents)).font(.subheadline.weight(.semibold)).monospacedDigit()
                            Text("\(pct(b.monthlyCents))%").font(.caption).foregroundStyle(.tertiary).monospacedDigit()
                        }
                        GeometryReader { g in
                            Capsule().fill(Theme.outflow.opacity(0.8))
                                .frame(width: g.size.width * min(1, CGFloat(b.monthlyCents) / CGFloat(max(1, sorted.first?.monthlyCents ?? 1))))
                        }
                        .frame(height: 3)
                        .background(Theme.hairline.opacity(0.5), in: .capsule)
                    }
                }
            }
            if fixed.incomeCents > 0 {
                Divider()
                HStack {
                    Circle().fill(Theme.brand).frame(width: 9, height: 9)
                    Text("Left for everything else").font(.subheadline).foregroundStyle(.secondary)
                    Spacer()
                    Text(Format.dollars(free))
                        .font(.subheadline.weight(.semibold))
                        .monospacedDigit()
                        .foregroundStyle(free < 0 ? Theme.danger : .primary)
                    Text("\(pct(free))%").font(.caption).foregroundStyle(.tertiary).monospacedDigit()
                }
            }
        }
    }

    @ViewBuilder private var overTime: some View {
        HistoryBars(bars: fixed.bars, tint: Theme.outflow, selected: $selected)
        let bar = fixed.bars.first { $0.key == selected }
        let items = selected.flatMap { fixed.byMonth[$0] } ?? []
        if let bar {
            VStack(alignment: .leading, spacing: 8) {
                Text("\(bar.title) · \(items.count)").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                if items.isEmpty {
                    Text("Nothing fixed this month.").font(.caption).foregroundStyle(.secondary)
                }
                ForEach(items, id: \.key) { it in
                    HStack(spacing: 10) {
                        Glyph(style: CategoryStyle.of(it.category) ?? (it.kind == .savings ? CategoryStyle.savings : CategoryStyle.bill), size: 28)
                        VStack(alignment: .leading, spacing: 1) {
                            Text(it.label).font(.subheadline).lineLimit(1)
                            Text("\(it.date.short)\(it.when == .coming ? " · coming" : "")").font(.caption2).foregroundStyle(.secondary)
                        }
                        Spacer()
                        Text(Format.dollars(it.cents)).font(.subheadline.weight(.semibold)).monospacedDigit()
                    }
                }
            }
        }
    }

    private func glyph(_ b: BillShare) -> GlyphStyle {
        if let known = CategoryStyle.of(b.category) { return known }
        switch b.kind {
        case "savings": return CategoryStyle.savings
        case "debt": return CategoryStyle.debt
        case "card": return CategoryStyle.card
        default: return CategoryStyle.bill
        }
    }
}

private extension Array where Element == BillShare {
    /// Biggest first; ties keep their order (as the web's stable sort).
    var stableSortedDesc: [BillShare] {
        enumerated().sorted { $0.element.monthlyCents != $1.element.monthlyCents ? $0.element.monthlyCents > $1.element.monthlyCents : $0.offset < $1.offset }.map(\.element)
    }
}

// MARK: - Money in vs out

private struct CashFlowCard: View {
    let months: [FlowBucket]
    let periods: [FlowBucket]?

    enum Mode: Hashable { case month, period }
    @State private var mode: Mode = .month
    @State private var picked: Int?

    var body: some View {
        let data = mode == .period ? (periods ?? months) : months
        if !months.allSatisfy({ $0.inCents == 0 && $0.outCents == 0 }), !data.isEmpty {
            let idx = picked.map { min($0, data.count - 1) } ?? data.count - 1
            let top = CGFloat(max(1, data.flatMap { [$0.inCents, $0.outCents] }.max() ?? 1))
            let b = data[idx]
            let net = b.inCents - b.outCents
            VStack(alignment: .leading, spacing: 14) {
                Text("Net cash flow").font(.title3.weight(.bold)).foregroundStyle(Theme.display)
                if periods != nil {
                    PillSwitch(options: [PillOption(value: Mode.month, label: "By month"), PillOption(value: .period, label: "By pay period")],
                               selection: Binding(get: { mode }, set: { m in withAnimation(.smooth) { mode = m; picked = nil } }))
                }
                HStack(alignment: .bottom, spacing: 6) {
                    ForEach(Array(data.enumerated()), id: \.element.start) { i, d in
                        column(d, on: i == idx, top: top) { withAnimation(.snappy) { picked = i } }
                    }
                }
                .frame(height: 176)
                .sensoryFeedback(.selection, trigger: idx)
                VStack(alignment: .leading, spacing: 4) {
                    HStack(alignment: .firstTextBaseline) {
                        Text(b.current ? "\(b.label) · so far + scheduled" : b.label).font(.subheadline.weight(.semibold))
                        Spacer()
                        Text(Format.signedDollars(net))
                            .font(.system(.title3, design: .serif).weight(.bold))
                            .monospacedDigit()
                            .foregroundStyle(net >= 0 ? Theme.inflow : Theme.outflow)
                            .contentTransition(.numericText(value: Double(net)))
                    }
                    HStack(spacing: 4) {
                        Text("\(Format.dollars(b.inCents)) in").foregroundStyle(Theme.inflow)
                        Text("·").foregroundStyle(.tertiary)
                        Text("\(Format.dollars(b.outCents)) out").foregroundStyle(Theme.outflow)
                    }
                    .font(.footnote.weight(.medium))
                    if b.savingsCents > 0 {
                        Text("Out includes \(Format.dollars(b.savingsCents)) moved to savings: still yours, just set aside.")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                }
                .padding(14)
                .background(Theme.background.opacity(0.6), in: .rect(cornerRadius: 18, style: .continuous))
            }
            .card()
        }
    }

    private func column(_ d: FlowBucket, on: Bool, top: CGFloat, tap: @escaping () -> Void) -> some View {
        let n = d.inCents - d.outCents
        return Button(action: tap) {
            VStack(spacing: 4) {
                Text("\(n >= 0 ? "+" : "−")\(compact(abs(n)))")
                    .font(.system(size: 10, weight: .semibold))
                    .monospacedDigit()
                    .foregroundStyle(n >= 0 ? Theme.inflow : Theme.outflow)
                    .lineLimit(1)
                    .minimumScaleFactor(0.6)
                GeometryReader { g in
                    HStack(alignment: .bottom, spacing: 2) {
                        UnevenRoundedRectangle(topLeadingRadius: 4, topTrailingRadius: 4)
                            .fill(Theme.inflow)
                            .frame(height: g.size.height * CGFloat(d.inCents) / top)
                        UnevenRoundedRectangle(topLeadingRadius: 4, topTrailingRadius: 4)
                            .fill(Theme.outflow)
                            .frame(height: g.size.height * CGFloat(max(0, d.outCents)) / top)
                    }
                    .frame(maxWidth: 30, maxHeight: .infinity, alignment: .bottom)
                    .frame(maxWidth: .infinity)
                    .opacity(d.current ? 0.6 : 1)
                }
                Text(d.label)
                    .font(.system(size: 10, weight: on ? .bold : .regular))
                    .foregroundStyle(on ? .primary : .secondary)
                    .lineLimit(1)
                    .minimumScaleFactor(0.6)
            }
            .padding(.vertical, 6)
            .padding(.horizontal, 2)
            .background(on ? Theme.hairline.opacity(0.45) : .clear, in: .rect(cornerRadius: 10, style: .continuous))
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("\(d.label): \(Format.dollars(d.inCents)) in, \(Format.dollars(d.outCents)) out")
    }
}

// MARK: - Trips and one-offs

/// Trips and one-off buys you kept out of your usual (turn off "Day-to-day" on a charge), each with an undo.
/// They still count as spent; they just stop shaping limits, averages and insights.
private struct KeptOutCard: View {
    let kept: [ConfirmedOneOff]

    @Environment(\.modelContext) private var context
    @Query private var transactions: [TransactionRecord]
    @State private var open = false
    @State private var note: String?

    private var summary: String {
        let names = kept.prefix(2).map(\.label).joined(separator: ", ")
        return kept.count > 2 ? "\(names) and \(kept.count - 2) more" : names
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            SurfaceCard {
                Button { withAnimation(.smooth) { open.toggle() } } label: {
                    HStack(spacing: 12) {
                        Glyph(style: GlyphStyle(symbol: "airplane", tint: Theme.brand), size: 38)
                        VStack(alignment: .leading, spacing: 2) {
                            Text("Kept out of your usual").font(.body.weight(.semibold))
                            Text(summary).font(.caption).foregroundStyle(.secondary).lineLimit(2)
                        }
                        Spacer(minLength: 8)
                        Image(systemName: "chevron.down")
                            .font(.footnote.weight(.semibold))
                            .foregroundStyle(.tertiary)
                            .rotationEffect(.degrees(open ? 180 : 0))
                    }
                    .padding(16)
                    .contentShape(.rect)
                }
                .buttonStyle(.plain)
                if open {
                    ForEach(kept) { c in
                        Divider().padding(.leading, 16)
                        HStack(spacing: 10) {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(c.label).font(.subheadline.weight(.semibold)).lineLimit(1)
                                Text("\(c.from == c.to ? c.from.short : "\(c.from.short) – \(c.to.short)")\(c.count > 1 ? " · \(c.count) charges" : "")")
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                            }
                            Spacer(minLength: 8)
                            Text(Format.dollars(c.cents)).font(.subheadline.weight(.semibold)).monospacedDigit()
                            Button { undo(c) } label: {
                                Label("Count as usual", systemImage: "arrow.uturn.backward")
                                    .labelStyle(.iconOnly)
                                    .font(.footnote.weight(.semibold))
                                    .frame(width: 34, height: 34)
                                    .background(Theme.brand.opacity(0.12), in: .circle)
                                    .foregroundStyle(Theme.brand)
                            }
                            .buttonStyle(.plain)
                            .accessibilityLabel("Count \(c.label) as usual")
                        }
                        .padding(.horizontal, 16)
                        .padding(.vertical, 10)
                    }
                    Text("Still spent, just not shaping your limits, averages and insights. ↺ counts one as usual again.")
                        .font(.caption)
                        .foregroundStyle(.tertiary)
                        .padding(.horizontal, 16)
                        .padding(.bottom, 14)
                }
            }
            if let note {
                Text(note).font(.caption).foregroundStyle(.secondary).padding(.horizontal, 4)
            }
        }
    }

    private func undo(_ c: ConfirmedOneOff) {
        let ids = Set(c.ids)
        // Back to day-to-day, as if the switch on the charge were turned on again.
        for t in transactions where ids.contains(t.id) {
            t.oneOff = nil
            if t.flexible == false { t.flexible = nil }
        }
        try? context.save()
        withAnimation(.smooth) { note = "\(c.label) counts as usual again." }
    }
}

// MARK: - Categories

/// Each category this month against its average, biggest first; quiet ones a tap away.
private struct CategoriesCard: View {
    let report: [SpendingMonth]
    let items: [String: [CategoryItem]]
    let today: Day

    struct Opened: Identifiable {
        let c: String
        var id: String { c }
    }

    @State private var showQuiet = false
    @State private var opened: Opened?

    var body: some View {
        if let last = report.last {
            let frac = CategoryHistory.frac(last, today: today)
            let rows = CategoryHistory.rows(report, target: last)
            let quiet = rows.filter { $0.now <= 0 }
            let shown = showQuiet || quiet.count == rows.count ? rows : rows.filter { $0.now > 0 }
            if !rows.isEmpty {
                VStack(alignment: .leading, spacing: 10) {
                    HStack(alignment: .firstTextBaseline) {
                        Text("Categories").font(.title3.weight(.bold)).foregroundStyle(Theme.display)
                        Spacer()
                        Text(frac < 0.2 ? "Early in the month: your averages" : frac < 1 ? "So far vs your usual pace" : "vs avg")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                    SurfaceCard {
                        ForEach(Array(shown.enumerated()), id: \.element.id) { i, r in
                            if i > 0 { Divider().padding(.leading, 66) }
                            Button { opened = Opened(c: r.c) } label: { row(r, frac: frac) }
                                .buttonStyle(.plain)
                        }
                        if !showQuiet && !quiet.isEmpty && quiet.count < rows.count {
                            Divider()
                            Button { withAnimation(.smooth) { showQuiet = true } } label: {
                                HStack {
                                    Text("\(quiet.count) more with nothing yet this month")
                                    Spacer()
                                    Image(systemName: "chevron.down")
                                }
                                .font(.subheadline.weight(.semibold))
                                .foregroundStyle(.secondary)
                                .padding(16)
                                .contentShape(.rect)
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
                .sheet(item: $opened) { o in
                    CategoryTrendSheet(category: o.c, report: report, items: items[o.c] ?? [], today: today)
                }
            }
        }
    }

    private func row(_ r: CategoryHistory.Row, frac: Double) -> some View {
        let vs = CategoryHistory.versus(r.now, r.avg, frac: frac)
        return HStack(spacing: 12) {
            Glyph(style: CategoryStyle.of(r.c) ?? CategoryStyle.other, size: 38)
            VStack(alignment: .leading, spacing: 2) {
                Text(r.c).font(.body.weight(.semibold)).lineLimit(1)
                Text("avg \(Format.dollars(r.avg)) a month").font(.caption).foregroundStyle(.secondary)
            }
            Spacer(minLength: 8)
            VStack(alignment: .trailing, spacing: 2) {
                Text(Format.dollars(r.now)).font(.body.weight(.semibold)).monospacedDigit()
                if let vs {
                    Text(vs.text)
                        .font(.caption2.weight(vs.tone == .muted ? .regular : .semibold))
                        .foregroundStyle(vs.tone == .warn ? Theme.warn : vs.tone == .brand ? Theme.brand : Color.secondary)
                }
            }
            Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(.tertiary)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 11)
        .contentShape(.rect)
    }
}

/// One category, up close, as the website's category pop-up: this month, the average and the trend,
/// a bar per month, and everything counted in it, month by month. Tap a bar to list just that month.
private struct CategoryTrendSheet: View {
    let category: String
    let report: [SpendingMonth]
    let items: [CategoryItem]
    let today: Day

    @Environment(\.dismiss) private var dismiss
    @Query(sort: \TransactionRecord.dateISO, order: .reverse) private var transactions: [TransactionRecord]
    @Query(sort: \AccountRecord.sortOrder) private var accounts: [AccountRecord]
    @Query private var rules: [RuleRecord]
    @State private var picked: Day?
    @State private var openedRule: RuleRecord?

    private static let monthNames = Noticed.monthNames

    var body: some View {
        let last = report[report.count - 1]
        let history = CategoryHistory.of(report, category: category, frac: CategoryHistory.frac(last, today: today))
        let from = picked ?? history.bars.first?.month ?? last.month
        let to = picked?.endOfMonth ?? last.month.endOfMonth
        let list = items.filter { $0.date >= from && $0.date <= to }
        let months = Array(Set(list.map { $0.date.startOfMonth })).sorted(by: >)
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 22) {
                    HistoryCard(history: history, picked: $picked)
                    if list.isEmpty {
                        Text("Nothing here.").font(.subheadline).foregroundStyle(.secondary)
                    }
                    ForEach(months, id: \.self) { m in
                        let these = list.filter { $0.date.startOfMonth == m }
                        VStack(alignment: .leading, spacing: 8) {
                            SectionTitle(text: "\(Self.monthNames[m.month - 1]) \(String(m.year))", trailing: Format.dollars(these.reduce(0) { $0 + $1.cents }))
                            SurfaceCard {
                                ForEach(Array(these.enumerated()), id: \.offset) { i, it in
                                    if i > 0 { Divider().padding(.leading, 16) }
                                    itemRow(it)
                                }
                            }
                        }
                    }
                }
                .padding(20)
            }
            .scrollIndicators(.hidden)
            .background(Theme.background.ignoresSafeArea())
            .navigationTitle(category)
            .navigationBarTitleDisplayMode(.inline)
            .navigationDestination(for: TransactionRecord.self) { t in
                TransactionDetail(record: t, all: transactions, accounts: accounts, rules: rules, today: today)
            }
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done", systemImage: "checkmark") { dismiss() }
                }
            }
        }
        .presentationDetents([.large])
        .sheet(item: $openedRule) { RuleDetail(record: $0, today: today) }
    }

    @ViewBuilder private func itemRow(_ it: CategoryItem) -> some View {
        let record = it.txnId.flatMap { id in transactions.first { $0.id == id } }
        let rule = it.ruleId.flatMap { id in rules.first { $0.id == id } }
        let content = HStack(spacing: 10) {
            VStack(alignment: .leading, spacing: 2) {
                Text(it.label).font(.subheadline.weight(.medium)).lineLimit(1)
                Text("\(it.date.short) · \(it.account)\(it.repeating ? " · repeating" : "")\(it.pending == true ? " · pending" : "")")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
            }
            Spacer(minLength: 8)
            Text(Format.signedDollars(-it.cents))
                .font(.subheadline.weight(.semibold))
                .monospacedDigit()
                .foregroundStyle(it.cents < 0 ? Theme.inflow : Theme.outflow)
            if record != nil || rule != nil {
                Image(systemName: "chevron.right").font(.caption.weight(.semibold)).foregroundStyle(.tertiary)
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 11)
        .contentShape(.rect)
        if let record {
            NavigationLink(value: record) { content }.buttonStyle(.plain)
        } else if let rule {
            Button { openedRule = rule } label: { content }.buttonStyle(.plain)
        } else {
            content
        }
    }
}
