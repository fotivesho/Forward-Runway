import SwiftData
import SwiftUI
import RunwayKit

/// A bill, subscription, paycheck or savings move, opened, as on the website (spend-modals.tsx RuleBody): its
/// last few dates and the next few as bars; tap a coming one to skip it, change it, or change everything from
/// that date on. The bars are History.of(rule:) (src/lib/view/history.ts ruleHistory).
struct RuleDetail: View {
    @Environment(\.modelContext) private var context
    @Environment(\.dismiss) private var dismiss

    let record: RuleRecord
    let today: Day

    @Query private var transactions: [TransactionRecord]
    @Query private var overrideRows: [OverrideRecord]
    @Query(sort: \AccountRecord.sortOrder) private var accounts: [AccountRecord]

    @State private var selected: String?
    @State private var changing = false
    @State private var newDate = Date()
    @State private var newAmount: Decimal = 0
    @State private var editing = false
    @State private var confirmingStop = false
    /// "My pay varies" amounts (PayVariesStore): coming paychecks show at the planned amount, as on the website.
    @AppStorage(PayVariesStore.key) private var floorsData = Data()

    private var rule: RecurringRule? { EngineMapping.rule(record) }
    private var overrides: [OccurrenceOverride] { overrideRows.compactMap(EngineMapping.override) }
    private var history: History.Summary? {
        guard let rule else { return nil }
        var h = History.of(rule: rule, txns: transactions.compactMap(EngineMapping.transaction), overrides: overrides, today: today)
        // "My pay varies": coming paychecks are planned at the lower amount, so show them that way (spend-modals.tsx RuleBody).
        if rule.kind == .income, let floor = PayVariesStore.decode(floorsData)[rule.id] {
            h.bars = h.bars.map { b in
                var b = b
                if b.kind == .ahead && b.cents == rule.amountCents { b.cents = floor }
                return b
            }
        }
        return h
    }
    private var kind: RuleKind { RuleKind(rawValue: record.kindRaw) ?? .bill }
    private var income: Bool { kind == .income }
    private var style: GlyphStyle { CategoryStyle.of(kind: ItemKind(kind), category: record.category) }
    private var tint: Color { income ? Theme.brand : style.tint }
    private func accountName(_ id: String?) -> String? { id.flatMap { id in accounts.first { $0.id == id }?.name } }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 22) {
                    header
                    if let h = history, !h.bars.isEmpty {
                        VStack(alignment: .leading, spacing: 14) {
                            HistoryBars(bars: h.bars, tint: tint, selected: $selected)
                            Text("Solid bars happened; striped ones are coming. Tap one to skip or change it.")
                                .font(.caption)
                                .foregroundStyle(.tertiary)
                        }
                        .padding(16)
                        .background(Theme.surface, in: .rect(cornerRadius: 22, style: .continuous))
                        if let picked = h.bars.first(where: { $0.key == selected }), picked.kind == .ahead, let o = picked.occurrence {
                            dateCard(o)
                        }
                        if !skipped.isEmpty { skippedCard }
                        everyTime(h)
                    }
                    if record.active {
                        Button(role: .destructive) { confirmingStop = true } label: {
                            Text("Stop repeating")
                                .font(.subheadline)
                                .frame(maxWidth: .infinity)
                        }
                        .buttonStyle(.plain)
                        .foregroundStyle(.secondary)
                        .padding(.top, 4)
                    } else {
                        VStack(spacing: 10) {
                            Label("Paused: not in your forecast", systemImage: "pause.circle.fill")
                                .font(.subheadline)
                                .foregroundStyle(.secondary)
                            Button {
                                record.active = true
                                try? context.save()
                            } label: {
                                Label("Start repeating again", systemImage: "play.fill")
                                    .font(.headline)
                                    .foregroundStyle(Theme.onBrand)
                                    .padding(.horizontal, 4)
                            }
                            .buttonStyle(.brand)
                            .tint(Theme.brand)
                        }
                        .frame(maxWidth: .infinity)
                        .padding(.top, 4)
                    }
                }
                .padding(20)
            }
            .background(Theme.background.ignoresSafeArea())
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Edit") { editing = true } }
                ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
            }
            .onAppear {
                if selected == nil, let h = history {
                    selected = h.bars.first { $0.kind == .ahead }?.key ?? h.bars.last?.key
                }
            }
            .onChange(of: selected) { changing = false }
            .sheet(isPresented: $editing) { RuleEditor(rule: record) }
            .confirmationDialog("Stop “\(record.name)” repeating?", isPresented: $confirmingStop, titleVisibility: .visible) {
                Button("Stop repeating", role: .destructive) {
                    record.active = false
                    try? context.save()
                    dismiss()
                }
            } message: {
                Text("It won't be counted ahead anymore. Past transactions stay.")
            }
        }
    }

    // MARK: Header

    private var header: some View {
        let next = history?.bars.first { $0.kind == .ahead }?.occurrence
        return VStack(spacing: 12) {
            Glyph(style: style, size: 56)
            Text(record.name)
                .font(.system(.title2, design: .serif).weight(.bold))
                .foregroundStyle(Theme.display)
                .multilineTextAlignment(.center)
            Text("\(income ? "+" : "")\(Format.dollars(record.amountCents))\(record.isEstimate ? "~" : "")")
                .scaledFont(40, weight: .bold, design: .serif)
                .monospacedDigit()
                .foregroundStyle(income ? Theme.brand : Theme.display)
            Text([RuleFrequencyText.describe(record), [accountName(record.accountId), accountName(record.toAccountId)].compactMap { $0 }.joined(separator: " → ")]
                .filter { !$0.isEmpty }.joined(separator: " · "))
                .font(.subheadline)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
            if let next {
                Label("Next \(Format.shortDate(next.date))", systemImage: "calendar")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(tint)
                    .padding(.horizontal, 14)
                    .padding(.vertical, 7)
                    .background(tint.opacity(0.14), in: .capsule)
            }
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 24)
        .padding(.horizontal, 16)
        .background { HeroGlow(tint: tint).clipShape(.rect(cornerRadius: 28, style: .continuous)) }
    }

    // MARK: One coming date

    private func dateCard(_ o: History.Ref) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(alignment: .firstTextBaseline) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(Format.shortDate(o.date)).font(.headline)
                    Text(o.overridden ? "Changed for this date only" : "This date only")
                        .font(.caption)
                        .foregroundStyle(o.overridden ? Theme.warn : .secondary)
                }
                Spacer()
                Text("\(income ? "+" : "")\(Format.dollars(o.amountCents))")
                    .font(.title3.weight(.bold))
                    .monospacedDigit()
            }
            if changing {
                VStack(spacing: 12) {
                    AmountField(caption: "Amount on this date", amount: $newAmount, autofocus: true)
                    DatePicker("Date", selection: $newDate, displayedComponents: .date)
                        .font(.subheadline)
                    HStack(spacing: 10) {
                        action("Cancel", symbol: "xmark", primary: false) { withAnimation(.snappy) { changing = false } }
                        action("Save", symbol: "checkmark", primary: true) { modify(o) }
                    }
                }
                .transition(.opacity.combined(with: .move(edge: .top)))
            } else {
                HStack(spacing: 10) {
                    action("Skip it", symbol: "forward.end", primary: false) { skip(o) }
                    action("Change it", symbol: "pencil", primary: false) {
                        newAmount = Decimal(cents: o.amountCents)
                        newDate = o.date.date()
                        withAnimation(.snappy) { changing = true }
                    }
                    if o.overridden {
                        action("Undo", symbol: "arrow.uturn.backward", primary: false) { reset(o) }
                    }
                }
            }
            Button { editing = true } label: {
                HStack {
                    Text("Change from **\(Format.shortDate(o.date))** on")
                    Spacer()
                    Image(systemName: "chevron.right").font(.caption.weight(.bold)).foregroundStyle(.tertiary)
                }
                .font(.subheadline)
                .padding(.horizontal, 16)
                .padding(.vertical, 12)
                .background(Theme.background.opacity(0.6), in: .capsule)
            }
            .buttonStyle(.plain)
        }
        .padding(16)
        .background(Theme.surface, in: .rect(cornerRadius: 22, style: .continuous))
        .sensoryFeedback(.success, trigger: o)
    }

    private func action(_ title: String, symbol: String, primary: Bool, run: @escaping () -> Void) -> some View {
        Button(action: run) {
            Label(title, systemImage: symbol)
                .font(.subheadline.weight(.semibold))
                .frame(maxWidth: .infinity)
                .padding(.vertical, 10)
                .background(primary ? AnyShapeStyle(Theme.brand.gradient) : AnyShapeStyle(Theme.background.opacity(0.6)), in: .capsule)
                .foregroundStyle(primary ? Theme.onBrand : Theme.display)
        }
        .buttonStyle(.plain)
    }

    private func existing(_ o: History.Ref) -> [OverrideRecord] {
        overrideRows.filter { $0.ruleId == record.id && $0.originalDateISO == o.originalDate.iso }
    }

    private func skip(_ o: History.Ref) {
        for r in existing(o) { context.delete(r) }
        withAnimation(.snappy) {
            context.insert(OverrideRecord(ruleId: record.id, originalDateISO: o.originalDate.iso, actionRaw: OverrideAction.skip.rawValue))
            try? context.save()
        }
        selected = nil
        DispatchQueue.main.async { selected = history?.bars.first { $0.kind == .ahead }?.key }
    }

    private func modify(_ o: History.Ref) {
        for r in existing(o) { context.delete(r) }
        let day = Day(newDate)
        context.insert(OverrideRecord(ruleId: record.id, originalDateISO: o.originalDate.iso, actionRaw: OverrideAction.modify.rawValue,
                                      newDateISO: day.iso, amountCents: newAmount.cents))
        try? context.save()
        changing = false
        selected = "a-\(o.originalDate.iso)"
    }

    private func reset(_ o: History.Ref) {
        for r in existing(o) { context.delete(r) }
        try? context.save()
    }

    // MARK: Skipped

    /// Dates you skipped (from a week back on): they drop out of the bars, so they're listed here to undo.
    private var skipped: [OverrideRecord] {
        let from = today.adding(days: -7).iso
        return overrideRows
            .filter { $0.ruleId == record.id && $0.actionRaw == OverrideAction.skip.rawValue && $0.originalDateISO >= from }
            .sorted { $0.originalDateISO < $1.originalDateISO }
    }

    private var skippedCard: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Skipped").font(.footnote.weight(.semibold)).foregroundStyle(.secondary).padding(.horizontal, 4)
            SurfaceCard {
                ForEach(Array(skipped.enumerated()), id: \.element.id) { i, o in
                    HStack(spacing: 10) {
                        Image(systemName: "forward.end.fill").font(.caption).foregroundStyle(Theme.warn)
                        Text(Day(iso: o.originalDateISO).map(Format.shortDate) ?? o.originalDateISO)
                            .font(.subheadline.weight(.semibold))
                            .strikethrough(color: .secondary)
                        Text("won't be counted").font(.caption).foregroundStyle(.secondary)
                        Spacer(minLength: 8)
                        Button {
                            withAnimation(.snappy) {
                                context.delete(o)
                                try? context.save()
                            }
                        } label: {
                            Label("Undo", systemImage: "arrow.uturn.backward")
                                .font(.footnote.weight(.semibold))
                                .padding(.horizontal, 12)
                                .padding(.vertical, 6)
                                .background(Theme.brand.opacity(0.15), in: .capsule)
                                .foregroundStyle(Theme.brand)
                        }
                        .buttonStyle(.plain)
                    }
                    .padding(.horizontal, 16)
                    .padding(.vertical, 10)
                    if i < skipped.count - 1 { Divider().overlay(Theme.hairline).padding(.leading, 16) }
                }
            }
        }
        .transition(.opacity.combined(with: .move(edge: .top)))
    }

    // MARK: Every time

    private func everyTime(_ h: History.Summary) -> some View {
        let ahead = h.bars.filter { $0.kind == .ahead }
        let past = Array((h.items ?? []).reversed())
        let scheduled = past.isEmpty ? Array(h.bars.filter { $0.kind == .past }.reversed()) : []
        return VStack(alignment: .leading, spacing: 8) {
            Text("Every time").font(.footnote.weight(.semibold)).foregroundStyle(.secondary).padding(.horizontal, 4)
            SurfaceCard {
                ForEach(Array(ahead.reversed())) { b in
                    Button { selected = b.key } label: {
                        row(b.occurrence.map { Format.shortDate($0.date) } ?? b.title, sub: "expected",
                            amount: b.cents != record.amountCents ? b.cents : nil, highlight: selected == b.key)
                    }
                    .buttonStyle(.plain)
                    Divider().overlay(Theme.hairline).padding(.leading, 16)
                }
                ForEach(past) { i in
                    row(Format.shortDate(i.date), sub: i.description, amount: i.cents, highlight: false)
                    Divider().overlay(Theme.hairline).padding(.leading, 16)
                }
                ForEach(scheduled) { b in
                    row(b.title, sub: "scheduled", amount: nil, highlight: false)
                    Divider().overlay(Theme.hairline).padding(.leading, 16)
                }
                if past.isEmpty {
                    Text("Expected · real \(income ? "deposits" : "charges") replace these as they arrive")
                        .font(.caption)
                        .foregroundStyle(.tertiary)
                        .padding(.horizontal, 16)
                        .padding(.vertical, 10)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
        }
    }

    private func row(_ title: String, sub: String, amount: Cents?, highlight: Bool) -> some View {
        HStack(spacing: 10) {
            Text(title).font(.subheadline.weight(.semibold))
            Text(sub).font(.caption).foregroundStyle(.secondary).lineLimit(1)
            Spacer(minLength: 8)
            if let amount {
                Text("\(income ? "+" : "−")\(Format.exact(amount))")
                    .font(.subheadline.weight(.semibold))
                    .monospacedDigit()
                    .foregroundStyle(income ? Theme.brand : .primary)
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 11)
        .background(highlight ? Theme.brand.opacity(0.08) : .clear)
        .contentShape(.rect)
    }
}
