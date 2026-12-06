import SwiftData
import SwiftUI
import RunwayKit

/// Budget, as on the website: one number (what's free after everything planned), one bar of the month
/// (gone, still planned, free), then Bills, Savings & debt and Everyday as sections that open and close.
/// The numbers come from the web's own math (Budget.month, a port of src/lib/view/budget-month.ts).
struct BudgetView: View {
    @Environment(\.modelContext) private var context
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

    let today: Day
    /// Opens Bills & pay, where repeating items are changed.
    var openBills: () -> Void = {}

    @AppStorage("budget.open.bills") private var billsOpen = false
    @AppStorage("budget.open.save") private var saveOpen = false
    @AppStorage("budget.open.everyday") private var everydayOpen = true
    @State private var editing = false
    @State private var opened: BudgetMonth.Category?
    @State private var changing: BudgetMonth.Category?
    @State private var adding = false
    @State private var openedRule: RuleRecord?

    private var own: [String: Cents] {
        Dictionary(budgets.map { ($0.name, $0.monthlyCents) }, uniquingKeysWith: { _, last in last })
    }

    private var input: EngineInput {
        EngineMapping.input(today: today, accounts: accounts, rules: rules, transactions: transactions,
                            statements: statements, goals: goals, overrides: overrides, transfers: transfers, settings: settingsRows.first, plans: PlanStore.decode(plansData).events)
    }

    private var month: BudgetMonth { Budget.month(input, month: today, own: own) }

    var body: some View {
        let m = month
        VStack(alignment: .leading, spacing: 14) {
            BudgetHero(month: m)
                .padding(.bottom, 10)
            if !m.bills.lines.isEmpty {
                FoldingSection(title: "Bills", share: share(m.bills.cents, m), cents: m.bills.cents, open: $billsOpen) {
                    TriBar(spent: m.bills.done, planned: max(0, m.bills.cents - m.bills.done), budget: m.bills.cents, tint: Theme.brand.opacity(0.55))
                } content: {
                    lines(m.bills.lines, m)
                }
            }
            if !m.save.lines.isEmpty {
                FoldingSection(title: "Savings & debt", share: share(m.save.cents, m), cents: m.save.cents, open: $saveOpen) {
                    TriBar(spent: m.save.done, planned: max(0, m.save.cents - m.save.done), budget: m.save.cents, tint: Theme.brand.opacity(0.55))
                } content: {
                    lines(m.save.lines, m)
                }
            }
            FoldingSection(title: "Everyday", share: share(m.everyday.cents, m), cents: m.everyday.cents, open: $everydayOpen,
                           action: everydayOpen ? AnyView(editButton) : nil) {
                TriBar(spent: m.everyday.spent, planned: m.everyday.planned, budget: m.everyday.cents, tint: Theme.brand, pace: m.mode == .now ? m.pace : nil)
            } content: {
                ForEach(m.everyday.categories) { c in
                    CategoryRow(category: c, share: share(c.budgetCents, m), tone: tone(c, m), editing: editing) {
                        if editing { changing = c } else { opened = c }
                    }
                }
                if editing {
                    Button { adding = true } label: {
                        Label("Add a category", systemImage: "plus")
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(Theme.brand)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(.horizontal, 16)
                            .padding(.vertical, 12)
                    }
                    .buttonStyle(.plain)
                }
            }
        }
        .sensoryFeedback(.selection, trigger: editing)
        .sheet(item: $opened) { c in
            CategorySheet(category: c, month: m, history: CategoryHistory.of(CategoryHistory.report(input), category: c.category, frac: m.pace),
                          transactions: transactions, tone: tone(c, m)) { cents in setBudget(c.category, cents) }
                .presentationDetents([.medium, .large])
        }
        .sheet(item: $changing) { c in
            BudgetAmountSheet(title: c.category, cents: c.budgetCents) { cents in setBudget(c.category, cents) }
                .presentationDetents([.height(320)])
        }
        .sheet(item: $openedRule) { RuleDetail(record: $0, today: today) }
        .sheet(isPresented: $adding) {
            NewCategorySheet { name, cents in setBudget(name, cents) }
                .presentationDetents([.height(420)])
        }
    }

