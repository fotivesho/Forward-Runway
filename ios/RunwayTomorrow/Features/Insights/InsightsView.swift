import SwiftData
import SwiftUI
import RunwayKit

/// Money › Insights, as on the website's Trends page: what we noticed, your week, where fixed money
/// goes, and money in vs out. Every number comes from the web's own logic (Noticed, Insights, CashFlow).
struct InsightsView: View {
    @Query(sort: \AccountRecord.sortOrder) private var accounts: [AccountRecord]
    @Query private var rules: [RuleRecord]
    @Query private var transactions: [TransactionRecord]
    @AppStorage("rt.tab") private var openTab = "today"
    @Query private var statements: [StatementRecord]
    @Query private var goals: [GoalRecord]
    @Query private var overrides: [OverrideRecord]
    @Query private var transfers: [TransferRecord]
    @Query private var settingsRows: [SettingsRecord]
    @Query(sort: \CategoryBudgetRecord.name) private var budgets: [CategoryBudgetRecord]
    @AppStorage(PlanStore.key) private var plansData = Data()
    @AppStorage(NoticedStore.key) private var noticedData = Data()

    let today: Day

    nonisolated struct Cards: Sendable {
        var noticed: [Noticed] = []
        /// Last week's forecast against what happened, and the day that ran over (patterns.ts weekCheck).
        var checkIn: CheckIn?
        var week: [WeekdayShape] = []
        var fixed: FixedCosts?
        var months: [FlowBucket] = []
        var periods: [FlowBucket]?
        /// Each period grouped, so far and expected (flow-cards.ts): this month adds plans and budgets still to spend.
        var monthDetail: [Budget.FlowDetail] = []
        var periodDetail: [Budget.FlowDetail]?
        /// The last six months by category, and everything counted in each.
        var report: [SpendingMonth] = []
        var items: [String: [CategoryItem]] = [:]
        /// Trips and one-offs you kept out of your usual.
        var kept: [ConfirmedOneOff] = []
        /// Who you are with money (src/lib/view/profile.ts).
        var profile: MoneyProfile?
        /// This month's everyday spending against a usual month (src/lib/view/activity.ts).
        var month: ActivityMonth?
        /// Why each category moved: plans, big buys, or the everyday habit (activity.ts whyMoved).
        var why: [WhyMoved] = []
    }

    @State private var cards: Cards?
    /// Smart help's read from the website, when you're signed in with it on.
    @State private var smart: SmartRead?

    private var own: [String: Cents] {
        Dictionary(budgets.map { ($0.name, $0.monthlyCents) }, uniquingKeysWith: { _, last in last })
    }

    private var input: EngineInput {
        EngineMapping.input(today: today, accounts: accounts, rules: rules, transactions: transactions,
                            statements: statements, goals: goals, overrides: overrides, transfers: transfers, settings: settingsRows.first, plans: PlanStore.decode(plansData).events)
    }

    nonisolated private struct Key: Equatable {
        let input: EngineInput
        let memory: Data
        let own: [String: Cents]
    }

    /// The rest of the patterns, folded until asked for.
    @State private var more = false

