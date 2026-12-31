import SwiftData
import SwiftUI
import RunwayKit

/// Where your money sits: net worth (what you have against what you owe), the lowest your cash gets in the
/// next month, one short status line per account, and your goals' pace. The numbers are the website's
/// (NetWorth.of, AccountLine.all, GoalLine.all from src/lib/view/accounts.ts).
struct AccountsScreen: View {
    @Query(sort: \AccountRecord.sortOrder) private var accounts: [AccountRecord]
    @Query private var rules: [RuleRecord]
    @Query private var transactions: [TransactionRecord]
    @Query private var statements: [StatementRecord]
    @Query private var goals: [GoalRecord]
    @Query private var overrides: [OverrideRecord]
    @Query private var transfers: [TransferRecord]
    @Query private var settingsRows: [SettingsRecord]
    @AppStorage(PlanStore.key) private var plansData = Data()
    @AppStorage("rt.tab") private var tab = "accounts"

    @State private var opened: AccountRecord?
    @State private var editingGoal: GoalRecord?
    @State private var addingGoal = false
    @State private var adding = false
    @State private var settingsOpen = false
    @State private var today = Day.today()
    @State private var model: Model?

    /// Everything the screen shows, worked out once per change to your money.
    struct Model {
        var worth: NetWorth
        var lines: [AccountLine]
        var goals: [GoalLine]
        var floor: Cents
    }

    private var engineInput: EngineInput {
        EngineMapping.input(today: today, accounts: accounts, rules: rules, transactions: transactions,
                            statements: statements, goals: goals, overrides: overrides, transfers: transfers, settings: settingsRows.first, plans: PlanStore.decode(plansData).events)
    }

