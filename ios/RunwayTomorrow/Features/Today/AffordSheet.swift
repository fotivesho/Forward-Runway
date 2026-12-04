import SwiftData
import SwiftUI
import RunwayKit

/// "Can I afford it?": the web's purchase planner (Purchase.plan) with a native feel. Protected savings are
/// never used unless you turn that on.
struct AffordSheet: View {
    /// Next payday, offered as a quick date.
    var payday: Day?

    @Environment(\.dismiss) private var dismiss
    @Query(sort: \AccountRecord.sortOrder) private var accounts: [AccountRecord]
    @Query private var rules: [RuleRecord]
    @Query private var transactions: [TransactionRecord]
    @Query private var statements: [StatementRecord]
    @Query private var goals: [GoalRecord]
    @Query private var settingsRows: [SettingsRecord]

    @State private var amount: Decimal = 0
    @State private var label = ""
    @State private var when: When = .today
    @State private var pickedDate = Date.now
    @State private var payWith = ""
    @State private var allowProtected = false
    /// How much fits before the answer changes, for this day and account (computed off the main thread).
    @State private var limits: PurchaseLimits?

    private struct LimitsKey: Hashable {
        let input: EngineInput
        let day: Day
        let payWith: String
    }

    enum When: Hashable { case today, payday, pick }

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

    private var day: Day {
        switch when {
        case .today: return today
        case .payday: return payday ?? today
        case .pick: return max(today, Day(pickedDate))
        }
    }

    private var plan: PurchasePlan? {
        guard amount > 0 else { return nil }
        let request = PurchaseRequest(
            label: label.trimmingCharacters(in: .whitespaces), amountCents: amount.cents, date: day,
            paymentAccountId: payWith.isEmpty ? nil : payWith, allowProtected: allowProtected
        )
        return Purchase.plan(input, request)
    }

