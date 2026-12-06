import SwiftData
import SwiftUI
import RunwayKit

/// Add or edit a card statement, as the website's statement form: closing and due dates, the balance,
/// the minimum, and what's already paid (the rest is planned as a payment on the due date).
struct StatementEditor: View {
    @Environment(\.modelContext) private var context
    @Environment(\.dismiss) private var dismiss
    @Query private var statements: [StatementRecord]

    let card: AccountRecord
    let statement: StatementRecord?

    @State private var balance: Decimal
    @State private var closing: Date
    @State private var due: Date
    @State private var minimum: Decimal
    @State private var paid: Decimal

    init(card: AccountRecord, statement: StatementRecord?) {
        self.card = card
        self.statement = statement
        let today = Day.today()
        // A new one starts at the last close and its due date, from the card's settings.
        // A setting of -1 is the last day of the month.
        func on(_ d: Day, _ n: Int) -> Bool { n < 0 ? d.adding(days: 1).month != d.month : d.dayOfMonth == min(max(n, 1), 28) }
        let closeDay = card.statementCloseDay ?? 20
        var close = today
        while !on(close, closeDay) { close = close.adding(days: -1) }
        let dueDay = card.paymentDueDay ?? 15
        var dueDefault = close.adding(days: 1)
        while !on(dueDefault, dueDay) { dueDefault = dueDefault.adding(days: 1) }
        _balance = State(initialValue: Decimal(cents: statement?.balanceCents ?? 0))
        _closing = State(initialValue: (statement.flatMap { Day(iso: $0.closingISO) } ?? close).date())
        _due = State(initialValue: (statement.flatMap { Day(iso: $0.dueISO) } ?? dueDefault).date())
        _minimum = State(initialValue: Decimal(cents: statement?.minimumDueCents ?? 0))
        _paid = State(initialValue: Decimal(cents: statement?.paidCents ?? 0))
    }

    /// The website's checks: due after closing, paid no more than the balance.
    private var problem: String? {
        if balance <= 0 { return nil }
        if Day(due) <= Day(closing) { return "The due date must be after the closing date." }
        if paid > balance { return "Paid can't be more than the statement balance." }
        return nil
    }

    private var canSave: Bool { balance > 0 && problem == nil }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    AmountField(caption: "Statement balance", amount: $balance, autofocus: statement == nil)
                }
                .listRowBackground(Color.clear)

                Section {
                    DatePicker(selection: $closing, displayedComponents: .date) {
                        Label("Closed on", systemImage: "calendar")
                    }
                    DatePicker(selection: $due, displayedComponents: .date) {
                        Label("Payment due", systemImage: "calendar.badge.clock")
                    }
                } footer: {
                    if let problem { Text(problem).foregroundStyle(Theme.danger) }
                }
                .listRowBackground(Theme.surface)

                Section {
                    money("Minimum due", symbol: "arrow.down.to.line", value: $minimum, prompt: "Optional")
                    money("Already paid", symbol: "checkmark.circle", value: $paid, prompt: "$0")
                } footer: {
                    Text("Whatever you haven't paid yet is planned as a payment on the due date.")
                }
                .listRowBackground(Theme.surface)
            }
            .runwayForm()
            .tint(Theme.brand)
            .navigationTitle(statement == nil ? "\(card.name) statement" : "Edit statement")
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
        }
        .presentationDragIndicator(.visible)
    }

    private func money(_ title: String, symbol: String, value: Binding<Decimal>, prompt: String) -> some View {
        LabeledContent {
            TextField(prompt, value: value, format: .currency(code: "USD").precision(.fractionLength(0...2)))
                .keyboardType(.decimalPad)
                .multilineTextAlignment(.trailing)
        } label: {
            Label(title, systemImage: symbol)
        }
    }

    private func save() {
        let closeISO = Day(closing).iso
        // As the website: one statement per card and closing date (a new one with the same date replaces it).
        let record = statement
            ?? statements.first { $0.accountId == card.id && $0.closingISO == closeISO }
            ?? {
                let r = StatementRecord(id: UUID().uuidString, accountId: card.id, closingISO: closeISO, balanceCents: 0, dueISO: "", paidCents: 0, statusRaw: "unpaid")
                context.insert(r)
                return r
            }()
        let cents = balance.cents
        let paidCents = paid.cents
        record.closingISO = closeISO
        record.dueISO = Day(due).iso
        record.balanceCents = cents
        record.minimumDueCents = minimum > 0 ? minimum.cents : nil
        record.paidCents = paidCents
        record.statusRaw = (paidCents >= cents ? StatementStatus.paid : paidCents > 0 ? .partial : .unpaid).rawValue
        try? context.save()
        dismiss()
    }
}
