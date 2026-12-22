import SwiftData
import SwiftUI
import RunwayKit

/// "Can I afford it?": the web's own check (Afford.check, a port of afford.ts). It asks whether the purchase
/// fits in the free spending money of the pay period when the cash actually leaves (the day for debit, the
/// statement's due date for a card), keeps cash above your minimum, and offers options with their trade-offs.
/// Protected savings are never suggested.
struct AffordSheet: View {
    /// Next payday, offered as a quick date.
    var payday: Day?
    /// Today's limit as on Today's hero, for "Leaves $32 of today's $57 limit." (nil from elsewhere).
    var leftToday: Cents? = nil
    /// When your budgets set today's limit: the days left this month (so going over is spread over them, as on the website).
    var budgetDaysLeft: Int? = nil

    @Environment(\.dismiss) private var dismiss
    @Environment(\.modelContext) private var modelContext
    /// The savings move from "Only with savings.", once planned (or what the demo would plan).
    @State private var moved: String?
    @Query(sort: \AccountRecord.sortOrder) private var accounts: [AccountRecord]
    @Query private var rules: [RuleRecord]
    @Query private var transactions: [TransactionRecord]
    @Query private var statements: [StatementRecord]
    @Query private var goals: [GoalRecord]
    @Query private var overrides: [OverrideRecord]
    @Query private var transfers: [TransferRecord]
    @Query private var settingsRows: [SettingsRecord]
    @AppStorage(PlanStore.key) private var plansData = Data()

    @State private var amount: Decimal = 0
    @State private var label = ""
    @State private var when: When = .today
    @State private var pickedDate = Date.now
    @State private var payWith = ""
    @State private var check: AffordCheck?
    /// The option being previewed, and what the answer becomes if you do it.
    @State private var picked: AffordAction?
    @State private var preview: AffordCheck?
    /// Paying cash needs a change but your card covers it: the card leads (as on the website).
    @State private var cardFits: (id: String, name: String, due: Day?, bill: Cents?, low: Cents, lowDate: Day)?
    /// Checked the card and it doesn't fit either (under your minimum): said, so it's clear it was considered.
    @State private var cardMiss: (name: String, low: Cents, lowDate: Day, room: Cents?, due: Day?, fix: String?)?
    /// A goal that's behind, and how much less a month you could add to it after buying (as on the website).
    @State private var slows: GoalFit.Slowdown?
    @State private var goalTime: [GoalDelay.Item] = []

    enum When: Hashable { case today, tomorrow, payday, pick }

    private struct CheckKey: Hashable {
        let input: EngineInput
        let request: AffordRequest?
    }

    private var today: Day { .today() }

    /// "🔒 Wedding ($9,600) is protected, so it's never used for this." Nil when nothing is protected.
    private var lockedLine: String? {
        let inp = input
        let locked = inp.goals.filter { $0.protected == true }.compactMap { g -> (String, Cents)? in
            guard let id = g.accountId, let bal = inp.accounts.first(where: { $0.id == id })?.balanceCents, bal > 0 else { return nil }
            return (g.name, bal)
        }
        if locked.isEmpty { return nil }
        let names = locked.map { "\($0.0) (\(AffordText.dollars($0.1)))" }.joined(separator: " and ")
        return "🔒 \(names) \(locked.count == 1 ? "is" : "are") protected, so \(locked.count == 1 ? "it's" : "they're") never used for this. You can change that on the goal."
    }

    private var input: EngineInput {
        EngineMapping.input(today: today, accounts: accounts, rules: rules, transactions: transactions,
                            statements: statements, goals: goals, overrides: overrides, transfers: transfers, settings: settingsRows.first, plans: PlanStore.decode(plansData).events)
    }