    var body: some View {
        VStack(alignment: .leading, spacing: 28) {
            if transactions.isEmpty {
                // Nothing spent yet: say what will show here, not a page of empty cards.
                EmptyCard(symbol: "chart.bar.xaxis", title: "Nothing to read yet",
                          detail: "Once there's some spending here, this page shows what stands out, how the month compares to usual, and where your money goes.",
                          action: "Connect a bank") { openTab = "accounts" }
            } else if let cards {
                // The short page: this month vs usual, what we noticed, and categories. The rest waits under More insights.
                // This week first: a few cards worth knowing, ending on "You're caught up" (as on the website).
                // One headline first (this month), then a short week (as on the website).
                if let m = cards.month, m.usualMonthCents > 0 { MonthPulseCard(m: m, why: cards.why) }
                DigestSection(items: Noticed.digest(cards.noticed, max: 3), today: today, checkIn: cards.checkIn)
                VStack(alignment: .leading, spacing: 12) {
                    SectionTitle(text: "Noticed")
                    NoticedSection(items: cards.noticed, today: today)
                }
                // Five things up front; the rest of your patterns stay, one tap away (as on the website).
                if let move = cards.profile?.move { BestMoveCard(move: move, note: smart?.move, month: today.startOfMonth.iso) }
                Button { withAnimation(.snappy) { more.toggle() } } label: {
                    HStack {
                        VStack(alignment: .leading, spacing: 2) {
                            Text("More insights").font(.system(.title3).weight(.bold)).foregroundStyle(Theme.display)
                            Text("Categories, profile, runway and more").font(.footnote).foregroundStyle(.secondary)
                        }
                        Spacer()
                        Image(systemName: "chevron.down").font(.footnote.weight(.semibold)).foregroundStyle(.secondary)
                            .rotationEffect(.degrees(more ? 180 : 0))
                    }
                    .padding(16)
                    .frame(maxWidth: .infinity, minHeight: 56, alignment: .leading)
                    .background(Theme.surface, in: .rect(cornerRadius: 28, style: .continuous))
                    .contentShape(.rect)
                }
                .buttonStyle(.plain)
                if more {
                    CategoriesCard(report: cards.report, items: cards.items, today: today, usual: cards.month?.usual ?? [])
                    if let p = cards.profile {
                        ProfileHeroCard(p: p, smart: smart)
                        if let parts = p.every100 { Every100Card(parts: parts) }
                        if let runway = p.runway { RunwayCard(runway: runway) }
                        if let smart, !(smart.observations.isEmpty && smart.suggestions.isEmpty) { PatternsCard(read: smart) }
                    }
                    if !cards.kept.isEmpty { KeptOutCard(kept: cards.kept) }
                    WeekCard(days: cards.week)
                    if let fixed = cards.fixed { FixedCostsCard(fixed: fixed) }
                }
            } else {
                ProgressView()
                    .frame(maxWidth: .infinity, minHeight: 200)
            }
        }
        .navigationDestination(for: Noticed.self) { NoticedDetail(n: $0, today: today) }
        .task {
            // Smart help's read: the saved one, or ask the website to write it once.
            guard let a = await CloudSync.shared.smartRead(make: false) else { return }
            if let r = a.read { withAnimation(.smooth) { smart = r }; return }
            if a.on, a.reason == "none", let b = await CloudSync.shared.smartRead(make: true), let r = b.read {
                withAnimation(.smooth) { smart = r }
            }
        }
        .task(id: Key(input: input, memory: noticedData, own: own)) {
            let input = input
            let own = own
            let prefs = CloudSync.budgetPrefs()
            let memory = NoticedStore.decode(noticedData)
            let book = PlanStore.decode(plansData)
            // Months of history: read off the main thread.
            let built = await Task.detached(priority: .userInitiated) {
                let today = input.today
                let periods = CashFlow.payPeriodBuckets(input, today: today)
                let report = CategoryHistory.report(input)
                // flow-cards.ts: plans ahead and, this month, the everyday budget still to spend.
                let limits = PlanStore.limits(input, book)
                let plans = PlanStore.budgetPlans(limits)
                let st = PlanStore.spendToday(input, limits, own: own, prefs: prefs)
                let left = st.budgetCents != nil ? max(0, st.leftCents) : 0
                func detail(_ b: FlowBucket, _ budget: Cents) -> Budget.FlowDetail {
                    let it = Budget.flowItems(input, start: b.start, end: b.end, plans: plans)
                    return Budget.flowDetail(ins: it.ins, outs: it.outs, budgetLeftCents: budget)
                }
                let mb = CashFlow.monthBuckets(today)
                let month = ActivityMonth.of(input.transactions, today: today, rules: input.rules, oneOff: Budget.oneOffs(input, own: own, prefs: prefs))
                return Cards(
                    noticed: Noticed.of(input, today: today, snoozed: memory.snoozed, ratings: memory.ratings),
                    checkIn: CheckIn.of(input, today: today, plans: PlanResults.of(input, events: book.events, corrections: book.corrections, days: 14)),
                    week: Insights.weekdayShape(input.transactions, today: today),
                    fixed: Insights.fixedCosts(input),
                    months: CashFlow.of(input, today: today, buckets: mb),
                    periods: periods.map { CashFlow.of(input, today: today, buckets: $0) },
                    monthDetail: mb.map { detail($0, $0.current ? left : 0) },
                    periodDetail: periods.map { $0.map { detail($0, 0) } },
                    report: report,
                    items: report.first.map { Budget.categoryItems(input, from: $0.month) } ?? [:],
                    kept: OneOffs.confirmed(input.transactions),
                    profile: {
                        // With your plans, as Budget counts the month: Every $100 matches it.
                        let bm = Budget.month(input, month: today, own: own, plans: PlanStore.budgetPlans(input, book), prefs: prefs)
                        return MoneyProfile.of(txns: input.transactions, rules: input.rules, accounts: input.accounts, today: today, month: bm, auto: Autopilot.of(bm, rules: input.rules), protectedIds: MoneyProfile.protectedGoalAccounts(input.goals))
                    }(),
                    month: month,
                    why: WhyMonth.of(input.transactions, today: today, rules: input.rules, moved: month.moved,
                                     planned: WhyMonth.plannedCharges(PlanResults.of(input, events: book.events, corrections: book.corrections, days: 125)))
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
            .background(Theme.surface, in: .rect(cornerRadius: 28, style: .continuous))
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
            Label { Text("needs") } icon: { RoundedRectangle(cornerRadius: 2).fill(Theme.brandFill).frame(width: 8, height: 8) }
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
                Text("Typical \(name) \(Text("· middle of your last \(p.of)").font(.subheadline).foregroundStyle(.secondary))").font(.subheadline.weight(.semibold))
                Spacer()
                Text(Format.dollars(p.typical))
                    .font(.system(.title3).weight(.heavy))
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
            CardTitle(title: "Bills & savings, by share", info: "Everything that repeats (rent, loans, utilities, subscriptions, savings moves) as a monthly amount, whichever account pays it. Card statements aren't counted: they pay for things already here. What's left is what you have for everyday life. Over time shows what fixed costs came to each month, with the next ones ahead. Tap a month to see what made it up.")
            PillSwitch(options: [PillOption(value: View2.share, label: "% of income"), PillOption(value: .time, label: "Over time")], selection: $view.animation(.smooth))
            if view == .share { share } else { overTime }
        }
        .card()
        .onAppear { selected = selected ?? fixed.bars.first { $0.kind == .now }?.key }
    }

    @ViewBuilder private var share: some View {
        let scale = CGFloat(max(1, fixed.incomeCents, total))
        if fixed.incomeCents > 0 {
            Text("\(Format.dollars(fixed.incomeCents)) in an average month · \(Format.dollars(total)) bills & savings · \(Format.dollars(free)) left")
                .font(.caption)
                .foregroundStyle(.secondary)
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Text("Bills, loans and savings take").font(.subheadline).foregroundStyle(.secondary)
                Text("\(pct(total))%")
                    .scaledFont(34, weight: .bold, design: .serif)
                    .monospacedDigit()
                    .foregroundStyle(pct(total) > 60 ? Theme.warn : Theme.display)
                Text("of a typical month's income").font(.subheadline).foregroundStyle(.secondary)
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
                            Text(pct(b.monthlyCents) == 0 && b.monthlyCents > 0 ? "<1%" : "\(pct(b.monthlyCents))%").font(.caption).foregroundStyle(.tertiary).monospacedDigit()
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
                    Circle().fill(Theme.brandFill).frame(width: 9, height: 9)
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

/// In vs out on Money › Bills (the website's autopilot-view.tsx): builds flow-cards.ts's data, then the card below.
struct InOutCard: View {
    let input: EngineInput
    let own: [String: Cents]
    @AppStorage(PlanStore.key) private var plansData = Data()

    nonisolated private struct Built: Sendable {
        var months: [FlowBucket] = []
        var periods: [FlowBucket]?
        var monthDetail: [Budget.FlowDetail] = []
        var periodDetail: [Budget.FlowDetail]?
    }
    nonisolated private struct Key: Equatable { let input: EngineInput; let own: [String: Cents]; let plans: Data }
    @State private var built: Built?

    var body: some View {
        Group {
            if let b = built, !b.months.isEmpty {
                CashFlowCard(months: b.months, periods: b.periods, monthDetail: b.monthDetail, periodDetail: b.periodDetail)
            }
        }
        .task(id: Key(input: input, own: own, plans: plansData)) {
            let input = input, own = own, prefs = CloudSync.budgetPrefs(), book = PlanStore.decode(plansData)
            let b = await Task.detached(priority: .userInitiated) {
                let today = input.today
                let periods = CashFlow.payPeriodBuckets(input, today: today)
                let limits = PlanStore.limits(input, book)
                let plans = PlanStore.budgetPlans(limits)
                let st = PlanStore.spendToday(input, limits, own: own, prefs: prefs)
                let left = st.budgetCents != nil ? max(0, st.leftCents) : 0
                func detail(_ b: FlowBucket, _ budget: Cents) -> Budget.FlowDetail {
                    let it = Budget.flowItems(input, start: b.start, end: b.end, plans: plans)
                    return Budget.flowDetail(ins: it.ins, outs: it.outs, budgetLeftCents: budget)
                }
                let mb = CashFlow.monthBuckets(today)
                return Built(months: CashFlow.of(input, today: today, buckets: mb),
                             periods: periods.map { CashFlow.of(input, today: today, buckets: $0) },
                             monthDetail: mb.map { detail($0, $0.current ? left : 0) },
                             periodDetail: periods.map { $0.map { detail($0, 0) } })
            }.value
            withAnimation(.smooth) { built = b }
        }
    }
}

/// Money in vs out by month or pay period (spend-insights.tsx CashFlowCard): this period at a glance, so far or
/// with plans and budgets still to come, then tap any period for what's behind it, grouped.
private struct CashFlowCard: View {
    let months: [FlowBucket]
    let periods: [FlowBucket]?
    let monthDetail: [Budget.FlowDetail]
    let periodDetail: [Budget.FlowDetail]?

    enum Mode: Hashable { case month, period }
    enum View2: Hashable { case soFar, expected }
    @State private var mode: Mode = .month
    @State private var view: View2 = .soFar
    @State private var picked: Int?
    @State private var allOut = false

    var body: some View {
        let byPeriod = mode == .period && periods != nil && periodDetail != nil
        let data = byPeriod ? periods! : months
        let details = byPeriod ? periodDetail! : monthDetail
        if !months.allSatisfy({ $0.inCents == 0 && $0.outCents == 0 }), !data.isEmpty, details.count == data.count {
            let sides = data.indices.map { i in data[i].current && view == .expected ? (details[i].expected ?? details[i].soFar) : details[i].soFar }
            let idx = picked.map { min($0, data.count - 1) } ?? data.count - 1
            let top = CGFloat(max(1, sides.flatMap { [$0.inCents, $0.outCents] }.max() ?? 1))
            let curIdx = data.firstIndex(where: \.current)
            let canExpect = curIdx.map { details[$0].expected != nil } ?? false
            let side = sides[idx]
            let net = side.inCents - side.outCents
            VStack(alignment: .leading, spacing: 14) {
                HStack {
                    Text("In vs out").font(.title3.weight(.bold)).foregroundStyle(Theme.display)
                    Spacer()
                    // One quiet menu, so the card keeps a single switch ("So far" / "With plans & budgets"), as on the website.
                    if periods != nil {
                        Menu {
                            Picker("Group by", selection: Binding(get: { mode }, set: { m in withAnimation(.smooth) { mode = m; picked = nil; allOut = false } })) {
                                Text("By month").tag(Mode.month)
                                Text("By pay period").tag(Mode.period)
                            }
                        } label: {
                            HStack(spacing: 4) {
                                Text(mode == .month ? "By month" : "By pay period")
                                Image(systemName: "chevron.up.chevron.down").font(.caption2.weight(.semibold))
                            }
                            .font(.footnote.weight(.semibold))
                            .foregroundStyle(.secondary)
                        }
                    }
                }
                // At a glance: the period you're in, so far or as it's expected to end.
                if curIdx != nil {
                    // The picked period: tap another month and this follows.
                    let c = idx
                    let n = sides[c].inCents - sides[c].outCents
                    VStack(alignment: .leading, spacing: 2) {
                        Text(data[c].current ? (view == .expected && canExpect ? "\(data[c].label) estimate" : "\(data[c].label) · so far") : data[c].label)
                            .font(.caption.weight(.medium)).foregroundStyle(.secondary)
                        HStack(alignment: .firstTextBaseline, spacing: 8) {
                            Text(Format.signedDollars(n))
                                .scaledFont(28, design: .serif)
                                .monospacedDigit()
                                .contentTransition(.numericText(value: Double(n)))
                                .foregroundStyle(n >= 0 ? Theme.inflow : Theme.danger)
                            Text(n >= 0 ? "more in than out" : "spent more than earned")
                                .font(.footnote).foregroundStyle(.secondary)
                        }
                        // Ties this to the "after bills" number above: so far, pay that hasn't landed yet isn't counted (as on the website).
                        if data[c].current, view != .expected, n < 0, let e = details[c].expected, e.inCents > sides[c].inCents {
                            Text("\(Format.dollars(e.inCents - sides[c].inCents)) of pay hasn't hit yet.")
                                .font(.footnote).foregroundStyle(.secondary)
                        }
                    }
                    if canExpect {
                        PillSwitch(options: [PillOption(value: View2.soFar, label: "So far"), PillOption(value: .expected, label: "With plans & budgets")],
                                   selection: Binding(get: { view }, set: { v in withAnimation(.smooth) { view = v } }))
                    }
                }
                HStack(alignment: .bottom, spacing: 6) {
                    ForEach(Array(data.enumerated()), id: \.element.start) { i, d in
                        column(d, sides[i], ahead: d.current && view == .expected && details[i].expected != nil, on: i == idx, top: top) {
                            withAnimation(.snappy) { picked = i; allOut = false }
                        }
                    }
                }
                .frame(height: 168)
                .sensoryFeedback(.selection, trigger: idx)
                HStack(spacing: 14) {
                    flowKey(Theme.inflow, "Money in")
                    flowKey(Theme.flowOut, "Money out")
                    if view == .expected && canExpect { flowKey(Theme.flowOut.opacity(0.5), "Includes what's still coming") }
                }
                .accessibilityElement(children: .combine)
                // What's behind the picked period: in and out, grouped.
                VStack(alignment: .leading, spacing: 12) {
                    HStack(alignment: .firstTextBaseline) {
                        Text("\(Text(data[idx].label).fontWeight(.semibold))\(Text(data[idx].current ? (view == .expected && details[idx].expected != nil ? " · estimate" : " · so far") : "").foregroundStyle(.secondary))")
                            .font(.subheadline)
                        Spacer()
                        Text(Format.signedDollars(net))
                            .font(.system(.title3).weight(.heavy))
                            .monospacedDigit()
                            .foregroundStyle(net >= 0 ? Theme.inflow : Theme.danger)
                            .contentTransition(.numericText(value: Double(net)))
                    }
                    groupList("Money in", total: side.inCents, tint: Theme.inflow, groups: side.ins)
                    groupList("Money out", total: side.outCents, tint: Theme.flowOut, groups: allOut ? side.outs : Array(side.outs.prefix(6)))
                    if side.outs.count > 6 {
                        Button(allOut ? "Show fewer" : "Show all \(side.outs.count)") { withAnimation(.smooth) { allOut.toggle() } }
                            .font(.footnote.weight(.semibold))
                            .foregroundStyle(Theme.brand)
                            .buttonStyle(.plain)
                            .frame(minHeight: 44)
                    }
                }
                .padding(14)
                .background(Theme.background.opacity(0.6), in: .rect(cornerRadius: 18, style: .continuous))
            }
            .card()
        }
    }

    private func style(_ g: Budget.FlowGroup) -> GlyphStyle {
        switch g.kind {
        case "income": CategoryStyle.income
        case "savings": CategoryStyle.savings
        case "budget": CategoryStyle.wallet
        default: CategoryStyle.of(g.label) ?? CategoryStyle.other
        }
    }

    @ViewBuilder private func groupList(_ title: String, total: Cents, tint: Color, groups: [Budget.FlowGroup]) -> some View {
        let maxC = CGFloat(max(1, groups.map(\.cents).max() ?? 1))
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text(title).font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                Spacer()
                Text(Format.dollars(total)).font(.caption.weight(.semibold)).monospacedDigit().foregroundStyle(tint)
            }
            if groups.isEmpty {
                Text("Nothing yet.").font(.footnote).foregroundStyle(.tertiary)
            }
            ForEach(groups) { g in
                HStack(spacing: 10) {
                    Glyph(style: style(g), size: 30)
                    VStack(alignment: .leading, spacing: 4) {
                        HStack(alignment: .firstTextBaseline) {
                            Text("\(g.label)\(Text(g.kind != "budget" && g.count > 1 ? " · \(g.count)" : "").foregroundStyle(.tertiary))")
                                .font(.subheadline).lineLimit(1)
                            Spacer(minLength: 8)
                            Text(Format.dollars(g.cents)).font(.subheadline.weight(.semibold)).monospacedDigit()
                        }
                        GeometryReader { geo in
                            Capsule().fill(Theme.hairline.opacity(0.6))
                                .overlay(alignment: .leading) {
                                    Capsule().fill(tint.opacity(g.kind == "budget" ? 0.45 : 1))
                                        .frame(width: max(3, geo.size.width * CGFloat(max(0, g.cents)) / maxC))
                                }
                        }
                        .frame(height: 4)
                    }
                }
                .accessibilityElement(children: .combine)
            }
        }
    }

    private func flowKey(_ c: Color, _ label: String) -> some View {
        HStack(spacing: 5) {
            RoundedRectangle(cornerRadius: 2, style: .continuous).fill(c).frame(width: 10, height: 10)
            Text(label).font(.caption).foregroundStyle(.secondary)
        }
    }

    private func column(_ d: FlowBucket, _ s: Budget.FlowSide, ahead: Bool, on: Bool, top: CGFloat, tap: @escaping () -> Void) -> some View {
        let n = s.inCents - s.outCents
        return Button(action: tap) {
            VStack(spacing: 4) {
                Text("\(n >= 0 ? "+" : "−")\(compact(abs(n)))")
                    .scaledFont(11, weight: .semibold)
                    .monospacedDigit()
                    .foregroundStyle(n >= 0 ? Theme.inflow : Theme.danger)
                    .lineLimit(1)
                    .minimumScaleFactor(0.6)
                GeometryReader { g in
                    HStack(alignment: .bottom, spacing: 2) {
                        UnevenRoundedRectangle(topLeadingRadius: 4, topTrailingRadius: 4)
                            .fill(Theme.brandFill)
                            .frame(height: g.size.height * CGFloat(max(0, s.inCents)) / top)
                        UnevenRoundedRectangle(topLeadingRadius: 4, topTrailingRadius: 4)
                            .fill(Theme.flowOut)
                            .frame(height: g.size.height * CGFloat(max(0, s.outCents)) / top)
                    }
                    .frame(maxWidth: 30, maxHeight: .infinity, alignment: .bottom)
                    .frame(maxWidth: .infinity)
                    .opacity(ahead ? 0.5 : 1)
                }
                Text(d.label)
                    .scaledFont(11, weight: on ? .bold : .regular)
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
        .accessibilityLabel("\(d.label): \(Format.dollars(s.inCents)) in, \(Format.dollars(s.outCents)) out")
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
                            Text("Left out of your usual").font(.body.weight(.semibold))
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
    /// This month so far against your usual month: the same usual as the card at the top, so the two agree.
    var usual: [ActivityMonth.UsualPart] = []

    struct Opened: Identifiable {
        let c: String
        var id: String { c }
    }

    @State private var showQuiet = false
    @State private var showBills = false
    @State private var opened: Opened?

    var body: some View {
        if let last = report.last {
            let frac = CategoryHistory.frac(last, today: today)
            let rows = CategoryHistory.rows(report, target: last)
            // Bills and anything with no everyday spending (a gym membership): the same line Budget draws.
            let fixedCat = { (c: String) in Insights.isBillLike(c) || (!usual.isEmpty && !usual.contains { $0.category == c }) }
            let bills = rows.filter { fixedCat($0.c) }
            let quiet = rows.filter { $0.now <= 0 }
            // Bills and fixed costs live in Bills: folded here so the list is your everyday spending, like the card above.
            let foldBills = !showBills && !bills.isEmpty && bills.count < rows.count
            let shown = (showQuiet || quiet.count == rows.count ? rows : rows.filter { $0.now > 0 }).filter { !foldBills || !fixedCat($0.c) }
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
                        if foldBills {
                            Divider()
                            Button { withAnimation(.smooth) { showBills = true } } label: {
                                HStack {
                                    Text("Bills & fixed: \(bills.map(\.c).joined(separator: ", "))")
                                        .multilineTextAlignment(.leading)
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
                    CategoryTrendSheet(category: o.c, report: report, items: items[o.c] ?? [], today: today,
                                       usualCents: usualPart(o.c, frac: CategoryHistory.frac(last, today: today))?.usualCents)
                }
            }
        }
    }

    /// As on the website: while the month is under way (20% in or more), rows read against your usual month.
    private func usualPart(_ c: String, frac: Double) -> ActivityMonth.UsualPart? {
        guard frac >= 0.2, frac < 1 else { return nil }
        return usual.first { $0.category == c && $0.usualCents > 0 }
    }

    private func row(_ r: CategoryHistory.Row, frac: Double) -> some View {
        let u = usualPart(r.c, frac: frac)
        let vs = u == nil ? CategoryHistory.versus(r.now, r.avg, frac: frac) : nil
        let monthLen = Day.daysInMonth(year: today.year, month: today.month)
        let gap = u.map { Format.whole($0.nowCents) - Format.whole(Int((Double($0.usualCents * today.dayOfMonth) / Double(monthLen)).rounded())) }
        return HStack(spacing: 12) {
            Glyph(style: CategoryStyle.of(r.c) ?? CategoryStyle.other, size: 38)
            VStack(alignment: .leading, spacing: 2) {
                Text(r.c).font(.body.weight(.semibold)).lineLimit(1)
                Text(u.map { today.dayOfMonth < monthLen ? "usually \(Format.dollars(Cents((Double($0.usualCents * today.dayOfMonth) / Double(monthLen)).rounded()))) by now" : "usually \(Format.dollars($0.usualCents)) a month" } ?? (r.avg > 0 ? "avg \(Format.dollars(r.avg)) a month" : "Nothing here in recent months")).font(.caption).foregroundStyle(.secondary)
            }
            Spacer(minLength: 8)
            VStack(alignment: .trailing, spacing: 2) {
                Text(Format.dollars(u?.nowCents ?? r.now)).font(.body.weight(.semibold)).monospacedDigit()
                if let gap {
                    if abs(gap) < 2_500 {
                        Text("about usual so far").font(.caption2).foregroundStyle(.secondary)
                    } else {
                        Text("\(Format.dollars(abs(gap))) \(gap > 0 ? "more" : "less") than usual so far")
                            .font(.caption2.weight(.semibold))
                            .foregroundStyle(gap > 0 ? Theme.warn : Theme.brand)
                    }
                } else if let vs {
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
    var usualCents: Cents? = nil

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
                    HistoryCard(history: history, picked: $picked, usualCents: usualCents)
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

// MARK: - Your money profile (the website's Insights top: src/components/money-profile.tsx)

/// A light card (deep green in dark mode): only Today keeps the dark hero, as on the website.
private enum Hero {
    static let bg = AutoColor.ink
    static let line = Theme.hairline
    static let chip = AutoColor.panel
    static let cream = AutoColor.cream
    static let soft = AutoColor.soft
    static let mid = AutoColor.cream
    static let mint = AutoColor.yours
    static let over = Theme.warn
}

/// Insights' top card, as the website's MonthPulse: everyday spending so far against a usual month by
/// today, and the categories furthest from their usual pace.
private struct MonthPulseCard: View {
    let m: ActivityMonth
    var why: [WhyMoved] = []
    /// The category whose "why" is open: one line each until tapped.
    @State private var openWhy: String?

    private func icon(_ k: WhyPart.Kind) -> String {
        switch k {
        case .plans: "calendar.badge.checkmark"
        case .big: "bag"
        case .often, .fewer: "arrow.triangle.2.circlepath"
        case .bigger, .smaller: "scalemass"
        }
    }

    var body: some View {
        let gap = m.vsUsualCents
        let even = abs(gap) < 2_500
        VStack(alignment: .leading, spacing: 10) {
            Text("This month so far").font(.caption2.weight(.bold)).tracking(1.2).foregroundStyle(Hero.soft)
            Group {
                if even {
                    Text("Right on your usual pace").foregroundStyle(Hero.cream)
                } else {
                    Text("\(Text("\(Format.dollars(abs(Format.whole(m.spentCents + gap) - Format.whole(m.spentCents)))) \(gap > 0 ? "less" : "more")").foregroundStyle(gap > 0 ? Hero.mint : Hero.over)) than usual")
                        .foregroundStyle(Hero.cream)
                }
            }
            .scaledFont(30, design: .serif)
            Text("**\(Format.dollars(m.spentCents))** spent · usually \(Format.dollars(m.spentCents + gap)) by now")
                .font(.subheadline).foregroundStyle(Hero.mid).fixedSize(horizontal: false, vertical: true)
            if !m.moved.isEmpty {
                VStack(alignment: .leading, spacing: 0) {
                    ForEach(Array(m.moved.enumerated()), id: \.element.category) { i, x in
                        let d = Format.whole(x.nowCents) - Format.whole(x.byNowCents)
                        if i > 0 { Rectangle().fill(Hero.line).frame(height: 1) }
                        let parts = why.first { $0.category == x.category }?.parts ?? []
                        VStack(alignment: .leading, spacing: 6) {
                            HStack(spacing: 10) {
                                Glyph(style: CategoryStyle.of(x.category) ?? CategoryStyle.other, size: 28)
                                Text(x.category).font(.subheadline.weight(.medium)).foregroundStyle(Hero.cream).lineLimit(1)
                                Spacer(minLength: 6)
                                Text("\(d > 0 ? "+" : "−")\(Format.dollars(abs(d)))").font(.callout.weight(.semibold)).monospacedDigit()
                                    .foregroundStyle(d > 0 ? Hero.over : Hero.mint)
                                Image(systemName: "chevron.down").font(.caption2.weight(.semibold)).foregroundStyle(Hero.soft)
                                    .rotationEffect(.degrees(openWhy == x.category ? 180 : 0))
                            }
                            .frame(minHeight: 44)
                            .contentShape(.rect)
                            .onTapGesture { withAnimation(.snappy) { openWhy = openWhy == x.category ? nil : x.category } }
                            if openWhy == x.category {
                                Text("\(Format.dollars(x.nowCents)) so far · usually \(Format.dollars(x.byNowCents)) by now").font(.caption).foregroundStyle(Hero.soft)
                                    .padding(.leading, 38)
                            }
                            // The gap split into its causes: your plans, a big buy, or the everyday habit.
                            ForEach(openWhy == x.category ? parts : [], id: \.kind) { p in
                                HStack(alignment: .firstTextBaseline, spacing: 6) {
                                    Image(systemName: icon(p.kind)).font(.caption2.weight(.semibold))
                                        .foregroundStyle(p.cents > 0 ? Hero.over : Hero.mint)
                                    // One reason is the whole gap (already on the row); with more, each shows its share.
                                    Group {
                                        if parts.count > 1 {
                                            Text("\(Text("\(p.cents > 0 ? "+" : "−")\(Format.dollars(abs(p.cents)))").bold().foregroundStyle(Hero.cream)) \(p.text)")
                                        } else {
                                            Text(p.text)
                                        }
                                    }
                                    .font(.caption).foregroundStyle(Hero.mid).fixedSize(horizontal: false, vertical: true)
                                }
                                .padding(.leading, 38)
                            }
                        }
                        .padding(.vertical, 2)
                        .accessibilityElement(children: .combine)
                        .accessibilityAddTraits(.isButton)
                    }
                }
            }
        }
        .padding(18)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Hero.bg, in: .rect(cornerRadius: 28, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 28, style: .continuous).strokeBorder(Theme.hairline))
    }
}

/// Without smart help: a plain line from the traits and your top category (as the website).
private func fallbackLine(_ p: MoneyProfile) -> String {
    let top = p.week.first?.category
    let weekend = p.traits.contains { if case .weekend = $0 { true } else { false } }
    let auto = p.traits.contains { if case .autopilot = $0 { true } else { false } }
    var parts: [String] = []
    if weekend { parts.append("Most of your spending lands Friday to Sunday\(top.map { ", with \($0) leading the way" } ?? "").") }
    else if let top { parts.append("\(top) is where most of your everyday money goes.") }
    if auto { parts.append("Your bills run on their own, so the rest is yours to steer.") }
    return parts.joined(separator: " ")
}

private struct ProfileHeroCard: View {
    let p: MoneyProfile
    let smart: SmartRead?

    var body: some View {
        let title = smart?.profile ?? p.title
        let parts = title.split(separator: ",", maxSplits: 1).map { $0.trimmingCharacters(in: .whitespaces) }
        let summary = smart?.summary ?? fallbackLine(p)
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text("Your money profile").font(.caption2.weight(.bold)).tracking(1.2).foregroundStyle(.secondary)
                Spacer()
                if smart?.profile != nil {
                    Label("Smart help", systemImage: "sparkles").font(.caption2.weight(.semibold)).foregroundStyle(Theme.brand)
                        .padding(.horizontal, 8).padding(.vertical, 3).background(Theme.brand.opacity(0.1), in: .capsule)
                }
            }
            Text("\(Text(parts.count > 1 ? "\(parts[0]), " : title).foregroundStyle(Theme.display))\(Text(parts.count > 1 ? parts[1] : "").foregroundStyle(Theme.brand))")
                .scaledFont(24, design: .serif)
            if !summary.isEmpty { Text(summary).font(.subheadline).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true) }
            if !p.traits.isEmpty {
                ChipFlow(spacing: 6) {
                    ForEach(p.traits, id: \.self) { t in
                        Text(t.text).font(.caption.weight(.medium)).foregroundStyle(.secondary)
                            .padding(.horizontal, 10).padding(.vertical, 5)
                            .overlay(Capsule().strokeBorder(Color.secondary.opacity(0.3)))
                    }
                }
                .padding(.top, 2)
            }
        }
        .padding(18)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.surface, in: .rect(cornerRadius: 28, style: .continuous))
    }
}

/// Wraps its children onto new lines, like chips.
struct ChipFlow: Layout {
    var spacing: CGFloat = 6

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = proposal.width ?? .infinity
        var x: CGFloat = 0, y: CGFloat = 0, row: CGFloat = 0, widest: CGFloat = 0
        for v in subviews {
            let s = v.sizeThatFits(.unspecified)
            if x > 0, x + s.width > width { y += row + spacing; x = 0; row = 0 }
            x += s.width + spacing
            row = max(row, s.height)
            widest = max(widest, x - spacing)
        }
        return CGSize(width: proposal.width ?? widest, height: y + row)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var x = bounds.minX, y = bounds.minY, row: CGFloat = 0
        for v in subviews {
            let s = v.sizeThatFits(.unspecified)
            if x > bounds.minX, x + s.width > bounds.maxX { y += row + spacing; x = bounds.minX; row = 0 }
            v.place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(s))
            x += s.width + spacing
            row = max(row, s.height)
        }
    }
}

/// One idea with real dollars. Saying no hides it for the month; nothing changes in your budget.
private struct BestMoveCard: View {
    let move: MoneyProfile.Move
    let note: String?
    let month: String
    @AppStorage("insights.move.no") private var dismissed = ""

    private var key: String { "\(month):\(move.category)" }
    private var what: String {
        switch move.category {
        case "Dining": return "meals out"
        case "Coffee": return "coffee runs"
        default:
            // One of them: "gifts" → "gift purchases", "groceries" → "grocery purchases" (as on the website).
            let c = move.category.lowercased()
            let one = c.hasSuffix("ies") ? String(c.dropLast(3)) + "y" : (c.hasSuffix("s") && !c.hasSuffix("ss") ? String(c.dropLast()) : c)
            return "\(one) purchases"
        }
    }

    var body: some View {
        if dismissed != key {
            VStack(alignment: .leading, spacing: 10) {
                Label("YOUR BEST MOVE THIS MONTH", systemImage: "sparkles")
                    .font(.caption2.weight(.bold)).foregroundStyle(Theme.brand)
                HStack(alignment: .top, spacing: 12) {
                    Glyph(style: CategoryStyle.of(move.category) ?? CategoryStyle.other, size: 44)
                    VStack(alignment: .leading, spacing: 4) {
                        Text("Skip two \(what) a month").font(.headline).foregroundStyle(Theme.display)
                        HStack(alignment: .firstTextBaseline, spacing: 8) {
                            Text(Format.dollars(move.perYearCents)).scaledFont(34, design: .serif).foregroundStyle(Theme.display)
                            Text("saved a year, about \(Format.dollars(move.perMonthCents)) a month").font(.footnote).foregroundStyle(.secondary)
                        }
                    }
                }
                // A share, not a second monthly total: Categories already says what it usually comes to.
                Text("**\(Int((Double(move.weekendMonthCents) * 100 / Double(max(1, move.weekendMonthCents + move.weekdayMonthCents))).rounded()))%** of your \(move.category.lowercased()) lands Friday to Sunday, so that's the easy place to skip one.\(note.map { " \($0)" } ?? "")")
                    .font(.subheadline).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                Button {
                    withAnimation(.smooth) { dismissed = key }
                } label: {
                    Label("Not for me", systemImage: "xmark").font(.subheadline)
                }
                .buttonStyle(.bordered).buttonBorderShape(.capsule).tint(.secondary)
                Text("Just an idea. Nothing in your budget changes unless you change it.").font(.caption).foregroundStyle(.tertiary)
            }
            .padding(18)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(
                LinearGradient(colors: [Theme.brand.opacity(0.12), .clear], startPoint: .topLeading, endPoint: .bottomTrailing),
                in: .rect(cornerRadius: 28, style: .continuous)
            )
            .background(Theme.surface, in: .rect(cornerRadius: 28, style: .continuous))
        }
    }
}

/// Every $100 of this month's pay as 100 dots.
private struct Every100Card: View {
    let parts: [MoneyProfile.Share]

    private static func look(_ key: String) -> (String, Color, Double) {
        switch key {
        case "home": ("Housing", AutoColor.of("home"), 1)
        case "bills": ("Bills", AutoColor.of("bills"), 1)
        case "subs": ("Subscriptions", AutoColor.of("subs"), 1)
        case "save": ("Savings & debt", AutoColor.of("save"), 1)
        case "everyday": ("Everyday", Color(light: 0x3F8F5A, dark: 0x3F8F5A), 1)
        default: ("Not planned", Color(light: 0x8F9C8C, dark: 0x8F9C8C), 0.55)
        }
    }

    var body: some View {
        let dots = parts.flatMap { p in Array(repeating: p.key, count: p.share) }
        let shown = parts.filter { $0.share > 0 }
        VStack(alignment: .leading, spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
                Text("Every $100 you're paid").font(.title3.weight(.bold)).foregroundStyle(Theme.display)
                Text("This month, where each dollar is headed").font(.footnote).foregroundStyle(.secondary)
            }
            HStack(alignment: .center, spacing: 18) {
                LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 3), count: 10), spacing: 3) {
                    ForEach(Array(dots.enumerated()), id: \.offset) { _, k in
                        let l = Self.look(k)
                        Circle().fill(l.1.opacity(l.2)).aspectRatio(1, contentMode: .fit)
                    }
                }
                .frame(maxWidth: 160)
                .accessibilityElement()
                .accessibilityLabel(shown.map { "\(Self.look($0.key).0) $\($0.share)" }.joined(separator: ", "))
                VStack(alignment: .leading, spacing: 6) {
                    ForEach(shown, id: \.key) { p in
                        let l = Self.look(p.key)
                        HStack(spacing: 8) {
                            Circle().fill(l.1.opacity(l.2)).frame(width: 9, height: 9)
                            Text(l.0).font(.subheadline).foregroundStyle(.secondary).lineLimit(1)
                            Spacer(minLength: 4)
                            Text("$\(p.share)").font(.subheadline.weight(.semibold)).monospacedDigit()
                        }
                    }
                }
                .accessibilityHidden(true)
            }
        }
        .padding(18)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.surface, in: .rect(cornerRadius: 28, style: .continuous))
    }
}

