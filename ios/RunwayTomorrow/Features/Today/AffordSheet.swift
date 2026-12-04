import SwiftData
import SwiftUI
import RunwayKit

/// "Can I afford it?": the web's purchase planner (Purchase.plan) with a native feel. Protected savings are
/// never used unless you turn that on.
struct AffordSheet: View {
    @Environment(\.dismiss) private var dismiss
    @Query(sort: \AccountRecord.sortOrder) private var accounts: [AccountRecord]
    @Query private var rules: [RuleRecord]
    @Query private var transactions: [TransactionRecord]
    @Query private var statements: [StatementRecord]
    @Query private var goals: [GoalRecord]
    @Query private var settingsRows: [SettingsRecord]

    @State private var amount: Decimal = 0
    @State private var label = ""
    @State private var date = Date.now
    @State private var payWith = ""
    @State private var allowProtected = false

    private var today: Day { .today() }

    private var input: EngineInput {
        EngineMapping.input(today: today, accounts: accounts, rules: rules, transactions: transactions,
                            statements: statements, goals: goals, settings: settingsRows.first)
    }

    private var payOptions: [AccountRecord] {
        accounts.filter { r in
            guard !r.archived, let k = AccountKind(rawValue: r.kindRaw) else { return false }
            return k == .creditCard || (k != .loan && r.isSpendable)
        }
    }

    private var plan: PurchasePlan? {
        guard amount > 0 else { return nil }
        let request = PurchaseRequest(
            label: label.trimmingCharacters(in: .whitespaces), amountCents: amount.cents, date: max(today, Day(date)),
            paymentAccountId: payWith.isEmpty ? nil : payWith, allowProtected: allowProtected
        )
        return Purchase.plan(input, request)
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    AmountField(caption: "How much?", amount: $amount)
                }
                .listRowBackground(Color.clear)

                Section {
                    TextField("What is it?", text: $label, prompt: Text("e.g. New laptop"))
                        .font(.body.weight(.semibold))
                    DatePicker(selection: $date, in: Date.now..., displayedComponents: .date) {
                        Label("When", systemImage: "calendar")
                    }
                    Picker(selection: $payWith) {
                        Text("Main account").tag("")
                        ForEach(payOptions) { Text($0.name).tag($0.id) }
                    } label: {
                        Label("Pay with", systemImage: "creditcard.fill")
                    }
                    Toggle(isOn: $allowProtected) {
                        Label("Allow protected savings", systemImage: "lock.open.fill")
                    }
                    .tint(Theme.warn)
                }
                .listRowBackground(Theme.surface)

                if let plan {
                    Section {
                        VerdictCard(plan: plan)
                    }
                    .listRowBackground(Color.clear)
                    .listRowInsets(EdgeInsets())

                    Section("Steps") {
                        ForEach(Array(plan.steps.enumerated()), id: \.offset) { i, step in
                            HStack(alignment: .top, spacing: 12) {
                                Text("\(i + 1)")
                                    .font(.caption.weight(.bold))
                                    .foregroundStyle(.white)
                                    .frame(width: 22, height: 22)
                                    .background(Theme.brand, in: .circle)
                                Text(step).font(.callout)
                            }
                        }
                    }
                    .listRowBackground(Theme.surface)
                }
            }
            .runwayForm()
            .tint(Theme.brand)
            .navigationTitle("Can I afford it?")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done", systemImage: "checkmark") { dismiss() }
                }
            }
            .sensoryFeedback(trigger: plan?.verdict) { _, new in
                switch new {
                case .fits?: return .success
                case .fitsWithSavings?, .needsProtectedSavings?: return .warning
                case .notCovered?: return .error
                case nil: return nil
                }
            }
        }
        .presentationDragIndicator(.visible)
    }
}

/// The answer, big and clear, with before → after.
private struct VerdictCard: View {
    let plan: PurchasePlan

    var body: some View {
        let (title, symbol, tint): (String, String, Color) = switch plan.verdict {
        case .fits: ("Yes, it fits", "checkmark.circle.fill", Theme.brand)
        case .fitsWithSavings: ("Yes, with savings", "arrow.left.arrow.right.circle.fill", Theme.warn)
        case .needsProtectedSavings: ("Only with protected savings", "lock.circle.fill", Theme.warn)
        case .notCovered: ("Not right now", "xmark.circle.fill", Theme.danger)
        }
        VStack(alignment: .leading, spacing: 12) {
            Label(title, systemImage: symbol)
                .font(.title3.weight(.bold))
                .foregroundStyle(tint)
            Text(plan.summary)
                .font(.callout)
                .foregroundStyle(.secondary)
                .fixedSize(horizontal: false, vertical: true)
            Divider().overlay(Theme.hairline)
            HStack {
                stat("Lowest point", plan.baseline.lowestCents, plan.withPurchase.lowestCents)
                Spacer()
                stat("Daily limit", plan.baseline.dailyAllowanceCents, plan.withPurchase.dailyAllowanceCents)
            }
        }
        .padding(18)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(tint.opacity(0.10), in: .rect(cornerRadius: 22, style: .continuous))
        .animation(.snappy, value: plan.verdict)
    }

    private func stat(_ title: String, _ before: Cents, _ after: Cents) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(title).font(.caption.weight(.semibold)).foregroundStyle(.secondary)
            HStack(spacing: 4) {
                if before != after {
                    Text(Format.dollars(before)).strikethrough().foregroundStyle(.secondary)
                    Image(systemName: "arrow.right").font(.caption2).foregroundStyle(.tertiary)
                }
                Text(Format.dollars(after)).fontWeight(.bold).foregroundStyle(Theme.display)
                    .contentTransition(.numericText(value: Double(after)))
            }
            .font(.subheadline)
            .monospacedDigit()
        }
    }
}