    /// Same as Today: no calendars connected yet, so a small buffer is held back for plans we can't see.
    /// Your plans already have their slice of each pay period.
    private var context: AffordContext {
        let limits = PlanStore.limits(input, PlanStore.decode(plansData))
        return AffordContext(input: input, events: limits.planned,
                             calendarIncomplete: PlanStore.calendarIncomplete, nextPayday: payday, usualByDay: limits.usualByDay)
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
        case .tomorrow: return today.adding(days: 1)
        case .payday: return payday ?? today
        case .pick: return max(today, Day(pickedDate))
        }
    }

    private var request: AffordRequest? {
        guard amount > 0 else { return nil }
        return AffordRequest(amountCents: amount.cents, date: day, paymentAccountId: payWith.isEmpty ? nil : payWith)
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 18) {
                    amountHero
                    details
                    if let check, request != nil {
                        if let card = cardFits {
                            Button {
                                withAnimation(.snappy) { payWith = card.id }
                            } label: {
                                HStack(alignment: .top, spacing: 12) {
                                    Image(systemName: "creditcard.fill")
                                        .font(.headline)
                                        .foregroundStyle(Theme.onBrand)
                                        .frame(width: 36, height: 36)
                                        .background(Theme.brand.gradient, in: .circle)
                                    VStack(alignment: .leading, spacing: 3) {
                                        Text("On credit · Fits").font(.headline).foregroundStyle(Theme.brand)
                                        Text("Put it on your \(card.name)\(card.due.map { " and it's paid in full with the \($0.short) bill" + (card.bill.map { " (~\(AffordText.dollars($0)))" } ?? "") } ?? "").")
                                            .font(.subheadline)
                                            .foregroundStyle(Theme.display)
                                            .multilineTextAlignment(.leading)
                                            .fixedSize(horizontal: false, vertical: true)
                                        Text("Your lowest balance would be \(AffordText.dollars(card.low)) (\(card.lowDate.short)), still \(AffordText.dollars(card.low - check.floorCents)) above your minimum.")
                                            .font(.footnote)
                                            .foregroundStyle(.secondary)
                                    }
                                    Spacer(minLength: 0)
                                    Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(.tertiary)
                                }
                                .padding(16)
                                .background(Theme.brand.opacity(0.08), in: .rect(cornerRadius: 22, style: .continuous))
                            }
                            .buttonStyle(.plain)
                            .transition(.opacity)
                            Text("ON DEBIT").font(.caption.weight(.bold)).tracking(1).foregroundStyle(.secondary)
                                .frame(maxWidth: .infinity, alignment: .leading)
                        }
                        VerdictHero(check: check, title: label.trimmingCharacters(in: .whitespaces),
                                    amountCents: day == today ? amount.cents : nil, leftTodayCents: day == today ? leftToday : nil)
                            .transition(.move(edge: .bottom).combined(with: .opacity))
                        // "Only with savings.": the move as one tap, so the answer is something you can do.
                        if cardFits == nil, AffordText.shownVerdict(check) == .yesWithPlan, check.action.kind == .move,
                           let moves = check.action.apply?.moves, !moves.isEmpty {
                            if let moved {
                                Text(moved).font(.footnote.weight(.semibold)).foregroundStyle(Theme.brand)
                                    .frame(maxWidth: .infinity, alignment: .center)
                            } else {
                                Button { planMoves(moves, by: check.action.apply?.date ?? day) } label: {
                                    Text("Move \(AffordText.dollars(moves.reduce(0) { $0 + $1.cents })) from \(moveNames(moves)) \((check.action.apply?.date ?? day) <= today ? "today" : "by \((check.action.apply?.date ?? day).short)")")
                                        .font(.subheadline.weight(.semibold))
                                        .frame(maxWidth: .infinity)
                                }
                                .buttonStyle(.borderedProminent)
                                .tint(Theme.brand)
                            }
                        }
                        if day == today, let left = leftToday, let line = AffordText.todayLine(check, amountCents: amount.cents, leftTodayCents: left, budgetDaysLeft: budgetDaysLeft) {
                            Text(line)
                                .font(.footnote.weight(.semibold))
                                .frame(maxWidth: .infinity, alignment: .leading)
                        }
                        // Needs savings or doesn't fit: say which savings are protected and never used (as on the website).
                        if cardFits == nil, AffordText.shownVerdict(check) != .yes, check.action.kind == .move || check.verdict == .notYet, let line = lockedLine {
                            Text(line)
                                .font(.footnote)
                                .foregroundStyle(.secondary)
                                .frame(maxWidth: .infinity, alignment: .leading)
                        }
                        // Only when it matters: a buy of $250+ that takes $50 a month or more off the goal, or past your spare cash.
                        if let slows, (amount.cents >= 25_000 && slows.beforeCents - slows.afterCents >= 5_000) || check.room.cushion != nil {
                            Text(AffordText.goalSlowText(slows))
                                .font(.footnote)
                                .foregroundStyle(.secondary)
                                .frame(maxWidth: .infinity, alignment: .leading)
                        }
                        // In goal time: about how many days of saving toward a goal this is (as on the website).
                        if !goalTime.isEmpty {
                            Text("In goal time: " + goalTime.prefix(2).map { "\(GoalDelay.time($0.days)) of your \($0.name)" }.joined(separator: " · "))
                                .font(.footnote)
                                .foregroundStyle(.secondary)
                                .frame(maxWidth: .infinity, alignment: .leading)
                        }
                        if let miss = cardMiss, miss.fix != AffordText.doableTitle(check.action) {
                            Text(miss.fix.map { "If you put it on your \(miss.name) instead: \($0.prefix(1).lowercased())\($0.dropFirst())" } ?? (miss.room != nil && miss.due != nil
                                 ? "On credit it doesn't fit either: your \(miss.name) has room for \(AffordText.dollars(miss.room!)) more on the \(miss.due!.short) bill."
                                 : "On credit it doesn't fit either: your lowest balance would be \(AffordText.dollars(miss.low)) on \(miss.lowDate.short), under your \(AffordText.dollars(check.floorCents)) minimum."))
                                .font(.footnote)
                                .foregroundStyle(.secondary)
                                .frame(maxWidth: .infinity, alignment: .leading)
                        }
                        MoneyCard(check: check, today: today, purchaseDay: day)
                        OptionsList(check: check, picked: picked, preview: preview) { option in
                            pick(option)
                        }
                    }
                }
                .padding(.horizontal, 16)
                .padding(.bottom, 32)
                .animation(.snappy, value: check?.verdict)
                .animation(.snappy, value: check == nil)
            }
            .scrollDismissesKeyboard(.interactively)
            .scrollIndicators(.hidden)
            .background(Theme.background.ignoresSafeArea())
            .navigationTitle("Can I afford it?")
            .navigationBarTitleDisplayMode(.inline)
            // Strict mode on (Settings): said up top, as on the website.
            .navigationSubtitle(CloudSync.strictYes() == true ? "Strict · spare cash only, leaving room for everyday" : "")
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done", systemImage: "checkmark") { dismiss() }
                }
            }
            .sensoryFeedback(Self.haptic(check?.verdict), trigger: check?.verdict)
        }
        .tint(Theme.brand)
        .task(id: CheckKey(input: input, request: request)) {
            guard let request else {
                withAnimation(.smooth) { check = nil; cardFits = nil; cardMiss = nil; slows = nil; moved = nil }
                return
            }
            // A short pause so typing "1200" checks once, not four times.
            try? await Task.sleep(for: .milliseconds(120))
            if Task.isCancelled { return }
            let ctx = context
            let result = await Task.detached(priority: .userInitiated) { Afford.check(ctx, request) }.value
            if Task.isCancelled { return }
            // Paying cash needs a change: would the card cover it, keeping your minimum? The same test as Plan › What if.
            var fits: (id: String, name: String, due: Day?, bill: Cents?, low: Cents, lowDate: Day)?
            var miss: (name: String, low: Cents, lowDate: Day, room: Cents?, due: Day?, fix: String?)?
            let paysCash = payOptions.first { $0.id == payWith }.map { AccountKind(rawValue: $0.kindRaw) != .creditCard } ?? true
            if !AffordText.fitsOutright(result), paysCash, ctx.input.strictYes != true, let card = payOptions.first(where: { AccountKind(rawValue: $0.kindRaw) == .creditCard }) {
                var onCard = request
                onCard.paymentAccountId = card.id
                let r = await Task.detached(priority: .userInitiated) { [onCard] in Afford.check(ctx, onCard) }.value
                if AffordText.fitsOutright(r) {
                    let low = (r.lowestUsual ?? r.lowest).after
                    fits = (card.id, card.name, r.card?.due, r.card?.withCents, low.cents, low.date)
                } else {
                    let low = (r.lowestUsual ?? r.lowest).after
                    // Over the card's max bill: name its room, the same number Accounts shows ("room for $X more").
                    // What it takes on the card, as the card's own check says it (it counts the extra money already in checking).
                    let fix = AffordText.shownVerdict(r) == .yesWithPlan ? AffordText.doableTitle(r.action) : nil
                    if let c = r.card, c.withCents > c.capCents {
                        miss = (card.name, low.cents, low.date, max(0, c.capCents - c.usualCents) / 100 * 100, c.due, fix)
                    } else if low.cents < r.floorCents || fix != nil {
                        miss = (card.name, low.cents, low.date, nil, nil, fix)
                    }
                }
            }
            // Your goals in it (debit, and only when it can fit): the goal it slows most.
            var slow: GoalFit.Slowdown?
            if fits == nil, paysCash, AffordText.shownVerdict(result) != .notYet {
                let amountCents = request.amountCents, date = request.date
                slow = await Task.detached(priority: .userInitiated) {
                    let lines = GoalLine.all(ctx.input, forecast: ForecastEngine.build(ctx.input, horizonDays: 90))
                    return GoalFit.slowdown(ctx.input, lines: lines, amountCents: amountCents, date: date, byDay: ctx.usualByDay)
                }.value
            }
            let amountForGoals = request.amountCents
            let delays = await Task.detached(priority: .userInitiated) {
                GoalDelay.of(ctx.input, balances: ForecastEngine.build(ctx.input, horizonDays: 90).openingByAccount, amountCents: amountForGoals)
            }.value
            if Task.isCancelled { return }
            withAnimation(.smooth) {
                goalTime = delays
                slows = slow
                cardFits = fits
                cardMiss = miss
                check = result
                picked = nil
                preview = nil
            }
        }
        .onAppear {
            if payWith.isEmpty {
                payWith = payOptions.first { AccountKind(rawValue: $0.kindRaw) != .creditCard }?.id ?? ""
            }
        }
        .presentationDragIndicator(.visible)
        .presentationBackground(Theme.background)
    }

    private func moveNames(_ moves: [AffordAction.Move]) -> String {
        moves.map { m in LoadSteps.niceName(accounts.first { $0.id == m.fromAccountId }?.name ?? "savings") }.joined(separator: " and ")
    }

    /// As the website's coverShortfall: each move planned from that savings account into checking, in your forecast.
    private func planMoves(_ moves: [AffordAction.Move], by date: Day) {
        let live = accounts.filter { !$0.archived }
        guard let to = live.first(where: { $0.isSpendable && $0.kindRaw == "checking" }) ?? live.first(where: { $0.isSpendable && $0.kindRaw != "savings" }) else {
            moved = "Couldn't find checking"
            return
        }
        let on = date >= today ? date : today
        for m in moves {
            modelContext.insert(TransferRecord(dateISO: on.iso, fromAccountId: m.fromAccountId, toAccountId: to.id, amountCents: m.cents, note: "Cover the shortfall"))
        }
        try? modelContext.save()
        withAnimation(.smooth) { moved = "✓ Planned: \(AffordText.dollars(moves.reduce(0) { $0 + $1.cents })) from \(moveNames(moves)) by \(on.short). It's in your forecast now." }
    }

    private func pick(_ option: AffordAction) {
        guard let request else { return }
        withAnimation(.snappy) {
            if picked == option {
                picked = nil
                preview = nil
            } else {
                picked = option
                preview = Afford.preview(context, request, option: option)
            }
        }
    }

    private static func haptic(_ verdict: AffordVerdict?) -> SensoryFeedback {
        switch verdict {
        case .yes?: return .success
        case .yesWithPlan?: return .warning
        case .notYet?: return .error
        case nil: return .selection
        }
    }

    // MARK: Amount

    private var amountHero: some View {
        VStack(spacing: 14) {
            AmountField(caption: "How much?", amount: $amount, autofocus: true)
            HStack(spacing: 8) {
                ForEach([50, 100, 250, 500, 1_000], id: \.self) { dollars in
                    let isOn = amount == Decimal(dollars)
                    Button {
                        withAnimation(.snappy) { amount = Decimal(dollars) }
                    } label: {
                        Text(dollars >= 1_000 ? "$\(dollars / 1_000)k" : Format.dollars(dollars * 100))
                            .font(.subheadline.weight(.semibold))
                            .monospacedDigit()
                            .lineLimit(1)
                            .minimumScaleFactor(0.8)
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 9)
                            .foregroundStyle(isOn ? Theme.onBrand : Theme.display)
                            .background(isOn ? AnyShapeStyle(Theme.brand.gradient) : AnyShapeStyle(Theme.surface.opacity(0.8)), in: .capsule)
                            .overlay(Capsule().strokeBorder(isOn ? Color.clear : Theme.hairline, lineWidth: 1))
                    }
                    .buttonStyle(.plain)
                }
            }
            .sensoryFeedback(.selection, trigger: amount)
        }
        .padding(18)
        .background { HeroGlow(tint: VerdictHero.style(check.map(AffordText.shownVerdict)).tint).clipShape(.rect(cornerRadius: 28, style: .continuous)) }
        .overlay(RoundedRectangle(cornerRadius: 28, style: .continuous).strokeBorder(Theme.hairline.opacity(0.6), lineWidth: 0.5))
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
        }
        .padding(18)
        .background(Theme.surface, in: .rect(cornerRadius: 24, style: .continuous))
    }

    private var whenChoices: [Choice<When>] {
        // Same chips as the website: Today, Tomorrow, Payday {weekday}, Other day.
        var choices = [Choice(value: When.today, label: "Today", symbol: "sun.max.fill"),
                       Choice(value: When.tomorrow, label: "Tomorrow", symbol: "sunrise.fill")]
        if let payday, payday > today.adding(days: 1) {
            let wd = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][payday.weekday]
            choices.append(Choice(value: .payday, label: "Payday \(wd)", symbol: "arrow.down.circle.fill"))
        }
        choices.append(Choice(value: .pick, label: "Other day", symbol: "calendar"))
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

