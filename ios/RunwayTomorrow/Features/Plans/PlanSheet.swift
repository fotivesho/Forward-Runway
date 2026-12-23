import SwiftUI
import RunwayKit
import SwiftData

/// One plan, opened (advisor.tsx EventCard's pop-up): what it costs, the same answer as "Can I afford it?"
/// paid by debit or card, the other ways to make it work, and moving, skipping, changing or deleting it.
struct PlanSheet: View {
    let viewId: String
    /// This plan tips its budget this month (Today's row says the same).
    var over: Budget.Over? = nil
    /// What's left of its budget with it counted, when it fits (the website's plan sheet says the same).
    var room: Budget.Room? = nil
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            PlanStateReader { state in
                if let v = state.limits.events.first(where: { $0.id == viewId }) {
                    PlanDetail(view: v, state: state, over: over, room: room) { dismiss() }
                } else {
                    ContentUnavailableView("This plan is gone", systemImage: "calendar.badge.minus", description: Text("It was deleted or has passed."))
                }
            }
            .background(Theme.background.ignoresSafeArea())
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done", systemImage: "checkmark") { dismiss() }
                }
            }
        }
        .tint(Theme.brand)
        .presentationDragIndicator(.visible)
        .presentationBackground(Theme.background)
    }
}

private struct PlanDetail: View {
    let view: EventView
    let state: PlanState
    let over: Budget.Over?
    let room: Budget.Room?
    let close: () -> Void

    @State private var credit: Bool
    @State private var amount: Decimal = 0
    @State private var editingAmount = false
    @State private var picked: AffordAction?
    @State private var preview: AffordCheck?
    @State private var moving = false
    @State private var moveTo: Day?
    @State private var pickedMoveDate = Date.now
    @State private var confirmingDelete = false
    @State private var confirmingOption = false
    @Environment(\.modelContext) private var context

    init(view: EventView, state: PlanState, over: Budget.Over? = nil, room: Budget.Room? = nil, close: @escaping () -> Void) {
        self.view = view
        self.state = state
        self.over = over
        self.room = room
        self.close = close
        // Not picked yet and you mostly pay by card: the card answer is shown (the way it's counted), as on the website.
        let usualCard = view.event.paymentAccountId == nil && view.creditCardId.map { card in (EverydayCash.paySplit(state.input).first { $0.accountId == card }?.share ?? 0) > 0.5 } == true
        _credit = State(initialValue: view.creditCardId != nil && (view.event.paymentAccountId == view.creditCardId || usualCard))
    }

    private var event: CalendarEvent { view.event }
    private var today: Day { state.today }
    private var decided: Bool { view.advice?.userDecided == true }
    private var savedCredit: Bool { view.creditCardId != nil && event.paymentAccountId == view.creditCardId }

    /// The answer for how you'd pay: the card's when you pick credit, else debit's.
    private var check: AffordCheck? {
        view.checkCredit != nil && credit ? view.checkCredit : (view.checkDebit ?? view.check)
    }

    private var other: AffordCheck? { credit ? view.checkDebit : view.checkCredit }

    private static func rank(_ v: AffordVerdict) -> Int {
        switch v {
        case .yes: 0
        case .yesWithPlan: 1
        case .notYet: 2
        }
    }

    /// A likely cost from your own spending, unless you set the amount yourself.
    private var smart: PlanEstimate? {
        let own: Set<EstimateSource> = [.notSpending, .yourCorrection, .similarCorrection]
        if view.duplicate != nil || own.contains(view.estimate.source) || event.capCents != nil { return nil }
        let f = SmartEstimate.readTitle(event.title, fallbackCategory: event.category)
        guard f.known == true else { return nil }
        let bias = PlanResults.bias(state.input, events: state.book.events, corrections: state.book.corrections)[f.category] ?? 1
        // What your past plans with the same person or place really came to.
        let results = PlanResults.of(state.input, events: state.book.events, corrections: state.book.corrections, days: 180)
        let learned = PlanResults.learnedCost(results, title: event.title, location: event.location, eventId: event.id)
        return SmartEstimate.estimate(f, SmartEstimate.spending(state.input), bias: bias, learned: learned)
    }