    private var active: [AccountRecord] { accounts.filter { !$0.archived } }
    private var archived: [AccountRecord] { accounts.filter(\.archived) }
    @Environment(\.modelContext) private var context

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 28) {
                    CloudCard()
                    if active.isEmpty {
                        EmptyPrompt(
                            symbol: "building.columns.fill",
                            title: "Add your first account",
                            message: "Your checking account is enough to start. Cards and savings make the forecast sharper.",
                            action: "Add account"
                        ) { adding = true }
                    } else if let model {
                        NetWorthCard(worth: model.worth, floor: model.floor) { tab = "plan" }
                        accountGroups(model)
                        goalSection(model)
                    }
                    if !archived.isEmpty { archivedSection }
                }
                .padding(.horizontal, 20)
                .padding(.bottom, 32)
            }
            .scrollIndicators(.hidden)
            .background(Theme.background.ignoresSafeArea())
            .navigationTitle("Accounts")
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button { adding = true } label: { Label("Add account", systemImage: "plus") }
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button { settingsOpen = true } label: { Label("Settings", systemImage: "gearshape") }
                }
            }
            .sheet(isPresented: $settingsOpen) { AppSettingsSheet() }
            .sheet(item: $opened) { AccountDetail(account: $0) }
            .sheet(item: $editingGoal) { g in
                // "Can we afford to save more?": your usual line with the extra in it (goal-fit.ts, as on the website).
                let input = engineInput
                let account = g.accountId
                let by = g.targetISO.flatMap(Day.init(iso:))
                let book = PlanStore.decode(plansData)
                GoalEditor(goal: g, line: model?.goals.first { $0.id == g.id }, fitFor: { extra in
                    let byDay = PlanStore.limits(input, book).usualByDay
                    return GoalFit.check(input, accountId: account, targetDate: by, extraCents: extra, byDay: byDay)
                })
            }
            .sheet(isPresented: $addingGoal) { GoalEditor(goal: nil) }
            .sheet(isPresented: $adding) { AccountEditor(account: nil) }
            .task(id: engineInput) {
                let input = engineInput
                let f = ForecastEngine.build(input, horizonDays: 90)
                withAnimation(.snappy) {
                    model = Model(worth: NetWorth.of(input, forecast: f), lines: AccountLine.all(input),
                                  goals: GoalLine.all(input, forecast: f), floor: input.settings.cashFloorCents)
                }
            }
        }
    }

    // MARK: Accounts

    @ViewBuilder
    private func accountGroups(_ m: Model) -> some View {
        let byId = Dictionary(active.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        let rows = m.lines.compactMap { l in byId[l.id].map { (record: $0, line: l) } }
        let cash = rows.filter { !kind($0.record).isLiability }
        let owed = rows.filter { kind($0.record).isLiability }
        if !cash.isEmpty { group("Cash", cash) }
        if !owed.isEmpty { group("Cards and loans", owed) }
    }

    private func group(_ title: String, _ rows: [(record: AccountRecord, line: AccountLine)]) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            SectionTitle(text: title)
            SurfaceCard {
                ForEach(Array(rows.enumerated()), id: \.element.record.id) { index, row in
                    Button { opened = row.record } label: {
                        AccountRow(account: row.record, kind: kind(row.record), line: row.line, today: today)
                    }
                    .buttonStyle(.plain)
                    if index < rows.count - 1 { RowDivider() }
                }
            }
        }
    }

    // MARK: Goals

    private func goalSection(_ m: Model) -> some View {
        let byId = Dictionary(goals.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        let rows = m.goals.compactMap { l in byId[l.id].map { (record: $0, line: l) } }
        return VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .firstTextBaseline) {
                SectionTitle(text: "Goals")
                Spacer()
                Button { addingGoal = true } label: {
                    Label("Goal", systemImage: "plus")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(Theme.brand)
                        .padding(.horizontal, 12)
                        .padding(.vertical, 6)
                        .background(Theme.brand.opacity(0.12), in: .capsule)
                }
                .buttonStyle(.plain)
            }
            SurfaceCard {
                if rows.isEmpty {
                    Button { addingGoal = true } label: {
                        HStack(spacing: 12) {
                            IconBadge(symbol: "target", tint: Theme.brand)
                            VStack(alignment: .leading, spacing: 2) {
                                Text("Save for something").font(.body.weight(.semibold))
                                Text("A trip, a wedding, an emergency fund.").font(.footnote).foregroundStyle(.secondary)
                            }
                            Spacer()
                        }
                        .padding(.horizontal, 14)
                        .padding(.vertical, 12)
                        .contentShape(.rect)
                    }
                    .buttonStyle(.plain)
                }
                ForEach(Array(rows.enumerated()), id: \.element.record.id) { index, row in
                    Button { editingGoal = row.record } label: {
                        GoalRow(goal: row.record, line: row.line)
                    }
                    .buttonStyle(.plain)
                    if index < rows.count - 1 { RowDivider() }
                }
            }
            if rows.contains(where: { $0.record.isProtected }) {
                Text("\(Image(systemName: "lock.fill")) Protected goals are never suggested to cover anything else.")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .padding(.horizontal, 4)
            }
        }
    }

    // MARK: Archived

    /// Out of the forecast, kept with their history: one tap brings one back.
    private var archivedSection: some View {
        VStack(alignment: .leading, spacing: 10) {
            SectionTitle(text: "Archived")
            SurfaceCard {
                ForEach(Array(archived.enumerated()), id: \.element.id) { index, a in
                    HStack(spacing: 12) {
                        Glyph(style: CategoryStyle.of(account: kind(a)))
                            .opacity(0.6)
                        Text(LoadSteps.niceName(a.name))
                            .font(.body.weight(.semibold))
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                        Spacer(minLength: 8)
                        Button {
                            withAnimation(.snappy) { a.archived = false }
                            try? context.save()
                        } label: {
                            Label("Restore", systemImage: "arrow.uturn.backward")
                                .font(.subheadline.weight(.semibold))
                                .foregroundStyle(Theme.brand)
                                .padding(.horizontal, 12)
                                .padding(.vertical, 7)
                                .background(Theme.brand.opacity(0.12), in: .capsule)
                        }
                        .buttonStyle(.plain)
                    }
                    .padding(.horizontal, 14)
                    .padding(.vertical, 12)
                    if index < archived.count - 1 { RowDivider() }
                }
            }
        }
    }

    private func kind(_ a: AccountRecord) -> AccountKind { AccountKind(rawValue: a.kindRaw) ?? .checking }
}

