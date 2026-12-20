import SwiftData
import SwiftUI
import RunwayKit

/// One account, opened: its balance (and a quick way to update it), a card's bills against what cash
/// covers, its statements, and edit / archive / delete. As the website's account panel.
struct AccountDetail: View {
    @Environment(\.modelContext) private var context
    @Environment(\.dismiss) private var dismiss
    @Query(sort: \AccountRecord.sortOrder) private var accounts: [AccountRecord]
    @Query private var rules: [RuleRecord]
    @Query private var transactions: [TransactionRecord]
    @Query private var statements: [StatementRecord]
    @Query private var goals: [GoalRecord]
    @Query private var overrides: [OverrideRecord]
    @Query private var transfers: [TransferRecord]
    @Query private var settingsRows: [SettingsRecord]
    @AppStorage(PlanStore.key) private var plansData = Data()

    let account: AccountRecord

    @State private var today = Day.today()
    @State private var bills: [CardBill] = []
    /// A bill that fits: its room with the extra money already in checking counted (card-room.ts roomWithCushion).
    @State private var withCushion: [Day: Cents] = [:]
    @State private var planNames: [Day: [String]] = [:]
    /// Each bill that hasn't closed, at your limits (due date → bill): what Day by day takes from cash then.
    @State private var atLimits: [Day: Cents] = [:]
    @State private var openBill: Day?
    @State private var newBalance: Decimal = 0
    @State private var balanceSaved = false
    @State private var editing = false
    @State private var editingStatement: StatementRecord?
    @State private var addingStatement = false
    @State private var confirmingDelete = false

    private var kind: AccountKind { AccountKind(rawValue: account.kindRaw) ?? .checking }
    private var asOf: Day? { account.balanceAsOfISO.flatMap(Day.init(iso:)) }

    private var engineInput: EngineInput {
        EngineMapping.input(today: today, accounts: accounts, rules: rules, transactions: transactions,
                            statements: statements, goals: goals, overrides: overrides, transfers: transfers, settings: settingsRows.first, plans: PlanStore.decode(plansData).events)
    }

