import SwiftData
import SwiftUI
import RunwayKit

/// Everything that repeats: pay coming in, bills and subscriptions going out, savings set aside.
struct BillsScreen: View {
    @Query(sort: \RuleRecord.name) private var rules: [RuleRecord]
    @Query(filter: #Predicate<AccountRecord> { !$0.archived }, sort: \AccountRecord.sortOrder)
    private var accounts: [AccountRecord]

    @State private var editing: RuleRecord?
    @State private var adding = false
    @State private var editingOneOff: TransactionRecord?
    @State private var opened: TransactionRecord?
    @State private var openedRule: RuleRecord?
    @State private var addingOneOff = false
    @State private var addingTransfer = false
    @State private var picking = false
    @State private var chosen: Set<String> = []
    @State private var bulkNote: String?
    @State private var apart: Set<String> = Set(UserDefaults.standard.stringArray(forKey: BillsScreen.apartKey) ?? [])
    @Environment(\.modelContext) private var context

    /// Pairs you said are different, on this phone (the website's are read from sync too).
    static let apartKey = "rules.apart"
    @Query private var transfers: [TransferRecord]
    @Query(filter: #Predicate<TransactionRecord> { $0.statusRaw == "planned" }, sort: \TransactionRecord.dateISO)
    private var planned: [TransactionRecord]
    @Query(sort: \TransactionRecord.dateISO, order: .reverse) private var allTransactions: [TransactionRecord]
    @AppStorage("rt.moneyPart") private var part: MoneyPart = .budget
    private let today = Day.today()

    /// Money's parts, as on the website: Budget, Activity, Insights, then what repeats.
    enum MoneyPart: String, Hashable { case budget, activity, insights, bills }

    /// Planned one-offs from today on (ISO dates sort as text).
    private var upcoming: [TransactionRecord] { planned.filter { $0.dateISO >= today.iso } }

    private struct RuleGroup: Identifiable {
        let title: String
        let kinds: Set<RuleKind>
        var id: String { title }
    }

    private static let groups = [
        RuleGroup(title: "Money in", kinds: [.income]),
        RuleGroup(title: "Bills", kinds: [.bill, .loanPayment, .cardPayment, .expense]),
        RuleGroup(title: "Subscriptions", kinds: [.subscription]),
        RuleGroup(title: "Savings and transfers", kinds: [.savingsTransfer, .transfer]),
    ]

    private var activeRules: [RuleRecord] { rules.filter(\.active) }
    private var monthlyIn: Cents { activeRules.filter { $0.kindRaw == RuleKind.income.rawValue }.reduce(0) { $0 + $1.monthlyCents } }
    private var monthlyOut: Cents { activeRules.filter { $0.kindRaw != RuleKind.income.rawValue }.reduce(0) { $0 + $1.monthlyCents } }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 28) {
                    PillSwitch(options: [PillOption(value: MoneyPart.budget, label: "Budget"), PillOption(value: .activity, label: "Activity"), PillOption(value: .insights, label: "Insights"), PillOption(value: .bills, label: "Bills")], selection: $part.animation(.smooth))
                    if part == .budget {
                        BudgetView(today: today)
                    } else if part == .activity {
                        ActivityList(transactions: allTransactions, accounts: accounts, today: today, picking: $picking, chosen: $chosen, bulkNote: $bulkNote) { t in
                            if t.statusRaw == "posted" { opened = t } else { editingOneOff = t }
                        }
                        TransfersSection(transfers: transfers, accounts: accounts)
                    } else if part == .insights {
                        InsightsView(today: today)
                    } else if rules.isEmpty && upcoming.isEmpty {
                        EmptyPrompt(
                            symbol: "calendar.badge.plus",
                            title: "Add your pay and bills",
                            message: "Anything that repeats: paychecks, rent, phone, subscriptions.",
                            action: "Add"
                        ) { adding = true }
                        .disabled(accounts.isEmpty)
                    } else {
                        MonthlyBalanceCard(inCents: monthlyIn, outCents: monthlyOut)
                        if !duplicates.isEmpty { duplicatesCard }
                        ForEach(Self.groups) { group in
                            let rows = rules.filter { group.kinds.contains(RuleKind(rawValue: $0.kindRaw) ?? .bill) }
                            if !rows.isEmpty { section(group.title, rows) }
                        }
                        if !upcoming.isEmpty { oneOffSection }
                    }
                }
                .padding(.horizontal, 20)
                .padding(.bottom, 32)
            }
            .scrollIndicators(.hidden)
            .safeAreaInset(edge: .bottom) {
                if picking && part == .activity {
                    BulkTxnBar(chosen: $chosen, transactions: allTransactions) { message in
                        withAnimation(.snappy) {
                            bulkNote = message.isEmpty ? nil : message
                            picking = false
                            chosen = []
                        }
                    }
                    .padding(.horizontal, 16)
                    .padding(.bottom, 6)
                    .transition(.move(edge: .bottom).combined(with: .opacity))
                }
            }
            .onChange(of: part) { _, _ in picking = false; chosen = [] }
            .background(Theme.background.ignoresSafeArea())
            .navigationTitle("Money")
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Menu {
                        Button { adding = true } label: { Label("Something that repeats", systemImage: "repeat") }
                        Button { addingOneOff = true } label: { Label("A one-off", systemImage: "1.circle") }
                        Button { addingTransfer = true } label: { Label("A transfer or card payment", systemImage: "arrow.left.arrow.right") }
                    } label: {
                        Label("Add", systemImage: "plus")
                    }
                    .disabled(accounts.isEmpty)
                }
            }
            .sheet(item: $editing) { RuleEditor(rule: $0) }
            .sheet(isPresented: $adding) { RuleEditor(rule: nil) }
            .sheet(item: $editingOneOff) { OneOffEditor(transaction: $0) }
            .sheet(item: $openedRule) { RuleDetail(record: $0, today: today) }
            .sheet(item: $opened) { t in
                TransactionDetail(record: t, all: allTransactions, accounts: accounts, rules: rules, today: today)
                    .presentationDetents([.large])
            }
            .sheet(isPresented: $addingOneOff) { OneOffEditor(transaction: nil) }
            .sheet(isPresented: $addingTransfer) { TransferEditor(transfer: nil) }
        }
    }

    // MARK: Set up twice?

    /// Repeating items that look like the same bill (a loan paid from two accounts), as the website finds them.
    private var duplicates: [DuplicateRules] {
        Repeats.duplicates(rules.compactMap(EngineMapping.rule), txns: allTransactions.compactMap(EngineMapping.transaction), today: today,
                           dismissed: apart.union(CloudSync.rulesApart()), aliases: CloudSync.aliases())
    }

    private func accountName(_ id: String) -> String { accounts.first { $0.id == id }?.name ?? "another account" }

    private var duplicatesCard: some View {
        VStack(alignment: .leading, spacing: 10) {
            SectionTitle(text: "Set up twice?", trailing: nil)
            ForEach(duplicates) { d in
                VStack(alignment: .leading, spacing: 12) {
                    HStack(spacing: 12) {
                        Image(systemName: "square.on.square")
                            .font(.subheadline.weight(.bold))
                            .foregroundStyle(Theme.warn)
                            .frame(width: 36, height: 36)
                            .background(Theme.warn.opacity(0.15), in: .circle)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(d.keep.name).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.display)
                            Text(([d.keep] + d.drop).map { "\(Format.exact($0.amountCents)) from \(accountName($0.accountId))" }.joined(separator: ", "))
                                .font(.footnote).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                        }
                    }
                    Text("Counting both takes it out twice. Keep the one from \(accountName(d.keep.accountId)), which paid it last; charges from any account still count.")
                        .font(.footnote).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                    HStack(spacing: 10) {
                        Button("Merge into one") { merge(d) }
                            .buttonStyle(.brand)
                        Button("They're different") { keepApart(d) }
                            .buttonStyle(.plain)
                            .foregroundStyle(Theme.brand)
                            .padding(.horizontal, 8)
                    }
                    .font(.subheadline.weight(.semibold))
                }
                .padding(16)
                .background(Theme.surface, in: .rect(cornerRadius: 20, style: .continuous))
                .overlay { RoundedRectangle(cornerRadius: 20, style: .continuous).strokeBorder(Theme.warn.opacity(0.35)) }
            }
        }
    }

    private func merge(_ d: DuplicateRules) {
        let ids = Set(d.drop.map(\.id))
        withAnimation(.snappy) {
            for r in rules where ids.contains(r.id) { context.delete(r) }
            try? context.save()
        }
    }

    private func keepApart(_ d: DuplicateRules) {
        withAnimation(.snappy) { apart.insert(d.key) }
        UserDefaults.standard.set(Array(apart).sorted(), forKey: Self.apartKey)
    }

    private func section(_ title: String, _ rows: [RuleRecord]) -> some View {
        let total = rows.filter(\.active).reduce(0) { $0 + $1.monthlyCents }
        return VStack(alignment: .leading, spacing: 10) {
            SectionTitle(text: title, trailing: "\(Format.dollars(total))/mo")
            SurfaceCard {
                ForEach(Array(rows.enumerated()), id: \.element.id) { index, rule in
                    Button { openedRule = rule } label: { row(rule) }
                        .buttonStyle(.plain)
                    if index < rows.count - 1 { RowDivider() }
                }
            }
        }
    }

    private var oneOffSection: some View {
        VStack(alignment: .leading, spacing: 10) {
            SectionTitle(text: "One-offs")
            SurfaceCard {
                ForEach(Array(upcoming.enumerated()), id: \.element.id) { index, t in
                    Button { editingOneOff = t } label: { oneOffRow(t) }
                        .buttonStyle(.plain)
                    if index < upcoming.count - 1 { RowDivider() }
                }
            }
        }
    }

    private func oneOffRow(_ t: TransactionRecord) -> some View {
        let isIn = t.directionRaw == TxnDirection.inflow.rawValue
        return HStack(spacing: 12) {
            Glyph(style: CategoryStyle.of(t.category) ?? (isIn ? CategoryStyle.income : CategoryStyle.other))
            VStack(alignment: .leading, spacing: 2) {
                Text(t.title)
                    .font(.body.weight(.semibold))
                    .foregroundStyle(.primary)
                    .lineLimit(1)
                Text(Day(iso: t.dateISO).map { Format.soon($0, from: today) } ?? "")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            }
            Spacer(minLength: 8)
            Text((isIn ? "+" : "") + Format.dollars(t.amountCents))
                .font(.body.weight(.semibold))
                .monospacedDigit()
                .foregroundStyle(isIn ? Theme.inflow : .primary)
            Image(systemName: "chevron.right")
                .font(.caption.weight(.semibold))
                .foregroundStyle(.tertiary)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 12)
        .contentShape(.rect)
        .accessibilityElement(children: .combine)
        .accessibilityHint("Open")
    }

    private func row(_ r: RuleRecord) -> some View {
        let kind = RuleKind(rawValue: r.kindRaw) ?? .bill
        let isIncome = kind == .income
        return HStack(spacing: 12) {
            Glyph(style: CategoryStyle.of(kind: ItemKind(kind), category: r.category))
            VStack(alignment: .leading, spacing: 2) {
                Text(r.name)
                    .font(.body.weight(.semibold))
                    .foregroundStyle(.primary)
                    .lineLimit(1)
                Text(subtitle(r))
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
            }
            Spacer(minLength: 8)
            Text((isIncome ? "+" : "") + Format.dollars(r.amountCents) + (r.isEstimate ? "~" : ""))
                .font(.body.weight(.semibold))
                .monospacedDigit()
                .foregroundStyle(isIncome ? Theme.inflow : .primary)
            Image(systemName: "chevron.right")
                .font(.caption.weight(.semibold))
                .foregroundStyle(.tertiary)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 12)
        .opacity(r.active ? 1 : 0.5)
        .contentShape(.rect)
        .accessibilityElement(children: .combine)
        .accessibilityHint("Open")
    }

    /// "Dec 12 · Monthly": when it's next, then how often.
    private func subtitle(_ r: RuleRecord) -> String {
        guard r.active else { return "Paused" }
        let how = RuleFrequencyText.short(r)
        guard let rule = EngineMapping.rule(r), let next = Scheduler.next(of: rule, overrides: [], from: today) else { return how }
        return Format.soon(next.date, from: today) + " · " + how
    }
}

