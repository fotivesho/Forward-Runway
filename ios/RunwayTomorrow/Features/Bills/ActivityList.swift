import SwiftData
import SwiftUI
import RunwayKit

/// Every transaction, newest first, grouped by day; category chips (with this month's totals) filter the list.
/// Mirrors the website's Activity (src/components/transaction-list.tsx).
struct ActivityList: View {
    let transactions: [TransactionRecord]
    let accounts: [AccountRecord]
    let today: Day
    let onOpen: (TransactionRecord) -> Void

    @State private var query = ""
    @State private var category: String?
    @State private var accountId: String?
    @State private var range: TimeRange?
    /// Day of the week, 0 = Sunday.
    @State private var weekday: Int?
    @State private var days = 10

    private static let notSpending: Set<String> = ["Card payment", "Transfer"]
    private static let weekdayNames = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"]

    struct TimeRange: Hashable, Identifiable {
        let id: String
        let label: String
        let from: Day
        let to: Day?
    }

    // MARK: Filtering (same rules as the web)

    private var monthStart: Day { today.startOfMonth }

    private var ranges: [TimeRange] {
        var out = [
            TimeRange(id: "month", label: "This month", from: monthStart, to: nil),
            TimeRange(id: "last", label: "Last month", from: monthStart.adding(months: -1), to: monthStart.adding(days: -1)),
            TimeRange(id: "90", label: "Last 90 days", from: today.adding(days: -89), to: nil),
            TimeRange(id: "year", label: "This year", from: Day(year: today.year, month: 1, day: 1), to: nil),
        ]
        for k in 0..<12 {
            let m = monthStart.adding(months: -k)
            out.append(TimeRange(id: "m:\(m.iso.prefix(7))", label: m.date().formatted(.dateTime.month(.wide).year()),
                                 from: m, to: m.adding(months: 1).adding(days: -1)))
        }
        return out
    }

    private func name(_ id: String) -> String { accounts.first { $0.id == id }?.name ?? "Deleted account" }
    private func date(_ t: TransactionRecord) -> Day? { Day(iso: t.dateISO) }
    private func isOut(_ t: TransactionRecord) -> Bool { t.directionRaw == TxnDirection.outflow.rawValue }

    private func inRange(_ d: Day, _ r: TimeRange?) -> Bool {
        guard let r else { return true }
        return d >= r.from && (r.to.map { d <= $0 } ?? true)
    }

    private func matches(_ t: TransactionRecord) -> Bool {
        let q = query.trimmingCharacters(in: .whitespaces).lowercased()
        if q.isEmpty { return true }
        if t.title.lowercased().contains(q) || (t.category ?? "").lowercased().contains(q) || name(t.accountId).lowercased().contains(q) { return true }
        let digits = q.replacingOccurrences(of: "$", with: "").replacingOccurrences(of: ",", with: "")
        guard q.allSatisfy({ $0.isNumber || "$.,".contains($0) }) else { return false }
        return String(format: "%.2f", Double(t.amountCents) / 100).contains(digits)
    }

    /// Spending per category for the chosen account and time (this month by default), biggest first.
    private var chips: [(String, Cents)] {
        let from = range?.from ?? monthStart
        var totals: [String: Cents] = [:]
        var order: [String] = []
        for t in transactions {
            guard let d = date(t), isOut(t), t.statusRaw == TxnStatus.posted.rawValue, d >= from, d <= today,
                  range?.to.map({ d <= $0 }) ?? true, accountId.map({ t.accountId == $0 }) ?? true,
                  weekday.map({ d.weekday == $0 }) ?? true,
                  !(t.category.map { Self.notSpending.contains($0) } ?? false), t.excluded != true else { continue }
            let c = t.category ?? "Other"
            if totals[c] == nil { order.append(c) }
            totals[c, default: 0] += t.amountCents
        }
        // Biggest first; ties keep their order (as the web's stable sort).
        return order.enumerated()
            .sorted { totals[$0.element]! != totals[$1.element]! ? totals[$0.element]! > totals[$1.element]! : $0.offset < $1.offset }
            .map { ($0.element, totals[$0.element]!) }
    }