// MARK: - Net worth

/// Everything you own minus everything you owe, with what makes it up, and the lowest your cash gets ahead.
private struct NetWorthCard: View {
    let worth: NetWorth
    let floor: Cents
    let openPlan: () -> Void

    private var net: Cents { worth.assets - worth.owed }
    private var scale: Double { Double(max(1, worth.assets, worth.owed)) }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            VStack(alignment: .leading, spacing: 6) {
                Text("Net worth")
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(HeroInk.soft)
                    // About 10pt of air before the number (with the stack's own 6).
                    .padding(.bottom, 4)
                Text(net < 0 ? Format.signedDollars(net) : Format.dollars(net))
                    .scaledFont(52, weight: .bold, design: .serif)
                    .monospacedDigit()
                    .foregroundStyle(net < 0 ? HeroInk.over : HeroInk.cream)
                    .contentTransition(.numericText(value: Double(net)))
                    .minimumScaleFactor(0.6)
                    .lineLimit(1)
                Text("Have \(Text(Format.dollars(worth.assets)).bold().foregroundStyle(.primary)) · Owe \(Text(Format.dollars(worth.owed)).bold().foregroundStyle(.primary))")
                    .font(.callout)
                    .foregroundStyle(.secondary)
                VStack(spacing: 6) {
                    bar([(worth.cash, HeroInk.mint), (worth.saved, HeroInk.save)])
                    bar([(worth.cardsOwed, HeroInk.bills), (worth.loans, HeroInk.home)])
                }
                .padding(.top, 10)
                .accessibilityHidden(true)
                Grid(alignment: .leading, horizontalSpacing: 16, verticalSpacing: 6) {
                    GridRow {
                        legend("Cash", worth.cash, HeroInk.mint)
                        legend("Savings", worth.saved, HeroInk.save)
                    }
                    GridRow {
                        legend("Cards", -worth.cardsOwed, HeroInk.bills)
                        legend("Loans", -worth.loans, HeroInk.home)
                    }
                }
                .padding(.top, 6)
            }
            .padding(18)
            if let low = worth.lowAhead {
                Rectangle().fill(HeroInk.line).frame(height: 1)
                Button(action: openPlan) {
                    HStack(spacing: 10) {
                        Image(systemName: low.cents < floor ? "exclamationmark.triangle.fill" : "chart.line.downtrend.xyaxis")
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(low.cents < floor ? Theme.warn : Theme.brand)
                        Text("Lowest in 90 days \(Text(Format.dollars(low.cents)).bold().foregroundStyle(low.cents < floor ? Theme.warn : .primary)) · \(Format.shortDate(low.date))")
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                        Spacer(minLength: 8)
                        Text("Plan")
                            .font(.footnote.weight(.semibold))
                            .foregroundStyle(Theme.brand)
                        Image(systemName: "chevron.right")
                            .font(.caption.weight(.bold))
                            .foregroundStyle(Theme.brand)
                    }
                    .padding(.horizontal, 18)
                    .padding(.vertical, 14)
                    .contentShape(.rect)
                }
                .buttonStyle(.plain)
                .accessibilityHint("Opens Plan")
            }
        }
        .heroCard(padding: 0)
        .padding(.top, 4)
    }

    /// One stacked bar against the larger of have and owe, with a 2pt gap between parts.
    private func bar(_ parts: [(Cents, Color)]) -> some View {
        GeometryReader { geo in
            HStack(spacing: 2) {
                ForEach(Array(parts.enumerated()), id: \.offset) { _, p in
                    if p.0 > 0 {
                        Capsule().fill(p.1).frame(width: max(4, geo.size.width * Double(p.0) / scale))
                    }
                }
                Spacer(minLength: 0)
            }
        }
        .frame(height: 10)
        .background(Theme.hairline.opacity(0.6), in: .capsule)
        .clipShape(.capsule)
    }

    private func legend(_ label: String, _ cents: Cents, _ color: Color) -> some View {
        HStack(spacing: 6) {
            Circle().fill(color).frame(width: 8, height: 8)
            Text(label).foregroundStyle(.secondary)
            Spacer(minLength: 4)
            Text(cents < 0 ? Format.signedDollars(cents) : Format.dollars(cents))
                .fontWeight(.semibold)
                .monospacedDigit()
        }
        .font(.footnote)
        .accessibilityElement(children: .combine)
    }
}

