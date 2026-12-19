import SwiftData
import SwiftUI
import RunwayKit

/// Add or edit something that repeats: pay, a bill, a subscription, savings.
struct RuleEditor: View {
    @Environment(\.modelContext) private var context
    @Environment(\.dismiss) private var dismiss
    @Query(filter: #Predicate<AccountRecord> { !$0.archived }, sort: \AccountRecord.sortOrder)
    private var accounts: [AccountRecord]

    let rule: RuleRecord?
    @Query private var transactionRecords: [TransactionRecord]
    /// "My pay varies": the amount this paycheck is planned at (PayVariesStore, the website's pay_varies).
    @AppStorage(PayVariesStore.key) private var floorsData = Data()
    @State private var floorDraft: Decimal = 0

    @State private var amount: Decimal
    @State private var name: String
    @State private var kind: RuleKind
    @State private var frequency: Frequency
    @State private var nextDate: Date
    @State private var firstDay: Int
    @State private var secondDay: Int
    @State private var accountId: String
    @State private var toAccountId: String
    @State private var varies: Bool
    @State private var paused: Bool
    @State private var confirmingDelete = false

    private let originalNext: Day

    /// A new repeating item filled in from something that already happened ("Make repeating").
    struct Prefill {
        var name: String
        var amountCents: Cents
        var kind: RuleKind
        var accountId: String
        var next: Day
        var frequency: Frequency = .monthly
        var varies = false
    }

    init(rule: RuleRecord?, prefill: Prefill? = nil) {
        self.rule = rule
        let today = Day.today()
        let kind = rule.flatMap { RuleKind(rawValue: $0.kindRaw) } ?? prefill?.kind ?? .bill
        let next = rule.flatMap(EngineMapping.rule).flatMap { Scheduler.next(of: $0, overrides: [], from: today)?.date } ?? prefill?.next ?? today
        originalNext = next
        _amount = State(initialValue: Decimal(cents: rule?.amountCents ?? prefill?.amountCents ?? 0))
        _name = State(initialValue: rule?.name ?? prefill?.name ?? "")
        _kind = State(initialValue: kind)
        _frequency = State(initialValue: rule.flatMap { Frequency(rawValue: $0.frequencyRaw) } ?? prefill?.frequency ?? .monthly)
        _nextDate = State(initialValue: next.date())
        _firstDay = State(initialValue: rule?.dayOfMonth ?? prefill?.next.dayOfMonth ?? 1)
        _secondDay = State(initialValue: rule?.secondDayOfMonth ?? 15)
        _accountId = State(initialValue: rule?.accountId ?? prefill?.accountId ?? "")
        _toAccountId = State(initialValue: rule?.toAccountId ?? "")
        _varies = State(initialValue: rule?.isEstimate ?? prefill?.varies ?? false)
        _paused = State(initialValue: !(rule?.active ?? true))
    }

    private static let kinds: [Choice<RuleKind>] = [
        Choice(value: .income, label: "Pay", symbol: ItemStyle.symbol(kind: .income, category: nil)),
        Choice(value: .bill, label: "Bill", symbol: ItemStyle.symbol(kind: .bill, category: nil)),
        Choice(value: .subscription, label: "Subscription", symbol: ItemStyle.symbol(kind: .subscription, category: nil)),
        Choice(value: .savingsTransfer, label: "Savings", symbol: ItemStyle.symbol(kind: .savingsTransfer, category: nil)),
        Choice(value: .loanPayment, label: "Loan", symbol: ItemStyle.symbol(kind: .loanPayment, category: nil)),
    ]

    private static let frequencies: [Choice<Frequency>] = [
        Choice(value: .monthly, label: "Monthly", symbol: "calendar"),
        Choice(value: .semimonthly, label: "Twice a month", symbol: "calendar.day.timeline.left"),
        Choice(value: .biweekly, label: "Every 2 weeks", symbol: "arrow.trianglehead.2.clockwise"),
        Choice(value: .weekly, label: "Weekly", symbol: "7.circle"),
        Choice(value: .once, label: "Once", symbol: "1.circle"),
    ]

    private var isIncome: Bool { kind == .income }

    /// Pay lands in cash accounts; bills can come out of cash or a card.
    private var fromAccounts: [AccountRecord] {
        accounts.filter { r in
            guard let k = AccountKind(rawValue: r.kindRaw) else { return false }
            if isIncome || kind == .savingsTransfer || kind == .loanPayment { return !k.isLiability }
            return k != .loan
        }
    }

    private var toAccounts: [AccountRecord] {
        accounts.filter { r in
            guard let k = AccountKind(rawValue: r.kindRaw) else { return false }
            if kind == .loanPayment { return k == .loan }
            return k == .savings || (!k.isLiability && !r.isSpendable)
        }
    }

    private var needsDestination: Bool { kind == .savingsTransfer || kind == .loanPayment }

    private var canSave: Bool {
        !name.trimmingCharacters(in: .whitespaces).isEmpty && amount > 0 && !resolvedAccountId.isEmpty
    }

    private var resolvedAccountId: String {
        if fromAccounts.contains(where: { $0.id == accountId }) { return accountId }
        return fromAccounts.first?.id ?? ""
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    AmountField(caption: isIncome ? "Each payment" : "Each time", amount: $amount, tint: isIncome ? Theme.inflow : Theme.display)
                }
                .listRowBackground(Color.clear)

                Section {
                    TextField("Name", text: $name, prompt: Text(isIncome ? "e.g. Paycheck" : "e.g. Rent"))
                        .font(.body.weight(.semibold))
                    ChoiceChips(choices: Self.kinds, selection: $kind)
                        .listRowInsets(EdgeInsets(top: 10, leading: 16, bottom: 10, trailing: 0))
                }
                .listRowBackground(Theme.surface)

                Section("How often") {
                    ChoiceChips(choices: Self.frequencies, selection: $frequency)
                        .listRowInsets(EdgeInsets(top: 10, leading: 16, bottom: 10, trailing: 0))
                    if frequency == .semimonthly {
                        Picker(selection: $firstDay) { dayOptions } label: { Label("First", systemImage: "1.circle") }
                        Picker(selection: $secondDay) { dayOptions } label: { Label("Second", systemImage: "2.circle") }
                    } else {
                        DatePicker(selection: $nextDate, displayedComponents: .date) {
                            Label(frequency == .once ? "On" : "Next on", systemImage: "calendar")
                        }
                    }
                }
                .listRowBackground(Theme.surface)

                Section {
                    Picker(selection: $accountId) {
                        ForEach(fromAccounts) { Text($0.name).tag($0.id) }
                    } label: {
                        Label(isIncome ? "Paid into" : "Paid from", systemImage: "building.columns.fill")
                    }
                    if needsDestination {
                        Picker(selection: $toAccountId) {
                            Text("Not set").tag("")
                            ForEach(toAccounts) { Text($0.name).tag($0.id) }
                        } label: {
                            Label(kind == .loanPayment ? "Loan" : "Saved into", systemImage: "arrow.right.circle.fill")
                        }
                    }
                    // A paycheck you already have uses "My pay varies" below instead (same as the website).
                    if !(isIncome && rule != nil) {
                        Toggle(isOn: $varies) {
                            Label("Amount varies", systemImage: "plusminus.circle.fill")
                        }
                    }
                    if rule != nil {
                        Toggle(isOn: $paused) {
                            Label("Paused", systemImage: "pause.circle.fill")
                        }
                    }
                }
                .listRowBackground(Theme.surface)
                .tint(Theme.brand)

                if isIncome, let rule {
                    payVariesSection(rule)
                }

                Section {
                    ImpactCard { input in
                        input.rules.removeAll { $0.id == rule?.id }
                        if let draft = draftRule() { input.rules.append(draft) }
                    }
                }
                .listRowBackground(Color.clear)
                .listRowInsets(EdgeInsets())

                if rule != nil {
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
            .navigationTitle(rule == nil ? "New" : name.isEmpty ? "Edit" : name)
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
            .confirmationDialog("Delete \(name)?", isPresented: $confirmingDelete, titleVisibility: .visible) {
                Button("Delete", role: .destructive) { delete() }
            } message: {
                Text("It leaves your forecast from today on.")
            }
            .onAppear {
                if accountId.isEmpty { accountId = resolvedAccountId }
            }
        }
        .presentationDragIndicator(.visible)
    }

