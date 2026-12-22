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

    /// Money's parts, as on the website: Budget, Autopilot (what repeats), Activity, Insights.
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
                    PillSwitch(options: [PillOption(value: MoneyPart.budget, label: "Budget"), PillOption(value: .bills, label: "Bills"), PillOption(value: .activity, label: "Activity"), PillOption(value: .insights, label: "Insights")], selection: $part.animation(.smooth))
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
                        AutopilotView(today: today, dupeCount: duplicates.count)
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
            .navigationDestination(for: AutoRoute.self) { route in
                switch route {
                case let .group(key): AutoGroupScreen(key: key, today: today)
                case .look: AutoLookScreen(today: today, dupes: AnyView(Group { if !duplicates.isEmpty { duplicatesCard } }))
                case .flow: AutoFlowScreen(today: today)
                case .all: AutoSearchScreen(today: today)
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
        }
        try? context.save()
    }

    private func keepApart(_ d: DuplicateRules) {
        withAnimation(.snappy) { _ = apart.insert(d.key) }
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
                        .scaledFont(40, weight: .bold, design: .serif)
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

// MARK: - Autopilot (as on the website: src/components/views/autopilot-view.tsx)

/// Where Autopilot goes when you tap something.
enum AutoRoute: Hashable { case group(String), look, flow, all }

/// One colour per group, the same in the hero bar, the flow and the rows.
nonisolated enum AutoColor {
    // Only Today keeps the dark hero; these heroes are a light card in light mode and a deep green one in dark.
    static let ink = Color(light: 0xFFFCF4, dark: 0x1A3324)
    static let panel = Color(light: 0xEFE7D2, dark: 0x234030)
    static let cream = Color(light: 0x1A2A20, dark: 0xF6F1E4)
    static let soft = Color(light: 0x5E6B5F, dark: 0xB4BCAA)
    static let yours = Color(light: 0x2E7346, dark: 0x7FD39A)
    static func of(_ key: String) -> Color {
        switch key {
        case "home": Color(light: 0xC8653A, dark: 0xC8653A)
        case "bills": Color(light: 0xD9A441, dark: 0xD9A441)
        case "subs": Color(light: 0xA58BE0, dark: 0xA58BE0)
        case "save": Color(light: 0x6FA3D6, dark: 0x6FA3D6)
        case "in": Color(light: 0x2E7346, dark: 0x2E7346)
        case "yours": yours
        default: Color(light: 0x8F9C8C, dark: 0x8F9C8C)
        }
    }
    static func isLight(_ key: String) -> Bool { key == "bills" || key == "yours" }
    static let over = Color(light: 0xFF8A7A, dark: 0xFF8A7A)
}

/// Which group a repeating item belongs in (autopilot-view.tsx groupOf).
func autoGroup(_ r: RecurringRule) -> String {
    switch r.kind {
    case .income: return "in"
    case .cardPayment, .transfer: return "moves"
    case .loanPayment, .savingsTransfer: return "save"
    case .expense: return "everyday"
    default: return r.kind == .subscription || r.category == "Subscriptions" ? "subs" : r.category == "Housing" ? "home" : "bills"
    }
}

private let autoNames = ["home": "Housing", "bills": "Bills", "subs": "Subscriptions", "save": "Savings & debt", "in": "Money in", "moves": "Moves between accounts"]
private let monthsLong = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]

/// Two letters for a name: the first two words' initials ("YouTube TV" is YT), or a one-word name's first two.
func monogramLetters(_ name: String) -> String {
    let skip: Set<String> = ["the", "and", "of", "inc", "llc"]
    let w = name.split { !$0.isLetter && !$0.isNumber }.map(String.init).filter { !skip.contains($0.lowercased()) }
    guard let first = w.first else { return "•" }
    if w.count > 1 { return (String(first.prefix(1)) + String(w[1].prefix(1))).uppercased() }
    return first.prefix(1).uppercased() + first.dropFirst().prefix(1).lowercased()
}

struct Monogram: View {
    let name: String
    let key: String
    var size: CGFloat = 38
    /// Each group's symbol, so the list reads at a glance (letters only for an item of your own), as on the website.
    private var symbol: String? {
        switch name {
        case "Money in": "banknote.fill"
        case "Home", "Housing": "house.fill"
        case "Bills": "bolt.fill"
        case "Subscriptions": "play.tv.fill"
        case "Savings & debt": "building.columns.fill"
        case "Moves", "Moves between accounts": "arrow.left.arrow.right"
        // A category with its own symbol (Utilities, Insurance…), as on the website.
        default: CategoryStyle.of(name)?.symbol
        }
    }

    var body: some View {
        Group {
            if let symbol {
                Image(systemName: symbol).font(.system(size: size * 0.42, weight: .semibold))
            } else {
                Text(monogramLetters(name)).font(.system(size: size * 0.37, weight: .heavy))
            }
        }
            .foregroundStyle(AutoColor.isLight(key) ? Color(light: 0x5A2F14, dark: 0x5A2F14) : .white)
            .frame(width: size, height: size)
            .background(AutoColor.of(key), in: .rect(cornerRadius: size * 0.29, style: .continuous))
            .accessibilityHidden(true)
    }
}

/// Diagonal stripes: the part of a group still to come.
struct Hatch: View {
    let color: Color
    var body: some View {
        Canvas { ctx, size in
            ctx.fill(Path(CGRect(origin: .zero, size: size)), with: .color(AutoColor.ink))
            var x: CGFloat = -size.height
            while x < size.width {
                var p = Path()
                p.move(to: CGPoint(x: x, y: size.height)); p.addLine(to: CGPoint(x: x + size.height, y: 0))
                ctx.stroke(p, with: .color(color), lineWidth: 2)
                x += 5
            }
        }
    }
}

/// Everything Autopilot needs, from your data, as the website builds it.
struct AutoData {
    let month: BudgetMonth
    let auto: Autopilot
    let looks: [Autopilot.Look]
    let rules: [RecurringRule]

