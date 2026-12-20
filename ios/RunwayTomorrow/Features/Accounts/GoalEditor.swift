import SwiftData
import SwiftUI
import RunwayKit

/// Add or edit a goal, as the website's goal form: what it's for, where the money is held, the target
/// (and when by), what you add each month, and whether it's protected.
struct GoalEditor: View {
    @Environment(\.modelContext) private var context
    @Environment(\.dismiss) private var dismiss
    @Query(filter: #Predicate<AccountRecord> { !$0.archived }, sort: \AccountRecord.sortOrder)
    private var accounts: [AccountRecord]
    @Query private var rules: [RuleRecord]

    let goal: GoalRecord?
    /// Its progress (Accounts' goal line), shown above the form, as on the website.
    var line: GoalLine? = nil
    /// Whether saving this much more a month fits your usual line (GoalFit), worked out off the main thread.
    var fitFor: (@Sendable (Cents) -> GoalFit?)? = nil
    @State private var fit: GoalFit?

    @State private var name: String
    @State private var kind: GoalKind
    @State private var accountId: String
    @State private var target: Decimal
    @State private var hasDate: Bool
    @State private var date: Date
    @State private var monthly: Decimal
    @State private var isProtected: Bool
    @State private var confirmingDelete = false
    @State private var openedAccount: AccountRecord?

    init(goal: GoalRecord?, line: GoalLine? = nil, fitFor: (@Sendable (Cents) -> GoalFit?)? = nil) {
        self.goal = goal
        self.line = line
        self.fitFor = fitFor
        _name = State(initialValue: goal?.name ?? "")
        _kind = State(initialValue: goal.flatMap { GoalKind(rawValue: $0.kindRaw) } ?? .wedding)
        _accountId = State(initialValue: goal?.accountId ?? "")
        _target = State(initialValue: Decimal(cents: goal?.targetCents ?? 0))
        let day = goal?.targetISO.flatMap(Day.init(iso:))
        _hasDate = State(initialValue: day != nil)
        _date = State(initialValue: (day ?? Day.today().adding(days: 365)).date())
        _monthly = State(initialValue: Decimal(cents: goal?.monthlyContributionCents ?? 0))
        // New goals start protected, as on the website.
        _isProtected = State(initialValue: goal?.isProtected ?? true)
    }

    private static let kinds: [Choice<GoalKind>] = [
        Choice(value: .wedding, label: "Wedding", symbol: "heart.fill"),
        Choice(value: .emergency, label: "Emergency fund", symbol: "lifepreserver.fill"),
        Choice(value: .debt, label: "Debt payoff", symbol: "arrow.down.right.circle.fill"),
        Choice(value: .other, label: "Other", symbol: "target"),
    ]

    /// Goal money sits in cash or savings, never a card or loan.
    private var holders: [AccountRecord] {
        accounts.filter { !(AccountKind(rawValue: $0.kindRaw) ?? .checking).isLiability }
    }

    private var held: AccountRecord? { holders.first { $0.id == accountId } }

    /// Saved, what's going in, and what it takes to get there on time (the website's goal detail).
    private func progress(_ goal: GoalRecord, _ line: GoalLine) -> some View {
        let left = max(0, goal.targetCents - line.balance)
        let by = goal.targetISO.flatMap(Day.init(iso:))
        let months = by.map { max(1, Double(Day.today().days(until: $0)) / 30.4) }
        let need = months.map { Cents((Double(left) / $0 / 100).rounded(.up)) * 100 }
        // Keep today's pace instead: roughly when it gets there, as on the website.
        let exact = by.map { Double(Day.today().days(until: $0)) / 30.4 } ?? 0
        let pace = line.reach.map { exact > 0 ? ($0 - Double(line.balance)) / exact : 0 } ?? 0
        let at: Day? = pace > 0 && Double(left) / pace <= 120 ? Day.today().adding(days: Int((Double(left) / pace * 30.4).rounded(.up))) : nil
        let atLabel = at.map { "\(Format.shortDate($0).split(separator: " ").first ?? "") \($0.year)" }
        // Can you afford the monthly amount? The extra past today's pace (as on the website).
        let onTrack = line.reach.map { Cents($0.rounded()) >= goal.targetCents } ?? false
        let extra: Cents = need.map { left > 0 && !onTrack ? max(0, $0 - ForecastEngine.jsRound(max(0, pace) / 100) * 100) : 0 } ?? 0
        return Section {
            VStack(alignment: .leading, spacing: 6) {
                Text("\(Format.dollars(line.balance)) saved of \(Format.dollars(goal.targetCents)) · \(Format.dollars(left)) to go")
                    .font(.subheadline.weight(.semibold))
                if let next = line.next {
                    Text("Next in: \(Format.dollars(next.cents)) on \(Format.shortDate(next.date))")
                }
                if let need, let by, left > 0 {
                    // One story, as on the website: how short at today's pace, and what makes it.
                    if let reach = line.reach, Cents(reach.rounded()) >= goal.targetCents {
                        Text("On track for \(Format.shortDate(by)) at your current pace.")
                    } else {
                        Text((line.reach.map { "At your current pace\(pace >= 100 ? " (about \(Format.dollars(ForecastEngine.jsRound(pace / 100) * 100)) a month)" : "") you'll be \(Format.dollars(goal.targetCents - Cents($0.rounded()))) short by \(Format.shortDate(by)). " } ?? "")
                             + "Save about \(Format.dollars(need)) a month to make it" + ((kind == .wedding ? nil : atLabel).map { ", or keep your pace and aim for \($0)." } ?? "."))
                    }
                    if let fit, fit.extraCents == extra {
                        let floor = fit.floorCents
                        if fit.fits {
                            Text("\(Text("That fits.").foregroundStyle(Theme.brand).fontWeight(.semibold)) Saving \(Format.dollars(fit.extraCents)) more a month keeps your balance at least \(Format.dollars(fit.low.cents - floor)) above your \(Format.dollars(floor)) minimum. It's about \(Format.dollars(fit.perDayCents)) a day less to spend.")
                        } else {
                            Text("\(Text("That doesn't fit yet.").foregroundStyle(Theme.warn).fontWeight(.semibold)) Saving \(Format.dollars(fit.extraCents)) more a month would take your balance to \(Format.dollars(fit.low.cents)) on \(Format.shortDate(fit.low.date)), under your \(Format.dollars(floor)) minimum." + ((fit.mostCents ?? 0) > 0 ? " The most that fits right now is \(Format.dollars(fit.mostCents ?? 0)) more a month." : ""))
                        }
                    }
                    // The next step, one tap (as on the website): save what fits, all of it or the most that fits now.
                    if let fit, fit.extraCents == extra, (fit.fits ? fit.extraCents : fit.mostCents ?? 0) > 0 {
                        let more = fit.fits ? fit.extraCents : fit.mostCents ?? 0
                        Button("Save \(Format.dollars(more)) more a month", systemImage: "plus.circle.fill") { raiseSaving(goal, by: more) }
                            .font(.footnote.weight(.semibold))
                            .tint(Theme.brand)
                            .padding(.top, 2)
                    }
                    // One tap to act on it (as on the website): move the date to when today's pace gets there, then Save.
                    // A wedding's date is fixed: no moving it.
                    if kind != .wedding, let at, let atLabel, line.reach.map({ Cents($0.rounded()) < goal.targetCents }) ?? false {
                        Button("Move the date to \(atLabel)", systemImage: "calendar") {
                            withAnimation(.smooth) { hasDate = true; date = at.date() }
                        }
                        .font(.footnote.weight(.semibold))
                        .tint(Theme.brand)
                        .padding(.top, 2)
                    }
                }
            }
            .font(.footnote)
            .foregroundStyle(.secondary)
            .padding(.vertical, 4)
            .task(id: extra) {
                guard extra > 0, let fitFor else { fit = nil; return }
                fit = await Task.detached(priority: .userInitiated) { fitFor(extra) }.value
            }
        }
    }

    private var canSave: Bool { !name.trimmingCharacters(in: .whitespaces).isEmpty && target.cents >= 1 }

    var body: some View {
        NavigationStack {
            Form {
                if let goal, let line { progress(goal, line) }
                Section {
                    AmountField(caption: "Target", amount: $target, autofocus: goal == nil)
                }
                .listRowBackground(Color.clear)

                Section {
                    TextField("Goal", text: $name, prompt: Text("e.g. Wedding"))
                        .font(.body.weight(.semibold))
                        .submitLabel(.done)
                        .onChange(of: name) { _, new in if new.count > 60 { name = String(new.prefix(60)) } }
                    ChoiceChips(choices: Self.kinds, selection: $kind)
                        .listRowInsets(EdgeInsets(top: 10, leading: 16, bottom: 10, trailing: 0))
                }
                .listRowBackground(Theme.surface)

                Section {
                    Picker(selection: $accountId) {
                        Text("Not linked yet").tag("")
                        ForEach(holders) { Text($0.name).tag($0.id) }
                    } label: {
                        Label("Held in", systemImage: "building.columns.fill")
                    }
                    if let held {
                        Button { openedAccount = held } label: {
                            LabeledContent {
                                Text(held.balanceCents.map(Format.dollars) ?? "—").monospacedDigit()
                            } label: {
                                Label("Update its balance", systemImage: "arrow.clockwise")
                            }
                        }
                    }
                } footer: {
                    Text("Keep goal money in its own savings account, so it's never mistaken for money you can spend.")
                }
                .listRowBackground(Theme.surface)

                Section {
                    Toggle(isOn: $hasDate.animation(.snappy)) {
                        Label("Target date", systemImage: "flag.checkered")
                    }
                    if hasDate {
                        DatePicker(selection: $date, displayedComponents: .date) {
                            Label("By", systemImage: "calendar")
                        }
                    }
                    LabeledContent {
                        TextField("Optional", value: $monthly, format: .currency(code: "USD").precision(.fractionLength(0...2)))
                            .keyboardType(.decimalPad)
                            .multilineTextAlignment(.trailing)
                    } label: {
                        Label("Each month", systemImage: "arrow.triangle.2.circlepath")
                    }
                } footer: {
                    Text("How much you'll add each month. It's set aside for you automatically, unless a repeating transfer already does it.")
                }
                .listRowBackground(Theme.surface)

                Section {
                    Toggle(isOn: $isProtected) {
                        Label("Protect this money", systemImage: "lock.fill")
                    }
                } footer: {
                    Text("When on, the app will never suggest using this money to pay for something else, even if you're short.")
                }
                .listRowBackground(Theme.surface)

                if goal != nil {
                    Section {
                        Button(role: .destructive) { confirmingDelete = true } label: {
                            Label("Delete goal", systemImage: "trash")
                        }
                    }
                    .listRowBackground(Theme.surface)
                }
            }
            .runwayForm()
            .tint(Theme.brand)
            .navigationTitle(goal == nil ? "New goal" : "Edit goal")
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
            .confirmationDialog("Delete this goal?", isPresented: $confirmingDelete, titleVisibility: .visible) {
                Button("Delete goal", role: .destructive) {
                    if let goal { context.delete(goal) }
                    try? context.save()
                    dismiss()
                }
            } message: {
                Text("The account and its money stay.")
            }
            .sheet(item: $openedAccount) { AccountDetail(account: $0) }
        }
        .presentationDragIndicator(.visible)
    }

    /// Save more a month (as the website's raiseGoalSaving): raises the repeating savings move into the goal's
    /// account by that much a month, scaled to its own schedule, or, with no move, the goal's monthly amount.
    private func raiseSaving(_ goal: GoalRecord, by extra: Cents) {
        let move = goal.accountId.flatMap { id in rules.first { $0.active && $0.kindRaw == RuleKind.savingsTransfer.rawValue && $0.toAccountId == id } }
        if let move {
            guard move.monthlyCents > 0 else { return }
            move.amountCents += Cents((Double(extra) * Double(move.amountCents) / Double(move.monthlyCents)).rounded())
        } else {
            goal.monthlyContributionCents = (goal.monthlyContributionCents ?? 0) + extra
            monthly = Decimal(cents: goal.monthlyContributionCents ?? 0)
        }
        try? context.save()
        dismiss()
    }

    private func save() {
        let record: GoalRecord
        if let goal {
            record = goal
        } else {
            record = GoalRecord(id: UUID().uuidString, name: "", kindRaw: kind.rawValue, accountId: nil, targetCents: 0)
            context.insert(record)
        }
        record.name = name.trimmingCharacters(in: .whitespaces)
        record.kindRaw = kind.rawValue
        record.accountId = accountId.isEmpty ? nil : accountId
        record.targetCents = target.cents
        record.targetISO = hasDate ? Day(date).iso : nil
        record.monthlyContributionCents = monthly > 0 ? monthly.cents : nil
        record.isProtected = isProtected
        try? context.save()
        dismiss()
    }
}