    var body: some View {
        let result = plan
        NavigationStack {
            ScrollView {
                VStack(spacing: 18) {
                    amountHero(result)
                    details
                    if let plan = result {
                        VerdictCard(plan: plan, floorCents: input.settings.cashFloorCents, today: today, purchaseDay: day,
                                    payName: payOptions.first { $0.id == payWith }?.name ?? "card")
                            .transition(.move(edge: .bottom).combined(with: .opacity))
                        if !plan.sources.isEmpty { SourcesCard(sources: plan.sources) }
                        // The card's timing is drawn in the verdict card, so its sentence isn't repeated here.
                        let steps = plan.steps.filter { $0 != plan.cardNote }
                        if !steps.isEmpty { StepsCard(steps: steps) }
                    }
                }
                .padding(.horizontal, 16)
                .padding(.bottom, 32)
                .animation(.snappy, value: result?.verdict)
                .animation(.snappy, value: result == nil)
            }
            .scrollDismissesKeyboard(.interactively)
            .scrollIndicators(.hidden)
            .background(Theme.background.ignoresSafeArea())
            .navigationTitle("Can I afford it?")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done", systemImage: "checkmark") { dismiss() }
                }
            }
            .sensoryFeedback(Self.haptic(result?.verdict), trigger: result?.verdict)
        }
        .tint(Theme.brand)
        .task(id: LimitsKey(input: input, day: day, payWith: payWith)) {
            let input = input
            let request = PurchaseRequest(label: "", amountCents: 0, date: day, paymentAccountId: payWith.isEmpty ? nil : payWith)
            let result = await Task.detached(priority: .userInitiated) { Purchase.limits(input, request) }.value
            if !Task.isCancelled { withAnimation(.smooth) { limits = result } }
        }
        .onAppear {
            if payWith.isEmpty {
                payWith = payOptions.first { AccountKind(rawValue: $0.kindRaw) != .creditCard }?.id ?? ""
            }
        }
        .presentationDragIndicator(.visible)
        .presentationBackground(Theme.background)
    }

    private static func haptic(_ verdict: PurchasePlan.Verdict?) -> SensoryFeedback {
        switch verdict {
        case .fits?: return .success
        case nil: return .selection
        case .fitsWithSavings?, .needsProtectedSavings?: return .warning
        case .notCovered?: return .error
        }
    }

    // MARK: Amount

    private func amountHero(_ plan: PurchasePlan?) -> some View {
        VStack(spacing: 14) {
            AmountField(caption: "How much?", amount: $amount, autofocus: true)
            HStack(spacing: 8) {
                ForEach([50, 100, 250, 500, 1_000], id: \.self) { dollars in
                    let isOn = amount == Decimal(dollars)
                    Button {
                        withAnimation(.snappy) { amount = Decimal(dollars) }
                    } label: {
                        Text(Format.dollars(dollars * 100))
                            .font(.subheadline.weight(.semibold))
                            .monospacedDigit()
                            .lineLimit(1)
                            .minimumScaleFactor(0.8)
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 9)
                            .foregroundStyle(isOn ? Color.white : Theme.display)
                            .background(isOn ? AnyShapeStyle(Theme.brand.gradient) : AnyShapeStyle(Theme.surface.opacity(0.8)), in: .capsule)
                            .overlay(Capsule().strokeBorder(isOn ? Color.clear : Theme.hairline, lineWidth: 1))
                    }
                    .buttonStyle(.plain)
                }
            }
            .sensoryFeedback(.selection, trigger: amount)

            if let limits {
                RoomBar(limits: limits, amountCents: amount.cents, isCard: isCard) { cents in
                    withAnimation(.snappy) { amount = Decimal(cents: cents) }
                }
                .transition(.opacity)
            }
        }
        .padding(18)
        .background { HeroGlow(tint: heroTint(plan)).clipShape(.rect(cornerRadius: 28, style: .continuous)) }
        .overlay(RoundedRectangle(cornerRadius: 28, style: .continuous).strokeBorder(Theme.hairline.opacity(0.6), lineWidth: 0.5))
    }

    private var isCard: Bool {
        accounts.first { $0.id == payWith }.map { AccountKind(rawValue: $0.kindRaw) == .creditCard } ?? false
    }

    private func heroTint(_ plan: PurchasePlan?) -> Color {
        guard let plan else { return Theme.brand }
        return VerdictCard.style(plan.verdict).tint
    }

    // MARK: Details

    private var details: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack(spacing: 12) {
                IconBadge(symbol: "tag.fill", tint: Theme.brand, size: 34)
                TextField("What is it?", text: $label, prompt: Text("What is it?").foregroundStyle(.tertiary))
                    .font(.body.weight(.semibold))
                    .submitLabel(.done)
            }

            Divider().overlay(Theme.hairline)

            VStack(alignment: .leading, spacing: 10) {
                HStack {
                    fieldTitle("When", symbol: "calendar")
                    Spacer()
                    Text(day == today ? "Today" : day.date().formatted(.dateTime.weekday(.abbreviated).month(.abbreviated).day()))
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(Theme.brand)
                        .contentTransition(.numericText())
                }
                ChoiceChips(choices: whenChoices, selection: $when.animation(.snappy))
                if when == .pick {
                    DatePicker("Date", selection: $pickedDate, in: Date.now..., displayedComponents: .date)
                        .datePickerStyle(.graphical)
                        .transition(.opacity.combined(with: .move(edge: .top)))
                }
            }

            Divider().overlay(Theme.hairline)

            VStack(alignment: .leading, spacing: 10) {
                fieldTitle("Pay with", symbol: "wallet.bifold.fill")
                LazyVGrid(columns: [GridItem(.flexible(), spacing: 10), GridItem(.flexible(), spacing: 10)], spacing: 10) {
                    ForEach(payOptions) { account in
                        PayTile(account: account, isOn: payWith == account.id) {
                            withAnimation(.snappy) { payWith = account.id }
                        }
                    }
                }
                .sensoryFeedback(.selection, trigger: payWith)
            }

            Divider().overlay(Theme.hairline)

            Toggle(isOn: $allowProtected.animation(.snappy)) {
                HStack(spacing: 12) {
                    IconBadge(symbol: allowProtected ? "lock.open.fill" : "lock.fill",
                              tint: allowProtected ? Theme.warn : .secondary, size: 34)
                        .contentTransition(.symbolEffect(.replace))
                    VStack(alignment: .leading, spacing: 1) {
                        Text("Protected savings").font(.body.weight(.semibold))
                        Text(allowProtected ? "Can be used" : "Never touched")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                }
            }
            .tint(Theme.warn)
        }
        .padding(18)
        .background(Theme.surface, in: .rect(cornerRadius: 24, style: .continuous))
    }

    private var whenChoices: [Choice<When>] {
        var choices = [Choice(value: When.today, label: "Today", symbol: "sun.max.fill")]
        if let payday, payday > today {
            choices.append(Choice(value: .payday, label: "Payday", symbol: "arrow.down.circle.fill"))
        }
        choices.append(Choice(value: .pick, label: "Pick", symbol: "calendar"))
        return choices
    }

    private func fieldTitle(_ text: String, symbol: String) -> some View {
        Label(text, systemImage: symbol)
            .font(.footnote.weight(.semibold))
            .textCase(.uppercase)
            .tracking(0.6)
            .foregroundStyle(.secondary)
    }
}