/// The answer, big and clear: the web's headline, and what to do.
struct VerdictHero: View {
    let check: AffordCheck
    let title: String
    var reservedCents: Cents = 0
    /// Bought today: the amount and today's limit, so a buy past today's limit says so (answerLine).
    var amountCents: Cents? = nil
    var leftTodayCents: Cents? = nil
    /// The plan tips its budget this month: the yes is amber and says so (afford-result.tsx PlanImpact overBudget).
    var overBudget = false
    /// "Why?" opens the rest of the sentence (afford-sheet.tsx); a new answer starts short again.
    @State private var whyOpen = false

    /// The first sentence of a why ("… minimum. At your usual pace …" → "… minimum.").
    static func firstSentence(_ t: String) -> String {
        let c = Array(t)
        for i in c.indices where ".!?".contains(c[i]) {
            var j = i + 1
            if j == c.count { return t }
            guard c[j].isWhitespace else { continue }
            while j < c.count, c[j].isWhitespace { j += 1 }
            if j < c.count, c[j].isUppercase || c[j] == "(" { return String(c[...i]) }
        }
        return t
    }

    /// One of the app's few answers, the same words as the website: Fits, Planned, With a change, Not yet.
    static func word(_ c: AffordCheck) -> String { AffordText.word(c) }