    static func make(_ input: EngineInput, today: Day, month: Day, done: Set<String>) -> AutoData {
        let prefs = CloudSync.budgetPrefs()
        // Remembered: the Autopilot screens redraw often (a tap, a sheet), and the month only changes with your data.
        let key = CacheKey(input: input, today: today, month: month, done: done, prefs: prefs)
        lock.lock()
        if let hit = cache[key] { lock.unlock(); return hit }
        lock.unlock()
        let bm = Budget.month(input, month: month, prefs: prefs)
        let looks = Autopilot.needsLook(input.rules, txns: input.transactions, today: today).filter { !done.contains(lookKey($0)) }
        let d = AutoData(month: bm, auto: Autopilot.of(bm, rules: input.rules), looks: looks, rules: input.rules)
        lock.lock()
        if cache.count > 6 { cache.removeAll() }
        cache[key] = d
        lock.unlock()
        return d
    }

    private struct CacheKey: Hashable {
        let input: EngineInput
        let today: Day
        let month: Day
        let done: Set<String>
        let prefs: Budget.Prefs
    }
    private static var cache: [CacheKey: AutoData] = [:]
    private static let lock = NSLock()

    static func lookKey(_ l: Autopilot.Look) -> String {
        switch l {
        case let .priceUp(id, _, _, _, d): "price_up:\(id):\(d.iso)"
        case let .stopped(id, _, d): "stopped:\(id):\(d.iso)"
        }
    }

    func badge(_ id: String) -> String? {
        guard let l = looks.first(where: { $0.ruleId == id }) else { return nil }
        if case let .priceUp(_, _, f, t, _) = l { return "up \(Format.dollars(t - f))" }
        return "may have stopped"
    }
}

/// The hero: your pay as one bar, split into each group (solid = paid, stripes = still to come) and what's yours.
struct AutoHero: View {
    let a: Autopilot
    let mode: BudgetMonth.Mode
    let monthName: String
    /// Everyday budgets for the month, set beside what's left after bills (as on the website).
    var budgetsCents: Cents? = nil

    var body: some View {
        let yours = max(0, a.yoursCents)
        let total = Double(max(1, a.outCents + yours))
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .firstTextBaseline) {
                Text("\(monthName) pay \(Text(Format.dollars(a.payCents)).bold().foregroundStyle(AutoColor.cream))").foregroundStyle(AutoColor.soft)
                Spacer()
                NavigationLink(value: AutoRoute.flow) {
                    HStack(spacing: 2) { Text("See the flow"); Image(systemName: "chevron.right") }
                        .font(.footnote.weight(.bold)).foregroundStyle(AutoColor.yours)
                }
            }
            .font(.footnote)
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(Format.dollars(a.outCents)).scaledFont(38, design: .serif).monospacedDigit()
                Text(mode == .past ? "went out automatically" : "goes out automatically").font(.subheadline).foregroundStyle(AutoColor.soft)
            }
            .foregroundStyle(AutoColor.cream)
            GeometryReader { geo in
                let w = geo.size.width - CGFloat(a.groups.count) * 2
                HStack(spacing: 2) {
                    ForEach(a.groups) { g in
                        let gw = max(6, w * Double(g.cents) / total)
                        let paid = g.cents > 0 ? gw * Double(g.doneCents) / Double(g.cents) : 0
                        HStack(spacing: 0) {
                            AutoColor.of(g.key.rawValue).frame(width: paid)
                            Hatch(color: AutoColor.of(g.key.rawValue))
                        }
                        .frame(width: gw)
                    }
                    if yours > 0 { AutoColor.yours }
                }
            }
            .frame(height: 34)
            .clipShape(.rect(cornerRadius: 9, style: .continuous))
            .accessibilityElement()
            .accessibilityLabel(a.groups.map { "\($0.name) \(Format.dollars($0.cents))" }.joined(separator: ", ") + ", yours \(Format.dollars(yours))")
            if mode == .now {
                HStack(spacing: 14) {
                    legend(Text("Paid \(Text(Format.dollars(a.doneCents)).bold().foregroundStyle(AutoColor.cream))"), striped: false)
                    legend(Text("Still to come \(Text(Format.dollars(a.outCents - a.doneCents)).bold().foregroundStyle(AutoColor.cream))"), striped: true)
                }
                .font(.caption).foregroundStyle(AutoColor.soft)
            }
            VStack(spacing: 6) {
                ForEach(a.groups) { g in
                    HStack(spacing: 8) {
                        swatch(AutoColor.of(g.key.rawValue))
                        Text(g.name).foregroundStyle(Color(light: 0xD9DCCF, dark: 0xD9DCCF))
                        Spacer()
                        if mode != .past && g.cents > g.doneCents {
                            Text("\(Format.dollars(g.cents - g.doneCents)) to come").font(.caption).foregroundStyle(Color(light: 0x8F9C8C, dark: 0x8F9C8C))
                        }
                        Text(Format.dollars(g.cents)).bold().monospacedDigit().frame(minWidth: 64, alignment: .trailing)
                    }
                    .font(.footnote)
                }
                Divider().overlay(Color(light: 0x2B4A36, dark: 0x2B4A36))
                HStack(spacing: 8) {
                    swatch(AutoColor.yours)
                    Text(a.yoursCents < 0 ? "Short this month" : "After bills & savings")
                    Spacer()
                    Text(Format.dollars(a.yoursCents)).monospacedDigit()
                }
                .font(.subheadline.weight(.bold)).foregroundStyle(AutoColor.yours)
                // Beside it, the budgets that have to fit in it: the same gap Budget calls "over your pay".
                if let b = budgetsCents, b > 0, abs(b - a.yoursCents) >= 500 {
                    HStack(spacing: 4) {
                        Text("Everyday with plans \(Format.dollars(b))")
                        if b > a.yoursCents {
                            Text("· \(Format.dollars((Cents((Double(b) / 100).rounded()) - Cents((Double(a.yoursCents) / 100).rounded())) * 100)) more than this").fontWeight(.semibold).foregroundStyle(Color(light: 0xF5C94F, dark: 0xF5C94F))
                        } else {
                            Text("· \(Format.dollars((Cents((Double(a.yoursCents) / 100).rounded()) - Cents((Double(b) / 100).rounded())) * 100)) not planned")
                        }
                    }
                    .font(.caption)
                    .monospacedDigit()
                    .foregroundStyle(Color(light: 0xB4BCAA, dark: 0xB4BCAA))
                }
            }
            .foregroundStyle(AutoColor.cream)
            .padding(.top, 4)
        }
        .padding(18)
        .background(AutoColor.ink, in: .rect(cornerRadius: 24, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 24, style: .continuous).strokeBorder(Theme.hairline))
    }

    private func swatch(_ c: Color) -> some View { RoundedRectangle(cornerRadius: 3).fill(c).frame(width: 10, height: 10) }
    private func legend(_ t: Text, striped: Bool) -> some View {
        HStack(spacing: 5) {
            // Neutral cream: paid / to come aren't a category, so they don't borrow Housing's colour (as on the website).
            Group { if striped { Hatch(color: AutoColor.cream) } else { AutoColor.cream } }
                .frame(width: 10, height: 10).clipShape(.rect(cornerRadius: 2))
            t
        }
    }
}

