import SwiftData
import SwiftUI
import RunwayKit

/// First launch: a short welcome, then either five quick questions (what's in checking, your pay,
/// your big bills, a credit card, your minimum balance), signing in to a website account, or looking around the sample first.
/// The website's Get started asks the same things, in the same words.
struct FirstRun: View {
    @Environment(\.modelContext) private var context
    @Environment(\.dismiss) private var dismiss
    @AppStorage(FirstRun.doneKey) private var done = false
    @AppStorage("rt.tab") private var tab = "today"

    static let doneKey = "rt.setupDone"

    private enum Step: Int { case welcome, account, checking, pay, bills, card, minimum }
    @State private var step: Step = .welcome
    @State private var checking: Decimal = 0
    @State private var pay: Decimal = 0
    @State private var frequency: Frequency = .biweekly
    @State private var nextPayday = Calendar.current.date(byAdding: .day, value: 7, to: .now) ?? .now
    @State private var minimum: Decimal = 500
    /// A credit card, if you use one: what you owe and its two dates, so its bill shows up (as the website's Credit cards step).
    @State private var hasCard = false
    @State private var cardOwed: Decimal = 0
    @State private var cardClose = 20
    @State private var cardDue = 15
    /// Rent and the other big bills, entered here so the first limit already leaves room for them.
    @State private var bills: [BillDraft] = [BillDraft(name: "Rent", category: "Housing", day: 1), BillDraft(name: "", day: 15), BillDraft(name: "", day: 20)]

    struct BillDraft: Identifiable {
        let id = UUID()
        var name: String
        var category: String? = nil
        var amount = ""
        var day: Int
        var cents: Cents { Cents(((Double(amount.replacingOccurrences(of: ",", with: "")) ?? 0) * 100).rounded()) }
    }

    var body: some View {
        NavigationStack {
            ZStack {
                Theme.background.ignoresSafeArea()
                VStack(spacing: 0) {
                    if step.rawValue >= Step.checking.rawValue { progress }
                    ScrollView {
                        content
                            .padding(.horizontal, 24)
                            .padding(.top, 12)
                            .frame(maxWidth: .infinity)
                    }
                    .scrollBounceBehavior(.basedOnSize)
                    footer
                }
            }
            .toolbar {
                if step != .welcome {
                    ToolbarItem(placement: .topBarLeading) {
                        Button("Back", systemImage: "chevron.left") { go(step == .account || step == .checking ? .welcome : Step(rawValue: step.rawValue - 1) ?? .welcome) }
                    }
                }
            }
        }
        .tint(Theme.brand)
        .interactiveDismissDisabled()
    }

    // MARK: Pages