/// How long savings would cover what has to be paid.
private struct RunwayCard: View {
    let runway: MoneyProfile.Runway

    var body: some View {
        let scale = max(6, Int((runway.months / 3).rounded(.up)) * 3)
        let frac = min(1, runway.months / Double(scale))
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .top) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Emergency runway").font(.title3.weight(.bold)).foregroundStyle(Theme.display)
                    HStack(alignment: .firstTextBaseline, spacing: 4) {
                        Text(runway.months.formatted(.number.precision(.fractionLength(0...1)))).scaledFont(32, design: .serif)
                        Text("months").scaledFont(18, design: .serif)
                    }
                    .foregroundStyle(Theme.display)
                    .accessibilityElement(children: .combine)
                }
                Spacer()
                Image(systemName: "checkmark.shield").font(.title3).foregroundStyle(Theme.brand)
            }
            Text("If pay stopped today, your savings (\(Format.dollars(runway.savingsCents)), not counting protected goals) would cover rent, bills, loan payments and groceries (\(Format.dollars(runway.monthlyCents)) a month) this long.")
                .font(.footnote).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            GeometryReader { geo in
                ZStack(alignment: .leading) {
                    Capsule().fill(Theme.hairline)
                    Capsule().fill(Theme.brandFill).frame(width: geo.size.width * frac)
                }
            }
            .frame(height: 10)
            HStack {
                ForEach(Array(stride(from: 0, through: scale, by: 3)), id: \.self) { t in
                    Text(t == 0 ? "0" : "\(t) mo").font(.caption2).foregroundStyle(.tertiary)
                    if t < scale { Spacer() }
                }
            }
            .accessibilityHidden(true)
        }
        .padding(18)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.surface, in: .rect(cornerRadius: 28, style: .continuous))
    }
}

