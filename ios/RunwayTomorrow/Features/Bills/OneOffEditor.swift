import SwiftData
import SwiftUI
import RunwayKit

/// A single planned purchase or windfall: concert tickets, a bonus, a car repair.
struct OneOffEditor: View {
    @Environment(\.modelContext) private var context
    @Environment(\.dismiss) private var dismiss
    @Query(filter: #Predicate<AccountRecord> { !$0.archived }, sort: \AccountRecord.sortOrder)
    private var accounts: [AccountRecord]

    let transaction: TransactionRecord?

    @State private var amount: Decimal
    @State private var title: String
    @State private var direction: TxnDirection
    @State private var date: Date
    @State private var accountId: String
    @State private var confirmingDelete = false

    init(transaction: TransactionRecord?) {
        self.transaction = transaction
        _amount = State(initialValue: Decimal(cents: transaction?.amountCents ?? 0))
        _title = State(initialValue: transaction?.title ?? "")
        _direction = State(initialValue: transaction.flatMap { TxnDirection(rawValue: $0.directionRaw) } ?? .outflow)
        _date = State(initialValue: (transaction.flatMap { Day(iso: $0.dateISO) } ?? Day.today().adding(days: 7)).date())
        _accountId = State(initialValue: transaction?.accountId ?? "")
    }

    private static let directions: [Choice<TxnDirection>] = [
        Choice(value: .outflow, label: "Spending", symbol: "bag.fill"),
        Choice(value: .inflow, label: "Money in", symbol: "gift.fill"),
    ]

    private var isIn: Bool { direction == .inflow }

    /// Money in lands in cash; spending can go on a card.
    private var options: [AccountRecord] {
        accounts.filter { r in
            guard let k = AccountKind(rawValue: r.kindRaw) else { return false }
            return isIn ? !k.isLiability : k != .loan
        }
    }

    private var resolvedAccountId: String {
        options.contains { $0.id == accountId } ? accountId : (options.first?.id ?? "")
    }

    private var isOnCard: Bool {
        accounts.first { $0.id == resolvedAccountId }?.kindRaw == AccountKind.creditCard.rawValue
    }

    private var canSave: Bool {
        !title.trimmingCharacters(in: .whitespaces).isEmpty && amount > 0 && !resolvedAccountId.isEmpty
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    AmountField(caption: isIn ? "Coming in" : "Cost", amount: $amount, tint: isIn ? Theme.inflow : Theme.display)
                }
                .listRowBackground(Color.clear)

                Section {
                    TextField("Name", text: $title, prompt: Text(isIn ? "e.g. Tax refund" : "e.g. Concert tickets"))
                        .font(.body.weight(.semibold))
                    ChoiceChips(choices: Self.directions, selection: $direction)
                        .listRowInsets(EdgeInsets(top: 10, leading: 16, bottom: 10, trailing: 0))
                }
                .listRowBackground(Theme.surface)

                Section {
                    DatePicker(selection: $date, in: Day.today().date()..., displayedComponents: .date) {
                        Label("On", systemImage: "calendar")
                    }
                    Picker(selection: $accountId) {
                        ForEach(options) { Text($0.name).tag($0.id) }
                    } label: {
                        Label(isIn ? "Paid into" : "Paid from", systemImage: "building.columns.fill")
                    }
                }
                .listRowBackground(Theme.surface)

                Section {
                    ImpactCard { input in
                        input.transactions.removeAll { $0.id == transaction?.id }
                        guard amount > 0, !resolvedAccountId.isEmpty else { return }
                        input.transactions.append(OneTimeTransaction(
                            id: transaction?.id ?? "draft", date: Day(date), amountCents: amount.cents,
                            direction: direction, accountId: resolvedAccountId, description: title, status: .planned
                        ))
                    }
                } footer: {
                    if isOnCard { Text("On a card, it's paid when that statement is due.") }
                }
                .listRowBackground(Color.clear)
                .listRowInsets(EdgeInsets())

                if transaction != nil {
                    Section {
                        Button(role: .destructive) { confirmingDelete = true } label: {
                            Label("Delete", systemImage: "trash")
                        }
                    }
                    .listRowBackground(Theme.surface)
                }
            }
            .runwayForm()
            .tint(Theme.brand)
            .navigationTitle(transaction == nil ? "New one-off" : "Edit one-off")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel", systemImage: "xmark") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save", systemImage: "checkmark") { save() }
                        .disabled(!canSave)
                }
            }
            .confirmationDialog("Delete \(title)?", isPresented: $confirmingDelete, titleVisibility: .visible) {
                Button("Delete", role: .destructive) { delete() }
            }
            .onAppear {
                if accountId.isEmpty { accountId = resolvedAccountId }
            }
        }
        .presentationDragIndicator(.visible)
    }

    private func save() {
        let record: TransactionRecord
        if let transaction {
            record = transaction
        } else {
            record = TransactionRecord(id: UUID().uuidString, dateISO: "", amountCents: 0, directionRaw: "out", accountId: "", title: "", statusRaw: TxnStatus.planned.rawValue)
            context.insert(record)
        }
        record.title = title.trimmingCharacters(in: .whitespaces)
        record.amountCents = amount.cents
        record.directionRaw = direction.rawValue
        record.dateISO = Day(date).iso
        record.accountId = resolvedAccountId
        try? context.save()
        dismiss()
    }

    private func delete() {
        if let transaction { context.delete(transaction) }
        try? context.save()
        dismiss()
    }
}