    @ViewBuilder private var content: some View {
        switch step {
        case .welcome: welcome
        case .account:
            VStack(alignment: .leading, spacing: 16) {
                title("Sign in", "Use the same account as runwaytomorrow.com. Your money comes with you, and you can connect your bank.")
                CloudCard()
            }
        case .checking:
            VStack(spacing: 18) {
                title("What's in checking right now?", "The account your pay lands in and bills come out of. A rough number is fine.")
                AmountField(caption: "Checking balance", amount: $checking, autofocus: true)
            }
        case .pay:
            VStack(spacing: 18) {
                title("Your take-home pay", "What lands in checking each payday, after taxes.")
                AmountField(caption: "Each paycheck", amount: $pay, autofocus: true)
                ChoiceChips(choices: [
                    Choice(value: Frequency.weekly, label: "Every week", symbol: "calendar"),
                    Choice(value: Frequency.biweekly, label: "Every 2 weeks", symbol: "calendar.badge.clock"),
                    Choice(value: Frequency.semimonthly, label: "15th and last day", symbol: "calendar.day.timeline.left"),
                    Choice(value: Frequency.monthly, label: "Once a month", symbol: "calendar.circle"),
                ], selection: $frequency)
                if frequency != .semimonthly {
                    SurfaceCard {
                        DatePicker("Next payday", selection: $nextPayday, in: Date.now..., displayedComponents: .date)
                            .tint(Theme.brand)
                            .padding(.horizontal, 16)
                            .padding(.vertical, 8)
                    }
                }
            }
        case .bills:
            VStack(spacing: 18) {
                title("Your big bills", "Rent and anything else large that leaves checking each month. Add the rest later.")
                VStack(spacing: 10) {
                    ForEach($bills) { $b in billRow($b) }
                }
            }
        case .card:
            VStack(spacing: 18) {
                title("A credit card?", "Purchases on a card leave checking when you pay the statement, not the day you buy. Add the one you use most; more later in Accounts.")
                ChoiceChips(choices: [
                    Choice(value: false, label: "No card", symbol: "banknote"),
                    Choice(value: true, label: "I use one", symbol: "creditcard"),
                ], selection: $hasCard)
                if hasCard {
                    AmountField(caption: "Owed on it now", amount: $cardOwed)
                    SurfaceCard {
                        VStack(spacing: 0) {
                            dayMenu("Statement closes", $cardClose)
                            Divider().overlay(Theme.hairline)
                            dayMenu("Payment due", $cardDue)
                        }
                        .padding(.horizontal, 16)
                        .padding(.vertical, 4)
                    }
                }
            }
        case .minimum:
            VStack(spacing: 18) {
                title("Your minimum balance", "The least you want in checking. Your daily limit keeps you above it, even on the tightest day.")
                AmountField(caption: "Keep at least", amount: $minimum)
                HStack(spacing: 8) {
                    ForEach([0, 250, 500, 1_000], id: \.self) { d in
                        Button(d == 0 ? "None" : Format.dollars(d * 100)) { withAnimation(.snappy) { minimum = Decimal(d) } }
                            .font(.subheadline.weight(.semibold))
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 9)
                            .foregroundStyle(minimum == Decimal(d) ? Theme.onBrand : Theme.display)
                            .background(minimum == Decimal(d) ? AnyShapeStyle(Theme.brand.gradient) : AnyShapeStyle(Theme.surface.opacity(0.8)), in: .capsule)
                            .buttonStyle(.plain)
                    }
                }
                Text("Your first limits split what's left after bills evenly across the days to payday. As your spending comes in, they follow your habits: more on busy days, less on quiet ones. Add smaller bills in Money › Bills, or connect your bank from Accounts.")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
                    .padding(.top, 8)
            }
        }
    }

    private func billRow(_ b: Binding<BillDraft>) -> some View {
        HStack(spacing: 10) {
            TextField("Bill name", text: b.name)
                .font(.body.weight(.semibold))
                .textInputAutocapitalization(.words)
            HStack(spacing: 1) {
                Text("$").foregroundStyle(.secondary)
                TextField("0", text: b.amount)
                    .keyboardType(.decimalPad)
                    .monospacedDigit()
                    .frame(width: 70)
            }
            .font(.body.weight(.semibold))
            Menu {
                Picker("Day", selection: b.day) {
                    ForEach(1...28, id: \.self) { d in Text("the \(Self.ordinal(d))").tag(d) }
                    // 31 lands on each month's last day (Feb 28, Apr 30), like the website.
                    Text("the last day").tag(31)
                }
            } label: {
                Text(b.wrappedValue.day == 31 ? "last day" : "on \(Self.ordinal(b.wrappedValue.day))")
                    .font(.subheadline.weight(.semibold))
                    .padding(.horizontal, 10)
                    .padding(.vertical, 6)
                    .glassEffect(.regular.tint(Theme.brand.opacity(0.12)), in: .capsule)
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
        .background(Theme.surface.opacity(0.8), in: .rect(cornerRadius: 16, style: .continuous))
    }

    private func dayMenu(_ label: String, _ day: Binding<Int>) -> some View {
        Picker(label, selection: day) {
            ForEach(1...28, id: \.self) { Text("The \(Self.ordinal($0))").tag($0) }
            Text("Last day of the month").tag(-1)
        }
        .pickerStyle(.menu)
        .tint(Theme.brand)
        .frame(minHeight: 44)
    }

    private static func ordinal(_ n: Int) -> String {
        let s = (11...13).contains(n % 100) ? "th" : [1: "st", 2: "nd", 3: "rd"][n % 10] ?? "th"
        return "\(n)\(s)"
    }

    private var welcome: some View {
        VStack(spacing: 26) {
            Image(systemName: "sunrise.fill")
                .font(.system(size: 46))
                .foregroundStyle(Theme.brand.gradient)
                .frame(width: 96, height: 96)
                .glassEffect(.regular, in: .circle)
                .padding(.top, 36)
            VStack(spacing: 10) {
                Text("Know what you can spend today")
                    .font(.system(.largeTitle, design: .serif).weight(.bold))
                    .foregroundStyle(Theme.display)
                    .multilineTextAlignment(.center)
                Text("One number a day, with every bill already covered.")
                    .font(.body)
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
            }
            VStack(alignment: .leading, spacing: 18) {
                point("sunrise", "Today's limit", "How much you can spend today and stay on budget, with every bill until payday already covered.")
                point("questionmark.circle", "Can I afford it?", "One clear answer before you buy.")
                point("calendar", "See ahead", "Your balance weeks out, with paydays, bills and plans.")
            }
            .padding(.top, 6)
        }
    }

    private func point(_ icon: String, _ head: String, _ body: String) -> some View {
        HStack(alignment: .top, spacing: 14) {
            Image(systemName: icon)
                .font(.title3)
                .foregroundStyle(Theme.brand)
                .frame(width: 30)
            VStack(alignment: .leading, spacing: 2) {
                Text(head).font(.headline).foregroundStyle(Theme.display)
                Text(body).font(.subheadline).foregroundStyle(.secondary)
            }
        }
        .accessibilityElement(children: .combine)
    }

    private func title(_ head: String, _ body: String) -> some View {
        VStack(spacing: 8) {
            Text(head)
                .font(.system(.title, design: .serif).weight(.bold))
                .foregroundStyle(Theme.display)
                .multilineTextAlignment(.center)
            Text(body)
                .font(.subheadline)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
        }
        .frame(maxWidth: .infinity)
        .padding(.top, 8)
    }

    private var progress: some View {
        let n = step.rawValue - Step.checking.rawValue
        return HStack(spacing: 6) {
            ForEach(0..<5, id: \.self) { i in
                Capsule()
                    .fill(i <= n ? AnyShapeStyle(Theme.brand) : AnyShapeStyle(Theme.hairline))
                    .frame(height: 4)
            }
        }
        .padding(.horizontal, 24)
        .padding(.top, 8)
        .accessibilityLabel("Step \(n + 1) of 5")
    }

    // MARK: Buttons

    @ViewBuilder private var footer: some View {
        VStack(spacing: 10) {
            switch step {
            case .welcome:
                wide("Set up my money") { go(.checking) }
                Button("I already have an account") { go(.account) }
                    .font(.body.weight(.semibold))
                    .frame(maxWidth: .infinity, minHeight: 44)
                Button("Look around with sample money first") { finish() }
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                    .frame(minHeight: 44)
            case .account:
                wide("Done") { finish() }
            case .checking:
                wide("Next") { go(.pay) }
            case .pay:
                wide("Next") { go(.bills) }.disabled(pay <= 0)
            case .bills:
                wide(bills.contains { $0.cents > 0 } ? "Next" : "Skip for now") { go(.card) }
            case .card:
                wide("Next") { go(.minimum) }
            case .minimum:
                wide("Start") { save() }
            }
        }
        .padding(.horizontal, 24)
        .padding(.bottom, 16)
        .padding(.top, 8)
    }

    private func wide(_ label: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(label).frame(maxWidth: .infinity, minHeight: 30)
        }
        .buttonStyle(.brand)
    }

    private func go(_ s: Step) {
        withAnimation(.smooth) { step = s }
    }

    private func finish() {
        done = true
        dismiss()
    }

    /// Your answers replace the sample: one checking account, your paycheck, your minimum balance.
    private func save() {
        SampleSeeder.removeSample(context)
        let today = Day.today()
        let account = AccountRecord(id: UUID().uuidString, name: "Checking", kindRaw: AccountKind.checking.rawValue,
                                    balanceCents: checking.cents, balanceAsOfISO: today.iso, isSpendable: true, sortOrder: 0)
        context.insert(account)
        // Pay that landed today is already in the balance, so the first one counted is tomorrow or later.
        let start = frequency == .semimonthly ? today.adding(days: 1) : Day(nextPayday)
        let rule = RuleRecord(id: UUID().uuidString, name: "Paycheck", kindRaw: RuleKind.income.rawValue, amountCents: pay.cents,
                              accountId: account.id, frequencyRaw: frequency.rawValue, startISO: start.iso)
        rule.weekendAdjustRaw = WeekendAdjust.before.rawValue
        switch frequency {
        case .monthly: rule.dayOfMonth = start.dayOfMonth
        case .semimonthly:
            rule.dayOfMonth = 15
            rule.secondDayOfMonth = -1
        default: break
        }
        context.insert(rule)
        for b in bills where b.cents > 0 {
            let name = b.name.trimmingCharacters(in: .whitespaces)
            let bill = RuleRecord(id: UUID().uuidString, name: name.isEmpty ? "Bill" : name, kindRaw: RuleKind.bill.rawValue, amountCents: b.cents,
                                  accountId: account.id, frequencyRaw: Frequency.monthly.rawValue, startISO: today.adding(days: 1).iso)
            bill.dayOfMonth = b.day
            bill.category = b.category ?? (name.lowercased().contains("rent") || name.lowercased().contains("mortgage") ? "Housing" : nil)
            context.insert(bill)
        }
        if hasCard {
            let card = AccountRecord(id: UUID().uuidString, name: "Credit card", kindRaw: AccountKind.creditCard.rawValue,
                                     balanceCents: cardOwed.cents, balanceAsOfISO: today.iso, isSpendable: false, sortOrder: 1)
            card.statementCloseDay = cardClose
            card.paymentDueDay = cardDue
            card.paymentAccountId = account.id
            card.payInFull = true
            context.insert(card)
        }
        if let settings = try? context.fetch(FetchDescriptor<SettingsRecord>()).first {
            settings.cashFloorCents = minimum.cents
        } else {
            context.insert(SettingsRecord(cashFloorCents: minimum.cents, everydayPerDayCents: 0, horizonDays: 30))
        }
        try? context.save()
        tab = "today"
        finish()
    }
}