    private var editButton: some View {
        Button {
            withAnimation(.snappy) { editing.toggle() }
        } label: {
            Text(editing ? "Done" : "Edit")
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(editing ? Theme.onBrand : Theme.display)
                .padding(.horizontal, 14)
                .padding(.vertical, 7)
                .background(editing ? AnyShapeStyle(Theme.brand.gradient) : AnyShapeStyle(Theme.background), in: .capsule)
        }
        .buttonStyle(.plain)
    }

    private func lines(_ lines: [BudgetMonth.Line], _ m: BudgetMonth) -> some View {
        ForEach(lines) { line in
            Button {
                if let id = line.ruleId, let r = rules.first(where: { $0.id == id }) { openedRule = r } else { openBills() }
            } label: {
                HStack(spacing: 12) {
                    Glyph(style: CategoryStyle.of(line.category) ?? CategoryStyle.bill, size: 30)
                    Text(line.label)
                        .font(.subheadline)
                        .foregroundStyle(.primary)
                        .lineLimit(1)
                    Text(share(line.cents, m))
                        .font(.caption)
                        .monospacedDigit()
                        .foregroundStyle(.tertiary)
                    Spacer(minLength: 8)
                    if line.done {
                        Label("Paid", systemImage: "checkmark")
                            .labelStyle(.titleAndIcon)
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(Theme.brand)
                    } else if let d = line.date {
                        Text(Format.shortDate(d))
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                    Text(Format.dollars(line.cents))
                        .font(.subheadline.weight(.semibold))
                        .monospacedDigit()
                        .foregroundStyle(line.done ? .secondary : .primary)
                        .frame(minWidth: 64, alignment: .trailing)
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 9)
                .contentShape(.rect)
            }
            .buttonStyle(.plain)
        }
    }

    /// "16%", "<1%": a share of what's coming in.
    private func share(_ cents: Cents, _ m: BudgetMonth) -> String {
        guard m.income.cents > 0 else { return "" }
        let p = Double(cents) / Double(m.income.cents) * 100
        return p > 0 && p < 1 ? "<1%" : "\(Int(p.rounded()))%"
    }

    /// Green on pace, amber ahead of pace, red over (the website's rule).
    private func tone(_ c: BudgetMonth.Category, _ m: BudgetMonth) -> Color {
        if c.freeCents < -50 { return Theme.danger }
        if m.mode == .now, Double(c.spentCents) > Double(c.budgetCents) * m.pace + max(2500, Double(c.budgetCents) * 0.1) { return Theme.warn }
        return Theme.brand
    }

    private func setBudget(_ name: String, _ cents: Cents) {
        if let row = budgets.first(where: { $0.name == name }) {
            row.monthlyCents = cents
        } else {
            context.insert(CategoryBudgetRecord(name: name, monthlyCents: cents))
        }
        try? context.save()
    }
}

// MARK: - Hero

/// The free number and the month in one bar: gone (solid), still planned (striped), free (dashed).
private struct BudgetHero: View {
    let month: BudgetMonth