/// One row inside Autopilot: letters, name, a few words, amount and a flag.
struct AutoRow: View {
    let name: String
    let key: String
    let sub: String
    let cents: Cents?
    var badge: String? = nil
    var share: Double? = nil
    var chevron = true

    var body: some View {
        HStack(spacing: 12) {
            Monogram(name: name, key: key)
            VStack(alignment: .leading, spacing: 2) {
                Text(name).font(.subheadline.weight(.bold)).foregroundStyle(.primary).lineLimit(1)
                Text(sub).font(.footnote).foregroundStyle(.secondary).lineLimit(1)
                if let share {
                    GeometryReader { geo in Capsule().fill(AutoColor.of(key)).frame(width: max(8, geo.size.width * min(1, share))) }
                        .frame(height: 4).padding(.top, 4)
                }
            }
            Spacer(minLength: 8)
            VStack(alignment: .trailing, spacing: 3) {
                if let cents { Text(Format.dollars(cents)).font(.subheadline.weight(.bold)).monospacedDigit().foregroundStyle(.primary) }
                if let badge {
                    Text(badge).font(.caption2.weight(.bold)).foregroundStyle(Theme.warn)
                        .padding(.horizontal, 6).padding(.vertical, 2)
                        .background(Theme.warn.opacity(0.14), in: .rect(cornerRadius: 6))
                } else if share != nil {
                    Text("this month").font(.caption).foregroundStyle(.secondary)
                }
            }
            if chevron { Image(systemName: "chevron.right").font(.caption.weight(.semibold)).foregroundStyle(.tertiary) }
        }
        .padding(.vertical, 10)
        .contentShape(.rect)
    }
}

/// The Autopilot tab.
struct AutopilotView: View {
    @Query(sort: \AccountRecord.sortOrder) private var accounts: [AccountRecord]
    @Query(sort: \RuleRecord.name) private var ruleRows: [RuleRecord]
    @Query private var transactions: [TransactionRecord]
    @Query private var statements: [StatementRecord]
    @Query private var goals: [GoalRecord]
    @Query private var overrides: [OverrideRecord]
    @Query private var transfers: [TransferRecord]
    @Query private var settingsRows: [SettingsRecord]
    @AppStorage(PlanStore.key) private var plansData = Data()
    @AppStorage("autopilot.lookDone") private var localDone = ""
    @Query(sort: \CategoryBudgetRecord.name) private var budgets: [CategoryBudgetRecord]
    /// Everyday for the month exactly as Budget counts it (your budgets, with plans), set beside what's left.
    @State private var everydayCents: Cents?

    let today: Day
    let dupeCount: Int

    private var input: EngineInput {
        EngineMapping.input(today: today, accounts: accounts, rules: ruleRows, transactions: transactions, statements: statements,
                            goals: goals, overrides: overrides, transfers: transfers, settings: settingsRows.first, plans: PlanStore.decode(plansData).events)
    }
    private var done: Set<String> { CloudSync.lookDone().union(localDone.split(separator: "|").map(String.init)) }

    var body: some View {
        let d = AutoData.make(input, today: today, month: today.startOfMonth, done: done)
        let a = d.auto
        VStack(alignment: .leading, spacing: 16) {
            AutoHero(a: a, mode: d.month.mode, monthName: monthsLong[today.month - 1], budgetsCents: everydayCents)
            // In vs out: pay coming in against everything going out (moved here from Insights, as on the website).
            InOutCard(input: input, own: Dictionary(budgets.map { ($0.name, $0.monthlyCents) }, uniquingKeysWith: { _, last in last }))
            let count = d.looks.count + dupeCount
            if count > 0 {
                NavigationLink(value: AutoRoute.look) {
                    HStack(spacing: 12) {
                        Text("\(count)").font(.headline.weight(.heavy)).foregroundStyle(.white)
                            .frame(width: 30, height: 30).background(Theme.outflow, in: .circle)
                        Text("\(Text("Needs a look").bold()) \(Text("· \(lookWords(d))").foregroundStyle(.secondary))")
                            .font(.subheadline).lineLimit(1)
                        Spacer()
                        Image(systemName: "chevron.right").font(.caption.weight(.semibold)).foregroundStyle(.tertiary)
                    }
                    .padding(.horizontal, 14).padding(.vertical, 10)
                    .background(Theme.warn.opacity(0.1), in: .rect(cornerRadius: 18, style: .continuous))
                    .overlay { RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(Theme.warn.opacity(0.35)) }
                }
                .buttonStyle(.plain)
            }
            HStack {
                Text("\(a.count) repeating").font(.headline)
                Spacer()
                NavigationLink(value: AutoRoute.all) {
                    Image(systemName: "magnifyingglass").font(.subheadline.weight(.semibold)).foregroundStyle(.secondary)
                        .frame(width: 36, height: 36).glassEffect(.regular, in: .circle)
                }
                .accessibilityLabel("Search")
            }
            VStack(spacing: 0) {
                if !d.month.income.lines.isEmpty {
                    link("in", name: "Money in", sub: incomeSub(d.month.income.lines, rules: d.rules), cents: a.payCents, share: 1)
                }
                ForEach(a.groups) { g in
                    link(g.key.rawValue, name: g.name, sub: sub(g.items), cents: g.cents, share: Double(g.cents) / Double(max(1, a.payCents)))
                }
                let moves = d.rules.filter { $0.active != false && autoGroup($0) == "moves" }
                if !moves.isEmpty {
                    NavigationLink(value: AutoRoute.group("moves")) {
                        AutoRow(name: "Moves between accounts", key: "moves", sub: "\(moves.count) · card payments and transfers, not counted twice", cents: nil)
                    }
                    .buttonStyle(.plain)
                }
            }
        }
        .task(id: BudgetPlansKey(input: input, plans: plansData)) {
            let own = Dictionary(budgets.map { ($0.name, $0.monthlyCents) }, uniquingKeysWith: { _, last in last })
            let plans = await BudgetPlansKey.plans(input, PlanStore.decode(plansData))
            let input = input, today = today, prefs = CloudSync.budgetPrefs()
            everydayCents = await Task.detached(priority: .userInitiated) {
                Budget.month(input, month: today.startOfMonth, own: own, plans: plans, prefs: prefs).everyday.cents
            }.value
        }
    }