    @ViewBuilder
    private var dayOptions: some View {
        ForEach(1...28, id: \.self) { Text("The \(Format.ordinal($0))").tag($0) }
        Text("Last day of the month").tag(-1)
    }

    /// The lowest of your recent paychecks for it, to suggest (as the website's lowestRecentPay).
    private func lowestRecent(_ rule: RuleRecord) -> PayVaries.Lowest? {
        guard let r = EngineMapping.rule(rule) else { return nil }
        return PayVaries.lowestRecent(transactionRecords.compactMap(EngineMapping.transaction), today: Day.today(), rule: r)
    }

    /// "My pay varies": plan this paycheck at a lower amount you choose, so the forecast, today's limit and
    /// "Can I afford it?" hold even in a short month (as on the website's paycheck sheet).
    @ViewBuilder private func payVariesSection(_ rule: RuleRecord) -> some View {
        let floor = PayVariesStore.decode(floorsData)[rule.id]
        let suggest = lowestRecent(rule)
        Section {
            Toggle(isOn: Binding(
                get: { floor != nil },
                set: { on in
                    let start = suggest?.cents ?? Cents((Double(rule.amountCents) * 0.8).rounded())
                    if on { floorDraft = Decimal(start) / 100 }
                    PayVariesStore.set(rule.id, cents: on ? start : nil)
                }
            )) {
                Label("My pay varies", systemImage: "chart.line.downtrend.xyaxis")
            }
            if floor != nil {
                HStack {
                    Text("Plan on")
                    Spacer()
                    TextField("Amount", value: $floorDraft, format: .currency(code: "USD").precision(.fractionLength(0)))
                        .keyboardType(.decimalPad)
                        .multilineTextAlignment(.trailing)
                        .frame(maxWidth: 140)
                        .onSubmit { if floorDraft.cents > 0 { PayVariesStore.set(rule.id, cents: floorDraft.cents) } }
                }
                .onAppear { if let floor { floorDraft = Decimal(floor) / 100 } }
            }
        } footer: {
            if let floor {
                Text("Planned at \(Format.dollars(floor)) a check (usually \(Format.dollars(rule.amountCents))). Your forecast, today's limit and Can I afford it? use the lower amount.")
            } else if let suggest {
                Text("Your lowest of the last \(suggest.count) checks was \(Format.dollars(suggest.cents)). Plan on that so a short month never surprises you.")
            } else {
                Text("Plan on a lower amount so a short month never surprises you.")
            }
        }
        .listRowBackground(Theme.surface)
        .tint(Theme.brand)
    }