    var body: some View {
        let free = month.freeCents
        let balanced = abs(free) < 500
        let over = free < 0 && !balanced
        let still = max(0, month.plannedCents - month.goneCents)
        let freePart = max(0, free)
        VStack(alignment: .leading, spacing: 0) {
            Text(balanced ? "Every dollar has a job" : over ? "Over your income" : month.mode == .past ? "Left over" : "Free, no job yet")
                .font(.caption.weight(.semibold))
                .textCase(.uppercase)
                .tracking(1.6)
                .foregroundStyle(.secondary)
            Text(balanced ? "Balanced" : Format.dollars(abs(free)))
                .font(.system(size: 52, weight: .bold, design: .serif))
                .monospacedDigit()
                .foregroundStyle(over ? Theme.danger : Theme.display)
                .contentTransition(.numericText())
                .padding(.top, 6)
            Text("of **\(Format.dollars(month.income.cents))** \(month.mode == .past ? "that came in" : "coming in")")
                .font(.subheadline)
                .foregroundStyle(.secondary)
                .padding(.top, 4)
            MonthStack(gone: month.goneCents, still: still, free: freePart)
                .frame(height: 12)
                .padding(.top, 22)
            FlowLegend(items: legend(still: still, free: freePart))
            .padding(.top, 12)
            if over {
                Text("\(Format.dollars(-free)) more planned than coming in")
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(Theme.danger)
                    .padding(.top, 6)
            }
        }
        .padding(22)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background {
            HeroGlow(tint: over ? Theme.danger : Theme.brand)
                .clipShape(.rect(cornerRadius: 28, style: .continuous))
        }
        .overlay(RoundedRectangle(cornerRadius: 28, style: .continuous).strokeBorder(Theme.hairline.opacity(0.6), lineWidth: 1))
    }
}

extension BudgetHero {
    fileprivate func legend(still: Cents, free: Cents) -> [FlowLegend.Item] {
        var items: [FlowLegend.Item] = []
        if month.goneCents > 0 { items.append(FlowLegend.Item(kind: .solid, text: "\(Format.dollars(month.goneCents)) gone")) }
        if still > 0 { items.append(FlowLegend.Item(kind: .striped, text: "\(Format.dollars(still)) planned")) }
        if free > 0 { items.append(FlowLegend.Item(kind: .dashed, text: "\(Format.dollars(free)) \(month.mode == .past ? "left" : "free")")) }
        return items
    }
}

/// Gone, still planned, free: three parts of one bar, sized by amount.
private struct MonthStack: View {
    let gone: Cents
    let still: Cents
    let free: Cents

    var body: some View {
        GeometryReader { geo in
            let parts = [gone, still, free].filter { $0 > 0 }
            let gaps = CGFloat(max(0, parts.count - 1)) * 3
            let total = CGFloat(max(1, gone + still + free))
            let w: (Cents) -> CGFloat = { c in max(6, (geo.size.width - gaps) * CGFloat(c) / total) }
            HStack(spacing: 3) {
                if gone > 0 { Capsule().fill(Theme.brand).frame(width: w(gone)) }
                if still > 0 { StripedCapsule(tint: Theme.brand).frame(width: w(still)) }
                if free > 0 {
                    Capsule().strokeBorder(Theme.brand.opacity(0.6), style: StrokeStyle(lineWidth: 1, dash: [3, 3]))
                        .frame(maxWidth: .infinity)
                }
            }
        }
        .accessibilityElement()
        .accessibilityLabel("\(Format.dollars(gone)) gone, \(Format.dollars(still)) still planned, \(Format.dollars(free)) free")
    }
}

/// The key under the hero bar: what each kind of fill means.
private struct FlowLegend: View {
    struct Item: Hashable {
        enum Kind { case solid, striped, dashed }
        let kind: Kind
        let text: String
    }

    let items: [Item]

    var body: some View {
        HStack(spacing: 14) {
            ForEach(items, id: \.self) { item in
                HStack(spacing: 6) {
                    swatch(item.kind).frame(width: 10, height: 10)
                    Text(item.text)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                        .minimumScaleFactor(0.8)
                }
            }
        }
    }

    @ViewBuilder private func swatch(_ kind: Item.Kind) -> some View {
        switch kind {
        case .solid: RoundedRectangle(cornerRadius: 3).fill(Theme.brand)
        case .striped: StripedCapsule(tint: Theme.brand, corner: 3)
        case .dashed: RoundedRectangle(cornerRadius: 3).strokeBorder(Theme.brand.opacity(0.7), style: StrokeStyle(lineWidth: 1, dash: [2, 2]))
        }
    }
}

// MARK: - Bars

/// Already planned, not yet gone: diagonal stripes in the row's colour.
struct StripedCapsule: View {
    let tint: Color
    var corner: CGFloat? = nil