    private func lookWords(_ d: AutoData) -> String {
        var w: [String] = []
        let rises = d.looks.filter { l in if case .priceUp = l { return true }; return false }.count
        if rises > 0 { w.append("price went up") }
        if dupeCount > 0 { w.append("set up twice") }
        if d.looks.count > rises { w.append("may have stopped") }
        return w.joined(separator: ", ")
    }

    /// One paycheck: its own amount ("$2,500 each"), so it matches Today's paydays, as on the website.
    private func incomeSub(_ lines: [BudgetMonth.Line], rules: [RecurringRule]) -> String {
        guard lines.count == 1, let id = lines[0].ruleId, let rule = rules.first(where: { $0.id == id }), rule.amountCents != lines[0].cents else { return sub(lines) }
        let n = lines[0].date
        return "\(rule.name) \(Format.dollars(rule.amountCents)) each" + (n.map { " · next \($0.short)" } ?? "")
    }

    private func sub(_ lines: [BudgetMonth.Line]) -> String {
        let n = lines.filter { $0.date != nil }.min { $0.date! < $1.date! }
        return "\(lines.count) \(lines.count == 1 ? "item" : "items")" + (n.map { " · next \($0.date!.short)" } ?? " · all paid")
    }

    private func link(_ key: String, name: String, sub: String, cents: Cents, share: Double) -> some View {
        NavigationLink(value: AutoRoute.group(key)) {
            AutoRow(name: name, key: key, sub: sub, cents: cents, share: share)
        }
        .buttonStyle(.plain)
        .overlay(alignment: .bottom) { Divider().overlay(Theme.hairline) }
    }
}

/// One group: its total, each item's share, sort, every item (tap one for its history, to change, skip or stop it).
struct AutoGroupScreen: View {
    let key: String
    let today: Day
    @Query(sort: \AccountRecord.sortOrder) private var accounts: [AccountRecord]
    @Query(sort: \RuleRecord.name) private var ruleRows: [RuleRecord]
    @Query private var transactions: [TransactionRecord]
    @Query private var statements: [StatementRecord]
    @Query private var goals: [GoalRecord]
    @Query private var overrides: [OverrideRecord]
    @Query private var transfers: [TransferRecord]
    @Query private var settingsRows: [SettingsRecord]
    @AppStorage(PlanStore.key) private var plansData = Data()
    @AppStorage("autopilot.lookDone") private var localDone = ""
    @State private var sort = "big"
    @State private var opened: RuleRecord?

    private var input: EngineInput {
        EngineMapping.input(today: today, accounts: accounts, rules: ruleRows, transactions: transactions, statements: statements,
                            goals: goals, overrides: overrides, transfers: transfers, settings: settingsRows.first, plans: PlanStore.decode(plansData).events)
    }