    static func style(_ verdict: AffordVerdict?) -> (symbol: String, tint: Color) {
        switch verdict {
        case .yes?: ("checkmark.circle.fill", Theme.brand)
        case .yesWithPlan?: ("arrow.triangle.branch", Theme.warn)
        case .notYet?: ("hourglass", Theme.danger)
        case nil: ("cart.fill", Theme.brand)
        }
    }

    var body: some View {
        // A yes from the extra money in checking is amber, never the same yes as a coffee (afford-result.tsx lookOf).
        let eyebrow = AffordText.yesEyebrow(check)
        let over = overBudget && AffordText.shownVerdict(check) == .yes
        let answer = AffordText.answerLine(check, amountCents: amountCents, leftTodayCents: leftTodayCents)
        // Over today's limit is still a yes, but amber (as on the website).
        let overToday = answer == "Yes, but it's over today's limit."
        let style = eyebrow == nil && !over && !overToday ? Self.style(AffordText.shownVerdict(check)) : (symbol: over ? "exclamationmark.circle.fill" : "checkmark.circle.fill", tint: Theme.warn)
        VStack(alignment: .leading, spacing: 14) {
            HStack(spacing: 14) {
                Image(systemName: style.symbol)
                    .scaledFont(28, weight: .semibold)
                    .foregroundStyle(Theme.onBrand)
                    .frame(width: 56, height: 56)
                    .background(style.tint.gradient, in: .circle)
                    .shadow(color: style.tint.opacity(0.35), radius: 10, y: 4)
                    .contentTransition(.symbolEffect(.replace))
                    .symbolEffect(.bounce, value: check.verdict)
                VStack(alignment: .leading, spacing: 2) {
                    // The answer in one plain line (as on the website); the why underneath.
                    Text(over ? (answer == "Yes, it's already planned." ? "Planned, but over budget." : "\(answer.hasSuffix(".") ? String(answer.dropLast()) : answer), but over budget.") : answer)
                        .font(.title3.weight(.bold))
                        .foregroundStyle(Theme.display)
                    if !title.isEmpty {
                        Text("\(overToday ? "Over today's limit" : eyebrow ?? Self.word(check)) · \(title)").font(.subheadline).foregroundStyle(.secondary).lineLimit(1)
                    }
                }
            }
            // The website's sentence, word for word, in whole dollars (AffordText): one line, the rest behind Why?.
            let why = AffordText.explain(check, reservedCents: reservedCents).why
            let first = Self.firstSentence(why)
            VStack(alignment: .leading, spacing: 6) {
                Text(whyOpen ? why : first)
                    .font(.subheadline)
                    .foregroundStyle(Theme.display)
                    .fixedSize(horizontal: false, vertical: true)
                if first.count < why.count {
                    Button(whyOpen ? "Less" : "Why?") { withAnimation(.snappy) { whyOpen.toggle() } }
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(Theme.brand)
                        .buttonStyle(.plain)
                }
            }
            .onChange(of: why) { whyOpen = false }
        }
        .padding(18)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background { HeroGlow(tint: style.tint).clipShape(.rect(cornerRadius: 26, style: .continuous)) }
        .overlay(RoundedRectangle(cornerRadius: 26, style: .continuous).strokeBorder(style.tint.opacity(0.25), lineWidth: 1))
        .accessibilityElement(children: .combine)
    }
}

/// Where the money comes from and when: the card bill against its max (the threshold), or this pay period's
/// spending money; then the lowest point against your minimum.
struct MoneyCard: View {
    let check: AffordCheck
    let today: Day
    let purchaseDay: Day

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            if let card = check.card, !check.cash.beyondHorizon {
                CardTimeline(check: check, card: card, today: today, purchaseDay: purchaseDay)
                StatementMeter(card: card)
            } else {
                HStack(spacing: 10) {
                    IconBadge(symbol: check.cash.viaCard == nil ? "banknote.fill" : "creditcard.fill", tint: Theme.outflow, size: 30)
                    Text(cashLine)
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(Theme.display)
                    Spacer()
                }
                SpendingMoneyMeter(room: check.room, moved: check.verdict != .yes && check.action.kind == .move ? (check.action.apply?.moves ?? []).reduce(0) { $0 + $1.cents } : 0)
            }
            Divider().overlay(Theme.hairline)
            let lows = check.lowestUsual ?? check.lowest
            LowPointBars(before: lows.before.cents, after: lows.after.cents, afterDate: lows.after.date, floorCents: check.floorCents,
                         moved: check.verdict != .yes && check.action.kind == .move ? (check.action.apply?.moves ?? []).reduce(0) { $0 + $1.cents } : 0)
            if let short = check.alreadyShort {
                Label("Already \(Format.dollars(short.cents)) under your minimum on \(short.date.short) without this", systemImage: "exclamationmark.triangle.fill")
                    .font(.caption)
                    .foregroundStyle(Theme.warn)
            }
        }
        .padding(18)
        .background(Theme.surface, in: .rect(cornerRadius: 24, style: .continuous))
    }

    private var cashLine: String {
        if check.cash.beyondHorizon { return "Paid on a statement after the next 90 days" }
        return check.cash.date == today ? "Cash leaves today" : "Cash leaves \(check.cash.date.short)"
    }
}