    var body: some View {
        Canvas { ctx, size in
            ctx.fill(Path(CGRect(origin: .zero, size: size)), with: .color(tint.opacity(0.28)))
            var x: CGFloat = -size.height
            while x < size.width + size.height {
                var p = Path()
                p.move(to: CGPoint(x: x, y: size.height))
                p.addLine(to: CGPoint(x: x + size.height, y: 0))
                ctx.stroke(p, with: .color(tint), lineWidth: 2)
                x += 5
            }
        }
        .clipShape(corner.map { AnyShape(RoundedRectangle(cornerRadius: $0)) } ?? AnyShape(Capsule()))
    }
}

/// Spent (solid), planned (striped), the rest empty; a tick for where today is in the month.
struct TriBar: View {
    let spent: Cents
    let planned: Cents
    let budget: Cents
    let tint: Color
    var pace: Double? = nil
    var height: CGFloat = 5

    var body: some View {
        GeometryReader { geo in
            let scale = CGFloat(max(budget, spent + planned, 1))
            let w = geo.size.width
            ZStack(alignment: .leading) {
                Capsule().fill(Theme.hairline.opacity(0.7))
                HStack(spacing: 2) {
                    if spent > 0 { Capsule().fill(tint).frame(width: max(4, w * CGFloat(spent) / scale)) }
                    if planned > 0 { StripedCapsule(tint: tint).frame(width: max(4, w * CGFloat(planned) / scale)) }
                }
                if let pace, pace > 0, pace < 1 {
                    Capsule().fill(Color.primary.opacity(0.45))
                        .frame(width: 2, height: height + 6)
                        .offset(x: w * CGFloat(pace) * CGFloat(budget) / scale - 1)
                }
            }
        }
        .frame(height: height)
        .animation(.smooth, value: spent + planned + budget)
    }
}

// MARK: - Sections

/// A section that opens and closes: name and share of income, the total, one thin bar.
private struct FoldingSection<Bar: View, Content: View>: View {
    let title: String
    let share: String
    let cents: Cents
    @Binding var open: Bool
    var action: AnyView? = nil
    @ViewBuilder let bar: Bar
    @ViewBuilder let content: Content

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 10) {
                Button {
                    withAnimation(.snappy(duration: 0.3)) { open.toggle() }
                } label: {
                    HStack(spacing: 12) {
                        Image(systemName: "chevron.right")
                            .font(.caption.weight(.bold))
                            .foregroundStyle(.tertiary)
                            .rotationEffect(.degrees(open ? 90 : 0))
                        VStack(alignment: .leading, spacing: 8) {
                            HStack(alignment: .firstTextBaseline) {
                                Text(title)
                                    .font(.body.weight(.semibold))
                                    .foregroundStyle(.primary)
                                if !share.isEmpty {
                                    Text(share)
                                        .font(.footnote.weight(.medium))
                                        .monospacedDigit()
                                        .foregroundStyle(.tertiary)
                                }
                                Spacer(minLength: 8)
                                Text(Format.dollars(cents))
                                    .font(.body.weight(.semibold))
                                    .monospacedDigit()
                                    .foregroundStyle(.primary)
                            }
                            bar
                        }
                    }
                    .contentShape(.rect)
                }
                .buttonStyle(.plain)
                .sensoryFeedback(.selection, trigger: open)
                if let action { action }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 14)
            if open {
                Divider().overlay(Theme.hairline)
                VStack(spacing: 0) { content }
                    .padding(.vertical, 4)
                    .transition(.opacity.combined(with: .move(edge: .top)))
            }
        }
        .background(Theme.surface, in: .rect(cornerRadius: 22, style: .continuous))
        .clipShape(.rect(cornerRadius: 22, style: .continuous))
    }
}

/// One everyday category: name and share, what's free (or the budget while editing), one thin bar.
private struct CategoryRow: View {
    let category: BudgetMonth.Category
    let share: String
    let tone: Color
    let editing: Bool
    let tap: () -> Void