    var body: some View {
        let d = AutoData.make(input, today: today, month: today.startOfMonth, done: CloudSync.lookDone().union(localDone.split(separator: "|").map(String.init)))
        let lines = key == "in" ? d.month.income.lines : key == "moves" ? [] : d.auto.groups.first { $0.key.rawValue == key }?.items ?? []
        let total = lines.reduce(0) { $0 + $1.cents }
        // A year counts each repeat by how often it comes (every 2 weeks is 26 a year); one-offs count once.
        let yearCents = lines.reduce(0) { t, l in
            if let id = l.ruleId, let r = d.rules.first(where: { $0.id == id }), r.schedule.frequency != .once, let m = Patterns.monthlyEquivalent(r) { return t + m * 12 }
            return t + l.cents
        }
        let byId = Dictionary(lines.compactMap { l in l.ruleId.map { ($0, l) } }, uniquingKeysWith: { a, _ in a })
        let rules = d.rules.filter { autoGroup($0) == key }
        let live = sorted(rules.filter { $0.active != false && (byId[$0.id] != nil || key == "moves") }, byId, d)
        let later = rules.filter { $0.active != false && byId[$0.id] == nil && key != "moves" }.sorted { $0.name < $1.name }
        let paused = rules.filter { $0.active == false }.sorted { $0.name < $1.name }
        let share = lines.sorted { $0.cents > $1.cents }
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                Text(autoNames[key] ?? "").scaledFont(34, design: .serif).foregroundStyle(Theme.display)
                if key == "moves" {
                    Text("Card payments and transfers. They move money you already counted, so they aren't added again.").font(.subheadline).foregroundStyle(.secondary)
                } else {
                    Text("\(Text(Format.dollars(total)).bold().foregroundStyle(.primary)) this month · about \(Text(Format.dollars(yearCents)).bold().foregroundStyle(.primary)) a year · \(lines.count) \(lines.count == 1 ? "item" : "items")")
                        .font(.subheadline).foregroundStyle(.secondary)
                }
                if share.count > 1 {
                    VStack(alignment: .leading, spacing: 6) {
                        GeometryReader { geo in
                            let w = geo.size.width - CGFloat(share.count - 1) * 2
                            HStack(spacing: 2) {
                                ForEach(Array(share.enumerated()), id: \.element.key) { i, l in
                                    AutoColor.of(key).opacity(max(0.28, 1 - Double(i) * 0.09))
                                        .frame(width: max(3, w * Double(l.cents) / Double(max(1, total))))
                                }
                            }
                        }
                        .frame(height: 26).clipShape(.rect(cornerRadius: 8, style: .continuous))
                        let top3 = share.prefix(3).reduce(0) { $0 + $1.cents }
                        Text((share.count > 3 ? "Your top 3 are \(Format.dollars(top3)) of \(Format.dollars(total)). " : "") + "\(share[0].label) alone is \(Format.dollars(share[0].cents))" + (share.count > 3 ? "." : " of \(Format.dollars(total))."))
                            .font(.footnote).foregroundStyle(.secondary)
                    }
                }
                if live.count > 1 {
                    ScrollView(.horizontal) {
                        HStack(spacing: 6) {
                            ForEach([("big", "Biggest"), ("next", "Next up"), ("changed", "Changed"), ("card", "By card"), ("az", "A–Z")], id: \.0) { k, label in
                                Button(label) { withAnimation(.snappy) { sort = k } }
                                    .font(.footnote.weight(.semibold))
                                    .foregroundStyle(sort == k ? Theme.background : .secondary)
                                    .padding(.horizontal, 12).padding(.vertical, 7)
                                    .background(sort == k ? AnyShapeStyle(Color.primary) : AnyShapeStyle(Theme.surface), in: .capsule)
                                    .overlay { Capsule().strokeBorder(Theme.hairline, lineWidth: sort == k ? 0 : 1) }
                                    .buttonStyle(.plain)
                            }
                        }
                    }
                    .scrollIndicators(.hidden)
                    .sensoryFeedback(.selection, trigger: sort)
                }
                rows(live, byId, d)
                ForEach(lines.filter { $0.ruleId == nil }) { l in
                    AutoRow(name: l.label, key: key, sub: "Just this month" + (l.date.map { " · \($0.short)" } ?? ""), cents: l.cents, chevron: false)
                }
                if !later.isEmpty { SectionTitle(text: "Not this month"); rows(later, byId, d) }
                if !paused.isEmpty { SectionTitle(text: "Paused"); rows(paused, byId, d).opacity(0.6) }
            }
            .padding(.horizontal, 20).padding(.bottom, 32)
        }
        .background(Theme.background.ignoresSafeArea())
        .navigationBarTitleDisplayMode(.inline)
        .sheet(item: $opened) { RuleDetail(record: $0, today: today) }
    }

    private func account(_ id: String) -> String { accounts.first { $0.id == id }?.name ?? "—" }

    static func when(_ r: RecurringRule, _ l: BudgetMonth.Line?) -> String {
        if r.active == false { return "Paused" }
        guard let l else { return "Not this month" }
        if l.done { return r.kind == .income ? "In" : "Paid" }
        if let d = l.date { return "next \(d.short)" }
        return ""
    }

    private func sorted(_ rs: [RecurringRule], _ byId: [String: BudgetMonth.Line], _ d: AutoData) -> [RecurringRule] {
        let cents = { (r: RecurringRule) in byId[r.id]?.cents ?? 0 }
        switch sort {
        case "next": return rs.sorted { (byId[$0.id]?.date?.iso ?? "9999") < (byId[$1.id]?.date?.iso ?? "9999") }
        case "changed": return rs.sorted { (d.badge($0.id) != nil ? 1 : 0, cents($0)) > (d.badge($1.id) != nil ? 1 : 0, cents($1)) }
        case "card": return rs.sorted { account($0.accountId) != account($1.accountId) ? account($0.accountId) < account($1.accountId) : cents($0) > cents($1) }
        case "az": return rs.sorted { $0.name < $1.name }
        default: return rs.sorted { cents($0) != cents($1) ? cents($0) > cents($1) : $0.amountCents > $1.amountCents }
        }
    }

    private func rows(_ rs: [RecurringRule], _ byId: [String: BudgetMonth.Line], _ d: AutoData) -> some View {
        VStack(spacing: 0) {
            ForEach(rs, id: \.id) { r in
                let l = byId[r.id]
                let when = Self.when(r, l)
                // More than once this month: the month's total on the right, each one here (as on the website).
                let mc = l?.cents ?? 0
                let times = r.amountCents > 0 && mc > r.amountCents && mc % r.amountCents == 0 ? " · \(Format.dollars(r.amountCents)) × \(mc / r.amountCents)" : ""
                Button { opened = ruleRows.first { $0.id == r.id } } label: {
                    AutoRow(name: r.name, key: key, sub: "\(account(r.accountId)) · \(when)\(times)", cents: l?.cents ?? r.amountCents, badge: d.badge(r.id))
                }
                .buttonStyle(.plain)
                .overlay(alignment: .bottom) { Divider().overlay(Theme.hairline) }
            }
        }
    }
}

/// Needs a look: one card per thing that changed, one tap each.
struct AutoLookScreen: View {
    let today: Day
    let dupes: AnyView
    @Environment(\.modelContext) private var context
    @Query(sort: \AccountRecord.sortOrder) private var accounts: [AccountRecord]
    @Query(sort: \RuleRecord.name) private var ruleRows: [RuleRecord]
    @Query private var transactions: [TransactionRecord]
    @AppStorage("autopilot.lookDone") private var localDone = ""
    @State private var opened: RuleRecord?