/// How much room there is: green fits from cash flow, amber needs savings, red beyond. Your amount is the
/// marker; tap a limit to use it. Numbers from the web's purchaseLimits.
private struct RoomBar: View {
    let limits: PurchaseLimits
    let amountCents: Cents
    let isCard: Bool
    let use: (Cents) -> Void

    var body: some View {
        let top = Double(max(limits.withSavingsCents, limits.availableCreditCents ?? 0, amountCents, 1)) * 1.08
        VStack(alignment: .leading, spacing: 10) {
            GeometryReader { geo in
                let w = geo.size.width
                let x = { (c: Cents) in w * min(1, Double(c) / top) }
                ZStack(alignment: .leading) {
                    Capsule().fill(Theme.danger.opacity(0.25))
                    Capsule().fill(Theme.warn.opacity(0.55)).frame(width: max(0, x(limits.withSavingsCents)))
                    Capsule().fill(Theme.brand.gradient).frame(width: max(0, x(limits.fitsCents)))
                    if amountCents > 0 {
                        Circle()
                            .fill(Theme.surface)
                            .overlay(Circle().strokeBorder(marker, lineWidth: 3))
                            .frame(width: 16, height: 16)
                            .shadow(color: .black.opacity(0.15), radius: 3, y: 1)
                            .offset(x: min(w - 16, max(0, x(amountCents) - 8)))
                    }
                }
            }
            .frame(height: 16)
            .animation(.snappy, value: amountCents)

            HStack(spacing: 8) {
                chip(limits.fitsCents == 0 ? "Nothing spare" : "Fits \(Format.dollars(limits.fitsCents))",
                     tint: Theme.brand, cents: limits.fitsCents)
                if limits.withSavingsCents > limits.fitsCents {
                    chip("With savings \(Format.dollars(limits.withSavingsCents))", tint: Theme.warn, cents: limits.withSavingsCents)
                }
                Spacer(minLength: 0)
            }
            if isCard, let credit = limits.availableCreditCents {
                Label("\(Format.dollars(credit)) credit left", systemImage: "creditcard.fill")
                    .font(.caption.weight(.medium))
                    .foregroundStyle(.secondary)
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityLabel("Fits up to \(Format.dollars(limits.fitsCents)), up to \(Format.dollars(limits.withSavingsCents)) with savings")
    }

    private var marker: Color {
        amountCents <= limits.fitsCents ? Theme.brand : amountCents <= limits.withSavingsCents ? Theme.warn : Theme.danger
    }

    private func chip(_ text: String, tint: Color, cents: Cents) -> some View {
        Button { if cents > 0 { use(cents) } } label: {
            HStack(spacing: 5) {
                Circle().fill(tint).frame(width: 7, height: 7)
                Text(text)
                    .font(.caption.weight(.semibold))
                    .monospacedDigit()
                    .foregroundStyle(Theme.display)
                    .contentTransition(.numericText())
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 6)
            .background(tint.opacity(0.12), in: .capsule)
        }
        .buttonStyle(.plain)
    }
}

/// One account or card to pay with: icon, name, and what kind it is with its balance.
private struct PayTile: View {
    let account: AccountRecord
    let isOn: Bool
    let action: () -> Void

    private func caption(_ kind: AccountKind) -> String {
        guard let cents = account.balanceCents else { return ItemStyle.name(account: kind) }
        if kind == .creditCard { return "Credit · \(Format.dollars(cents)) owed" }
        return "\(ItemStyle.name(account: kind)) · \(Format.dollars(cents))"
    }

    var body: some View {
        let kind = AccountKind(rawValue: account.kindRaw) ?? .checking
        Button(action: action) {
            VStack(alignment: .leading, spacing: 10) {
                HStack {
                    Image(systemName: ItemStyle.symbol(account: kind))
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(isOn ? Color.white : Theme.brand)
                        .frame(width: 30, height: 30)
                        .background(isOn ? Color.white.opacity(0.2) : Theme.brand.opacity(0.12), in: .circle)
                    Spacer()
                    if isOn {
                        Image(systemName: "checkmark.circle.fill")
                            .foregroundStyle(.white)
                            .transition(.scale.combined(with: .opacity))
                    }
                }
                VStack(alignment: .leading, spacing: 2) {
                    Text(account.name)
                        .font(.subheadline.weight(.semibold))
                        .lineLimit(1)
                    Text(caption(kind))
                        .font(.caption)
                        .monospacedDigit()
                        .opacity(0.75)
                        .lineLimit(1)
                }
            }
            .foregroundStyle(isOn ? Color.white : Theme.display)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(12)
            .background(isOn ? AnyShapeStyle(Theme.brand.gradient) : AnyShapeStyle(Theme.background), in: .rect(cornerRadius: 18, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(isOn ? Color.clear : Theme.hairline, lineWidth: 1))
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(isOn ? .isSelected : [])
    }
}

/// The answer, big and clear, with the low point before and after against your cushion.
private struct VerdictCard: View {
    let plan: PurchasePlan
    let floorCents: Cents
    let today: Day
    let purchaseDay: Day
    let payName: String

    static func style(_ verdict: PurchasePlan.Verdict) -> (title: String, symbol: String, tint: Color) {
        switch verdict {
        case .fits: ("Yes, it fits", "checkmark.circle.fill", Theme.brand)
        case .fitsWithSavings: ("Yes, with savings", "arrow.left.arrow.right.circle.fill", Theme.warn)
        case .needsProtectedSavings: ("Only with protected savings", "lock.circle.fill", Theme.warn)
        case .notCovered: ("Not right now", "xmark.circle.fill", Theme.danger)
        }
    }

    var body: some View {
        let style = Self.style(plan.verdict)
        VStack(alignment: .leading, spacing: 16) {
            HStack(spacing: 14) {
                Image(systemName: style.symbol)
                    .font(.system(size: 30, weight: .semibold))
                    .foregroundStyle(.white)
                    .frame(width: 56, height: 56)
                    .background(style.tint.gradient, in: .circle)
                    .shadow(color: style.tint.opacity(0.35), radius: 10, y: 4)
                    .contentTransition(.symbolEffect(.replace))
                    .symbolEffect(.bounce, value: plan.verdict)
                VStack(alignment: .leading, spacing: 3) {
                    Text(style.title)
                        .font(.title3.weight(.bold))
                        .foregroundStyle(Theme.display)
                    Text(plan.summary)
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }

            CashTiming(plan: plan, today: today, purchaseDay: purchaseDay, payName: payName)

            LowPointBars(before: plan.baseline.lowestCents, after: plan.withPurchase.lowestCents,
                         afterDate: plan.withPurchase.lowestDate, floorCents: floorCents)

            HStack {
                Label("Daily limit", systemImage: "calendar.day.timeline.left")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(.secondary)
                Spacer()
                BeforeAfter(before: plan.baseline.dailyAllowanceCents, after: plan.withPurchase.dailyAllowanceCents)
            }
        }
        .padding(18)
        .background { HeroGlow(tint: style.tint).clipShape(.rect(cornerRadius: 26, style: .continuous)) }
        .overlay(RoundedRectangle(cornerRadius: 26, style: .continuous).strokeBorder(style.tint.opacity(0.25), lineWidth: 1))
        .accessibilityElement(children: .combine)
    }
}

/// When the money actually leaves your cash. Paid in cash: on the day. On a card: it lands on the
/// statement and cash leaves on the due date (from the web's plan: cashLeavesOn, cardStatement).
private struct CashTiming: View {
    let plan: PurchasePlan
    let today: Day
    let purchaseDay: Day
    let payName: String

    var body: some View {
        if let stmt = plan.cardStatement {
            VStack(alignment: .leading, spacing: 10) {
                HStack(alignment: .top, spacing: 0) {
                    stop(symbol: "creditcard.fill", date: purchaseDay, caption: "On \(payName)", tint: Theme.brand)
                    connector
                    stop(symbol: "doc.text.fill", date: stmt.closingDate, caption: "Statement \(Format.dollars(stmt.balanceCents))", tint: Theme.warn)
                    connector
                    stop(symbol: "banknote.fill", date: stmt.dueDate, caption: "Cash leaves", tint: Theme.outflow, strong: true)
                }
                if let interest = stmt.monthlyInterestCents {
                    Label("Not paid in full? About \(Format.dollars(interest))/mo interest", systemImage: "percent")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
            }
        } else if let date = plan.cashLeavesOn {
            HStack(spacing: 10) {
                IconBadge(symbol: "banknote.fill", tint: Theme.outflow, size: 30)
                Text(date == today ? "Cash leaves today" : "Cash leaves \(date.short)")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(Theme.display)
                Spacer()
            }
        } else {
            Label("Paid on a statement after the next 90 days", systemImage: "creditcard.fill")
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(.secondary)
        }
    }

    private var connector: some View {
        Rectangle()
            .fill(Theme.hairline)
            .frame(height: 2)
            .frame(maxWidth: .infinity)
            .padding(.top, 14)
    }

    private func stop(symbol: String, date: Day, caption: String, tint: Color, strong: Bool = false) -> some View {
        VStack(spacing: 4) {
            Image(systemName: symbol)
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(strong ? Color.white : tint)
                .frame(width: 30, height: 30)
                .background(strong ? AnyShapeStyle(tint.gradient) : AnyShapeStyle(tint.opacity(0.14)), in: .circle)
            Text(date.short)
                .font(.caption.weight(.bold))
                .foregroundStyle(Theme.display)
            Text(caption)
                .font(.caption2)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
                .lineLimit(2)
                .fixedSize(horizontal: false, vertical: true)
        }
        .frame(width: 84)
    }
}

/// Lowest point now vs. after buying, as two bars with your cushion marked.
private struct LowPointBars: View {
    let before: Cents
    let after: Cents
    let afterDate: Day
    let floorCents: Cents

    var body: some View {
        let top = Double(max(before, after, floorCents, 1))
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .firstTextBaseline) {
                Text("Lowest point")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(.secondary)
                Spacer()
                Text(afterDate.short)
                    .font(.caption.weight(.medium))
                    .foregroundStyle(.tertiary)
            }
            bar("Now", cents: before, top: top, color: Theme.brand.opacity(0.35))
            bar("After", cents: after, top: top, color: after < 0 ? Theme.danger : after < floorCents ? Theme.warn : Theme.brand)
            if floorCents > 0 {
                HStack(spacing: 6) {
                    Capsule().fill(Theme.warn).frame(width: 2, height: 10)
                    Text("Cushion \(Format.dollars(floorCents))")
                }
                .font(.caption2.weight(.medium))
                .foregroundStyle(.secondary)
            }
        }
    }

    private func bar(_ title: String, cents: Cents, top: Double, color: Color) -> some View {
        HStack(spacing: 10) {
            Text(title)
                .font(.caption.weight(.semibold))
                .foregroundStyle(.secondary)
                .frame(width: 38, alignment: .leading)
            GeometryReader { geo in
                let w = geo.size.width
                ZStack(alignment: .leading) {
                    Capsule().fill(Theme.hairline.opacity(0.7))
                    Capsule()
                        .fill(color.gradient)
                        .frame(width: max(6, w * min(1, max(0, Double(cents)) / top)))
                    if floorCents > 0 {
                        Capsule()
                            .fill(Theme.warn)
                            .frame(width: 2, height: 16)
                            .offset(x: w * min(1, Double(floorCents) / top) - 1)
                    }
                }
            }
            .frame(height: 12)
            Text(Format.dollars(cents))
                .font(.system(.subheadline, design: .rounded).weight(.bold))
                .monospacedDigit()
                .foregroundStyle(cents < 0 ? Theme.danger : Theme.display)
                .contentTransition(.numericText(value: Double(cents)))
                .frame(minWidth: 70, alignment: .trailing)
        }
    }
}

private struct BeforeAfter: View {
    let before: Cents
    let after: Cents

    var body: some View {
        HStack(spacing: 5) {
            if before != after {
                Text(Format.dollars(before)).strikethrough().foregroundStyle(.secondary)
                Image(systemName: "arrow.right").font(.caption2.weight(.bold)).foregroundStyle(.tertiary)
            }
            Text(Format.dollars(after))
                .font(.system(.headline, design: .rounded).weight(.bold))
                .foregroundStyle(after == 0 ? Theme.danger : Theme.display)
                .contentTransition(.numericText(value: Double(after)))
        }
        .font(.subheadline)
        .monospacedDigit()
    }
}

/// Where the money would come from; protected funds marked with a lock.
private struct SourcesCard: View {
    let sources: [FundingSource]

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            SectionTitle(text: "Move from")
            VStack(spacing: 0) {
                ForEach(Array(sources.enumerated()), id: \.offset) { i, s in
                    if i > 0 { RowDivider() }
                    HStack(spacing: 12) {
                        IconBadge(symbol: s.protected ? "lock.fill" : "banknote.fill", tint: s.protected ? Theme.warn : Theme.brand)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(s.name).font(.body.weight(.semibold)).foregroundStyle(Theme.display)
                            Text(s.goalName.map { "\($0) · \(Format.dollars(s.availableCents)) free" } ?? "\(Format.dollars(s.availableCents)) free")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }
                        Spacer()
                        Text(Format.dollars(s.useCents))
                            .font(.system(.headline, design: .rounded).weight(.bold))
                            .monospacedDigit()
                            .foregroundStyle(Theme.display)
                    }
                    .padding(.horizontal, 14)
                    .padding(.vertical, 12)
                }
            }
            .background(Theme.surface, in: .rect(cornerRadius: 22, style: .continuous))
        }
    }
}

/// The plan as a short numbered timeline.
private struct StepsCard: View {
    let steps: [String]

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            SectionTitle(text: "Steps")
            VStack(alignment: .leading, spacing: 0) {
                ForEach(Array(steps.enumerated()), id: \.offset) { i, step in
                    HStack(alignment: .top, spacing: 14) {
                        VStack(spacing: 0) {
                            Text("\(i + 1)")
                                .font(.caption.weight(.bold))
                                .foregroundStyle(.white)
                                .frame(width: 26, height: 26)
                                .background(Theme.brand.gradient, in: .circle)
                            if i < steps.count - 1 {
                                Rectangle()
                                    .fill(Theme.brand.opacity(0.25))
                                    .frame(width: 2)
                                    .frame(minHeight: 18, maxHeight: .infinity)
                            }
                        }
                        Text(step)
                            .font(.callout)
                            .foregroundStyle(Theme.display)
                            .fixedSize(horizontal: false, vertical: true)
                            .padding(.top, 3)
                            .padding(.bottom, i < steps.count - 1 ? 16 : 0)
                        Spacer(minLength: 0)
                    }
                }
            }
            .padding(16)
            .background(Theme.surface, in: .rect(cornerRadius: 22, style: .continuous))
        }
    }
}