    private var shown: [TransactionRecord] {
        transactions.filter { t in
            guard let d = date(t) else { return false }
            return (category.map { (t.category ?? "Other") == $0 } ?? true) && inRange(d, range)
                && (accountId.map { t.accountId == $0 } ?? true) && (weekday.map { d.weekday == $0 } ?? true) && matches(t)
        }
    }

    private var groups: [(Day, [TransactionRecord])] {
        var out: [(Day, [TransactionRecord])] = []
        for t in shown {
            guard let d = date(t) else { continue }
            if let last = out.indices.last, out[last].0 == d { out[last].1.append(t) } else { out.append((d, [t])) }
        }
        return out
    }

    private var filtered: Bool {
        !query.trimmingCharacters(in: .whitespaces).isEmpty || range != nil || accountId != nil || weekday != nil
    }

    /// Every category you have transactions in (for the chosen account), most used first.
    private var allCategories: [String] {
        var count: [String: Int] = [:]
        var order: [String] = []
        for t in transactions where accountId.map({ t.accountId == $0 }) ?? true {
            let c = t.category ?? "Other"
            if count[c] == nil { order.append(c) }
            count[c, default: 0] += 1
        }
        return order.enumerated()
            .sorted { count[$0.element]! != count[$1.element]! ? count[$0.element]! > count[$1.element]! : $0.offset < $1.offset }
            .map(\.element)
    }