    var body: some View {
        Button(action: tap) {
            HStack(spacing: 12) {
                Glyph(style: CategoryStyle.of(category.category) ?? CategoryStyle.other, size: 30)
                VStack(alignment: .leading, spacing: 7) {
                    HStack(alignment: .firstTextBaseline) {
                        Text(category.category)
                            .font(.subheadline)
                            .foregroundStyle(.primary)
                            .lineLimit(1)
                        Text(share)
                            .font(.caption)
                            .monospacedDigit()
                            .foregroundStyle(.tertiary)
                        Spacer(minLength: 8)
                        if !editing {
                            HStack(alignment: .firstTextBaseline, spacing: 3) {
                                Text(Format.dollars(abs(category.freeCents))).font(.subheadline.weight(.semibold))
                                Text(category.freeCents < -50 ? "over" : "free").font(.caption.weight(.medium))
                            }
                            .monospacedDigit()
                            .foregroundStyle(tone)
                        }
                    }
                    TriBar(spent: category.spentCents, planned: category.plannedCents, budget: category.budgetCents, tint: tone, height: 4)
                }
                if editing {
                    Text(Format.dollars(category.budgetCents))
                        .font(.subheadline.weight(.semibold))
                        .monospacedDigit()
                        .foregroundStyle(.primary)
                        .padding(.horizontal, 10)
                        .frame(minWidth: 76, minHeight: 32, alignment: .trailing)
                        .background(Theme.background, in: .rect(cornerRadius: 9, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: 9, style: .continuous).strokeBorder(Theme.hairline, lineWidth: 1))
                        .transition(.scale(scale: 0.8).combined(with: .opacity))
                }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 10)
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
    }
}

// MARK: - Sheets

/// One category, opened: its budget (change it here), what's spent and planned, and this month's purchases.
private struct CategorySheet: View {
    let category: BudgetMonth.Category
    let month: BudgetMonth
    let history: CategoryHistory
    let transactions: [TransactionRecord]
    let tone: Color
    let save: (Cents) -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var amount: Decimal = 0
    /// The month the list shows: this one until you tap another bar.
    @State private var picked: Day?

    private var shownMonth: Day { picked ?? month.start }

    private var purchases: [TransactionRecord] {
        let start = shownMonth.iso, end = shownMonth.endOfMonth.iso
        return transactions.filter { t in
            t.directionRaw == "out" && t.statusRaw == "posted" && t.excluded != true && (t.category ?? "Other") == category.category
                && t.dateISO >= start && t.dateISO <= end
        }
        .sorted { $0.dateISO > $1.dateISO }
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 22) {
                    VStack(alignment: .leading, spacing: 10) {
                        AmountField(caption: "Budget for \(month.start.date().formatted(.dateTime.month(.wide)))", amount: $amount, tint: Theme.display)
                        TriBar(spent: category.spentCents, planned: category.plannedCents, budget: category.budgetCents, tint: tone, pace: month.mode == .now ? month.pace : nil, height: 8)
                        HStack(spacing: 0) {
                            stat("Spent", category.spentCents, .primary)
                            if category.plannedCents > 0 { stat("Planned", category.plannedCents, .primary) }
                            stat(category.freeCents < -50 ? "Over" : "Free", abs(category.freeCents), tone)
                        }
                        .padding(.top, 6)
                    }
                    .padding(18)
                    .background(Theme.surface, in: .rect(cornerRadius: 22, style: .continuous))

                    if history.bars.contains(where: { $0.cents > 0 }) {
                        HistoryCard(history: history, picked: $picked)
                    }

                    if !category.planned.isEmpty {
                        VStack(alignment: .leading, spacing: 10) {
                            SectionTitle(text: "Planned inside it", trailing: Format.dollars(category.plannedCents))
                            SurfaceCard {
                                ForEach(Array(category.planned.enumerated()), id: \.element.id) { i, p in
                                    row(title: p.label, sub: Format.shortDate(p.date), cents: p.cents)
                                    if i < category.planned.count - 1 { RowDivider() }
                                }
                            }
                        }
                    }

                    VStack(alignment: .leading, spacing: 10) {
                        SectionTitle(text: picked.map { $0.date().formatted(.dateTime.month(.wide).year()) } ?? "This month",
                                     trailing: Format.dollars(purchases.reduce(0) { $0 + $1.amountCents }))
                        if purchases.isEmpty {
                            Text(picked == nil ? "Nothing spent here yet this month." : "Nothing spent here that month.")
                                .font(.subheadline)
                                .foregroundStyle(.secondary)
                                .padding(.horizontal, 4)
                        } else {
                            SurfaceCard {
                                ForEach(Array(purchases.enumerated()), id: \.element.id) { i, t in
                                    row(title: t.title, sub: Day(iso: t.dateISO).map(Format.shortDate) ?? "", cents: t.amountCents, exact: true)
                                    if i < purchases.count - 1 { RowDivider() }
                                }
                            }
                        }
                    }
                }
                .padding(20)
            }
            .background(Theme.background.ignoresSafeArea())
            .navigationTitle(category.category)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") {
                        save(amount.cents)
                        dismiss()
                    }
                    .disabled(amount.cents == category.budgetCents)
                }
            }
            .onAppear { amount = Decimal(cents: category.budgetCents) }
        }
    }

    private func stat(_ label: String, _ cents: Cents, _ color: Color) -> some View {
        VStack(spacing: 3) {
            Text(Format.dollars(cents))
                .font(.title3.weight(.semibold))
                .monospacedDigit()
                .foregroundStyle(color)
            Text(label)
                .font(.caption)
                .foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity)
    }

    private func row(title: String, sub: String, cents: Cents, exact: Bool = false) -> some View {
        HStack(spacing: 12) {
            Glyph(style: CategoryStyle.of(category.category) ?? CategoryStyle.other, size: 34)
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.subheadline.weight(.semibold)).lineLimit(1)
                Text(sub).font(.caption).foregroundStyle(.secondary)
            }
            Spacer(minLength: 8)
            Text(exact ? Format.exact(cents) : Format.dollars(cents))
                .font(.subheadline.weight(.semibold))
                .monospacedDigit()
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 11)
    }
}