    private var looks: [Autopilot.Look] {
        let done = CloudSync.lookDone().union(localDone.split(separator: "|").map(String.init))
        return Autopilot.needsLook(ruleRows.compactMap(EngineMapping.rule), txns: transactions.compactMap(EngineMapping.transaction), today: today)
            .filter { !done.contains(AutoData.lookKey($0)) }
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                Text("Needs a look").scaledFont(34, design: .serif).foregroundStyle(Theme.display)
                Text(looks.isEmpty ? "Nothing else changed." : "\(looks.count) \(looks.count == 1 ? "thing" : "things") changed. One tap each.")
                    .font(.subheadline).foregroundStyle(.secondary)
                ForEach(looks, id: \.self) { l in card(l) }
                dupes
            }
            .padding(.horizontal, 20).padding(.bottom, 32)
        }
        .background(Theme.background.ignoresSafeArea())
        .navigationBarTitleDisplayMode(.inline)
        .sheet(item: $opened) { RuleDetail(record: $0, today: today) }
    }

    private func card(_ l: Autopilot.Look) -> some View {
        let rec = ruleRows.first { $0.id == l.ruleId }
        let rule = rec.flatMap(EngineMapping.rule)
        let price: (Cents, Cents, Day)? = { if case let .priceUp(_, _, f, t, d) = l { return (f, t, d) }; return nil }()
        return VStack(alignment: .leading, spacing: 10) {
            Text(price != nil ? "PRICE WENT UP" : "MAY HAVE STOPPED").font(.caption.weight(.bold)).tracking(0.6).foregroundStyle(Theme.outflow)
            Button { opened = rec } label: {
                AutoRow(name: l.label, key: rule.map(autoGroup) ?? "bills", sub: rule.map { r in accounts.first { $0.id == r.accountId }?.name ?? "" } ?? "", cents: price?.1 ?? rule?.amountCents ?? 0)
            }
            .buttonStyle(.plain)
            Group {
                if let p = price {
                    Text("\(Format.exact(p.0)) → \(Format.exact(p.1)) on \(p.2.short). That's about \(Format.dollars((p.1 - p.0) * 12)) more a year.")
                } else if case let .stopped(_, _, last) = l {
                    Text("No charge since \(last.short). If you cancelled it, we'll stop planning for it.")
                }
            }
            .font(.subheadline).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            HStack(spacing: 10) {
                if let p = price {
                    Button("Keep the new price") { rec?.amountCents = p.1; finish(l) }.buttonStyle(.brand)
                    Button("Just once") { finish(l) }.buttonStyle(.plain).foregroundStyle(Theme.brand).padding(.horizontal, 8)
                } else {
                    Button("I stopped it") { rec?.active = false; finish(l) }.buttonStyle(.brand)
                    Button("Still have it") { finish(l) }.buttonStyle(.plain).foregroundStyle(Theme.brand).padding(.horizontal, 8)
                }
            }
            .font(.subheadline.weight(.semibold))
        }
        .padding(16)
        .background(Theme.surface, in: .rect(cornerRadius: 20, style: .continuous))
        .overlay { RoundedRectangle(cornerRadius: 20, style: .continuous).strokeBorder(Theme.hairline) }
    }

    private func finish(_ l: Autopilot.Look) {
        try? context.save()
        withAnimation(.snappy) { localDone = (localDone.isEmpty ? "" : localDone + "|") + AutoData.lookKey(l) }
    }
}

/// Search every repeating item by name.
struct AutoSearchScreen: View {
    let today: Day
    @Query(sort: \RuleRecord.name) private var ruleRows: [RuleRecord]
    @Query(sort: \AccountRecord.sortOrder) private var accounts: [AccountRecord]
    @State private var q = ""
    @State private var opened: RuleRecord?

    var body: some View {
        let rules = ruleRows.compactMap(EngineMapping.rule).filter { q.isEmpty || $0.name.localizedCaseInsensitiveContains(q) || ($0.category ?? "").localizedCaseInsensitiveContains(q) }
        ScrollView {
            VStack(spacing: 0) {
                ForEach(rules, id: \.id) { r in
                    Button { opened = ruleRows.first { $0.id == r.id } } label: {
                        AutoRow(name: r.name, key: autoGroup(r), sub: (accounts.first { $0.id == r.accountId }?.name ?? "") + (r.active == false ? " · Paused" : ""), cents: r.amountCents)
                    }
                    .buttonStyle(.plain)
                    .overlay(alignment: .bottom) { Divider().overlay(Theme.hairline) }
                }
            }
            .padding(.horizontal, 20).padding(.bottom, 32)
        }
        .background(Theme.background.ignoresSafeArea())
        .navigationTitle("Everything that repeats")
        .navigationBarTitleDisplayMode(.inline)
        .searchable(text: $q, placement: .navigationBarDrawer(displayMode: .always), prompt: "Search by name or category")
        .sheet(item: $opened) { RuleDetail(record: $0, today: today) }
    }
}

/// See the flow: where a month's pay goes, months to flip through, and what changed since the month before.
struct AutoFlowScreen: View {
    let today: Day
    @Query(sort: \AccountRecord.sortOrder) private var accounts: [AccountRecord]
    @Query(sort: \RuleRecord.name) private var ruleRows: [RuleRecord]
    @Query private var transactions: [TransactionRecord]
    @Query private var statements: [StatementRecord]
    @Query private var goals: [GoalRecord]
    @Query private var overrides: [OverrideRecord]
    @Query private var transfers: [TransferRecord]
    @Query private var settingsRows: [SettingsRecord]
    @AppStorage(PlanStore.key) private var plansData = Data()
    @State private var offset = 0

    private var input: EngineInput {
        EngineMapping.input(today: today, accounts: accounts, rules: ruleRows, transactions: transactions, statements: statements,
                            goals: goals, overrides: overrides, transfers: transfers, settings: settingsRows.first, plans: PlanStore.decode(plansData).events)
    }