    /// "Like last time": past plans with the same person or place, and what they really came to (as the website).
    private var like: LikeLastTime? {
        guard view.duplicate == nil, view.plannedCents > 0, event.date >= state.input.today else { return nil }
        let results = PlanResults.of(state.input, events: state.book.events, corrections: state.book.corrections, days: 180)
        return PlanResults.likeLastTime(results, title: event.title, location: event.location, plannedCents: view.plannedCents, eventId: event.id)
    }

    private var request: AffordRequest {
        AffordRequest(amountCents: view.plannedCents, date: event.date, paymentAccountId: view.checkCredit != nil && credit ? view.creditCardId : nil,
                      // What the plan's own check set aside (the advisor's suggestion), not the amount it now counts at.
                      reservedCents: (credit ? view.checkCredit : view.checkDebit)?.reservedCents ?? view.check?.reservedCents ?? 0, planId: event.id)
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                header
                if let dup = view.duplicate {
                    duplicateCard(dup)
                } else {
                    if view.needsCost { needCost } else { plannedAmount }
                    if let smart, !view.needsCost, abs(smart.cents - view.plannedCents) >= max(500, view.plannedCents / 10) {
                        EstimateCard(estimate: smart)
                        Button { PlanStore.setCost(event, cents: smart.cents) } label: {
                            Label("Use ~\(Format.dollars(smart.cents))", systemImage: "wand.and.stars")
                                .font(.subheadline.weight(.semibold))
                        }
                        .buttonStyle(.glass)
                    }
                    if let like, !view.needsCost {
                        VStack(alignment: .leading, spacing: 8) {
                            Text("\(Text("Like last time:").fontWeight(.semibold)) your last \(like.count) plans with \u{201C}\(like.word.prefix(1).uppercased() + like.word.dropFirst())\u{201D} came to about \(Text(Format.dollars(like.avgActualCents)).fontWeight(.semibold)) each\(like.avgPlannedCents != like.avgActualCents ? " (planned \(Format.dollars(like.avgPlannedCents)))" : "").")
                                .font(.footnote)
                                .fixedSize(horizontal: false, vertical: true)
                            if like.suggestCents != view.plannedCents {
                                Button { PlanStore.setCost(event, cents: like.suggestCents) } label: {
                                    Label("Plan \(Format.dollars(like.suggestCents)) instead of \(Format.dollars(view.plannedCents))", systemImage: "clock.arrow.circlepath")
                                        .font(.subheadline.weight(.semibold))
                                }
                                .buttonStyle(.glass)
                            }
                        }
                        .padding(12)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(Theme.info.opacity(0.12), in: .rect(cornerRadius: 14, style: .continuous))
                    }
                    if decided, event.decision == .proceed || event.decision == .cheaper || event.decision == .skip {
                        setSummary
                    }
                    if let check, !decided {
                        if view.checkCredit != nil { payWith }
                        // As the website: a plan with nothing picked is counted the way you usually pay.
                        let guessed = event.capCents == nil && event.estimateCents == nil
                        if view.checkCredit != nil, event.paymentAccountId == nil, !guessed, let card = view.creditCardId,
                           let share = EverydayCash.paySplit(state.input).first(where: { $0.accountId == card })?.share, share > 0 {
                            Text("Not picked yet: counted the way you usually pay, about \(Int((share * 100).rounded()))% on your card. The answer below is for \(credit ? "your card" : "debit"); pick one to set it.")
                                .font(.footnote)
                                .foregroundStyle(.secondary)
                        }
                        if guessed {
                            Text("This amount is our estimate. Confirm it\(view.checkCredit != nil && event.paymentAccountId == nil ? " and how you'll pay" : "") so every screen counts the real price.")
                                .font(.footnote)
                                .foregroundStyle(.secondary)
                        }
                        if let over, !view.needsCost {
                            Text(guessed
                                 ? "At our estimate, it puts \(over.category) \(Format.dollars(over.cents)) over. If the real price is lower it may fit; otherwise raise that budget or trim another."
                                 : "It puts \(over.category) \(Format.dollars(over.cents)) over. Budget shows it the same way; raise that budget or trim another to make room.")
                                .font(.footnote.weight(.semibold))
                                .foregroundStyle(Theme.warn)
                                .padding(10)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .background(Theme.warn.opacity(0.1), in: .rect(cornerRadius: 12, style: .continuous))
                        } else if let room, !view.needsCost {
                            Text("\(room.category): \(Format.dollars(room.leftCents)) of your \(Format.dollars(room.budgetCents)) budget left this month, with this counted.")
                                .font(.footnote)
                                .foregroundStyle(.secondary)
                        }
                        VerdictHero(check: check, title: "", reservedCents: request.reservedCents ?? 0, overBudget: over != nil && !view.needsCost)
                        if let line = AffordText.daysLine(check) {
                            Text(line).font(.footnote).foregroundStyle(.secondary)
                        }
                        MoneyCard(check: check, today: today, purchaseDay: event.date)
                        OptionsList(check: check, picked: picked, preview: preview) { pick($0) }
                        if let picked, picked.kind != .holdOff {
                            Button { confirmingOption = true } label: {
                                Label("Do this", systemImage: "checkmark")
                                    .font(.headline)
                                    .frame(maxWidth: .infinity)
                            }
                            .buttonStyle(.brand)
                            .transition(.opacity.combined(with: .scale(scale: 0.96)))
                            .confirmationDialog(PlanStore.confirmText(picked), isPresented: $confirmingOption, titleVisibility: .visible) {
                                Button("Go ahead") {
                                    PlanStore.apply(event, picked, paymentAccountId: credit ? view.creditCardId : nil,
                                                    accounts: state.input.accounts, today: today, context: context)
                                    self.picked = nil
                                    preview = nil
                                }
                            }
                        }
                        if check.verdict == .yes && view.checkCredit != nil && credit != savedCredit {
                            Text(credit ? "On the card, it's paid with that card's bill, not from checking on the day." : "On debit, it leaves checking on the day.")
                                .font(.footnote)
                                .foregroundStyle(.secondary)
                            Button { PlanStore.go(event.id, paymentAccountId: credit ? view.creditCardId : nil) } label: {
                                Label("Save: pay with \(credit ? "credit" : "debit")", systemImage: credit ? "creditcard.fill" : "banknote.fill")
                                    .font(.headline)
                                    .frame(maxWidth: .infinity)
                            }
                            .buttonStyle(.brand)
                            .tint(Theme.brand)
                        }
                    } else if !decided, let a = view.advice, !view.needsCost {
                        Text(a.reason).font(.subheadline).foregroundStyle(.secondary)
                    }
                    actions
                    if moving { moveCard }
                }
            }
            .padding(.horizontal, 16)
            .padding(.bottom, 32)
            .animation(.snappy, value: moving)
            .animation(.snappy, value: credit)
        }
        .scrollIndicators(.hidden)
        .scrollDismissesKeyboard(.interactively)
        .sensoryFeedback(.selection, trigger: credit)
        .confirmationDialog("Delete “\(event.title)”?", isPresented: $confirmingDelete, titleVisibility: .visible) {
            Button("Delete plan", role: .destructive) {
                PlanStore.delete(event.id)
                close()
            }
        }
        .onChange(of: credit) {
            picked = nil
            preview = nil
        }
    }

    private func pick(_ option: AffordAction) {
        withAnimation(.snappy) {
            if picked == option {
                picked = nil
                preview = nil
            } else {
                picked = option
                preview = Afford.preview(state.context(), request, option: option)
            }
        }
    }

    // MARK: Header

    private var header: some View {
        HStack(spacing: 14) {
            Glyph(style: view.glyph, size: 56)
            VStack(alignment: .leading, spacing: 3) {
                Text(event.title)
                    .font(.title2.weight(.bold))
                    .foregroundStyle(Theme.display)
                    .fixedSize(horizontal: false, vertical: true)
                HStack(spacing: 4) {
                    Text(Format.weekdayDate(event.date))
                    if let c = view.category { Text("· \(c)") }
                    if !view.needsCost, let label = view.verdictLabel {
                        Text("·")
                        Text(label).fontWeight(.semibold).foregroundStyle(view.tint)
                    }
                }
                .font(.subheadline)
                .foregroundStyle(.secondary)
            }
        }
        .padding(.top, 4)
    }

    // MARK: Cost

    /// No cost yet: type it big, or tap the likely amount.
    private var needCost: some View {
        VStack(spacing: 14) {
            AmountField(caption: "What will it cost?", amount: $amount, autofocus: true)
            if smart == nil {
                Text("What you expect to spend, all in. Until it has a price, this plan isn't in your limits or forecast.")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
            }
            HStack(spacing: 10) {
                if let smart {
                    Button { PlanStore.setCost(event, cents: smart.cents) } label: {
                        Text("Likely ~\(Format.dollars(smart.cents))").font(.subheadline.weight(.semibold))
                    }
                    .buttonStyle(.glass)
                }
                Button { PlanStore.setCost(event, cents: amount.cents) } label: {
                    Label("Save cost", systemImage: "checkmark").font(.headline)
                }
                .buttonStyle(.brand)
                .tint(Theme.brand)
                .disabled(amount <= 0)
            }
            Text("Enter 0 if it won't cost anything.").font(.footnote).foregroundStyle(.secondary)
        }
        .padding(18)
        .frame(maxWidth: .infinity)
        .background { HeroGlow(tint: Theme.info).clipShape(.rect(cornerRadius: 26, style: .continuous)) }
    }

    /// The planned amount; tap to set your own (it then counts everywhere instead of the estimate).
    private var plannedAmount: some View {
        Group {
            if editingAmount {
                VStack(spacing: 12) {
                    AmountField(caption: "Planned amount", amount: $amount, autofocus: true)
                    HStack {
                        Button("Cancel") { editingAmount = false }
                            .buttonStyle(.glass)
                        Button {
                            PlanStore.setCost(event, cents: amount.cents)
                            editingAmount = false
                        } label: {
                            Label("Save", systemImage: "checkmark").font(.headline)
                        }
                        .buttonStyle(.brand)
                        .tint(Theme.brand)
                    }
                }
                .padding(16)
                .frame(maxWidth: .infinity)
                .background(Theme.surface, in: .rect(cornerRadius: 22, style: .continuous))
            } else {
                Button {
                    amount = Decimal(cents: view.plannedCents)
                    editingAmount = true
                } label: {
                    HStack {
                        VStack(alignment: .leading, spacing: 2) {
                            Text("Amount" + (event.estimateConfirmed ? " · set by you" : "") + (smart.flatMap { $0.confidence == .starter ? nil : " · likely \(Format.dollars($0.low))–\(Format.dollars($0.high))" } ?? ""))
                                .font(.footnote.weight(.semibold))
                                .foregroundStyle(.secondary)
                            Text(view.estimate.basis)
                                .font(.caption)
                                .foregroundStyle(.tertiary)
                                .lineLimit(2)
                        }
                        Spacer()
                        Text(Format.dollars(view.plannedCents))
                            .scaledFont(30, weight: .bold, design: .serif)
                            .monospacedDigit()
                            .foregroundStyle(Theme.display)
                        Image(systemName: "pencil").foregroundStyle(.tertiary)
                    }
                    .padding(16)
                    .background(Theme.surface, in: .rect(cornerRadius: 22, style: .continuous))
                }
                .buttonStyle(.plain)
            }
        }
        .animation(.snappy, value: editingAmount)
    }

    // MARK: Paying

    /// The card this plan's credit answer uses.
    private var cardChoice: [(id: String, name: String)] {
        guard let id = view.creditCardId else { return [] }
        let name = state.cards.first(where: { $0.id == id })?.name ?? "Credit"
        return [(id: id, name: name)]
    }

    private var payWith: some View {
        VStack(alignment: .leading, spacing: 8) {
            PayWithSwitch(cards: cardChoice, selection: Binding(get: { credit ? (view.creditCardId ?? "") : "" }, set: { credit = !$0.isEmpty }))
            if let other, let check, Self.rank(other.verdict) < Self.rank(check.verdict) {
                Button { credit.toggle() } label: {
                    Label("\(other.verdict == .yes ? "Fits" : "With a change") on \(credit ? "debit" : "credit")", systemImage: "sparkles")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(PlanTone.color(other.verdict))
                        .padding(.horizontal, 10)
                        .padding(.vertical, 5)
                        .background(PlanTone.color(other.verdict).opacity(0.12), in: .capsule)
                }
                .buttonStyle(.plain)
            }
        }
    }

    // MARK: Decided

    /// A plan you've decided on: what was set up for it, and Undo.
    private var setSummary: some View {
        let skipped = event.decision == .skip
        let card = state.input.accounts.first { $0.id == event.paymentAccountId && $0.kind == .creditCard }
        let note = PlanStore.moveNote(event.title)
        let moved = state.input.transfers.filter { $0.note == note && $0.status != .posted }.reduce(0) { $0 + $1.amountCents }
        return VStack(alignment: .leading, spacing: 8) {
            Label(skipped ? "Plan skipped" : "Plan set", systemImage: skipped ? "forward.end.fill" : "checkmark.seal.fill")
                .font(.headline)
                .foregroundStyle(skipped ? Theme.display : Theme.brand)
            VStack(alignment: .leading, spacing: 3) {
                if skipped {
                    Text("• Its money is back in everyday spending")
                } else {
                    Text("• Paying with \(card?.name ?? "debit")")
                }
                if moved > 0 { Text("• \(Format.dollars(moved)) from savings scheduled") }
                if event.decision == .cheaper, let a = view.advice { Text("• Capped at \(Format.dollars(a.capCents))") }
                if let c = view.check, !skipped {
                    Text("Now: \(c.verdict == .yes ? "fits" : c.verdict == .yesWithPlan ? "fits with a change" : "not yet")")
                        .font(.caption).foregroundStyle(.secondary)
                }
            }
            .font(.subheadline)
            HStack {
                Spacer()
                Button("Undo") { PlanStore.undo(event.id, context: context) }
                    .buttonStyle(.glass)
            }
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background((skipped ? Theme.surface : Theme.brand.opacity(0.08)), in: .rect(cornerRadius: 20, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 20, style: .continuous).strokeBorder(skipped ? Theme.hairline : Theme.brand.opacity(0.4), lineWidth: 1))
    }

    // MARK: Duplicate

    private func duplicateCard(_ dup: EventView.Duplicate) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Same as “\(dup.ofTitle)”? Counted once.")
                .font(.body)
            Text(dup.reason).font(.footnote).foregroundStyle(.secondary)
            HStack {
                Button("Same, hide it") {
                    PlanStore.setDuplicate(event.id, of: dup.ofId, same: true)
                    close()
                }
                .buttonStyle(.brand)
                .tint(Theme.brand)
                Button("Different") { PlanStore.setDuplicate(event.id, of: dup.ofId, same: false) }
                    .buttonStyle(.glass)
            }
        }
        .padding(16)
        .background(Theme.surface, in: .rect(cornerRadius: 22, style: .continuous))
    }

    // MARK: Actions

    private var actions: some View {
        HStack(spacing: 10) {
            NavigationLink {
                PlanEditor(view: view, state: state)
            } label: {
                actionTile("Change", "slider.horizontal.3", Theme.brand)
            }
            Button { moving.toggle() } label: { actionTile("Move", "calendar", Theme.info) }
            if view.plannedCents > 0 {
                // "Costs nothing" (cooking at home, a free event): $0, remembered for similar plans.
                Button { _ = PlanStore.bulk([event.id], .notSpending) } label: { actionTile("No cost", "house.fill", CategoryStyle.groceries.tint) }
            }
            if event.decision != .skip {
                Button { PlanStore.skip(event.id) } label: { actionTile("Skip", "forward.end.fill", Theme.warn) }
            }
            Button { confirmingDelete = true } label: { actionTile("Delete", "trash", Theme.danger) }
        }
        .buttonStyle(.plain)
    }

    private func actionTile(_ title: String, _ symbol: String, _ tint: Color) -> some View {
        VStack(spacing: 6) {
            Image(systemName: symbol)
                .scaledFont(18, weight: .semibold)
                .foregroundStyle(tint)
                .frame(width: 40, height: 40)
                .background(tint.opacity(0.14), in: .circle)
            Text(title).font(.caption.weight(.semibold)).foregroundStyle(Theme.display)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 10)
        .background(Theme.surface, in: .rect(cornerRadius: 18, style: .continuous))
    }

    // MARK: Move

    private var moveChoices: [(Day, String)] {
        var out: [(Day, String)] = []
        let week = event.date.adding(days: 7)
        if week > today { out.append((week, Format.shortDate(week))) }
        if let pay = state.nextPayday, pay > event.date { out.append((pay, "\(Format.shortDate(pay)) · payday")) }
        let two = event.date.adding(days: 14)
        out.append((two, Format.shortDate(two)))
        var seen = Set<Day>()
        return out.filter { seen.insert($0.0).inserted }.sorted { $0.0 < $1.0 }
    }

    /// The answer for the new date, the same check the plan itself gets.
    private var moveAnswer: AffordCheck? {
        guard let moveTo, view.plannedCents > 0 else { return nil }
        return Afford.check(state.context(without: event.id),
                            AffordRequest(amountCents: view.plannedCents, date: moveTo, paymentAccountId: event.paymentAccountId, planId: event.id))
    }

    private var moveCard: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Move “\(event.title)” to").font(.subheadline.weight(.semibold))
            ChoiceChips(
                choices: moveChoices.map { Choice(value: $0.0, label: $0.1, symbol: "calendar") },
                selection: Binding(get: { moveTo ?? Day(iso: "1970-01-01")! }, set: { moveTo = $0 })
            )
            DatePicker("Pick a day", selection: Binding(get: { moveTo?.date() ?? pickedMoveDate }, set: { pickedMoveDate = $0; moveTo = max(today, Day($0)) }),
                       in: today.date()..., displayedComponents: .date)
                .font(.subheadline)
            if let a = moveAnswer, let moveTo {
                HStack(spacing: 6) {
                    Text("On \(Format.shortDate(moveTo)):").foregroundStyle(.secondary)
                    Text(VerdictHero.word(a))
                        .fontWeight(.semibold)
                        .foregroundStyle(PlanTone.color(a.verdict))
                }
                .font(.subheadline)
            }
            HStack {
                Button("Cancel") {
                    moving = false
                    moveTo = nil
                }
                .buttonStyle(.glass)
                Button {
                    if let moveTo { PlanStore.move(event, to: moveTo) }
                    moving = false
                    moveTo = nil
                } label: {
                    Text(moveTo.map { "Move to \(Format.shortDate($0))" } ?? "Pick a day").font(.headline)
                }
                .buttonStyle(.brand)
                .tint(Theme.brand)
                .disabled(moveTo == nil)
            }
        }
        .padding(16)
        .background(Theme.surface, in: .rect(cornerRadius: 22, style: .continuous))
        .transition(.opacity.combined(with: .move(edge: .top)))
    }
}

