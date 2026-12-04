import SwiftData
import SwiftUI
import RunwayKit

/// Add or edit an account. Changing the balance stamps it as today's.
struct AccountEditor: View {
    @Environment(\.modelContext) private var context
    @Environment(\.dismiss) private var dismiss
    @Query(filter: #Predicate<AccountRecord> { !$0.archived }, sort: \AccountRecord.sortOrder)
    private var accounts: [AccountRecord]

    let account: AccountRecord?

    @State private var name: String
    @State private var kind: AccountKind
    @State private var balance: Decimal
    @State private var spendable: Bool
    @State private var closeDay: Int
    @State private var dueDay: Int
    @State private var payFromId: String
    @State private var payInFull: Bool
    @State private var limit: Decimal
    @State private var confirmingRemove = false

    init(account: AccountRecord?) {
        self.account = account
        let kind = account.flatMap { AccountKind(rawValue: $0.kindRaw) } ?? .checking
        _name = State(initialValue: account?.name ?? "")
        _kind = State(initialValue: kind)
        _balance = State(initialValue: Decimal(cents: account?.balanceCents ?? 0))
        _spendable = State(initialValue: account?.isSpendable ?? true)
        _closeDay = State(initialValue: account?.statementCloseDay ?? 20)
        _dueDay = State(initialValue: account?.paymentDueDay ?? 15)
        _payFromId = State(initialValue: account?.paymentAccountId ?? "")
        _payInFull = State(initialValue: account?.payInFull ?? true)
        _limit = State(initialValue: Decimal(cents: account?.creditLimitCents ?? 0))
    }

    private static let kinds: [Choice<AccountKind>] = AccountKind.allCases.map {
        Choice(value: $0, label: ItemStyle.name(account: $0), symbol: ItemStyle.symbol(account: $0))
    }

    private var cashAccounts: [AccountRecord] {
        accounts.filter { r in
            guard let k = AccountKind(rawValue: r.kindRaw) else { return false }
            return !k.isLiability && r.id != account?.id
        }
    }

    private var canSave: Bool { !name.trimmingCharacters(in: .whitespaces).isEmpty }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    AmountField(caption: kind.isLiability ? "Amount owed" : "Balance today", amount: $balance)
                }
                .listRowBackground(Color.clear)

                Section {
                    TextField("Name", text: $name, prompt: Text(kind == .creditCard ? "e.g. Visa" : "e.g. Everyday checking"))
                        .font(.body.weight(.semibold))
                        .submitLabel(.done)
                    ChoiceChips(choices: Self.kinds, selection: $kind)
                        .listRowInsets(EdgeInsets(top: 10, leading: 16, bottom: 10, trailing: 0))
                }
                .listRowBackground(Theme.surface)

                if !kind.isLiability {
                    Section {
                        Toggle(isOn: $spendable) {
                            Label("Counts as spendable cash", systemImage: "checkmark.circle.fill")
                        }
                        .tint(Theme.brand)
                    } footer: {
                        Text("Turn off for money that's set aside, like savings you don't touch.")
                    }
                    .listRowBackground(Theme.surface)
                }

                if kind == .creditCard {
                    Section("Card") {
                        Picker(selection: $closeDay) { dayOptions } label: {
                            Label("Statement closes", systemImage: "calendar")
                        }
                        Picker(selection: $dueDay) { dayOptions } label: {
                            Label("Payment due", systemImage: "calendar.badge.clock")
                        }
                        Picker(selection: $payFromId) {
                            Text("Not set").tag("")
                            ForEach(cashAccounts) { Text($0.name).tag($0.id) }
                        } label: {
                            Label("Paid from", systemImage: "building.columns.fill")
                        }
                        Toggle(isOn: $payInFull) {
                            Label("Pay the full statement", systemImage: "checkmark.seal.fill")
                        }
                        .tint(Theme.brand)
                        LabeledContent {
                            TextField("Optional", value: $limit, format: .currency(code: "USD").precision(.fractionLength(0)))
                                .keyboardType(.decimalPad)
                                .multilineTextAlignment(.trailing)
                        } label: {
                            Label("Credit limit", systemImage: "gauge.with.dots.needle.50percent")
                        }
                    }
                    .listRowBackground(Theme.surface)
                }

                if account != nil {
                    Section {
                        Button(role: .destructive) { confirmingRemove = true } label: {
                            Label("Remove account", systemImage: "trash")
                        }
                    }
                    .listRowBackground(Theme.surface)
                }
            }
            .runwayForm()
            .tint(Theme.brand)
            .navigationTitle(account == nil ? "New account" : "Edit account")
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
            .confirmationDialog("Remove \(name)?", isPresented: $confirmingRemove, titleVisibility: .visible) {
                Button("Remove account", role: .destructive) { remove() }
            } message: {
                Text("It leaves your forecast. Bills paid from it stop counting.")
            }
        }
        .presentationDragIndicator(.visible)
    }

    @ViewBuilder
    private var dayOptions: some View {
        ForEach(1...28, id: \.self) { Text("The \(Format.ordinal($0))").tag($0) }
        Text("Last day of the month").tag(-1)
    }

    private func save() {
        let record: AccountRecord
        if let account {
            record = account
        } else {
            let next = (accounts.map(\.sortOrder).max() ?? -1) + 1
            record = AccountRecord(id: UUID().uuidString, name: "", kindRaw: kind.rawValue, balanceCents: nil, balanceAsOfISO: nil, isSpendable: true, sortOrder: next)
            context.insert(record)
        }
        let cents = balance.cents
        record.name = name.trimmingCharacters(in: .whitespaces)
        record.kindRaw = kind.rawValue
        record.isSpendable = kind.isLiability ? false : spendable
        if record.balanceCents != cents || record.balanceAsOfISO == nil {
            record.balanceCents = cents
            record.balanceAsOfISO = Day.today().iso
        }
        if kind == .creditCard {
            record.statementCloseDay = closeDay
            record.paymentDueDay = dueDay
            record.paymentAccountId = payFromId.isEmpty ? nil : payFromId
            record.payInFull = payInFull
            record.creditLimitCents = limit > 0 ? limit.cents : nil
        }
        try? context.save()
        dismiss()
    }

    private func remove() {
        account?.archived = true
        try? context.save()
        dismiss()
    }
}