    var body: some View {
        let sel = today.startOfMonth.adding(months: offset)
        let cur = AutoData.make(input, today: today, month: sel, done: [])
        let prev = AutoData.make(input, today: today, month: sel.adding(months: -1), done: [])
        let changes = Self.changes(cur.auto, prev.auto)
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                Text("Where \(monthsLong[sel.month - 1]) goes").scaledFont(28, design: .serif).foregroundStyle(AutoColor.cream)
                    .padding(.top, 8)
                HStack(spacing: 0) {
                    ForEach(-3...1, id: \.self) { i in
                        let m = today.startOfMonth.adding(months: i)
                        Button { withAnimation(.smooth) { offset = i } } label: {
                            Text(String(monthsLong[m.month - 1].prefix(3)) + (i > 0 ? " est." : ""))
                                .font(.footnote.weight(.bold))
                                .foregroundStyle(offset == i ? AutoColor.ink : AutoColor.soft)
                                .frame(maxWidth: .infinity, minHeight: 34)
                                .background { if offset == i { Capsule().fill(AutoColor.cream) } }
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(3).background(AutoColor.panel, in: .capsule)
                .sensoryFeedback(.selection, trigger: offset)
                Text(cur.month.mode == .now ? "Your income on the left flows into what leaves on its own. What's left is yours, and on the right, what you've spent of it so far." : "Your income on the left flows into what leaves on its own. What's left is yours.")
                    .font(.footnote).foregroundStyle(AutoColor.soft).fixedSize(horizontal: false, vertical: true)
                FlowCanvas(a: cur.auto, mode: cur.month.mode).frame(height: 440).id(offset).transition(.opacity)
                if cur.auto.yoursCents < 0 {
                    Text("What leaves on its own is \(Text(Format.dollars(-cur.auto.yoursCents)).bold()) more than your income this month.")
                        .font(.subheadline).foregroundStyle(Color(light: 0xFFB4A8, dark: 0xFFB4A8))
                        .padding(12).frame(maxWidth: .infinity, alignment: .leading)
                        .background(Color(light: 0x3A1F1C, dark: 0x3A1F1C), in: .rect(cornerRadius: 14, style: .continuous))
                }
                if cur.month.mode == .now {
                    Text("Paid \(Text(Format.dollars(cur.auto.doneCents)).foregroundStyle(AutoColor.cream))   Still to come \(Text(Format.dollars(cur.auto.outCents - cur.auto.doneCents)).foregroundStyle(AutoColor.cream)) (striped)   Today \(today.short)")
                        .font(.caption).foregroundStyle(AutoColor.soft)
                }
                if !changes.isEmpty {
                    let keep = -changes.reduce(0) { $0 + $1.d }
                    VStack(alignment: .leading, spacing: 4) {
                        Text("Compared with \(monthsLong[sel.adding(months: -1).month - 1])").bold()
                        ForEach(changes, id: \.name) { c in
                            Text("\(Text("\(c.name) \(c.d > 0 ? "+" : "−")\(Format.dollars(abs(c.d)))").foregroundStyle(c.d > 0 ? AutoColor.of("subs") : AutoColor.yours))\(Text(c.why.map { " (\($0))" } ?? "").foregroundStyle(AutoColor.soft))")
                        }
                        if abs(keep) >= 100 {
                            Text("That leaves you \(Format.dollars(abs(keep))) \(keep < 0 ? "less" : "more") a month.").foregroundStyle(AutoColor.yours)
                        }
                    }
                    .font(.subheadline).foregroundStyle(AutoColor.cream)
                    .padding(14).frame(maxWidth: .infinity, alignment: .leading)
                    .background(AutoColor.panel, in: .rect(cornerRadius: 18, style: .continuous))
                }
                ScrollView(.horizontal) {
                    HStack(spacing: 8) {
                        ForEach(cur.auto.groups) { g in
                            NavigationLink(value: AutoRoute.group(g.key.rawValue)) {
                                HStack(spacing: 6) {
                                    RoundedRectangle(cornerRadius: 3).fill(AutoColor.of(g.key.rawValue)).frame(width: 10, height: 10)
                                    Text(g.name); Image(systemName: "chevron.right").font(.caption2)
                                }
                                .font(.footnote.weight(.semibold)).foregroundStyle(AutoColor.cream)
                                .padding(.horizontal, 12).padding(.vertical, 8).background(AutoColor.panel, in: .capsule)
                            }
                        }
                    }
                }
                .scrollIndicators(.hidden)
            }
            .padding(.horizontal, 20).padding(.bottom, 32)
        }
        .background(AutoColor.ink.ignoresSafeArea())
        .toolbarColorScheme(.dark, for: .navigationBar)
        .navigationBarTitleDisplayMode(.inline)
    }

    /// Only items in both months count, so a price change shows (not a bill that wasn't due last month).
    static func changes(_ a: Autopilot, _ prev: Autopilot) -> [(name: String, d: Cents, why: String?)] {
        let list = a.groups.compactMap { g -> (name: String, d: Cents, why: String?)? in
            let before = prev.groups.first { $0.key == g.key }
            let moved = g.items.compactMap { i -> (String, Cents)? in
                guard let was = before?.items.first(where: { $0.key == i.key }) else { return nil }
                return (i.label, i.cents - was.cents)
            }.sorted { abs($0.1) > abs($1.1) }
            let d = moved.reduce(0) { $0 + $1.1 }
            guard abs(d) >= 100 else { return nil }
            return (name: g.name, d: d, why: abs(moved[0].1) >= 100 ? moved[0].0 : nil)
        }
        return Array(list.sorted { abs($0.d) > abs($1.d) }.prefix(3))
    }
}

/// The flow drawn: pay on the left streaming into each group (solid paid, striped to come), and yours into spent and left.
struct FlowCanvas: View {
    let a: Autopilot
    let mode: BudgetMonth.Mode