/// Change a plan (calendar-forms.tsx EditPlanForm): name, date, amount, how you pay, your call, and whether
/// it can be skipped or costs nothing. The answer updates as you change it; the plan itself is left out.
struct PlanEditor: View {
    let view: EventView
    let state: PlanState
    @Environment(\.dismiss) private var dismiss

    @State private var title: String
    @State private var date: Date
    @State private var amount: Decimal
    @State private var payWith: String
    @State private var decision: Recommendation?
    @State private var essential: Bool
    @State private var notSpending: Bool

    init(view: EventView, state: PlanState) {
        self.view = view
        self.state = state
        let e = view.event
        _title = State(initialValue: e.title)
        _date = State(initialValue: max(e.date, state.today).date())
        _amount = State(initialValue: !view.estimate.needsInput && view.estimate.cents > 0 ? Decimal(cents: view.estimate.cents) : 0)
        _payWith = State(initialValue: state.cards.contains { $0.id == e.paymentAccountId } ? (e.paymentAccountId ?? "") : "")
        _decision = State(initialValue: e.decision)
        _essential = State(initialValue: e.essential)
        _notSpending = State(initialValue: view.estimate.source == .notSpending)
    }

    private var day: Day { max(state.today, Day(date)) }
    private var skipping: Bool { decision == .skip || decision == .postpone }