/// On the card → statement closes → cash leaves on the due date.
private struct CardTimeline: View {
    let check: AffordCheck
    let card: AffordCheck.Card
    let today: Day
    let purchaseDay: Day

    var body: some View {
        HStack(alignment: .top, spacing: 0) {
            stop("creditcard.fill", purchaseDay, "On \(card.name)", Theme.brand)
            connector
            stop("doc.text.fill", card.closes, "Statement closes", Theme.warn)
            connector
            stop("banknote.fill", check.cash.date, "Cash leaves", Theme.outflow, strong: true)
        }
    }

    private var connector: some View {
        Rectangle().fill(Theme.hairline).frame(height: 2).frame(maxWidth: .infinity).padding(.top, 14)
    }

    private func stop(_ symbol: String, _ date: Day, _ caption: String, _ tint: Color, strong: Bool = false) -> some View {
        VStack(spacing: 4) {
            Image(systemName: symbol)
                .scaledFont(13, weight: .semibold)
                .foregroundStyle(strong ? Theme.onBrand : tint)
                .frame(width: 30, height: 30)
                .background(strong ? AnyShapeStyle(tint.gradient) : AnyShapeStyle(tint.opacity(0.14)), in: .circle)
            Text(date == today ? "Today" : date.short)
                .font(.caption.weight(.bold))
                .foregroundStyle(Theme.display)
            Text(caption)
                .font(.caption2)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
                .lineLimit(2)
        }
        .frame(width: 84)
    }
}

