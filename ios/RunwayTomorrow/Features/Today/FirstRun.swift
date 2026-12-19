import SwiftData
import SwiftUI
import RunwayKit

/// First launch: a short welcome, then either three quick questions (what's in checking, your pay,
/// your minimum balance), signing in to a website account, or looking around the sample first.
/// The website's Get started asks the same things, in the same words.
struct FirstRun: View {
    @Environment(\.modelContext) private var context
    @Environment(\.dismiss) private var dismiss
    @AppStorage(FirstRun.doneKey) private var done = false
    @AppStorage("rt.tab") private var tab = "today"

    static let doneKey = "rt.setupDone"

    private enum Step: Int { case welcome, account, checking, pay, minimum }
    @State private var step: Step = .welcome
    @State private var checking: Decimal = 0
    @State private var pay: Decimal = 0
    @State private var frequency: Frequency = .biweekly
    @State private var nextPayday = Calendar.current.date(byAdding: .day, value: 7, to: .now) ?? .now
    @State private var minimum: Decimal = 500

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
                SurfaceCard {
                    VStack(spacing: 0) {
                        Picker("How often", selection: $frequency) {
                            Text("Every week").tag(Frequency.weekly)
                            Text("Every 2 weeks").tag(Frequency.biweekly)
                            Text("15th and last day").tag(Frequency.semimonthly)
                            Text("Once a month").tag(Frequency.monthly)
                        }
                        .padding(.horizontal, 16)
                        .padding(.vertical, 8)
                        if frequency != .semimonthly {
                            Divider().padding(.leading, 16)
                            DatePicker("Next payday", selection: $nextPayday, in: Date.now..., displayedComponents: .date)
                                .padding(.horizontal, 16)
                                .padding(.vertical, 8)
                        }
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
                Text("Next, add rent and other bills in Money › Bills, or connect your bank from Accounts.")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
                    .padding(.top, 8)
            }
        }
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
                point("sunrise", "Today's limit", "How much you can spend today and still pay every bill until payday.")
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
            ForEach(0..<3, id: \.self) { i in
                Capsule()
                    .fill(i <= n ? AnyShapeStyle(Theme.brand) : AnyShapeStyle(Theme.hairline))
                    .frame(height: 4)
            }
        }
        .padding(.horizontal, 24)
        .padding(.top, 8)
        .accessibilityLabel("Step \(n + 1) of 3")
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
                wide("Next") { go(.minimum) }.disabled(pay <= 0)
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
        let start = frequency == .semimonthly ? today : Day(nextPayday)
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
        if let settings = try? context.fetch(FetchDescriptor<SettingsRecord>()).first {
            settings.cashFloorCents = minimum.cents
        } else {
            context.insert(SettingsRecord(cashFloorCents: minimum.cents, everydayPerDayCents: 0, horizonDays: 90))
        }
        try? context.save()
        tab = "today"
        finish()
    }
}