/// Money in against money out, per month, as two numbers and one bar.
private struct MonthlyBalanceCard: View {
    let inCents: Cents
    let outCents: Cents

    private var left: Cents { inCents - outCents }
    private var share: Double {
        guard inCents > 0 else { return 1 }
        return min(1, Double(outCents) / Double(inCents))
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(alignment: .firstTextBaseline) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Left each month")
                        .font(.footnote.weight(.semibold))
                        .textCase(.uppercase)
                        .tracking(0.6)
                        .foregroundStyle(left >= 0 ? Theme.brand : Theme.danger)
                    Text(Format.signedDollars(left))
                        .font(.system(size: 40, weight: .bold, design: .serif))
                        .monospacedDigit()
                        .foregroundStyle(left >= 0 ? Theme.display : Theme.danger)
                        .contentTransition(.numericText(value: Double(left)))
                }
                Spacer()
            }

            GeometryReader { geo in
                ZStack(alignment: .leading) {
                    Capsule().fill(Theme.inflow.opacity(0.18))
                    Capsule()
                        .fill(Theme.outflow.gradient)
                        .frame(width: max(8, geo.size.width * share))
                }
            }
            .frame(height: 10)
            .animation(.smooth, value: share)

            HStack {
                legend("In", Format.dollars(inCents), Theme.inflow)
                Spacer()
                legend("Out", Format.dollars(outCents), Theme.outflow)
            }
        }
        .padding(18)
        .background(Theme.surface, in: .rect(cornerRadius: 22, style: .continuous))
        .accessibilityElement(children: .combine)
    }

    private func legend(_ title: String, _ value: String, _ color: Color) -> some View {
        HStack(spacing: 6) {
            Circle().fill(color).frame(width: 8, height: 8)
            Text(title).foregroundStyle(.secondary)
            Text(value).fontWeight(.semibold).monospacedDigit()
        }
        .font(.subheadline)
    }
}