/// The card bill: what's already headed for it, this purchase, and the max you can pay in full from cash
/// (the web's card max). Past the max, the rest would need savings.
private struct StatementMeter: View {
    let card: AffordCheck.Card

    var body: some View {
        let top = Double(max(card.withCents, card.capCents, 1)) * 1.06
        let over = card.withCents > card.capCents
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .firstTextBaseline) {
                Text("\(card.name) bill, \(card.due.short)")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(.secondary)
                Spacer()
                Text(Format.dollars(card.withCents))
                    .font(.system(.headline, design: .serif).weight(.bold))
                    .monospacedDigit()
                    .foregroundStyle(over ? Theme.danger : Theme.display)
                    .contentTransition(.numericText(value: Double(card.withCents)))
            }
            GeometryReader { geo in
                let w = geo.size.width
                let x = { (c: Cents) in w * min(1, max(0, Double(c)) / top) }
                ZStack(alignment: .leading) {
                    Capsule().fill(Theme.hairline.opacity(0.7))
                    Capsule().fill((over ? Theme.danger : Theme.brand).gradient).frame(width: max(6, x(card.withCents)))
                    Capsule().fill(Theme.display.opacity(0.25)).frame(width: max(0, x(card.usualCents)))
                    Capsule().fill(Theme.display).frame(width: 2, height: 18).offset(x: x(card.capCents) - 1)
                }
            }
            .frame(height: 12)
            HStack(spacing: 12) {
                legend(Theme.display.opacity(0.25), "Without it ~\(Format.dollars(card.usualCents))")
                legend(over ? Theme.danger : Theme.brand, "This")
                Spacer()
                legend(Theme.display, "Cash pays \(Format.dollars(max(0, card.capCents)))", bar: true)
            }
            .font(.caption.weight(.medium))
            .foregroundStyle(.secondary)
            // The same sentence as the website's card tile.
            Text(over
                 ? "Bill goes from ~\(Format.dollars(card.usualCents)) to \(Format.dollars(card.withCents)). Cash covers \(Format.dollars(max(0, card.capCents))); the rest needs your cushion above your minimum or savings."
                 : "Bill goes from ~\(Format.dollars(card.usualCents)) to \(Format.dollars(card.withCents)), all paid from cash.")
                .font(.footnote)
                .foregroundStyle(.secondary)
                .fixedSize(horizontal: false, vertical: true)
        }
        .animation(.snappy, value: card)
    }

    private func legend(_ color: Color, _ text: String, bar: Bool = false) -> some View {
        HStack(spacing: 5) {
            if bar { Capsule().fill(color).frame(width: 2, height: 10) } else { Circle().fill(color).frame(width: 7, height: 7) }
            Text(text).monospacedDigit()
        }
    }
}