/// Smart help's patterns and ideas (the website's "Patterns I noticed").
private struct PatternsCard: View {
    let read: SmartRead

    private func icon(_ kind: String) -> (String, Color) {
        switch kind {
        case "up": ("arrow.up.right", Theme.warn)
        case "down": ("arrow.down.right", Theme.brand)
        case "win": ("trophy", Theme.brand)
        case "steady": ("minus", Theme.info)
        default: ("repeat", Theme.info)
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Label("PATTERNS I NOTICED", systemImage: "sparkles").font(.caption2.weight(.bold)).foregroundStyle(Theme.brand)
            ForEach(Array(read.observations.enumerated()), id: \.offset) { i, o in
                let look = icon(o.kind)
                HStack(alignment: .top, spacing: 12) {
                    Image(systemName: look.0).font(.subheadline.weight(.semibold)).foregroundStyle(look.1)
                        .frame(width: 34, height: 34).background(look.1.opacity(0.14), in: .circle)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(o.title).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.display)
                        Text(o.detail).font(.footnote).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                    }
                }
                if i < read.observations.count - 1 { Divider() }
            }
            if !read.suggestions.isEmpty {
                VStack(alignment: .leading, spacing: 8) {
                    Label("Ideas, if you like", systemImage: "lightbulb").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                    ForEach(Array(read.suggestions.enumerated()), id: \.offset) { _, x in
                        Text("\(Text("\(x.title).").fontWeight(.semibold).foregroundStyle(Theme.display)) \(Text(x.detail).foregroundStyle(.secondary))")
                            .font(.footnote).fixedSize(horizontal: false, vertical: true)
                    }
                }
                .padding(.top, 4)
            }
        }
        .padding(18)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.surface, in: .rect(cornerRadius: 28, style: .continuous))
    }
}