    /// Newest first, as the website (six shown).
    private var cardStatements: [StatementRecord] {
        statements.filter { $0.accountId == account.id }.sorted { $0.closingISO > $1.closingISO }
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 24) {
                    header
                    balanceCard
                    if kind == .creditCard && !bills.isEmpty { billsCard }
                    if kind == .creditCard { statementsSection }
                    actions
                }
                .padding(.horizontal, 20)
                .padding(.bottom, 32)
            }
            .scrollIndicators(.hidden)
            .background(Theme.background.ignoresSafeArea())
            .navigationTitle(LoadSteps.niceName(account.name))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Close", systemImage: "xmark") { dismiss() }
                }
                ToolbarItem(placement: .primaryAction) {
                    Button("Edit", systemImage: "pencil") { editing = true }
                }
            }
            .sheet(isPresented: $editing) { AccountEditor(account: account) }
            .sheet(item: $editingStatement) { StatementEditor(card: account, statement: $0) }
            .sheet(isPresented: $addingStatement) { StatementEditor(card: account, statement: nil) }
            .confirmationDialog("Delete \(LoadSteps.niceName(account.name))?", isPresented: $confirmingDelete, titleVisibility: .visible) {
                Button("Delete account", role: .destructive) { delete() }
            } message: {
                Text("Its bills, paychecks, transactions, statements and moves go with it. This can't be undone. Archive keeps them instead.")
            }
            .task(id: engineInput) {
                guard kind == .creditCard else { return }
                let input = engineInput
                let all = CardBill.all(input, accountId: account.id)
                // As the website's card bills: the dashboard's limits, then each open bill at those limits.
                var limits: [Day: Cents] = [:]
                var cushion: [Day: Cents] = [:]
                if all.contains(where: { $0.room.maxCents >= $0.room.billCents }) {
                    let m = PlanStore.limits(input, PlanStore.decode(plansData))
                    let nextPayday = m.forecast90.days.first { $0.date > input.today && $0.items.contains { $0.kind == .income && $0.cashEffectCents > 0 } }?.date
                    let ctx = AffordContext(input: input, events: m.planned, calendarIncomplete: PlanStore.calendarIncomplete, nextPayday: nextPayday, usualByDay: m.usualByDay)
                    for b in all where b.room.maxCents >= b.room.billCents { cushion[b.room.due] = b.roomWithCushion(ctx, accountId: account.id) }
                }
                if all.contains(where: { $0.room.projected }) {
                    let m = PlanStore.limits(input, PlanStore.decode(plansData))
                    let stmts = m.forecast90.cards.first { $0.accountId == account.id }?.statements ?? []
                    for b in all where b.room.projected {
                        guard let st = stmts.first(where: { $0.dueDate == b.room.due }) else { continue }
                        let more = PlanDays.cardBillToCome(input, m.forecast90, limits: m, accountId: account.id, dueDate: b.room.due)
                        if more > 0 { limits[b.room.due] = st.balanceCents + more }
                    }
                }
                let events = PlanStore.decode(plansData).events
                var names: [Day: [String]] = [:]
                for b in all where b.room.projected { names[b.room.due] = b.plansOnBill(events, today: input.today, accountId: account.id) }
                withAnimation(.snappy) {
                    planNames = names
                    bills = all
                    atLimits = limits
                    withCushion = cushion
                }
            }
            .onAppear { newBalance = Decimal(cents: account.balanceCents ?? 0) }
        }
        .presentationDragIndicator(.visible)
    }

    // MARK: Header

    private var header: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 10) {
                Glyph(style: CategoryStyle.of(account: kind), size: 34)
                Text(ItemStyle.name(account: kind))
                    .font(.footnote.weight(.semibold))
                    .textCase(.uppercase)
                    .tracking(0.6)
                    .foregroundStyle(Theme.brand)
            }
            Text(account.balanceCents.map(Format.dollars) ?? "—")
                .scaledFont(48, weight: .bold, design: .serif)
                .monospacedDigit()
                .foregroundStyle(Theme.display)
                .contentTransition(.numericText(value: Double(account.balanceCents ?? 0)))
                .lineLimit(1)
                .minimumScaleFactor(0.6)
            Text(facts)
                .font(.footnote)
                .foregroundStyle(.secondary)
        }
        .padding(.top, 4)
        .accessibilityElement(children: .combine)
    }

    /// "Owed · as of Dec 4 · closes the 20th · due the 15th"
    private var facts: String {
        var parts: [String] = []
        if kind.isLiability { parts.append("Owed") } else if !account.isSpendable { parts.append("Set aside") } else { parts.append("Daily spending") }
        parts.append(asOf.map { "as of \(Format.shortDate($0))" } ?? "no date")
        if kind == .creditCard {
            parts.append("closes \(account.statementCloseDay.map(dayName) ?? "?")")
            parts.append("due \(account.paymentDueDay.map(dayName) ?? "?")")
        }
        return parts.joined(separator: " · ")
    }

    private func dayName(_ d: Int) -> String { d < 0 ? "the last day" : "the \(Format.ordinal(d))" }

    // MARK: Balance

    private var balanceCard: some View {
        VStack(alignment: .leading, spacing: 10) {
            SectionTitle(text: kind.isLiability ? "Update what you owe" : "Update balance")
            HStack(spacing: 12) {
                HStack(spacing: 2) {
                    Text("$").foregroundStyle(.secondary)
                    TextField("0", value: $newBalance, format: .number.precision(.fractionLength(0...2)))
                        .keyboardType(.decimalPad)
                        .monospacedDigit()
                }
                .font(.title3.weight(.semibold))
                .padding(.horizontal, 14)
                .padding(.vertical, 10)
                .background(Theme.background, in: .rect(cornerRadius: 14, style: .continuous))
                Button {
                    saveBalance()
                } label: {
                    Label(balanceSaved ? "Saved" : "Save", systemImage: balanceSaved ? "checkmark" : "arrow.down.circle.fill")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(Theme.onBrand)
                        .padding(.horizontal, 16)
                        .padding(.vertical, 11)
                        .background(Theme.brand.gradient, in: .capsule)
                        .contentTransition(.symbolEffect(.replace))
                }
                .buttonStyle(.plain)
                .sensoryFeedback(.success, trigger: balanceSaved) { _, new in new }
            }
            .padding(14)
            .background(Theme.surface, in: .rect(cornerRadius: 22, style: .continuous))
            Text(Format.updated(asOf, today: today) + ". Saving stamps it as today's.")
                .font(.caption)
                .foregroundStyle(.secondary)
                .padding(.horizontal, 4)
        }
    }

    private func saveBalance() {
        account.balanceCents = newBalance.cents
        account.balanceAsOfISO = Day.today().iso
        try? context.save()
        withAnimation(.snappy) { balanceSaved = true }
        Task {
            try? await Task.sleep(for: .seconds(1.6))
            withAnimation(.snappy) { balanceSaved = false }
        }
    }

    // MARK: Card bills

    private var payFrom: String { accounts.first { $0.id == account.paymentAccountId }?.name ?? "checking" }

    private var billsCard: some View {
        VStack(alignment: .leading, spacing: 10) {
            SectionTitle(text: "Bills")
            VStack(alignment: .leading, spacing: 0) {
                Text("\(account.payInFull ? "Paid in full" : "Part paid each month") from \(payFrom)")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .padding(.horizontal, 16)
                    .padding(.top, 14)
                ForEach(bills) { bill in
                    Divider().overlay(Theme.hairline).padding(.top, 14)
                    CardBillRow(bill: bill, open: openBill == bill.id, atLimits: atLimits[bill.id], withCushion: withCushion[bill.id], planNames: planNames[bill.id] ?? []) {
                        withAnimation(.snappy) { openBill = openBill == bill.id ? nil : bill.id }
                    }
                    .padding(.horizontal, 16)
                    .padding(.top, 14)
                }
                Spacer(minLength: 14)
            }
            .background(Theme.surface, in: .rect(cornerRadius: 22, style: .continuous))
        }
    }

    // MARK: Statements

    private var statementsSection: some View {
        VStack(alignment: .leading, spacing: 10) {
            SectionTitle(text: "Statements")
            SurfaceCard {
                let shown = Array(cardStatements.prefix(6))
                ForEach(Array(shown.enumerated()), id: \.element.id) { index, st in
                    statementRow(st)
                    if index < shown.count - 1 { RowDivider() }
                }
                if !shown.isEmpty { RowDivider() }
                Button { addingStatement = true } label: {
                    Label("Add a statement", systemImage: "plus.circle.fill")
                        .font(.body.weight(.semibold))
                        .foregroundStyle(Theme.brand)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.horizontal, 16)
                        .padding(.vertical, 14)
                        .contentShape(.rect)
                }
                .buttonStyle(.plain)
            }
        }
    }

    private func statementRow(_ st: StatementRecord) -> some View {
        let status = StatementStatus(rawValue: st.statusRaw) ?? .unpaid
        let due = Day(iso: st.dueISO)
        let badge: (String, Color) = status == .paid ? ("Paid", Theme.brand)
            : status == .partial ? ("Part paid", Theme.warn)
            : (due.map { $0 < today } ?? false) ? ("Past due", Theme.danger) : ("Unpaid", Theme.info)
        return HStack(spacing: 12) {
            IconBadge(symbol: status == .paid ? "checkmark.seal.fill" : "doc.text.fill", tint: badge.1)
            VStack(alignment: .leading, spacing: 3) {
                Text(Format.dollars(st.balanceCents))
                    .font(.body.weight(.semibold))
                    .monospacedDigit()
                Text("Due \(due.map(Format.shortDate) ?? "?") · closed \(Day(iso: st.closingISO).map(Format.shortDate) ?? "?")")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
            }
            Spacer(minLength: 8)
            Text(badge.0)
                .font(.caption.weight(.semibold))
                .foregroundStyle(badge.1)
                .padding(.horizontal, 8)
                .padding(.vertical, 3)
                .background(badge.1.opacity(0.12), in: .capsule)
            Menu {
                if status != .paid {
                    Button("Mark paid", systemImage: "checkmark.circle") { markPaid(st) }
                }
                Button("Edit", systemImage: "pencil") { editingStatement = st }
                Button("Delete", systemImage: "trash", role: .destructive) {
                    context.delete(st)
                    try? context.save()
                }
            } label: {
                Image(systemName: "ellipsis")
                    .font(.body.weight(.semibold))
                    .foregroundStyle(.secondary)
                    .frame(width: 32, height: 32)
                    .contentShape(.rect)
            }
            .accessibilityLabel("Statement actions")
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 12)
    }

    /// As the website: paid in full.
    private func markPaid(_ st: StatementRecord) {
        withAnimation(.snappy) {
            st.paidCents = st.balanceCents
            st.statusRaw = StatementStatus.paid.rawValue
        }
        try? context.save()
    }

    // MARK: Archive and delete

    private var actions: some View {
        SurfaceCard {
            Button {
                account.archived = true
                try? context.save()
                dismiss()
            } label: {
                row("Archive", detail: "Leaves your forecast; restore it any time.", symbol: "archivebox.fill", tint: Theme.display)
            }
            .buttonStyle(.plain)
            RowDivider()
            Button { confirmingDelete = true } label: {
                row("Delete", detail: "With everything linked to it.", symbol: "trash.fill", tint: Theme.danger)
            }
            .buttonStyle(.plain)
        }
    }

    private func row(_ title: String, detail: String, symbol: String, tint: Color) -> some View {
        HStack(spacing: 12) {
            IconBadge(symbol: symbol, tint: tint)
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.body.weight(.semibold)).foregroundStyle(tint)
                Text(detail).font(.footnote).foregroundStyle(.secondary)
            }
            Spacer()
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 12)
        .contentShape(.rect)
    }

    /// As the website's database: what points at the account goes with it; a goal just loses its link.
    private func delete() {
        let id = account.id
        let gone = rules.filter { $0.accountId == id || $0.toAccountId == id }
        let goneIds = Set(gone.map(\.id))
        for r in overrides where goneIds.contains(r.ruleId) { context.delete(r) }
        for r in gone { context.delete(r) }
        for t in transactions where t.accountId == id { context.delete(t) }
        for s in statements where s.accountId == id { context.delete(s) }
        for t in transfers where t.fromAccountId == id || t.toAccountId == id { context.delete(t) }
        for g in goals where g.accountId == id { g.accountId = nil }
        for a in accounts where a.paymentAccountId == id { a.paymentAccountId = nil }
        context.delete(account)
        try? context.save()
        dismiss()
    }
}