/// Spending money in the pay period when the cash leaves: before → after, and any borrowed from the next.
private struct SpendingMoneyMeter: View {
    let room: AffordCheck.Room
    /// The savings move the answer needs, so the parts add up to the price (impact-tiles.tsx).
    var moved: Cents = 0

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .firstTextBaseline) {
                Text(room.start == room.end ? "Spare cash, \(room.start.short)" : "Spare cash, \(room.start.short)–\(room.end.short)")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(.secondary)
                Spacer()
                BeforeAfter(before: room.before, after: room.after)
            }
            GeometryReader { geo in
                let share = room.before > 0 ? Double(room.after) / Double(room.before) : 0
                ZStack(alignment: .leading) {
                    Capsule().fill(Theme.hairline.opacity(0.7))
                    Capsule().fill(Theme.brand.opacity(0.3)).frame(width: room.before > 0 ? geo.size.width : 0)
                    Capsule().fill(Theme.brand.gradient).frame(width: max(room.after > 0 ? 6 : 0, geo.size.width * share))
                }
            }
            .frame(height: 12)
            if let cushion = room.cushion, cushion - (room.keep ?? 0) > 0 {
                // Past spare cash, covered by the extra money already in checking (as on the website).
                // Of the price: the part past spare cash (what's kept for everyday things isn't part of it).
                Label("Plus \(Format.dollars(max(0, cushion - (room.keep ?? 0)))) from your cushion above your minimum" + (moved > 0 ? ", and \(Format.dollars(moved)) moved in from savings" : ""), systemImage: "checkmark.shield.fill")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            } else if room.borrowed > 0 {
                Label("\(Format.dollars(room.borrowed)) from your next paycheck", systemImage: "arrow.uturn.backward.circle.fill")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            } else if room.shortfall > 0 {
                Label("\(Format.dollars((room.shortfall + 99) / 100 * 100)) more than your spare cash (\(Format.dollars(room.before)))", systemImage: "exclamationmark.circle.fill")
                    .font(.caption)
                    .foregroundStyle(Theme.warn)
            }
        }
        .animation(.snappy, value: room)
    }
}

/// The ways to make it work, each with its trade-off. Tap one to see what the answer becomes.
struct OptionsList: View {
    let check: AffordCheck
    let picked: AffordAction?
    let preview: AffordCheck?
    let onPick: (AffordAction) -> Void

    private var options: [AffordAction] {
        check.verdict == .yes ? [] : Array(check.alternatives)
    }

    var body: some View {
        if !options.isEmpty {
            VStack(alignment: .leading, spacing: 12) {
                SectionTitle(text: "Other ways")
                VStack(spacing: 10) {
                    ForEach(Array(options.enumerated()), id: \.offset) { _, option in
                        row(option)
                    }
                }
                Label("Protected savings are never suggested", systemImage: "lock.fill")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .padding(.horizontal, 4)
            }
        }
    }

    static func symbol(_ kind: AffordAction.Kind) -> String {
        switch kind {
        case .go: "checkmark.circle.fill"
        case .move: "arrow.left.arrow.right.circle.fill"
        case .lean: "leaf.fill"
        case .skipPlan: "calendar.badge.minus"
        case .goal: "target"
        case .cheaper: "scissors"
        case .wait: "clock.fill"
        case .holdOff: "pause.circle.fill"
        }
    }