    private var check: AffordCheck? {
        guard !notSpending, !skipping, amount > 0, amount.cents <= 5_000_000 else { return nil }
        return Afford.check(state.context(without: view.id), AffordRequest(amountCents: amount.cents, date: day, paymentAccountId: payWith.isEmpty ? nil : payWith, planId: view.id))
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                VStack(spacing: 16) {
                    AmountField(caption: notSpending ? "Not spending" : "Amount", amount: $amount, tint: notSpending ? .secondary : Theme.display)
                        .disabled(notSpending)
                    if !state.cards.isEmpty {
                        PayWithSwitch(cards: state.cards, selection: $payWith)
                    }
                }
                .padding(18)
                .background { HeroGlow(tint: check.map { PlanTone.color($0.verdict) } ?? Theme.brand).clipShape(.rect(cornerRadius: 26, style: .continuous)) }

                VStack(alignment: .leading, spacing: 14) {
                    HStack(spacing: 12) {
                        Glyph(style: view.glyph, size: 34)
                        TextField("Name", text: $title).font(.body.weight(.semibold))
                    }
                    Divider().overlay(Theme.hairline)
                    DatePicker(selection: $date, in: state.today.date()..., displayedComponents: .date) {
                        Label("When", systemImage: "calendar").font(.subheadline.weight(.semibold))
                    }
                    Divider().overlay(Theme.hairline)
                    VStack(alignment: .leading, spacing: 8) {
                        Label("Your call", systemImage: "hand.raised.fill").font(.subheadline.weight(.semibold))
                        ChoiceChips(choices: [
                            Choice(value: Recommendation?.none, label: "Auto", symbol: "sparkles"),
                            Choice(value: .proceed, label: "Go", symbol: "checkmark.circle.fill"),
                            Choice(value: .cheaper, label: "Cheaper", symbol: "scissors"),
                            Choice(value: .postpone, label: "Later", symbol: "clock.fill"),
                            Choice(value: .skip, label: "Skip", symbol: "forward.end.fill"),
                        ], selection: $decision)
                    }
                    Divider().overlay(Theme.hairline)
                    Toggle(isOn: $essential) { Label("Can't skip this", systemImage: "lock.fill").font(.subheadline.weight(.semibold)) }
                    Toggle(isOn: $notSpending) { Label("Not a spending event", systemImage: "nosign").font(.subheadline.weight(.semibold)) }
                }
                .tint(Theme.brand)
                .padding(18)
                .background(Theme.surface, in: .rect(cornerRadius: 24, style: .continuous))

                if let check {
                    VerdictHero(check: check, title: title)
                    MoneyCard(check: check, today: state.today, purchaseDay: day)
                } else if notSpending {
                    Label("Not counted as spending.", systemImage: "nosign").font(.subheadline).foregroundStyle(.secondary)
                } else if skipping {
                    Label("Its money goes back to your days.", systemImage: "arrow.uturn.backward").font(.subheadline).foregroundStyle(.secondary)
                }
            }
            .padding(.horizontal, 16)
            .padding(.bottom, 32)
            .animation(.snappy, value: check?.verdict)
        }
        .scrollIndicators(.hidden)
        .scrollDismissesKeyboard(.interactively)
        .background(Theme.background.ignoresSafeArea())
        .navigationTitle("Change plan")
        .toolbar {
            ToolbarItem(placement: .confirmationAction) {
                Button("Save", systemImage: "checkmark") {
                    PlanStore.correct(view.id, title: title, date: day, estimate: amount > 0 ? amount.cents : nil, notSpending: notSpending,
                                      decision: decision, essential: essential, paymentAccountId: payWith.isEmpty ? nil : payWith)
                    dismiss()
                }
                .disabled(title.trimmingCharacters(in: .whitespaces).isEmpty)
            }
        }
    }
}