    // MARK: Views

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            searchField
            filters
            if !chips.isEmpty || category != nil { categoryChips }
            if filtered { summary }
            let g = groups
            if g.isEmpty {
                Text(transactions.isEmpty ? "No transactions yet. Log one with +." : "Nothing matches.")
                    .font(.callout)
                    .foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 24)
            }
            ForEach(g.prefix(days), id: \.0) { day, list in
                daySection(day, list)
            }
            if g.count > days {
                Button {
                    withAnimation(.smooth) { days += 14 }
                } label: {
                    Text("Show older · \(g.count - days) more day\(g.count - days == 1 ? "" : "s")")
                        .font(.subheadline.weight(.semibold))
                        .frame(maxWidth: .infinity, minHeight: 44)
                }
                .buttonStyle(.glass)
            }
        }
        .animation(.smooth(duration: 0.25), value: category)
        .sensoryFeedback(.selection, trigger: category)
    }

    private var searchField: some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass").foregroundStyle(.secondary)
            TextField("Search transactions", text: $query)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
            if !query.isEmpty {
                Button { query = "" } label: { Image(systemName: "xmark.circle.fill").foregroundStyle(.tertiary) }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Clear search")
            }
        }
        .padding(.horizontal, 14)
        .frame(minHeight: 44)
        .glassEffect(.regular, in: .capsule)
    }

    private var filters: some View {
        ScrollView(.horizontal) {
            HStack(spacing: 8) {
                Menu {
                    Button { accountId = nil } label: { Label("All accounts", systemImage: "building.columns") }
                    ForEach(accounts.filter { a in transactions.contains { $0.accountId == a.id } }) { a in
                        Button { accountId = a.id } label: {
                            Label(a.name, systemImage: CategoryStyle.of(account: AccountKind(rawValue: a.kindRaw) ?? .checking).symbol)
                        }
                    }
                } label: {
                    filterLabel(accountId.map(name) ?? "All accounts", symbol: "building.columns.fill", on: accountId != nil)
                }
                Menu {
                    Button { range = nil } label: { Label("Any time", systemImage: "calendar") }
                    ForEach(ranges) { r in
                        Button { range = r } label: { Text(r.label) }
                    }
                } label: {
                    filterLabel(range?.label ?? "Any time", symbol: "calendar", on: range != nil)
                }
                Menu {
                    Button { category = nil } label: { Label("All categories", systemImage: "square.grid.2x2") }
                    ForEach(allCategories, id: \.self) { c in
                        Button { category = c } label: { Label(c, systemImage: (CategoryStyle.of(c) ?? CategoryStyle.other).symbol) }
                    }
                } label: {
                    filterLabel(category ?? "All categories", symbol: (category.flatMap(CategoryStyle.of) ?? CategoryStyle.other).symbol, on: category != nil)
                }
                Menu {
                    Button { weekday = nil } label: { Label("Any day", systemImage: "calendar") }
                    ForEach([1, 2, 3, 4, 5, 6, 0], id: \.self) { d in
                        Button { weekday = d } label: { Text(Self.weekdayNames[d]) }
                    }
                } label: {
                    filterLabel(weekday.map { Self.weekdayNames[$0] } ?? "Any day", symbol: "calendar.day.timeline.left", on: weekday != nil)
                }
            }
            .padding(.vertical, 2)
        }
        .scrollIndicators(.hidden)
    }

    private func filterLabel(_ text: String, symbol: String, on: Bool) -> some View {
        HStack(spacing: 6) {
            Image(systemName: symbol).font(.caption.weight(.semibold))
            Text(text).lineLimit(1)
            Image(systemName: "chevron.down").font(.caption2.weight(.bold)).opacity(0.6)
        }
        .font(.subheadline.weight(.semibold))
        .padding(.horizontal, 14)
        .padding(.vertical, 9)
        .foregroundStyle(on ? Theme.onBrand : Theme.display)
        .background(on ? AnyShapeStyle(Theme.brand.gradient) : AnyShapeStyle(Theme.surface), in: .capsule)
        .overlay(Capsule().strokeBorder(on ? Color.clear : Theme.hairline, lineWidth: 1))
    }

    private var categoryChips: some View {
        ScrollView(.horizontal) {
            HStack(spacing: 8) {
                chip(label: "All", style: nil, cents: nil, isOn: category == nil) { category = nil }
                ForEach(chips, id: \.0) { c, cents in
                    chip(label: c, style: CategoryStyle.of(c) ?? CategoryStyle.other, cents: cents, isOn: category == c) {
                        category = category == c ? nil : c
                    }
                }
                if let category, !chips.contains(where: { $0.0 == category }) {
                    chip(label: category, style: CategoryStyle.of(category) ?? CategoryStyle.other, cents: nil, isOn: true) { self.category = nil }
                }
            }
            .padding(.vertical, 2)
        }
        .scrollIndicators(.hidden)
    }

    private func chip(label: String, style: GlyphStyle?, cents: Cents?, isOn: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 6) {
                if let style {
                    Image(systemName: style.symbol)
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(isOn ? Theme.onBrand : style.tint)
                }
                Text(label)
                if let cents {
                    Text(Format.dollars(cents)).monospacedDigit().fontWeight(.bold)
                }
            }
            .font(.subheadline.weight(.medium))
            .padding(.horizontal, 13)
            .padding(.vertical, 8)
            .foregroundStyle(isOn ? Theme.onBrand : Theme.display)
            .background(isOn ? AnyShapeStyle(Theme.brand.gradient) : AnyShapeStyle(Theme.surface), in: .capsule)
            .overlay(Capsule().strokeBorder(isOn ? Color.clear : Theme.hairline, lineWidth: 1))
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(isOn ? .isSelected : [])
    }

    private var summary: some View {
        let list = shown
        let out = list.filter(isOut).reduce(0) { $0 + $1.amountCents }
        let inn = list.filter { !isOut($0) }.reduce(0) { $0 + $1.amountCents }
        let label = [category, accountId.map(name), range?.label, weekday.map { Self.weekdayNames[$0] }, query.isEmpty ? nil : "“\(query.trimmingCharacters(in: .whitespaces))”"]
            .compactMap { $0 }.joined(separator: " · ")
        return HStack(spacing: 10) {
            VStack(alignment: .leading, spacing: 2) {
                Text(label).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.display).lineLimit(1)
                Text("\(list.count) \(list.count == 1 ? "transaction" : "transactions")").font(.caption).foregroundStyle(.secondary)
            }
            Spacer(minLength: 8)
            VStack(alignment: .trailing, spacing: 2) {
                if out > 0 { Text("\u{2212}" + Format.exact(out)) }
                if inn > 0 { Text("+" + Format.exact(inn)).foregroundStyle(Theme.inflow) }
                if out == 0 && inn == 0 { Text(Format.exact(0)) }
            }
            .font(.system(.headline, design: .serif).weight(.bold))
            .monospacedDigit()
            Button("Clear") {
                withAnimation(.smooth) { query = ""; range = nil; accountId = nil; weekday = nil }
            }
            .font(.caption.weight(.semibold))
            .foregroundStyle(Theme.brand)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        .background(Theme.surface, in: .rect(cornerRadius: 18, style: .continuous))
    }

    private func daySection(_ day: Day, _ list: [TransactionRecord]) -> some View {
        let dayOut = list.filter(isOut).reduce(0) { $0 + $1.amountCents }
        return VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text(day == today ? "Today" : day == today.adding(days: -1) ? "Yesterday" : day.date().formatted(.dateTime.weekday(.wide).month(.wide).day()))
                Spacer()
                if dayOut > 0 { Text("\u{2212}" + Format.exact(dayOut)).monospacedDigit() }
            }
            .font(.footnote.weight(.semibold))
            .foregroundStyle(.secondary)
            .padding(.horizontal, 6)
            SurfaceCard {
                ForEach(Array(list.enumerated()), id: \.element.id) { i, t in
                    Button { onOpen(t) } label: { row(t) }
                        .buttonStyle(.plain)
                    if i < list.count - 1 { RowDivider() }
                }
            }
        }
    }

    private func row(_ t: TransactionRecord) -> some View {
        let out = isOut(t)
        let style = CategoryStyle.of(t.category) ?? (out ? CategoryStyle.other : CategoryStyle.income)
        let detail = [t.category != t.title ? (t.category ?? "Uncategorized") : nil, name(t.accountId),
                      t.statusRaw == TxnStatus.planned.rawValue ? "planned" : nil].compactMap { $0 }.joined(separator: " · ")
        return HStack(spacing: 12) {
            Glyph(style: style)
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 5) {
                    Text(t.title).font(.body.weight(.semibold)).foregroundStyle(.primary).lineLimit(1)
                    if t.note?.isEmpty == false {
                        Image(systemName: "pencil").font(.caption2.weight(.bold)).foregroundStyle(.tertiary)
                            .accessibilityLabel("Has a note")
                    }
                }
                Text(detail).font(.footnote).foregroundStyle(.secondary).lineLimit(1)
            }
            Spacer(minLength: 8)
            Text((out ? "\u{2212}" : "+") + Format.exact(t.amountCents))
                .font(.body.weight(.semibold))
                .monospacedDigit()
                .foregroundStyle(out ? Color.primary : Theme.inflow)
                .opacity(t.excluded == true ? 0.5 : 1)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 12)
        .contentShape(.rect)
        .accessibilityElement(children: .combine)
        .accessibilityHint("Edit")
    }
}