// MARK: - Rows

/// One account: its balance, and the one thing worth knowing about it right now.
private struct AccountRow: View {
    let account: AccountRecord
    let kind: AccountKind
    let line: AccountLine
    let today: Day

    var body: some View {
        HStack(spacing: 12) {
            Glyph(style: CategoryStyle.of(account: kind))
            VStack(alignment: .leading, spacing: 4) {
                Text(LoadSteps.niceName(account.name))
                    .font(.body.weight(.semibold))
                    .lineLimit(1)
                sub
                    .font(.footnote)
                    .lineLimit(1)
                if let used = line.usedPct {
                    UsageBar(pct: used)
                        .padding(.top, 2)
                }
            }
            Spacer(minLength: 8)
            VStack(alignment: .trailing, spacing: 2) {
                Text(line.cents.map { $0 < 0 ? Format.signedDollars($0) : Format.dollars($0) } ?? "—")
                    .font(.body.weight(.semibold))
                    .monospacedDigit()
                // A card's one verdict under its balance: its next bill fits, or by how much it doesn't.
                if kind == .creditCard, let room = line.room {
                    let fits = room.maxCents >= room.billCents
                    Text(fits ? "✓ Fits" : "\(Format.dollars(room.billCents - room.maxCents)) over")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(fits ? Theme.brand : Theme.warn)
                }
            }
            Image(systemName: "chevron.right")
                .font(.caption.weight(.semibold))
                .foregroundStyle(.tertiary)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 12)
        .contentShape(.rect)
        .accessibilityElement(children: .combine)
        .accessibilityHint("Opens the account")
    }

    /// As the website: a card's next bill against what fits, its unpaid bill, a loan's next payment,
    /// "Update balance" when it's old, or when it was updated.
    @ViewBuilder private var sub: some View {
        if kind == .creditCard, let room = line.room {
            Text("Bill \(Format.dollars(room.billCents)) · \(Format.shortDate(room.due))")
                .foregroundStyle(.secondary)
        } else if let unpaid = line.unpaid {
            Text("Bill \(Format.dollars(unpaid.cents)) · \(Format.shortDate(unpaid.due))")
                .foregroundStyle(.secondary)
        } else if kind == .loan, let next = line.loanNext {
            Text("Next \(Format.dollars(next.cents)) · \(Format.shortDate(next.date))")
                .foregroundStyle(.secondary)
        } else if line.stale {
            Label("Update balance", systemImage: "arrow.clockwise")
                .fontWeight(.semibold)
                .foregroundStyle(Theme.warn)
        } else if account.isSpendable && kind != .creditCard {
            Text("Daily spending")
                .fontWeight(.semibold)
                .foregroundStyle(Theme.brand)
        } else {
            Text(Format.updated(account.balanceAsOfISO.flatMap(Day.init(iso:)), today: today))
                .foregroundStyle(.secondary)
        }
    }
}

/// How much of a card's limit is used: calm under 30%, amber to 70%, red above.
private struct UsageBar: View {
    let pct: Double

    private var tint: Color { pct > 70 ? Theme.danger : pct > 30 ? Theme.warn : Theme.brand }

