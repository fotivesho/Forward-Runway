import Charts
import SwiftUI
import RunwayKit

/// A what-if you keep: a name and its changes (the website's saved scenarios).
nonisolated struct SavedScenario: Codable, Hashable, Sendable, Identifiable {
    var id: String
    var name: String
    var adjustments: [Adjustment]
}

enum ScenarioStore {
    static let key = "scenarios"

    static func decode(_ data: Data) -> [SavedScenario] {
        (try? JSONDecoder().decode([SavedScenario].self, from: data)) ?? []
    }

    static func encode(_ list: [SavedScenario]) -> Data {
        (try? JSONEncoder().encode(list)) ?? Data()
    }
}

/// Plan › What if (what-if.tsx): "Can I afford it?" for one purchase, then bigger what-ifs: stack a few changes
/// (extra money in or out, a bill that changes or stops, one date skipped, a different cushion) and see
/// what they do to the next 90 days, without changing anything real.
struct WhatIfView: View {
    let input: EngineInput
    let payday: Day?

    @AppStorage(ScenarioStore.key) private var savedData = Data()
    @State private var adjustments: [Adjustment] = []
    @State private var adding = false
    @State private var affording = false
    @State private var saving = false
    @State private var name = ""

    private var saved: [SavedScenario] { ScenarioStore.decode(savedData) }
    private var comparison: ScenarioComparison? {
        adjustments.isEmpty ? nil : WhatIf.compare(input, adjustments, horizonDays: 90)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 22) {
            affordCard
            VStack(alignment: .leading, spacing: 12) {
                SectionTitle(text: "Bigger what-ifs")
                Text("Try a change and see its effect, without changing anything real: a raise, cancelling a subscription, skipping a bill once, or a bigger minimum balance.")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                changesCard
            }
            if let c = comparison { results(c) }
            if !saved.isEmpty { savedList }
        }
        .sheet(isPresented: $adding) {
            AddChangeSheet(input: input) { adj in
                withAnimation(.snappy) { adjustments.append(adj) }
            }
        }
        .sheet(isPresented: $affording) { AffordSheet(payday: payday) }
        .alert("Save this what-if", isPresented: $saving) {
            TextField("Cancel gym, pick up weekend shifts", text: $name)
            Button("Save") { save() }
            Button("Cancel", role: .cancel) {}
        }
        .animation(.snappy, value: adjustments)
    }

    // MARK: One purchase

    private var affordCard: some View {
        Button { affording = true } label: {
            HStack(spacing: 14) {
                IconBadge(symbol: "cart.badge.questionmark", tint: Theme.brand, size: 44)
                VStack(alignment: .leading, spacing: 3) {
                    Text("Thinking about buying something?")
                        .font(.headline)
                        .foregroundStyle(Theme.display)
                    Text("See if it fits, the best day to buy it, and whether debit or credit works better.")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                        .multilineTextAlignment(.leading)
                }
                Spacer(minLength: 0)
                Image(systemName: "chevron.right")
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(.tertiary)
            }
            .padding(16)
            .background(
                LinearGradient(colors: [Theme.brand.opacity(0.16), Theme.brand.opacity(0.04)], startPoint: .topLeading, endPoint: .bottomTrailing),
                in: .rect(cornerRadius: 24, style: .continuous)
            )
            .overlay(RoundedRectangle(cornerRadius: 24, style: .continuous).strokeBorder(Theme.brand.opacity(0.3), lineWidth: 1))
        }
        .buttonStyle(.plain)
    }

    // MARK: Changes

    private var changesCard: some View {
        SurfaceCard {
            ForEach(Array(adjustments.enumerated()), id: \.offset) { i, a in
                HStack(spacing: 12) {
                    Glyph(style: Self.style(a), size: 34)
                    Text(Self.describe(a, input))
                        .font(.subheadline.weight(.semibold))
                        .frame(maxWidth: .infinity, alignment: .leading)
                    Button {
                        withAnimation(.snappy) { _ = adjustments.remove(at: i) }
                    } label: {
                        Image(systemName: "xmark.circle.fill")
                            .font(.title3)
                            .foregroundStyle(.tertiary)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Remove \(Self.describe(a, input))")
                }
                .padding(14)
                RowDivider()
            }
            Button { adding = true } label: {
                HStack(spacing: 12) {
                    Image(systemName: "plus")
                        .font(.system(size: 16, weight: .bold))
                        .foregroundStyle(Theme.brand)
                        .frame(width: 34, height: 34)
                        .background(Theme.brand.opacity(0.15), in: .rect(cornerRadius: 11, style: .continuous))
                    Text(adjustments.isEmpty ? "Add a change" : "Add another change")
                        .font(.body.weight(.semibold))
                        .foregroundStyle(Theme.brand)
                    Spacer()
                    if !adjustments.isEmpty {
                        Button("Clear") { withAnimation(.snappy) { adjustments = [] } }
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                            .buttonStyle(.plain)
                    }
                }
                .padding(14)
                .contentShape(.rect)
            }
            .buttonStyle(.plain)
        }
    }

    // MARK: Results

    private func results(_ c: ScenarioComparison) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            SectionTitle(text: "Next 90 days")
            HStack(spacing: 8) {
                tile("Lowest cash", c.base.lowest.cents, c.scenario.lowest.cents, c.lowestDeltaCents)
                tile("In 90 days", c.base.endingCashCents, c.scenario.endingCashCents, c.endingDeltaCents)
                tile("Daily limit", c.baseDailyAllowanceCents, c.scenarioDailyAllowanceCents, c.dailyAllowanceDeltaCents)
            }
            if let d = c.scenario.firstBelowFloor {
                Label("With these changes, cash falls under your \(Format.dollars(c.scenario.floorCents)) minimum on \(d.short).",
                      systemImage: "exclamationmark.triangle.fill")
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(Theme.warn)
                    .padding(12)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(Theme.warn.opacity(0.1), in: .rect(cornerRadius: 16, style: .continuous))
            }
            chart(c)
            Button { name = ""; saving = true } label: {
                Label("Save this what-if", systemImage: "bookmark")
                    .font(.subheadline.weight(.semibold))
                    .frame(maxWidth: .infinity)
            }
            .buttonStyle(.glass)
            .tint(Theme.brand)
        }
        .transition(.opacity.combined(with: .move(edge: .bottom)))
    }

    private func tile(_ title: String, _ before: Cents, _ after: Cents, _ delta: Cents) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title)
                .font(.caption.weight(.semibold))
                .foregroundStyle(.secondary)
                .lineLimit(1)
            Text(Format.dollars(after))
                .font(.system(.headline, design: .serif).weight(.bold))
                .foregroundStyle(Theme.display)
                .lineLimit(1)
                .minimumScaleFactor(0.7)
                .contentTransition(.numericText(value: Double(after)))
            Text(delta == 0 ? "no change" : (delta > 0 ? "+" : "−") + Format.dollars(abs(delta)))
                .font(.caption.weight(.bold))
                .foregroundStyle(delta == 0 ? AnyShapeStyle(.secondary) : AnyShapeStyle(delta > 0 ? Theme.brand : Theme.danger))
            Text("was \(Format.dollars(before))")
                .font(.caption2)
                .foregroundStyle(.tertiary)
                .lineLimit(1)
        }
        .monospacedDigit()
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.surface, in: .rect(cornerRadius: 18, style: .continuous))
    }

    /// Cash each day, now (faint) and with the changes, against your minimum.
    private func chart(_ c: ScenarioComparison) -> some View {
        let tint = c.scenario.firstBelowFloor != nil ? Theme.warn : Theme.brand
        return VStack(alignment: .leading, spacing: 8) {
            Chart {
                ForEach(c.base.days) { d in
                    LineMark(x: .value("Day", d.date.date()), y: .value("Cash", Double(d.closingCents) / 100), series: .value("Line", "Now"))
                        .foregroundStyle(Color.secondary.opacity(0.45))
                        .lineStyle(StrokeStyle(lineWidth: 1.5))
                        .interpolationMethod(.stepEnd)
                }
                ForEach(c.scenario.days) { d in
                    LineMark(x: .value("Day", d.date.date()), y: .value("Cash", Double(d.closingCents) / 100), series: .value("Line", "With changes"))
                        .foregroundStyle(tint)
                        .lineStyle(StrokeStyle(lineWidth: 2.5, lineCap: .round))
                        .interpolationMethod(.stepEnd)
                }
                if c.scenario.floorCents > 0 {
                    RuleMark(y: .value("Minimum", Double(c.scenario.floorCents) / 100))
                        .foregroundStyle(Theme.warn.opacity(0.7))
                        .lineStyle(StrokeStyle(lineWidth: 1, dash: [4, 4]))
                }
            }
            .chartYAxis {
                AxisMarks(position: .leading) { v in
                    AxisGridLine().foregroundStyle(Theme.hairline)
                    AxisValueLabel { if let x = v.as(Double.self) { Text(Format.dollars(Int(x * 100))).font(.caption2) } }
                }
            }
            .chartXAxis {
                AxisMarks(values: .stride(by: .month)) { _ in
                    AxisValueLabel(format: .dateTime.month(.abbreviated)).font(.caption2)
                }
            }
            .frame(height: 180)
            HStack(spacing: 14) {
                legend(Color.secondary.opacity(0.45), "Now")
                legend(tint, "With changes")
                if c.scenario.floorCents > 0 { legend(Theme.warn.opacity(0.7), "Minimum", dashed: true) }
            }
            .font(.caption)
            .foregroundStyle(.secondary)
        }
        .padding(14)
        .background(Theme.surface, in: .rect(cornerRadius: 22, style: .continuous))
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Lowest cash with changes \(Format.dollars(c.scenario.lowest.cents)) on \(c.scenario.lowest.date.short)")
    }

    private func legend(_ color: Color, _ label: String, dashed: Bool = false) -> some View {
        HStack(spacing: 5) {
            Capsule()
                .stroke(color, style: StrokeStyle(lineWidth: 2.5, dash: dashed ? [3, 3] : []))
                .frame(width: 16, height: 1)
            Text(label)
        }
    }

    // MARK: Saved

    private var savedList: some View {
        VStack(alignment: .leading, spacing: 12) {
            SectionTitle(text: "Saved what-ifs")
            SurfaceCard {
                ForEach(Array(saved.enumerated()), id: \.element.id) { i, s in
                    if i > 0 { RowDivider() }
                    HStack(spacing: 12) {
                        IconBadge(symbol: "bookmark.fill", tint: Theme.info, size: 34)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(s.name).font(.body.weight(.semibold)).lineLimit(1)
                            Text("\(s.adjustments.count) change\(s.adjustments.count == 1 ? "" : "s")")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }
                        Spacer()
                        Button("Load") { withAnimation(.snappy) { adjustments = s.adjustments } }
                            .font(.subheadline.weight(.semibold))
                            .buttonStyle(.glass)
                            .tint(Theme.brand)
                    }
                    .padding(14)
                    .contextMenu {
                        Button("Delete", systemImage: "trash", role: .destructive) { delete(s.id) }
                    }
                }
            }
            Text("Touch and hold a what-if to delete it.")
                .font(.caption)
                .foregroundStyle(.tertiary)
                .padding(.horizontal, 4)
        }
    }

    private func save() {
        let n = String(name.trimmingCharacters(in: .whitespaces).prefix(60))
        var list = saved
        list.insert(SavedScenario(id: UUID().uuidString.lowercased(), name: n.isEmpty ? "What-if" : n, adjustments: adjustments), at: 0)
        savedData = ScenarioStore.encode(list)
    }

    private func delete(_ id: String) {
        withAnimation(.snappy) { savedData = ScenarioStore.encode(saved.filter { $0.id != id }) }
    }

    // MARK: Words

    /// what-if.tsx describe(): "Extra income “Bonus” +$500.00 on Dec 18", "Gym becomes $20.00", "Stop Netflix".
    static func describe(_ a: Adjustment, _ input: EngineInput) -> String {
        func rule(_ id: String) -> String { input.rules.first { $0.id == id }?.name ?? "item" }
        switch a {
        case let .addOneTime(date, cents, direction, _, label):
            let into = direction == .inflow
            return "\(into ? "Extra income" : "Extra expense") “\(label)” \(into ? "+" : "−")\(Format.dollars(cents)) on \(date.short)"
        case let .changeRuleAmount(id, cents): return "\(rule(id)) becomes \(Format.dollars(cents))"
        case let .pauseRule(id): return "Stop \(rule(id))"
        case let .skipOccurrence(id, date): return "Skip \(rule(id)) on \(date.short)"
        case let .setBalance(_, cents): return "Set balance to \(Format.dollars(cents))"
        case let .setFloor(cents): return "Minimum balance \(Format.dollars(cents))"
        }
    }

    static func style(_ a: Adjustment) -> GlyphStyle {
        switch a {
        case let .addOneTime(_, _, direction, _, _):
            direction == .inflow ? GlyphStyle(symbol: "arrow.down.circle.fill", tint: Theme.brand) : GlyphStyle(symbol: "arrow.up.circle.fill", tint: Theme.danger)
        case .changeRuleAmount: GlyphStyle(symbol: "slider.horizontal.3", tint: Theme.info)
        case .pauseRule: GlyphStyle(symbol: "pause.circle.fill", tint: Theme.warn)
        case .skipOccurrence: GlyphStyle(symbol: "forward.end.fill", tint: Theme.info)
        case .setBalance: GlyphStyle(symbol: "banknote.fill", tint: Theme.info)
        case .setFloor: GlyphStyle(symbol: "shield.lefthalf.filled", tint: Theme.brand)
        }
    }
}