/// A category over the last six months, as on the website: this month against the average, the trend,
/// and a bar per month with the average as a dotted line. Tap a bar to list that month.
struct HistoryCard: View {
    let history: CategoryHistory
    @Binding var picked: Day?

    private func color(_ tone: CategoryHistory.Tone) -> Color {
        switch tone {
        case .warn: Theme.warn
        case .brand: Theme.brand
        case .muted: .secondary
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            HStack(spacing: 8) {
                tile("This month", Format.dollars(history.nowCents), sub: history.vs?.text ?? "", subTone: history.vs?.tone ?? .muted,
                     valueTone: (history.vs?.tone ?? .muted) == .warn ? Theme.warn : Theme.display)
                tile("Average", Format.dollars(history.avgCents), sub: "a month", subTone: .muted, valueTone: Theme.display)
                if let text = history.trendText {
                    tile("Trend", text, sub: history.trendLabel, subTone: .muted, valueTone: color(history.trendTone),
                         symbol: history.trendTone == .muted ? "minus" : (history.trend ?? 0) > 0 ? "arrow.up.right" : "arrow.down.right")
                }
            }
            chart
        }
        .padding(16)
        .background(Theme.surface, in: .rect(cornerRadius: 22, style: .continuous))
    }

    private func tile(_ title: String, _ value: String, sub: String, subTone: CategoryHistory.Tone, valueTone: Color, symbol: String? = nil) -> some View {
        VStack(spacing: 3) {
            Text(title).font(.caption2).foregroundStyle(.secondary)
            HStack(spacing: 3) {
                if let symbol { Image(systemName: symbol).font(.caption.weight(.bold)) }
                Text(value).font(.headline).monospacedDigit()
            }
            .foregroundStyle(valueTone)
            Text(sub)
                .font(.caption2.weight(subTone == .muted ? .regular : .semibold))
                .foregroundStyle(color(subTone))
                .lineLimit(1)
                .minimumScaleFactor(0.7)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 10)
        .background(Theme.background.opacity(0.6), in: .rect(cornerRadius: 14, style: .continuous))
    }