    private func row(_ option: AffordAction) -> some View {
        let isOn = picked == option
        return Button { onPick(option) } label: {
            VStack(alignment: .leading, spacing: 10) {
                HStack(alignment: .top, spacing: 12) {
                    IconBadge(symbol: Self.symbol(option.kind), tint: Theme.brand, size: 34)
                    VStack(alignment: .leading, spacing: 3) {
                        Text(option.title)
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(Theme.display)
                            .multilineTextAlignment(.leading)
                        Text(option.detail)
                            .font(.caption)
                            .foregroundStyle(.secondary)
                            .multilineTextAlignment(.leading)
                            .lineLimit(isOn ? nil : 2)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    Spacer(minLength: 0)
                    Image(systemName: isOn ? "chevron.up" : "chevron.down")
                        .font(.caption.weight(.bold))
                        .foregroundStyle(.tertiary)
                }
                if isOn, let preview {
                    let style = VerdictHero.style(preview.verdict)
                    HStack(spacing: 8) {
                        Image(systemName: style.symbol).foregroundStyle(style.tint)
                        Text("Then: \(VerdictHero.word(preview))")
                            .font(.footnote.weight(.semibold))
                            .foregroundStyle(Theme.display)
                        Spacer()
                        Text("Low \(Format.dollars((preview.lowestUsual ?? preview.lowest).after.cents))")
                            .font(.footnote.weight(.semibold))
                            .monospacedDigit()
                            .foregroundStyle(.secondary)
                    }
                    .padding(10)
                    .background(style.tint.opacity(0.10), in: .rect(cornerRadius: 12, style: .continuous))
                    .transition(.opacity.combined(with: .move(edge: .top)))
                }
            }
            .padding(14)
            .background(Theme.surface, in: .rect(cornerRadius: 20, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 20, style: .continuous).strokeBorder(isOn ? Theme.brand.opacity(0.5) : .clear, lineWidth: 1.5))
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
                        .scaledFont(15, weight: .semibold)
                        .foregroundStyle(isOn ? Theme.onBrand : Theme.brand)
                        .frame(width: 30, height: 30)
                        .background(isOn ? Theme.onBrand.opacity(0.2) : Theme.brand.opacity(0.12), in: .circle)
                    Spacer()
                    if isOn {
                        Image(systemName: "checkmark.circle.fill")
                            .foregroundStyle(Theme.onBrand)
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
            .foregroundStyle(isOn ? Theme.onBrand : Theme.display)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(12)
            .background(isOn ? AnyShapeStyle(Theme.brand.gradient) : AnyShapeStyle(Theme.background), in: .rect(cornerRadius: 18, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(isOn ? Color.clear : Theme.hairline, lineWidth: 1))
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(isOn ? .isSelected : [])
    }
}


/// Lowest point now vs. after buying, as two bars with your minimum marked.
private struct LowPointBars: View {
    let before: Cents
    let after: Cents
    let afterDate: Day
    let floorCents: Cents
    /// The suggested move from savings: where the low point ends up with it (only when it's needed).
    var moved: Cents = 0

    var body: some View {
        let fixed: Cents? = moved > 0 && after < floorCents ? after + moved : nil
        let top = Double(max(before, after, floorCents, fixed ?? 0, 1))
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .firstTextBaseline) {
                Text("Lowest in 90 days")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(.secondary)
                Spacer()
                Text(afterDate.short)
                    .font(.caption.weight(.medium))
                    .foregroundStyle(.tertiary)
            }
            bar("Now", cents: before, top: top, color: Theme.brand.opacity(0.35))
            bar("After", cents: after, top: top, color: after < 0 ? Theme.danger : after < floorCents ? Theme.warn : Theme.brand)
            if let fixed {
                bar("Moved", cents: fixed, top: top, color: Theme.brand)
                Text("With the \(Format.dollars(moved)) move from savings, it stays at \(Format.dollars(fixed))\(fixed >= floorCents ? ", \(Format.dollars(fixed - floorCents)) above your minimum" : "").")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if floorCents > 0 {
                HStack(spacing: 6) {
                    Capsule().fill(Theme.warn).frame(width: 2, height: 10)
                    Text("Minimum \(Format.dollars(floorCents))")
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
            // Under your minimum, whole dollars rounded down, as the answer says it.
            Text(Format.dollars(cents < floorCents ? (cents >= 0 ? cents / 100 : (cents - 99) / 100) * 100 : cents))
                .font(.system(.subheadline, design: .serif).weight(.bold))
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
                .font(.system(.headline, design: .serif).weight(.bold))
                .foregroundStyle(after == 0 ? Theme.danger : Theme.display)
                .contentTransition(.numericText(value: Double(after)))
        }
        .font(.subheadline)
        .monospacedDigit()
    }
}