// MARK: - Transfers & card payments

/// Money moved between your own accounts (spend.tsx "Transfers & card payments"): newest first, five
/// at a time, tap one to change it; paying off a card is a transfer to the card.
struct TransfersSection: View {
    let transfers: [TransferRecord]
    let accounts: [AccountRecord]

    @State private var editing: TransferRecord?
    @State private var adding = false
    @State private var showAll = false

    private var sorted: [TransferRecord] { transfers.sorted { $0.dateISO > $1.dateISO } }

    var body: some View {
        let list = sorted
        let shown = showAll ? Array(list.prefix(100)) : Array(list.prefix(5))
        VStack(alignment: .leading, spacing: 10) {
            SectionTitle(text: "Transfers & card payments")
            SurfaceCard {
                if list.isEmpty {
                    Text("None yet. Moving money to savings or paying off a card goes here.")
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(16)
                    RowDivider()
                }
                ForEach(shown) { t in
                    Button { editing = t } label: { row(t) }
                        .buttonStyle(.plain)
                    RowDivider()
                }
                if list.count > 5 {
                    Button {
                        withAnimation(.smooth) { showAll.toggle() }
                    } label: {
                        HStack {
                            Text(showAll ? "Show fewer" : "Show \(list.count - 5) more")
                            Spacer()
                            Image(systemName: "chevron.down").rotationEffect(.degrees(showAll ? 180 : 0))
                        }
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(Theme.brand)
                        .padding(.horizontal, 16)
                        .padding(.vertical, 12)
                        .contentShape(.rect)
                    }
                    .buttonStyle(.plain)
                    RowDivider()
                }
                Button { adding = true } label: {
                    HStack(spacing: 12) {
                        Image(systemName: "plus")
                            .font(.subheadline.weight(.bold))
                            .foregroundStyle(Theme.brand)
                            .frame(width: 34, height: 34)
                            .background(Theme.brand.opacity(0.15), in: .rect(cornerRadius: 10, style: .continuous))
                        Text("Add a transfer")
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(Theme.brand)
                        Spacer()
                    }
                    .padding(.horizontal, 16)
                    .padding(.vertical, 11)
                    .contentShape(.rect)
                }
                .buttonStyle(.plain)
                .disabled(accounts.filter { !$0.archived }.count < 2)
            }
        }
        .sheet(item: $editing) { TransferEditor(transfer: $0) }
        .sheet(isPresented: $adding) { TransferEditor(transfer: nil) }
    }