    private func save() {
        // A changed "Plan on" amount is kept even if you didn't press return.
        if let rule, PayVariesStore.load()[rule.id] != nil, floorDraft.cents > 0 { PayVariesStore.set(rule.id, cents: floorDraft.cents) }
        let record: RuleRecord
        if let rule {
            record = rule
        } else {
            record = RuleRecord(id: UUID().uuidString, name: "", kindRaw: kind.rawValue, amountCents: 0, accountId: "", frequencyRaw: frequency.rawValue, startISO: Day.today().iso)
            record.weekendAdjustRaw = kind == .income ? WeekendAdjust.before.rawValue : nil
            context.insert(record)
        }
        let schedule = draftSchedule()
        record.name = name.trimmingCharacters(in: .whitespaces)
        record.kindRaw = kind.rawValue
        record.amountCents = amount.cents
        record.accountId = resolvedAccountId
        record.toAccountId = needsDestination && !toAccountId.isEmpty ? toAccountId : nil
        record.isEstimate = varies
        record.active = !paused
        record.frequencyRaw = frequency.rawValue

        record.startISO = schedule.start.iso
        record.dayOfMonth = schedule.dayOfMonth
        record.secondDayOfMonth = schedule.secondDayOfMonth
        try? context.save()
        dismiss()
    }

    /// The schedule as it will be saved. An untouched date keeps the original anchor (e.g. "last day of the month").
    private func draftSchedule() -> (start: Day, dayOfMonth: Int?, secondDayOfMonth: Int?) {
        let picked = Day(nextDate)
        let frequencyChanged = rule.map { $0.frequencyRaw != frequency.rawValue } ?? true
        let original = rule.flatMap { Day(iso: $0.startISO) } ?? Day.today()
        let moved = frequencyChanged || picked != originalNext
        switch frequency {
        case .semimonthly:
            return (frequencyChanged ? Day.today() : original, firstDay, secondDay)
        case .monthly:
            if moved { return (picked, picked.dayOfMonth, nil) }
            return (original, rule?.dayOfMonth, nil)
        case .weekly, .biweekly, .once:
            return (moved ? picked : original, nil, nil)
        }
    }

    /// What the forecast would use if you saved now.
    private func draftRule() -> RecurringRule? {
        guard amount > 0, !resolvedAccountId.isEmpty, !paused else { return nil }
        let s = draftSchedule()
        return RecurringRule(
            id: rule?.id ?? "draft", name: name, kind: kind, amountCents: amount.cents, accountId: resolvedAccountId,
            toAccountId: needsDestination && !toAccountId.isEmpty ? toAccountId : nil, category: rule?.category,
            schedule: Schedule(
                frequency: frequency, startDate: s.start, dayOfMonth: s.dayOfMonth, secondDayOfMonth: s.secondDayOfMonth,
                weekendAdjust: rule.flatMap { $0.weekendAdjustRaw.flatMap(WeekendAdjust.init(rawValue:)) } ?? (kind == .income ? .before : nil)
            ),
            isEstimate: varies
        )
    }

    private func delete() {
        if let rule { context.delete(rule) }
        try? context.save()
        dismiss()
    }
}
