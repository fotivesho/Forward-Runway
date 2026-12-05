import SwiftData
import SwiftUI
import RunwayKit

/// When bills need more than you'll have: how short, by when, why, and the real ways to close it, as on
/// the website (dashboard.tsx ShortfallFix): move it from savings (one tap plans the move), or trim a bill.
/// The amounts come from the web's own shortfallWays (ShortfallWays.of). Protected goals are never offered.
struct ShortfallSheet: View {
    let input: EngineInput
    let cents: Cents
    let date: Day
    let why: [String]

    @Environment(\.dismiss) private var dismiss
    @Environment(\.modelContext) private var context
    @Query(filter: #Predicate<TransferRecord> { $0.statusRaw == "planned" }, sort: \TransferRecord.dateISO)
    private var plannedMoves: [TransferRecord]
    @AppStorage("rt.tab") private var tab = "today"
    @AppStorage("rt.moneyPart") private var moneyPart = "budget"
    @State private var note: String?
    @State private var showWhy = false

    private var ways: ShortfallWays { ShortfallWays.of(input, cents: cents, date: date) }
    private var names: [String: String] { Dictionary(input.accounts.map { ($0.id, $0.name) }, uniquingKeysWith: { a, _ in a }) }
    /// Moves planned here (and still ahead), so one can be taken back.
    private var covering: [TransferRecord] {
        plannedMoves.filter { $0.note == ShortfallSheet.moveNote && $0.dateISO >= input.today.iso }
    }

    static let moveNote = "Cover the shortfall"

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 22) {
                    header
                    if let note {
                        Label(note, systemImage: "checkmark.circle.fill")
                            .font(.subheadline)
                            .foregroundStyle(Theme.brand)
                            .padding(14)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .background(Theme.brand.opacity(0.1), in: .rect(cornerRadius: 16, style: .continuous))
                            .transition(.move(edge: .top).combined(with: .opacity))
                    }
                    savingsSection
                    if !covering.isEmpty { plannedSection }
                    billsSection
                }
                .padding(20)
            }
            .scrollIndicators(.hidden)
            .background(Theme.background.ignoresSafeArea())
            .navigationTitle("Ways to cover it")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done", systemImage: "checkmark") { dismiss() }
                }
            }
        }
        .presentationDetents([.large])
    }

    // MARK: Header

    private var header: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Short by \(date.short)")
                .font(.footnote.weight(.semibold))
                .textCase(.uppercase)
                .tracking(0.6)
                .foregroundStyle(.secondary)
            Text(Format.dollars(cents))
                .font(.system(size: 56, weight: .bold, design: .serif))
                .monospacedDigit()
                .foregroundStyle(Theme.danger)
            Text("Any one of these, or a mix.")
                .font(.callout)
                .foregroundStyle(.secondary)
            if !why.isEmpty {
                DisclosureGroup(isExpanded: $showWhy.animation(.smooth)) {
                    VStack(alignment: .leading, spacing: 6) {
                        ForEach(why, id: \.self) { Text($0) }
                        Text("Bills and card payments come first, so this is what's missing to cover them.")
                            .foregroundStyle(.secondary)
                    }
                    .font(.subheadline)
                    .padding(.top, 8)
                } label: {
                    Label("Why it's short", systemImage: "questionmark.circle")
                        .font(.subheadline.weight(.semibold))
                }
                .tint(Theme.danger)
                .padding(.top, 4)
            }
        }
        .padding(20)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background { HeroGlow(tint: Theme.danger).clipShape(.rect(cornerRadius: 28, style: .continuous)) }
        .overlay(RoundedRectangle(cornerRadius: 28, style: .continuous).strokeBorder(Theme.hairline.opacity(0.6), lineWidth: 0.5))
    }

    // MARK: Savings

    private var savingsSection: some View {
        VStack(alignment: .leading, spacing: 10) {
            SectionTitle(text: "Move it from savings")
            if ways.savings.isEmpty {
                Text("No savings free to use. Protected goals are never touched.")
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                    .padding(16)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(Theme.surface, in: .rect(cornerRadius: 22, style: .continuous))
            } else {
                SurfaceCard {
                    ForEach(Array(ways.savings.enumerated()), id: \.element.id) { i, s in
                        if i > 0 { Divider().padding(.leading, 66) }
                        HStack(spacing: 12) {
                            Glyph(style: CategoryStyle.savings)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(s.name).font(.body.weight(.medium)).lineLimit(1)
                                Text("\(Format.dollars(s.balanceCents)) there\(s.partial ? " · covers part of it" : "")")
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                            }
                            Spacer(minLength: 8)
                            Button { move(s) } label: {
                                Text("Move \(Format.dollars(s.amountCents))")
                                    .font(.subheadline.weight(.semibold))
                                    .foregroundStyle(Theme.onBrand)
                            }
                            .buttonStyle(.glassProminent)
                            .tint(Theme.brand)
                            .disabled(ways.toAccountId == nil)
                        }
                        .padding(.horizontal, 16)
                        .padding(.vertical, 12)
                    }
                }
            }
            Text("Plans the move for \(ways.moveDate.short), so it lands before you're short. You make it in your bank.")
                .font(.caption)
                .foregroundStyle(.tertiary)
        }
    }

    private var plannedSection: some View {
        VStack(alignment: .leading, spacing: 10) {
            SectionTitle(text: "Planned moves")
            SurfaceCard {
                ForEach(Array(covering.enumerated()), id: \.element.id) { i, t in
                    if i > 0 { Divider().padding(.leading, 66) }
                    HStack(spacing: 12) {
                        Glyph(style: CategoryStyle.transfer)
                        VStack(alignment: .leading, spacing: 2) {
                            Text("\(names[t.fromAccountId] ?? "Savings") → \(names[t.toAccountId] ?? "Checking")")
                                .font(.body.weight(.medium))
                                .lineLimit(1)
                            Text(Day(iso: t.dateISO).map { "By \($0.short)" } ?? "")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }
                        Spacer(minLength: 8)
                        Text(Format.dollars(t.amountCents))
                            .font(.body.weight(.semibold))
                            .monospacedDigit()
                        Button("Undo") { undo(t) }
                            .font(.subheadline.weight(.semibold))
                            .buttonStyle(.glass)
                    }
                    .padding(.horizontal, 16)
                    .padding(.vertical, 12)
                }
            }
        }
    }

    // MARK: Bills

    private var billsSection: some View {
        VStack(alignment: .leading, spacing: 10) {
            SectionTitle(text: "Trim a bill")
            Button {
                moneyPart = "bills"
                tab = "money"
                dismiss()
            } label: {
                HStack(spacing: 12) {
                    Glyph(style: CategoryStyle.bill)
                    VStack(alignment: .leading, spacing: 2) {
                        Text("See your bills").font(.body.weight(.medium)).foregroundStyle(.primary)
                        Text("Cancel or pause a subscription, or move a bill's date past payday.")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                            .multilineTextAlignment(.leading)
                    }
                    Spacer(minLength: 8)
                    Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(.tertiary)
                }
                .padding(16)
                .background(Theme.surface, in: .rect(cornerRadius: 22, style: .continuous))
            }
            .buttonStyle(.plain)
        }
    }

    // MARK: Actions

    private func move(_ s: ShortfallWays.Source) {
        guard let to = ways.toAccountId else { return }
        context.insert(TransferRecord(dateISO: ways.moveDate.iso, fromAccountId: s.id, toAccountId: to, amountCents: s.amountCents, note: ShortfallSheet.moveNote))
        try? context.save()
        withAnimation(.smooth) { note = "Planned: move it by \(date.short). It's in your forecast now." }
    }

    private func undo(_ t: TransferRecord) {
        context.delete(t)
        try? context.save()
        withAnimation(.smooth) { note = nil }
    }
}