    private func name(_ id: String) -> String { accounts.first { $0.id == id }?.name ?? "—" }

    private func row(_ t: TransferRecord) -> some View {
        let toCard = accounts.first { $0.id == t.toAccountId }.map { AccountKind(rawValue: $0.kindRaw)?.isLiability == true } ?? false
        return HStack(spacing: 12) {
            Glyph(style: toCard ? CategoryStyle.card : CategoryStyle.transfer, size: 34)
            VStack(alignment: .leading, spacing: 2) {
                Text(toCard ? "Paid \(name(t.toAccountId))" : "To \(name(t.toAccountId))")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(.primary)
                    .lineLimit(1)
                HStack(spacing: 6) {
                    Text("From \(name(t.fromAccountId)) · \(Day(iso: t.dateISO).map(Format.shortDate) ?? t.dateISO)")
                        .lineLimit(1)
                    if t.statusRaw == "planned" { Text("Planned").foregroundStyle(Theme.brand) }
                    if let note = t.note, !note.isEmpty { Text("· \(note)").lineLimit(1) }
                }
                .font(.caption)
                .foregroundStyle(.secondary)
            }
            Spacer(minLength: 8)
            Text(Format.dollars(t.amountCents))
                .font(.subheadline.weight(.semibold))
                .monospacedDigit()
                .foregroundStyle(.primary)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 10)
        .contentShape(.rect)
    }
}