    var body: some View {
        Canvas { ctx, size in
            let yours = max(0, a.yoursCents)
            let total = a.outCents + yours
            guard total > 0 else { return }
            var nodes: [(key: String, name: String, cents: Cents, done: Cents)] = a.groups.map { (key: $0.key.rawValue, name: $0.name, cents: $0.cents, done: $0.doneCents) }
            if yours > 0 { nodes.append((key: "yours", name: "Yours", cents: yours, done: yours)) }
            let W = size.width, T: CGFloat = 40, H = size.height - T - 30, gap: CGFloat = 9
            let k = (H - gap * CGFloat(nodes.count - 1)) / CGFloat(total)
            let x1 = W * 0.37, nx = x1 + 12, x2 = W * 0.737, lx = x1 + 26
            var sy = T + gap * CGFloat(nodes.count - 1) / 2, ty: CGFloat = T
            let spentAll = max(0, a.spentCents)
            let showSpend = mode != .plan && spentAll > 0 && yours > 0
            let over = max(0, spentAll - yours)
            ctx.fill(Path(roundedRect: CGRect(x: 0, y: sy, width: 12, height: H - gap * CGFloat(nodes.count - 1)), cornerRadius: 4), with: .color(AutoColor.cream))
            func caption(_ s: String, _ x: CGFloat) {
                ctx.draw(Text(s).font(.caption2.weight(.semibold)).tracking(0.6).foregroundStyle(AutoColor.soft), at: CGPoint(x: x, y: 6), anchor: .leading)
            }
            caption("INCOME", 0)
            ctx.draw(Text(Format.dollars(a.payCents)).font(.subheadline.weight(.heavy)).foregroundStyle(AutoColor.cream), at: CGPoint(x: 0, y: 24), anchor: .leading)
            caption("WHERE IT GOES", lx)
            if showSpend { caption("SO FAR", x2 + 20) }
            var labels: [(mid: CGFloat, name: String, cents: Cents, still: Cents)] = []
            func ribbon(_ ax: CGFloat, _ ay: CGFloat, _ bx: CGFloat, _ by: CGFloat, _ h1: CGFloat, _ h2: CGFloat) -> Path {
                var p = Path(); let mx = (ax + bx) / 2
                p.move(to: CGPoint(x: ax, y: ay))
                p.addCurve(to: CGPoint(x: bx, y: by), control1: CGPoint(x: mx, y: ay), control2: CGPoint(x: mx, y: by))
                p.addLine(to: CGPoint(x: bx, y: by + h2))
                p.addCurve(to: CGPoint(x: ax, y: ay + h1), control1: CGPoint(x: mx, y: by + h2), control2: CGPoint(x: mx, y: ay + h1))
                p.closeSubpath(); return p
            }
            func text(_ s: String, _ x: CGFloat, _ y: CGFloat, _ font: Font, _ c: Color, _ anchor: UnitPoint = .leading) {
                ctx.draw(Text(s).font(font).foregroundStyle(c), at: CGPoint(x: x, y: y), anchor: anchor)
            }
            for n in nodes {
                let h = max(2, CGFloat(n.cents) * k)
                let c = AutoColor.of(n.key)
                ctx.fill(ribbon(12, sy, x1, ty, h, h), with: .color(c.opacity(0.38)))
                if n.key != "yours" {
                    let ph = n.cents > 0 ? CGFloat(n.done) / CGFloat(n.cents) * h : 0
                    ctx.fill(Path(CGRect(x: x1, y: ty, width: 12, height: ph)), with: .color(c))
                    let rest = CGRect(x: x1, y: ty + ph, width: 12, height: h - ph)
                    ctx.drawLayer { l in
                        l.clip(to: Path(rest))
                        l.fill(Path(rest), with: .color(AutoColor.ink))
                        var x = rest.minX - rest.height
                        while x < rest.maxX { var p = Path(); p.move(to: CGPoint(x: x, y: rest.maxY)); p.addLine(to: CGPoint(x: x + rest.height, y: rest.minY)); l.stroke(p, with: .color(c), lineWidth: 2); x += 5 }
                    }
                    ctx.stroke(Path(rest), with: .color(c), lineWidth: 1)
                    labels.append((mid: ty + h / 2, name: n.name, cents: n.cents, still: mode == .now && n.cents > n.done ? n.cents - n.done : 0))
                } else {
                    ctx.fill(Path(roundedRect: CGRect(x: x1, y: ty, width: 12, height: h), cornerRadius: 2), with: .color(c))
                    if showSpend {
                        let spent = min(yours, spentAll)
                        let s1 = CGFloat(spent) * k, s2 = h - s1, y2 = ty - 4
                        let sm = y2 + min(s1 / 2, 40)
                        ctx.fill(ribbon(nx, ty, x2, y2, s1, s1), with: .color(c.opacity(0.22)))
                        ctx.fill(Path(roundedRect: CGRect(x: x2, y: y2, width: 12, height: s1), cornerRadius: 2), with: .color(Color(light: 0x4F8A62, dark: 0x4F8A62)))
                        text("Spent", x2 + 20, sm - 7, .caption, AutoColor.soft)
                        text(Format.dollars(spentAll), x2 + 20, sm + 8, .footnote.bold(), AutoColor.cream)
                        if over > 0 {
                            // Spent more than yours: the extra came from somewhere else (savings, the card, your minimum).
                            let oh = min(70, max(10, CGFloat(over) * k))
                            ctx.fill(Path(roundedRect: CGRect(x: x2, y: y2 + s1 + gap, width: 12, height: oh), cornerRadius: 2), with: .color(AutoColor.over))
                            text("Over by", x2 + 20, y2 + s1 + gap + 8, .caption, AutoColor.over)
                            text(Format.dollars(over), x2 + 20, y2 + s1 + gap + 25, .callout.weight(.heavy), AutoColor.over)
                        } else {
                            ctx.fill(ribbon(nx, ty + s1, x2, y2 + s1 + gap, s2, s2), with: .color(c.opacity(0.45)))
                            ctx.fill(Path(roundedRect: CGRect(x: x2, y: y2 + s1 + gap, width: 12, height: s2), cornerRadius: 2), with: .color(c))
                            text("Unspent", x2 + 20, y2 + s1 + gap + s2 / 2 - 8, .caption, c)
                            text(Format.dollars(yours - spentAll), x2 + 20, y2 + s1 + gap + s2 / 2 + 9, .callout.weight(.heavy), c)
                            text("before plans", x2 + 20, y2 + s1 + gap + s2 / 2 + 24, .caption2, AutoColor.soft)
                        }
                    }
                    text("After bills", lx, ty + h / 2 - 8, .subheadline.bold(), c)
                    text(Format.dollars(yours), lx, ty + h / 2 + 10, .footnote.bold(), c)
                }
                sy += h; ty += h + gap
            }
            var bottom = -CGFloat.infinity
            for l in labels {
                let hgt: CGFloat = 30
                let top = max(l.mid - hgt / 2, bottom + 4)
                bottom = top + hgt
                text(l.name, lx, top + 7, .footnote.bold(), AutoColor.cream)
                let due = l.still > 0 ? " · \(Format.dollars(l.still)) due" : ""
                ctx.draw(Text("\(Text(Format.dollars(l.cents)).bold().foregroundStyle(AutoColor.cream))\(Text(due).foregroundStyle(Color(light: 0x8F9C8C, dark: 0x8F9C8C)))").font(.caption),
                         at: CGPoint(x: lx, y: top + 22), anchor: .leading)
            }
        }
        .accessibilityElement()
        .accessibilityLabel("Income of \(Format.dollars(a.payCents)) goes to " + a.groups.map { "\($0.name) \(Format.dollars($0.cents))" }.joined(separator: ", ") + ", yours \(Format.dollars(max(0, a.yoursCents)))")
    }
}