extension RuleRecord {
    /// What this costs or brings in over an average month. Same as the web's `monthlyEquivalent`
    /// (src/lib/view/dashboard.ts), including its rounding.
    var monthlyCents: Cents {
        switch Frequency(rawValue: frequencyRaw) ?? .monthly {
        case .monthly: return amountCents
        case .semimonthly: return amountCents * 2
        case .biweekly: return Int((Double(amountCents * 26) / 12).rounded())
        case .weekly: return Int((Double(amountCents * 52) / 12).rounded())
        case .once: return 0
        }
    }
}

/// "Monthly on the 1st", "Every 2 weeks", "Twice a month".
enum RuleFrequencyText {
    static func describe(_ r: RuleRecord) -> String {
        switch Frequency(rawValue: r.frequencyRaw) ?? .monthly {
        case .monthly:
            let day = r.dayOfMonth ?? Day(iso: r.startISO)?.dayOfMonth ?? 1
            return "Monthly on the \(Format.ordinal(day))"
        case .semimonthly:
            return "The \(Format.ordinal(r.dayOfMonth ?? 1)) and \(Format.ordinal(r.secondDayOfMonth ?? 15))"
        case .biweekly: return "Every 2 weeks"
        case .weekly: return "Weekly"
        case .once: return "Once"
        }
    }

    static func short(_ r: RuleRecord) -> String {
        switch Frequency(rawValue: r.frequencyRaw) ?? .monthly {
        case .monthly: return "Monthly"
        case .semimonthly: return "Twice a month"
        case .biweekly: return "Every 2 weeks"
        case .weekly: return "Weekly"
        case .once: return "Once"
        }
    }
}