    private var chart: some View {
        let height: CGFloat = 120
        let max = CGFloat(history.maxCents)
        return ZStack(alignment: .bottom) {
            if history.avgCents > 0 {
                let y = height * CGFloat(history.avgCents) / max
                HStack(spacing: 6) {
                    Line().stroke(Color.secondary.opacity(0.6), style: StrokeStyle(lineWidth: 1, dash: [3, 3])).frame(height: 1)
                    Text("avg \(Format.dollars(history.avgCents))").font(.caption2).foregroundStyle(.secondary).fixedSize()
                }
                .offset(y: -(y + 13))
                .frame(maxHeight: .infinity, alignment: .bottom)
            }
            HStack(alignment: .bottom, spacing: 8) {
                ForEach(history.bars) { bar in
                    let on = picked == bar.month || (picked == nil && bar.current)
                    let hot = history.avgCents > 0 && Double(bar.cents) > Double(history.avgCents) * 1.1
                    let tint = hot ? Theme.warn : Theme.brand
                    Button {
                        withAnimation(.snappy) { picked = bar.current || picked == bar.month ? nil : bar.month }
                    } label: {
                        VStack(spacing: 6) {
                            Capsule()
                                .fill(LinearGradient(colors: [tint, tint.opacity(0.5)], startPoint: .top, endPoint: .bottom))
                                .frame(width: 22, height: Swift.max(bar.cents > 0 ? 4 : 0, height * CGFloat(bar.cents) / max))
                                .opacity(bar.current ? 0.6 : 1)
                                .opacity(on ? 1 : 0.45)
                                .shadow(color: on ? tint.opacity(0.5) : .clear, radius: 6)
                                .frame(height: height, alignment: .bottom)
                            Text(bar.label)
                                .font(.caption2.weight(on ? .bold : .regular))
                                .foregroundStyle(on ? .primary : .secondary)
                        }
                        .frame(maxWidth: .infinity)
                        .contentShape(.rect)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("\(bar.label): \(Format.dollars(bar.cents))")
                }
            }
        }
        .frame(height: height + 22)
        .sensoryFeedback(.selection, trigger: picked)
    }
}

/// A horizontal line across its frame.
nonisolated private struct Line: Shape {
    func path(in rect: CGRect) -> Path {
        var p = Path()
        p.move(to: CGPoint(x: 0, y: rect.midY))
        p.addLine(to: CGPoint(x: rect.maxX, y: rect.midY))
        return p
    }
}

/// Edit mode: change one category's monthly budget.
private struct BudgetAmountSheet: View {
    let title: String
    let cents: Cents
    let save: (Cents) -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var amount: Decimal = 0

    var body: some View {
        NavigationStack {
            AmountField(caption: "\(title) each month", amount: $amount, autofocus: true)
                .padding(.top, 12)
                .frame(maxHeight: .infinity, alignment: .top)
                .background(Theme.background.ignoresSafeArea())
                .navigationTitle(title)
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                    ToolbarItem(placement: .confirmationAction) {
                        Button("Save") {
                            save(amount.cents)
                            dismiss()
                        }
                    }
                }
                .onAppear { amount = Decimal(cents: cents) }
        }
    }
}

/// Edit mode: a new everyday category with its monthly budget.
private struct NewCategorySheet: View {
    let save: (String, Cents) -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var amount: Decimal = 0

    var body: some View {
        NavigationStack {
            VStack(spacing: 18) {
                TextField("Name, like Pets or Gym", text: $name)
                    .font(.title3.weight(.semibold))
                    .padding(14)
                    .background(Theme.surface, in: .rect(cornerRadius: 14, style: .continuous))
                AmountField(caption: "Each month", amount: $amount)
                Spacer()
            }
            .padding(20)
            .background(Theme.background.ignoresSafeArea())
            .navigationTitle("New category")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Add") {
                        save(name.trimmingCharacters(in: .whitespaces), amount.cents)
                        dismiss()
                    }
                    .disabled(name.trimmingCharacters(in: .whitespaces).isEmpty || amount <= 0)
                }
            }
        }
    }
}