/// One change for a what-if (ScenarioBuilder's form): pick the kind, then fill in what it needs.
private struct AddChangeSheet: View {
    let input: EngineInput
    let add: (Adjustment) -> Void

    enum Kind: String, CaseIterable, Identifiable {
        case oneTime, changeAmount, stop, skip, cushion
        var id: String { rawValue }
        var label: String {
            switch self {
            case .oneTime: "One-time amount"
            case .changeAmount: "Change an amount"
            case .stop: "Stop an item"
            case .skip: "Skip one date"
            case .cushion: "Different minimum balance"
            }
        }
        var symbol: String {
            switch self {
            case .oneTime: "plus.forwardslash.minus"
            case .changeAmount: "slider.horizontal.3"
            case .stop: "pause.circle.fill"
            case .skip: "forward.end.fill"
            case .cushion: "shield.lefthalf.filled"
            }
        }
        var needsRule: Bool { self == .changeAmount || self == .stop || self == .skip }
    }

    @Environment(\.dismiss) private var dismiss
    @State private var kind: Kind = .oneTime
    @State private var amount: Decimal = 0
    @State private var label = ""
    @State private var moneyIn = false
    @State private var date = Date.now.addingTimeInterval(7 * 86_400)
    @State private var ruleId = ""
    @State private var occurrence: Day?