    var body: some View {
        GeometryReader { geo in
            Capsule()
                .fill(tint)
                .frame(width: max(4, geo.size.width * min(1, pct / 100)))
        }
        .frame(height: 5)
        .background(Theme.hairline.opacity(0.7), in: .capsule)
        .clipShape(.capsule)
        .accessibilityHidden(true)
    }
}

/// A goal: how far along, and whether its regular moves get it there in time.
private struct GoalRow: View {
    let goal: GoalRecord
    let line: GoalLine

    var body: some View {
        HStack(spacing: 12) {
            IconBadge(symbol: goal.isProtected ? "lock.fill" : "target", tint: goal.isProtected ? Theme.info : Theme.brand)
            VStack(alignment: .leading, spacing: 4) {
                HStack(spacing: 6) {
                    Text(goal.name)
                        .font(.body.weight(.semibold))
                        .lineLimit(1)
                }
                sub
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .lineLimit(2)
                    .fixedSize(horizontal: false, vertical: true)
                GeometryReader { geo in
                    Capsule()
                        .fill(Theme.brandFill)
                        .frame(width: max(4, geo.size.width * min(1, max(0, line.pct) / 100)))
                }
                .frame(height: 5)
                .background(Theme.hairline.opacity(0.7), in: .capsule)
                .clipShape(.capsule)
                .padding(.top, 2)
                .accessibilityHidden(true)
            }
            Spacer(minLength: 8)
            Text(Format.dollars(line.balance))
                .font(.body.weight(.semibold))
                .monospacedDigit()
            Image(systemName: "chevron.right")
                .font(.caption.weight(.semibold))
                .foregroundStyle(.tertiary)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 12)
        .contentShape(.rect)
        .accessibilityElement(children: .combine)
    }

    /// "$9,600 saved of $25,000 · on track" or "… · $9,479 short by Oct 15" (as on the website).
    private var sub: Text {
        let head = "\(Format.dollars(line.balance)) saved of \(Format.dollars(goal.targetCents))"
        let by = goal.targetISO.flatMap(Day.init(iso:)).map { " by \(Format.shortDate($0))" } ?? ""
        if let reach = line.reach {
            let ok = reach >= Double(goal.targetCents)
            let pace = ok ? "on track" : "\(Format.dollars(goal.targetCents - Cents(reach.rounded()))) short\(by)"
            return Text("\(head) · \(Text(pace).fontWeight(.semibold).foregroundStyle(ok ? Theme.brand : Theme.warn))")
        }
        if !by.isEmpty { return Text("\(head) ·\(by)") }
        if let next = line.next { return Text("\(head) · next \(Format.dollars(next.cents)) \(Format.shortDate(next.date))") }
        return Text(head)
    }
}

/// A friendly empty state with one clear next step.
struct EmptyPrompt: View {
    let symbol: String
    let title: String
    let message: String
    let action: String
    let onTap: () -> Void

    var body: some View {
        VStack(spacing: 14) {
            IconBadge(symbol: symbol, tint: Theme.brand, size: 64)
            Text(title)
                .font(.title3.weight(.bold))
                .foregroundStyle(Theme.display)
            Text(message)
                .font(.callout)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
            Button(action: onTap) {
                Label(action, systemImage: "plus")
                    .font(.headline)
                    .foregroundStyle(Theme.onBrand)
                    .padding(.horizontal, 8)
            }
            .buttonStyle(.brand)
            .controlSize(.large)
            .padding(.top, 4)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 32)
        .padding(.horizontal, 20)
        .background(Theme.surface, in: .rect(cornerRadius: 28, style: .continuous))
    }
}