// MARK: - A card bill

/// One bill: the bill against the most cash covers on its due date. Solid is already on the card, stripes
/// are still to come, red stripes are beyond what cash covers; the mark is the max. Tap for the sums.
private struct CardBillRow: View {
    let bill: CardBill
    let open: Bool
    /// The bill at your limits (what Day by day counts), when it's open and lower than your usual pace.
    var atLimits: Cents?
    /// A bill that fits: the most a purchase on this card can be with the extra money already in checking counted.
    var withCushion: Cents?
    /// The plans on this bill, biggest first (the website's plansOnBill).
    var planNames: [String] = []
    let toggle: () -> Void
    /// How much cash covers it: folded away, for whoever wants the sums.
    @State private var showMath = false

    private var r: CardRoomResult { bill.room }
    private var fits: Bool { r.maxCents >= r.billCents }
    /// Whole dollars you can count on: room rounds down, an overage rounds up (the same as "Can I afford it?").
    private var gap: Cents {
        let d = r.maxCents - r.billCents
        return d >= 0 ? d / 100 * 100 : (-d + 99) / 100 * 100
    }
    private var tone: Color { fits ? Theme.brand : Theme.warn }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Button(action: toggle) {
                VStack(alignment: .leading, spacing: 10) {
                    HStack(alignment: .firstTextBaseline) {
                        Text("\(Text("\(Format.shortDate(r.due)) bill").fontWeight(.semibold).foregroundStyle(.primary))\(status)")
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                        Spacer(minLength: 8)
                        Text((r.projected ? "~" : "") + Format.dollars(r.billCents))
                            .font(.system(.title2, design: .serif).weight(.bold))
                            .monospacedDigit()
                            .foregroundStyle(Theme.display)
                    }
                    bar
                    // The answer on its own line; how the bill adds up under it (as on the website).
                    Text(fits ? ((withCushion ?? 0) > gap ? "✓ Fits · room for \(Format.dollars(gap)) more from cash, \(Format.dollars(withCushion ?? 0)) counting your cushion above your minimum" : "✓ Fits · room for \(Format.dollars(gap)) more") : "\(Format.dollars(gap)) more than cash covers")
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(tone)
                    HStack {
                        Text(onCardText)
                            .foregroundStyle(.secondary)
                        Spacer(minLength: 8)
                        Image(systemName: "chevron.down")
                            .font(.caption.weight(.bold))
                            .foregroundStyle(.tertiary)
                            .rotationEffect(.degrees(open ? 180 : 0))
                    }
                    .font(.footnote)
                }
                .contentShape(.rect)
            }
            .buttonStyle(.plain)
            .accessibilityHint(open ? "Hides the sums" : "Shows how it adds up")
            if open { sums.transition(.opacity.combined(with: .move(edge: .top))) }
        }
    }

    private var status: String {
        r.projected ? (bill.closes.map { " · closes \(Format.shortDate($0))" } ?? " · not closed yet") : " · closed"
    }

    private var onCardText: String {
        if r.projected && bill.onCard > 0 {
            let toCome = r.billCents - bill.onCard
            return "\(Format.dollars(bill.onCard)) on it so far" + (toCome > 0 ? " + ~\(Format.dollars(toCome)) still to come" : "")
        }
        if r.projected && r.parts.plansCents >= 10_000 {
            let named = planNames.first.map { " (\($0)\(planNames.count > 1 ? " and more" : ""))" } ?? ""
            return "nothing on it yet: ~\(Format.dollars(r.parts.plansCents)) of your plans\(named) and your usual card spending"
        }
        if r.projected { return "nothing on it yet: your usual card spending" }
        return "you could pay up to \(Format.dollars(max(0, r.maxCents)))"
    }

    private var bar: some View {
        GeometryReader { geo in
            let scale = Double(max(r.billCents, r.maxCents, 1)) * 1.04
            let w = geo.size.width
            let billW = w * Double(r.billCents) / scale
            let covered = Double(max(0, min(r.maxCents, r.billCents)))
            let solid = Double(min(bill.onCard, r.billCents))
            let bc = Double(max(r.billCents, 1))
            ZStack(alignment: .leading) {
                Capsule().fill(Theme.hairline.opacity(0.6))
                ZStack(alignment: .leading) {
                    StripeFill(color: tone).frame(width: billW * covered / bc)
                    Rectangle().fill(tone).frame(width: billW * min(solid, covered) / bc)
                    if !fits {
                        StripeFill(color: Theme.danger)
                            .frame(width: billW * (1 - covered / bc))
                            .offset(x: billW * covered / bc)
                    }
                }
                .frame(width: billW, alignment: .leading)
                .clipShape(.capsule)
                if r.maxCents > 0 {
                    Capsule()
                        .fill(Color.primary.opacity(0.55))
                        .frame(width: 2, height: 18)
                        .offset(x: min(w - 2, w * Double(r.maxCents) / scale))
                }
            }
        }
        .frame(height: 10)
        .accessibilityHidden(true)
    }

    private var sums: some View {
        VStack(alignment: .leading, spacing: 5) {
            if r.projected {
                SumLine(label: bill.onCard > 0 ? "On the card now" : "On it so far", cents: bill.onCard)
                SumLine(label: "Usual spending and bills until it closes" + (bill.closes.map { " \(Format.shortDate($0))" } ?? ""), cents: r.billCents - bill.onCard, sign: true)
                SumLine(label: "Expected bill", cents: r.billCents, total: true)
                if let at = atLimits, at < r.billCents - 1_000 {
                    Text("Keep to your daily limits and it's about \(Text(Format.dollars(at)).fontWeight(.semibold).foregroundStyle(Theme.brand)).")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .padding(.top, 2)
                }
            } else {
                SumLine(label: "This bill", cents: r.billCents, total: true)
            }
            Button {
                withAnimation(.snappy) { showMath.toggle() }
            } label: {
                HStack(spacing: 4) {
                    Text(fits ? "How it fits" : "How much cash covers")
                    Image(systemName: "chevron.down").rotationEffect(.degrees(showMath ? 180 : 0))
                }
                .font(.caption.weight(.semibold))
                .foregroundStyle(Theme.brand)
            }
            .buttonStyle(.plain)
            .padding(.top, 6)
            if showMath {
                VStack(alignment: .leading, spacing: 5) {
                    Text("Most you can pay \(Format.shortDate(r.due)) from cash")
                        .font(.caption.weight(.semibold))
                    ForEach(Array(r.lines.enumerated()), id: \.offset) { _, l in
                        SumLine(label: l.label + (l.note.map { " · \($0)" } ?? ""), cents: l.cents, sign: true, faint: true)
                    }
                    SumLine(label: "Most checking can cover", cents: r.maxCents, total: true)
                }
                .transition(.opacity)
            }
            if !fits {
                Text("The other \(Format.dollars(gap)) would come from savings by \(Format.shortDate(r.due.adding(days: -2))).")
                    .font(.caption)
                    .foregroundStyle(Theme.warn)
                    .padding(.top, 2)
            }
        }
        .padding(12)
        .background(Theme.background.opacity(0.7), in: .rect(cornerRadius: 14, style: .continuous))
    }
}

private struct SumLine: View {
    let label: String
    let cents: Cents
    var sign = false
    var total = false
    var faint = false

    var body: some View {
        VStack(spacing: 5) {
            if total { Divider().overlay(Theme.hairline) }
            HStack(alignment: .firstTextBaseline, spacing: 12) {
                Text(label)
                    .foregroundStyle(total ? .primary : .secondary)
                Spacer(minLength: 8)
                Text(sign ? Format.signedDollars(cents) : Format.dollars(cents))
                    .monospacedDigit()
                    .foregroundStyle(.primary)
            }
            .font(faint ? .caption : .footnote)
            .fontWeight(total ? .semibold : .regular)
        }
    }
}

/// Diagonal stripes for money still to come.
struct StripeFill: View {
    let color: Color

    var body: some View {
        Canvas { ctx, size in
            ctx.fill(Path(CGRect(origin: .zero, size: size)), with: .color(color.opacity(0.35)))
            var path = Path()
            var x = -size.height
            while x < size.width + size.height {
                path.move(to: CGPoint(x: x, y: size.height))
                path.addLine(to: CGPoint(x: x + size.height, y: 0))
                x += 8
            }
            ctx.stroke(path, with: .color(color), lineWidth: 3)
        }
    }
}