    private var today: Day { input.today }
    private var kinds: [Kind] { input.rules.isEmpty ? [.oneTime, .cushion] : Kind.allCases }
    private var rules: [RecurringRule] { input.rules.filter { $0.active != false } }
    private var rule: RecurringRule? { rules.first { $0.id == ruleId } }
    private var primary: Account? {
        input.accounts.first { $0.isSpendable && $0.kind != .creditCard && $0.kind != .loan && $0.archived != true }
    }
    private var occurrences: [Scheduler.Occurrence] {
        guard let rule else { return [] }
        return Array(Scheduler.occurrences(of: rule, overrides: input.overrides, from: today, to: today.adding(days: 90)).filter { !$0.posted }.prefix(8))
    }

    private var adjustment: Adjustment? {
        let cents = amount.cents
        switch kind {
        case .oneTime:
            guard cents > 0, let primary else { return nil }
            let l = label.trimmingCharacters(in: .whitespaces)
            return .addOneTime(date: Day(date), amountCents: cents, direction: moneyIn ? .inflow : .outflow, accountId: primary.id,
                               label: l.isEmpty ? (moneyIn ? "Extra income" : "Extra expense") : l)
        case .changeAmount:
            guard let rule, cents > 0 else { return nil }
            return .changeRuleAmount(ruleId: rule.id, amountCents: cents)
        case .stop:
            guard let rule else { return nil }
            return .pauseRule(ruleId: rule.id)
        case .skip:
            guard let rule, let d = occurrence ?? occurrences.first?.originalDate else { return nil }
            return .skipOccurrence(ruleId: rule.id, date: d)
        case .cushion:
            return .setFloor(cents: max(0, cents))
        }
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 8), count: 3), spacing: 8) {
                        ForEach(kinds) { k in kindTile(k) }
                    }
                    .sensoryFeedback(.selection, trigger: kind)
                    if kind.needsRule { rulePicker }
                    fields
                }
                .padding(20)
            }
            .scrollDismissesKeyboard(.interactively)
            .background(Theme.background.ignoresSafeArea())
            .navigationTitle("Add a change")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel", systemImage: "xmark") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Add", systemImage: "checkmark") {
                        if let adjustment { add(adjustment) }
                        dismiss()
                    }
                    .disabled(adjustment == nil)
                }
            }
            .onAppear {
                if ruleId.isEmpty { ruleId = rules.first?.id ?? "" }
                if kind == .cushion { amount = Decimal(cents: input.settings.cashFloorCents) }
            }
            .onChange(of: kind) { _, k in
                occurrence = nil
                if k == .cushion { amount = Decimal(cents: input.settings.cashFloorCents) }
                else if k == .changeAmount, let rule { amount = Decimal(cents: rule.amountCents) }
                else { amount = 0 }
            }
            .onChange(of: ruleId) {
                occurrence = nil
                if kind == .changeAmount, let rule { amount = Decimal(cents: rule.amountCents) }
            }
        }
        .presentationDetents([.large])
    }

    private func kindTile(_ k: Kind) -> some View {
        let on = kind == k
        return Button { withAnimation(.snappy) { kind = k } } label: {
            VStack(spacing: 6) {
                Image(systemName: k.symbol)
                    .font(.system(size: 18, weight: .semibold))
                    .foregroundStyle(on ? Theme.onBrand : Theme.brand)
                Text(k.label)
                    .font(.caption2.weight(.semibold))
                    .multilineTextAlignment(.center)
                    .lineLimit(2)
                    .foregroundStyle(on ? Theme.onBrand : Theme.display)
            }
            .frame(maxWidth: .infinity, minHeight: 64)
            .padding(.vertical, 6)
            .background(on ? AnyShapeStyle(Theme.brand.gradient) : AnyShapeStyle(Theme.surface), in: .rect(cornerRadius: 16, style: .continuous))
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(on ? .isSelected : [])
    }

    private var rulePicker: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Which item").font(.footnote.weight(.semibold)).foregroundStyle(.secondary)
            Menu {
                Picker("Item", selection: $ruleId) {
                    ForEach(rules, id: \.id) { r in
                        Label("\(r.name) · \(Format.dollars(r.amountCents))", systemImage: CategoryStyle.of(kind: ItemKind(r.kind), category: r.category).symbol)
                            .tag(r.id)
                    }
                }
            } label: {
                HStack(spacing: 12) {
                    if let rule {
                        Glyph(style: CategoryStyle.of(kind: ItemKind(rule.kind), category: rule.category), size: 34)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(rule.name).font(.body.weight(.semibold)).foregroundStyle(Theme.display)
                            Text(Format.dollars(rule.amountCents)).font(.caption).foregroundStyle(.secondary)
                        }
                    }
                    Spacer()
                    Image(systemName: "chevron.up.chevron.down").font(.footnote.weight(.semibold)).foregroundStyle(.secondary)
                }
                .padding(12)
                .background(Theme.surface, in: .rect(cornerRadius: 16, style: .continuous))
            }
            .buttonStyle(.plain)
        }
    }

    @ViewBuilder private var fields: some View {
        switch kind {
        case .oneTime:
            PillSwitch(options: [PillOption(value: false, label: "Money out"), PillOption(value: true, label: "Money in")], selection: $moneyIn)
            AmountField(caption: moneyIn ? "Coming in" : "Going out", amount: $amount, tint: moneyIn ? Theme.brand : Theme.display)
            TextField("Label", text: $label, prompt: Text(moneyIn ? "Bonus, tax refund…" : "Car repair, vet…").foregroundStyle(.tertiary))
                .font(.body.weight(.semibold))
                .padding(14)
                .background(Theme.surface, in: .rect(cornerRadius: 16, style: .continuous))
            DatePicker("On", selection: $date, in: today.date()..., displayedComponents: .date)
                .font(.body.weight(.semibold))
                .padding(.horizontal, 14)
                .padding(.vertical, 8)
                .background(Theme.surface, in: .rect(cornerRadius: 16, style: .continuous))
        case .changeAmount:
            AmountField(caption: "New amount", amount: $amount)
        case .stop:
            if let rule {
                Label("See your money without \(rule.name) from today on.", systemImage: "pause.circle")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            }
        case .skip:
            if occurrences.isEmpty {
                Text("That item has no upcoming dates in the next 90 days.")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            } else {
                VStack(alignment: .leading, spacing: 8) {
                    Text("Which date").font(.footnote.weight(.semibold)).foregroundStyle(.secondary)
                    ScrollView(.horizontal) {
                        HStack(spacing: 8) {
                            ForEach(occurrences, id: \.originalDate) { o in
                                let on = (occurrence ?? occurrences.first?.originalDate) == o.originalDate
                                Button { occurrence = o.originalDate } label: {
                                    VStack(spacing: 2) {
                                        Text(o.date.date().formatted(.dateTime.weekday(.abbreviated))).font(.caption2)
                                        Text(o.date.short).font(.subheadline.weight(.bold))
                                        Text(Format.dollars(o.amountCents)).font(.caption2).monospacedDigit()
                                    }
                                    .foregroundStyle(on ? Theme.onBrand : Theme.display)
                                    .frame(width: 72)
                                    .padding(.vertical, 10)
                                    .background(on ? AnyShapeStyle(Theme.brand.gradient) : AnyShapeStyle(Theme.surface), in: .rect(cornerRadius: 16, style: .continuous))
                                }
                                .buttonStyle(.plain)
                            }
                        }
                    }
                    .scrollIndicators(.hidden)
                }
            }
        case .cushion:
            AmountField(caption: "Minimum", amount: $amount)
            Text("The balance you'd like to keep in checking at all times. Now \(Format.dollars(input.settings.cashFloorCents)).")
                .font(.footnote)
                .foregroundStyle(.secondary)
        }
    }
}