/// Settings (the gear on Accounts, as on the website): your minimum balance, how far ahead Plan looks,
/// and deleting your account. Saved to the same settings the website reads.
struct AppSettingsSheet: View {
    @Environment(\.modelContext) private var context
    @Environment(\.dismiss) private var dismiss
    @Query private var settingsRows: [SettingsRecord]
    @Query(sort: \AccountRecord.sortOrder) private var accounts: [AccountRecord]
    @Query private var rules: [RuleRecord]
    @Query private var transactions: [TransactionRecord]
    @Query private var statements: [StatementRecord]
    @Query private var goals: [GoalRecord]
    @Query private var overrides: [OverrideRecord]
    @Query private var transfers: [TransferRecord]
    @AppStorage(PlanStore.key) private var plansData = Data()
    @AppStorage("rt.appearance") private var appearance = "auto"
    @AppStorage(CloudSync.strictYesKey) private var strictYes = false
    @State private var cloud = CloudSync.shared
    @State private var minimum: Decimal = 500
    @State private var horizon = 30
    @State private var loaded = false
    @AppStorage(AppLock.key) private var lockOn = false
    @AppStorage(MorningNote.key) private var morningOn = false
    @State private var confirmingDelete = false
    @State private var deleting = false
    @State private var problem: String?
    @State private var twoStepOpen = false
    @State private var twoStepOn: Bool?

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    AmountField(caption: "Minimum balance", amount: $minimum)
                } footer: {
                    Text("The least you want in checking. Daily limits keep you above it, even on the tightest day.")
                }
                .listRowBackground(Color.clear)

                Section {
                    ChoiceChips(choices: [
                        Choice(value: 30, label: "30 days", symbol: "calendar"),
                        Choice(value: 60, label: "60 days", symbol: "calendar.badge.clock"),
                        Choice(value: 90, label: "90 days", symbol: "calendar.circle"),
                    ], selection: $horizon)
                } header: {
                    Text("How far ahead Plan looks")
                }
                .listRowBackground(Color.clear)

                Section {
                    Toggle("Only say yes from spare cash", isOn: $strictYes)
                } header: {
                    Text("Can I afford it?")
                } footer: {
                    Text("Off: past your spare cash, a purchase can still be a yes when your cushion above your minimum covers it. On: it needs savings or a change.")
                }
                .listRowBackground(Theme.surface)

                Section {
                    Toggle("Morning number", isOn: Binding(
                        get: { morningOn },
                        set: { want in
                            Task {
                                if want {
                                    morningOn = await MorningNote.allow()
                                    if !morningOn { problem = "Notifications are off for Runway. Turn them on in the iPhone's Settings, then try again." }
                                } else {
                                    morningOn = false
                                    await MorningNote.schedule([])
                                }
                            }
                        }
                    ))
                } header: {
                    Text("Notifications")
                } footer: {
                    Text("Today's limit at 8 each morning, for the next few days after you open the app.")
                }
                .listRowBackground(Theme.surface)

                if cloud.signedIn {
                    Section {
                        Button { twoStepOpen = true } label: {
                            HStack {
                                Text("Two-step sign-in").foregroundStyle(Theme.text)
                                Spacer()
                                Text(twoStepOn == true ? "On" : twoStepOn == false ? "Set up" : "")
                                    .foregroundStyle(twoStepOn == true ? Theme.brand : .secondary)
                                Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(.tertiary)
                            }
                        }
                    } header: {
                        Text("Sign-in")
                    } footer: {
                        Text("A 6-digit code from an authenticator app each time you sign in. You need it on before you connect a bank.")
                    }
                    .listRowBackground(Theme.surface)
                    .task(id: twoStepOpen) { if !twoStepOpen { twoStepOn = await cloud.twoStepOn() } }
                    .sheet(isPresented: $twoStepOpen) { TwoStepSheet(on: twoStepOn == true) }
                }

                if AppLock.available {
                    Section {
                        Toggle("Lock with \(AppLock.method)", isOn: Binding(
                            get: { lockOn },
                            set: { want in
                                // Turning it on or off checks it's you first, so nobody else can switch it off.
                                Task {
                                    if await AppLock.check(reason: want ? "Turn on the lock" : "Turn off the lock") { lockOn = want }
                                }
                            }
                        ))
                    } header: {
                        Text("Privacy")
                    } footer: {
                        Text("Runway opens locked and locks again when you leave it.")
                    }
                    .listRowBackground(Theme.surface)
                }

                Section {
                    ChoiceChips(choices: [
                        Choice(value: "auto", label: "Auto", symbol: "circle.lefthalf.filled"),
                        Choice(value: "light", label: "Light", symbol: "sun.max.fill"),
                        Choice(value: "dark", label: "Dark", symbol: "moon.fill"),
                    ], selection: $appearance)
                } header: {
                    Text("Appearance")
                }
                .listRowBackground(Color.clear)

                Section {
                    // Everything the app knows, as one file you can save or send (the website's Export, in the same JSON shape it reads).
                    ShareLink(item: exportJSON, preview: SharePreview("Runway Tomorrow data")) {
                        Label("Export your data", systemImage: "square.and.arrow.up")
                    }
                } footer: {
                    Text("Amounts are in cents. Keep it somewhere safe; it's all your numbers.")
                }
                .listRowBackground(Theme.surface)

                Section {
                    if cloud.signedIn {
                        Button(role: .destructive) { confirmingDelete = true } label: {
                            if deleting { ProgressView() } else { Label("Delete my account", systemImage: "trash") }
                        }
                        .disabled(deleting)
                    } else {
                        Text("Your numbers are only on this iPhone. Deleting the app removes them, so export a copy first, or sign in to keep them on runwaytomorrow.com too.")
                            .font(.footnote)
                            .foregroundStyle(.secondary)
                    }
                    if let problem {
                        Text(problem).font(.footnote).foregroundStyle(Theme.danger)
                    }
                } header: {
                    Text("Your account")
                } footer: {
                    if cloud.signedIn {
                        Text("Disconnects your banks and erases everything on runwaytomorrow.com and this iPhone. It can't be undone.")
                    }
                }
                .listRowBackground(Theme.surface)
            }
            .runwayForm()
            .tint(Theme.brand)
            .navigationTitle("Settings")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel", systemImage: "xmark") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save", systemImage: "checkmark") { save() }
                }
            }
            .confirmationDialog("Delete your account?", isPresented: $confirmingDelete, titleVisibility: .visible) {
                Button("Delete my account", role: .destructive) { delete() }
            } message: {
                Text("Your banks are disconnected and all your numbers are erased, here and on the website. This can't be undone.")
            }
            .onAppear {
                guard !loaded, let s = settingsRows.first else { return }
                minimum = Decimal(cents: s.cashFloorCents)
                horizon = [30, 60, 90].contains(s.horizonDays) ? s.horizonDays : 30
                loaded = true
            }
        }
        .presentationDragIndicator(.visible)
    }

    private var exportJSON: String {
        let input = EngineMapping.input(today: Day.today(), accounts: accounts, rules: rules, transactions: transactions, statements: statements,
                                        goals: goals, overrides: overrides, transfers: transfers, settings: settingsRows.first, plans: PlanStore.decode(plansData).events)
        let enc = JSONEncoder()
        enc.outputFormatting = [.prettyPrinted, .sortedKeys]
        return (try? enc.encode(input)).flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
    }

    private func save() {
        if let s = settingsRows.first {
            s.cashFloorCents = minimum.cents
            s.horizonDays = horizon
        } else {
            context.insert(SettingsRecord(cashFloorCents: minimum.cents, everydayPerDayCents: 0, horizonDays: horizon))
        }
        try? context.save()
        dismiss()
    }

    private func delete() {
        deleting = true
        problem = nil
        Task {
            do {
                let note = try await cloud.deleteAccount(context: context)
                deleting = false
                if let note { problem = note } else { dismiss() }
            } catch {
                deleting = false
                problem = (error as? LocalizedError)?.errorDescription ?? "Couldn't delete your account. Please try again."
            }
        }
    }
}