/// Add or change a transfer (entity-forms.tsx TransferForm): the amount, then the route as two account
/// cards (money leaves cash; choose a card under To to record paying it off), when, planned or done,
/// and whether the balances you entered already include it.
struct TransferEditor: View {
    @Environment(\.modelContext) private var context
    @Environment(\.dismiss) private var dismiss
    @Query(filter: #Predicate<AccountRecord> { !$0.archived }, sort: \AccountRecord.sortOrder)
    private var accounts: [AccountRecord]

    let transfer: TransferRecord?

    @State private var amount: Decimal
    @State private var fromId: String
    @State private var toId: String
    @State private var date: Date
    @State private var note: String
    @State private var done: Bool
    @State private var cleared: Bool
    @State private var confirmingDelete = false
    @State private var swaps = 0

    init(transfer: TransferRecord?) {
        self.transfer = transfer
        _amount = State(initialValue: Decimal(cents: transfer?.amountCents ?? 0))
        _fromId = State(initialValue: transfer?.fromAccountId ?? "")
        _toId = State(initialValue: transfer?.toAccountId ?? "")
        _date = State(initialValue: (transfer.flatMap { Day(iso: $0.dateISO) } ?? Day.today()).date())
        _note = State(initialValue: transfer?.note ?? "")
        _done = State(initialValue: transfer?.statusRaw == "posted")
        _cleared = State(initialValue: transfer?.cleared ?? false)
    }

    private func kind(_ a: AccountRecord) -> AccountKind { AccountKind(rawValue: a.kindRaw) ?? .checking }

    /// Money leaves cash, never a card or a loan.
    private var fromOptions: [AccountRecord] { accounts.filter { !kind($0).isLiability } }
    private var from: String { fromOptions.contains { $0.id == fromId } ? fromId : (fromOptions.first?.id ?? "") }
    private var to: String { accounts.contains { $0.id == toId } && toId != from ? toId : (accounts.first { $0.id != from }?.id ?? "") }
    private var toAccount: AccountRecord? { accounts.first { $0.id == to } }
    private var toCard: Bool { toAccount.map { kind($0).isLiability } ?? false }
    private var canSave: Bool { amount > 0 && !from.isEmpty && !to.isEmpty && from != to }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 22) {
                    AmountField(caption: toCard ? "Paying off" : "Moving", amount: $amount, autofocus: transfer == nil)
                        .padding(.top, 8)
                    route
                    when
                    balancesCard
                    noteField
                    if transfer != nil {
                        Button(role: .destructive) { confirmingDelete = true } label: {
                            Label("Delete transfer", systemImage: "trash")
                                .font(.subheadline.weight(.semibold))
                                .foregroundStyle(Theme.danger)
                        }
                        .buttonStyle(.plain)
                        .padding(.top, 4)
                    }
                }
                .padding(.horizontal, 20)
                .padding(.bottom, 24)
            }
            .scrollDismissesKeyboard(.interactively)
            .background(Theme.background.ignoresSafeArea())
            .safeAreaInset(edge: .bottom) {
                Button(action: save) {
                    Text(saveLabel)
                        .font(.headline)
                        .frame(maxWidth: .infinity, minHeight: 30)
                }
                .buttonStyle(.brand)
                .disabled(!canSave)
                .padding(.horizontal, 20)
                .padding(.vertical, 10)
                .background(.bar)
            }
            .navigationTitle(transfer == nil ? "Move money" : "Transfer")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel", systemImage: "xmark") { dismiss() }
                }
            }
            .confirmationDialog("Delete this transfer?", isPresented: $confirmingDelete, titleVisibility: .visible) {
                Button("Delete", role: .destructive) { delete() }
            }
            .sensoryFeedback(.impact(weight: .light), trigger: swaps)
        }
        .tint(Theme.brand)
        .presentationDragIndicator(.visible)
    }

    private var saveLabel: String {
        if transfer != nil { return "Save changes" }
        let loan = toAccount.map { kind($0) == .loan } ?? false
        guard amount > 0 else { return toCard ? (loan ? "Pay toward loan" : "Pay off card") : "Move money" }
        return toCard ? "Pay \(Format.dollars(amount.cents)) to \(toAccount?.name ?? "the card")" : "Move \(Format.dollars(amount.cents))"
    }

    // MARK: Route

    /// From and To as two cards, joined by a swap button.
    private var route: some View {
        VStack(spacing: 0) {
            accountCard("From", id: from, options: fromOptions) { fromId = $0 }
            Divider().overlay(Theme.hairline).padding(.leading, 70)
            accountCard("To", id: to, options: accounts.filter { $0.id != from }) { toId = $0 }
        }
        .background(Theme.surface, in: .rect(cornerRadius: 22, style: .continuous))
        .overlay(alignment: .trailing) {
            Button(action: swap) {
                Image(systemName: "arrow.up.arrow.down")
                    .font(.subheadline.weight(.bold))
                    .foregroundStyle(canSwap ? Theme.brand : Color.secondary.opacity(0.4))
                    .frame(width: 38, height: 38)
                    .glassEffect(.regular.interactive(), in: .circle)
                    .rotationEffect(.degrees(Double(swaps) * 180))
            }
            .buttonStyle(.plain)
            .disabled(!canSwap)
            .padding(.trailing, 54)
            .accessibilityLabel("Swap from and to")
        }
    }

    /// Swapping is only possible when the destination is cash too (money never leaves a card here).
    private var canSwap: Bool { !toCard && !to.isEmpty }

    private func swap() {
        let f = from, t = to
        withAnimation(.snappy) {
            fromId = t
            toId = f
            swaps += 1
        }
    }

    private func accountCard(_ title: String, id: String, options: [AccountRecord], set: @escaping (String) -> Void) -> some View {
        let a = accounts.first { $0.id == id }
        return Menu {
            ForEach(options) { o in
                Button { set(o.id) } label: {
                    Label(o.name, systemImage: CategoryStyle.of(account: kind(o)).symbol)
                }
            }
        } label: {
            HStack(spacing: 14) {
                Glyph(style: a.map { CategoryStyle.of(account: kind($0)) } ?? CategoryStyle.transfer, size: 42)
                VStack(alignment: .leading, spacing: 2) {
                    Text(title.uppercased())
                        .font(.caption2.weight(.semibold))
                        .tracking(1.2)
                        .foregroundStyle(.secondary)
                    Text(a?.name ?? "Choose an account")
                        .font(.headline)
                        .foregroundStyle(Theme.display)
                        .lineLimit(1)
                    if let b = a?.balanceCents {
                        Text(kind(a!).isLiability ? "\(Format.dollars(b)) owed" : "\(Format.dollars(b)) now")
                            .font(.caption)
                            .monospacedDigit()
                            .foregroundStyle(.secondary)
                    }
                }
                Spacer(minLength: 60)
                Image(systemName: "chevron.up.chevron.down")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.tertiary)
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 14)
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
    }

    // MARK: When

    private var when: some View {
        let today = Day.today()
        let picked = Day(date)
        return VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 8) {
                chip("Today", on: picked == today) { date = today.date() }
                chip("Tomorrow", on: picked == today.adding(days: 1)) { date = today.adding(days: 1).date() }
                Spacer(minLength: 0)
                DatePicker("Date", selection: $date, displayedComponents: .date)
                    .labelsHidden()
            }
            PillSwitch(options: [PillOption(value: false, label: "Planned"), PillOption(value: true, label: "Already done")], selection: $done.animation(.snappy))
        }
        .padding(16)
        .background(Theme.surface, in: .rect(cornerRadius: 22, style: .continuous))
    }

    private func chip(_ label: String, on: Bool, action: @escaping () -> Void) -> some View {
        Button(action: { withAnimation(.snappy) { action() } }) {
            Text(label)
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(on ? Theme.onBrand : Theme.display)
                .padding(.horizontal, 14)
                .padding(.vertical, 8)
                .background(on ? AnyShapeStyle(Theme.brand.gradient) : AnyShapeStyle(Theme.background), in: .capsule)
        }
        .buttonStyle(.plain)
    }

    // MARK: Balances and note

    private var balancesCard: some View {
        Toggle(isOn: $cleared) {
            VStack(alignment: .leading, spacing: 2) {
                Text("Already in my balances")
                    .font(.subheadline.weight(.semibold))
                Text("Turn on if the balances you entered already show this move, so it isn't counted twice.")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
        }
        .padding(16)
        .background(Theme.surface, in: .rect(cornerRadius: 22, style: .continuous))
    }

    private var noteField: some View {
        HStack(spacing: 10) {
            Image(systemName: "text.bubble").foregroundStyle(.secondary)
            TextField("Add a note", text: $note, prompt: Text("Add a note, like Rent buffer").foregroundStyle(.tertiary))
                .onChange(of: note) { _, v in if v.count > 120 { note = String(v.prefix(120)) } }
        }
        .padding(16)
        .background(Theme.surface, in: .rect(cornerRadius: 22, style: .continuous))
    }

    // MARK: Saving

    private func save() {
        let record: TransferRecord
        if let transfer {
            record = transfer
        } else {
            record = TransferRecord(dateISO: "", fromAccountId: "", toAccountId: "", amountCents: 0)
            context.insert(record)
        }
        record.amountCents = amount.cents
        record.fromAccountId = from
        record.toAccountId = to
        record.dateISO = Day(date).iso
        let trimmed = note.trimmingCharacters(in: .whitespaces)
        record.note = trimmed.isEmpty ? nil : trimmed
        record.statusRaw = done ? "posted" : "planned"
        record.cleared = cleared
        try? context.save()
        dismiss()
    }

    private func delete() {
        if let transfer { context.delete(transfer) }
        try? context.save()
        dismiss()
    }
}
