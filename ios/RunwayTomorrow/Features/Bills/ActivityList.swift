import Charts
import SwiftData
import SwiftUI
import RunwayKit

/// Every transaction, newest first, grouped by day; category chips (with this month's totals) filter the list.
/// Mirrors the website's Activity (src/components/transaction-list.tsx).
struct ActivityList: View {
    let transactions: [TransactionRecord]
    let accounts: [AccountRecord]
    let today: Day
    /// Select several: owned by Money, which pins the bar above the tab bar.
    @Binding var picking: Bool
    @Binding var chosen: Set<String>
    @Binding var bulkNote: String?
    let onOpen: (TransactionRecord) -> Void

    @State private var query = ""
    @State private var category: String?
    @State private var accountId: String?
    @State private var range: TimeRange?
    /// Day of the week, 0 = Sunday.
    @State private var weekday: Int?
    @State private var days = 10
    @State private var showFilters = false
    /// Changing a row's category also moves others with the same name (and new ones).
    // Off until you choose it: a category change is for this one charge unless you say all of them (as on the website).
    @State private var alwaysForName = false
    @AppStorage("rt.tab") private var openTab = "today"
    @Environment(\.modelContext) private var context
    @Query private var ruleRows: [RuleRecord]
    @Query(sort: \CategoryBudgetRecord.name) private var budgetRows: [CategoryBudgetRecord]
    private let aliases = CloudSync.aliases()
    /// Worked out once when your transactions change, not on every redraw: the top card, which rows
    /// share a merchant (for "Always for"), and the categories you use.
    @State private var hero: ActivityMonth?
    @State private var groupOf: [String: String] = [:]
    @State private var members: [String: [String]] = [:]
    @State private var yours: Set<String> = []

    nonisolated private struct Row: Sendable { let id: String; let dir: String; let title: String; let category: String? }

    private var signature: Int {
        var h = Hasher()
        h.combine(today.iso)
        for t in transactions {
            h.combine(t.id); h.combine(t.title); h.combine(t.category); h.combine(t.amountCents)
            h.combine(t.excluded); h.combine(t.statusRaw); h.combine(t.dateISO)
        }
        for r in ruleRows { h.combine(r.id); h.combine(r.name); h.combine(r.amountCents); h.combine(r.category); h.combine(r.active) }
        for b in budgetRows { h.combine(b.name); h.combine(b.monthlyCents) }
        return h.finalize()
    }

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
    private var chips: [(String, Cents)] { chipGroups.everyday }

    /// Everyday spending (what the card above counts) in its own chips; bills and repeating charges after, apart. As on the website.
    private var chipGroups: (everyday: [(String, Cents)], fixed: [(String, Cents)]) {
        let from = range?.from ?? monthStart
        let everyday = ActivityMonth.everyday(rules: ruleRows.compactMap(EngineMapping.rule))
        var totals: [String: Cents] = [:]
        var order: [String] = []
        var fixedTotals: [String: Cents] = [:]
        var fixedOrder: [String] = []
        for t in transactions {
            guard let d = date(t), isOut(t), t.statusRaw == TxnStatus.posted.rawValue, d >= from, d <= today,
                  range?.to.map({ d <= $0 }) ?? true, accountId.map({ t.accountId == $0 }) ?? true,
                  weekday.map({ d.weekday == $0 }) ?? true,
                  !(t.category.map { Self.notSpending.contains($0) } ?? false), t.excluded != true else { continue }
            let c = t.category ?? "Other"
            let fixed = !(EngineMapping.transaction(t).map(everyday) ?? false)
            if fixed {
                if fixedTotals[c] == nil { fixedOrder.append(c) }
                fixedTotals[c, default: 0] += t.amountCents
            } else {
                if totals[c] == nil { order.append(c) }
                totals[c, default: 0] += t.amountCents
            }
        }
        // Biggest first; ties keep their order (as the web's stable sort).
        func sorted(_ order: [String], _ totals: [String: Cents]) -> [(String, Cents)] {
            order.enumerated()
                .sorted { totals[$0.element]! != totals[$1.element]! ? totals[$0.element]! > totals[$1.element]! : $0.offset < $1.offset }
                .map { ($0.element, totals[$0.element]!) }
        }
        return (sorted(order, totals), sorted(fixedOrder.filter { totals[$0] == nil }, fixedTotals))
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

    private var moreFilters: Bool { range != nil || accountId != nil || weekday != nil }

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
        VStack(alignment: .leading, spacing: 14) {
            if let hero, !transactions.isEmpty {
                ActivityHeroView(m: hero, today: today)
            }
            HStack(spacing: 10) {
                searchField
                Button {
                    withAnimation(.snappy) { showFilters.toggle() }
                } label: {
                    Image(systemName: "slider.horizontal.3")
                        .font(.body.weight(.semibold))
                        .frame(width: 44, height: 44)
                        .foregroundStyle(moreFilters ? Theme.onBrand : Theme.display)
                        .background(moreFilters ? AnyShapeStyle(Theme.brandFill) : AnyShapeStyle(Theme.surface), in: .circle)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Filters")
                if !transactions.isEmpty {
                    Button(picking ? "Done" : "Select") {
                        withAnimation(.snappy) {
                            picking.toggle()
                            chosen = []
                            if picking { bulkNote = nil }
                        }
                    }
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(Theme.brand)
                }
            }
            if let bulkNote {
                Label(bulkNote, systemImage: "checkmark.circle.fill")
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(Theme.brand)
                    .transition(.opacity)
            }
            if showFilters || moreFilters { filters.transition(.opacity) }
            if category != nil || !(chipGroups.everyday.isEmpty && chipGroups.fixed.isEmpty) { categoryChips }
            if filtered { summary }
            let g = groups
            if g.isEmpty {
                if transactions.isEmpty {
                    EmptyCard(symbol: "list.bullet.rectangle", title: "No spending here yet",
                              detail: "Connect a bank and your transactions come in on their own, or log one yourself with +.",
                              action: "Connect a bank") { openTab = "accounts" }
                } else {
                    Text("Nothing matches.")
                        .font(.callout)
                        .foregroundStyle(.secondary)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 24)
                }
            }
            ForEach(g.prefix(days), id: \.0) { day, list in
                daySection(day, list)
            }
            if g.count > days {
                Button {
                    withAnimation(.smooth) { days += 14 }
                } label: {
                    Text("Show \(g.count - days) earlier day\(g.count - days == 1 ? "" : "s")")
                        .font(.subheadline.weight(.semibold))
                        .frame(maxWidth: .infinity, minHeight: 44)
                }
                .buttonStyle(.glass)
            }
        }
        .animation(.smooth(duration: 0.25), value: category)
        .sensoryFeedback(.selection, trigger: category)
        .sensoryFeedback(.selection, trigger: chosen)
        .task(id: signature) {
            let txns = transactions.compactMap(EngineMapping.transaction)
            let rules = ruleRows.compactMap(EngineMapping.rule)
            let rows = transactions.map { Row(id: $0.id, dir: $0.directionRaw, title: $0.title, category: $0.category) }
            let today = today
            let aliases = aliases
            // One-offs aside, by the same amounts as Today and Budget (the budget works them out from your purchases).
            let input = EngineMapping.input(today: today, accounts: accounts, rules: ruleRows, transactions: transactions, statements: [],
                                            goals: [], overrides: [], transfers: [], settings: nil)
            let own = Dictionary(budgetRows.map { ($0.name, $0.monthlyCents) }, uniquingKeysWith: { _, last in last })
            let prefs = CloudSync.budgetPrefs()
            let built = await Task.detached(priority: .userInitiated) {
                var groupOf: [String: String] = [:]
                var members: [String: [String]] = [:]
                var merchants: [String: String] = [:]
                for r in rows {
                    let m = merchants[r.title] ?? Series.merchant(r.title, aliases: aliases)
                    merchants[r.title] = m
                    let key = "\(r.dir)|\(m)"
                    groupOf[r.id] = key
                    members[key, default: []].append(r.id)
                }
                return (ActivityMonth.of(txns, today: today, rules: rules, oneOff: Budget.oneOffs(input, own: own, prefs: prefs)), groupOf, members, Set(rows.compactMap(\.category)))
            }.value
            hero = built.0
            groupOf = built.1
            members = built.2
            yours = built.3
        }

    }

    private var searchField: some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass").foregroundStyle(.secondary)
            TextField("Search", text: $query)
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
        .background(on ? AnyShapeStyle(Theme.brandFill) : AnyShapeStyle(Theme.surface), in: .capsule)
        .overlay(Capsule().strokeBorder(on ? Color.clear : Theme.hairline, lineWidth: 1))
    }

    private var categoryChips: some View {
        ScrollView(.horizontal) {
            HStack(spacing: 8) {
                chip(label: "All", style: nil, cents: nil, isOn: category == nil) { category = nil }
                let groups = chipGroups
                ForEach(groups.everyday, id: \.0) { c, cents in
                    chip(label: c, style: CategoryStyle.of(c) ?? CategoryStyle.other, cents: cents, isOn: category == c) {
                        category = category == c ? nil : c
                    }
                }
                if !groups.fixed.isEmpty { Divider().frame(height: 22) }
                ForEach(groups.fixed, id: \.0) { c, cents in
                    chip(label: c, style: CategoryStyle.of(c) ?? CategoryStyle.other, cents: cents, isOn: category == c, bill: true) {
                        category = category == c ? nil : c
                    }
                }
                if let category, !groups.everyday.contains(where: { $0.0 == category }), !groups.fixed.contains(where: { $0.0 == category }) {
                    chip(label: category, style: CategoryStyle.of(category) ?? CategoryStyle.other, cents: nil, isOn: true) { self.category = nil }
                }
            }
            .padding(.vertical, 2)
        }
        .scrollIndicators(.hidden)
    }

    private func chip(label: String, style: GlyphStyle?, cents: Cents?, isOn: Bool, bill: Bool = false, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 6) {
                if let style {
                    Image(systemName: style.symbol)
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(isOn ? Theme.onBrand : style.tint)
                }
                Text(label)
                if let cents {
                    if bill {
                        Text("bill \(Format.dollars(cents))").monospacedDigit().foregroundStyle(isOn ? Theme.onBrand : Color.secondary)
                    } else {
                        Text(Format.dollars(cents)).monospacedDigit().fontWeight(.bold)
                    }
                }
            }
            .font(.subheadline.weight(.medium))
            .padding(.horizontal, 13)
            .padding(.vertical, 8)
            .foregroundStyle(isOn ? Theme.onBrand : Theme.display)
            .background(isOn ? AnyShapeStyle(Theme.brandFill) : AnyShapeStyle(Theme.surface), in: .capsule)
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
            .font(.system(.headline).weight(.heavy))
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
        return VStack(alignment: .leading, spacing: 6) {
            HStack {
                Text(day == today ? "Today" : day == today.adding(days: -1) ? "Yesterday" : day.date().formatted(.dateTime.weekday(.abbreviated).month(.abbreviated).day()))
                Spacer()
                // A day's total only says something when there's more than one charge to add up.
                if dayOut > 0, list.filter(isOut).count > 1 { Text("\u{2212}" + Format.exact(dayOut)).monospacedDigit() }
            }
            .font(.caption.weight(.bold))
            .kerning(0.5)
            .foregroundStyle(.secondary)
            .padding(.horizontal, 6)
            // Each day in its own white card, like every other list.
            VStack(spacing: 0) {
                ForEach(list) { t in
                    row(t)
                    if t.id != list.last?.id { Divider().overlay(Theme.hairline) }
                }
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 2)
            .background(Theme.surface, in: .rect(cornerRadius: 24, style: .continuous))
        }
    }

    private func toggle(_ id: String) {
        withAnimation(.snappy(duration: 0.2)) {
            if chosen.contains(id) { chosen.remove(id) } else { chosen.insert(id) }
        }
    }

    private func row(_ t: TransactionRecord) -> some View {
        let out = isOut(t)
        let style = CategoryStyle.of(t.category) ?? (out ? CategoryStyle.other : CategoryStyle.income)
        return HStack(spacing: 12) {
            if picking {
                Image(systemName: chosen.contains(t.id) ? "checkmark.circle.fill" : "circle")
                    .font(.title3)
                    .foregroundStyle(chosen.contains(t.id) ? Theme.brand : Color.secondary.opacity(0.5))
                    .contentTransition(.symbolEffect(.replace))
                    .transition(.move(edge: .leading).combined(with: .opacity))
                Glyph(style: style, size: 30)
            } else {
                categoryMenu(t, style: style)
            }
            Button {
                if picking { toggle(t.id) } else { onOpen(t) }
            } label: {
                HStack(spacing: 6) {
                    VStack(alignment: .leading, spacing: 1) {
                        HStack(spacing: 6) {
                            Text(t.title).font(.body.weight(.semibold)).foregroundStyle(.primary).lineLimit(1)
                            if t.note?.isEmpty == false {
                                Image(systemName: "pencil").font(.caption2.weight(.bold)).foregroundStyle(.tertiary)
                                    .accessibilityLabel("Has a note")
                            }
                            if t.statusRaw == TxnStatus.planned.rawValue {
                                Text("planned").font(.caption).foregroundStyle(.secondary)
                            }
                        }
                        // The category in words, so the icon never has to be guessed.
                        Text(t.category ?? (out ? "Uncategorized" : "Income"))
                            .font(.caption)
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                    }
                    Spacer(minLength: 8)
                    Text((out ? "\u{2212}" : "+") + Format.exact(t.amountCents))
                        .font(.body.weight(.bold))
                        .monospacedDigit()
                        .foregroundStyle(out ? Color.primary : Theme.inflow)
                        .opacity(t.excluded == true ? 0.5 : 1)
                }
                .padding(.vertical, 9)
                .contentShape(.rect)
            }
            .buttonStyle(.plain)
            .accessibilityElement(children: .combine)
            .accessibilityLabel("\(t.title), \(t.category ?? "Uncategorized"), \(name(t.accountId))")
            .accessibilityHint(picking ? "Select" : "Open")
        }
    }

    /// The category list with the current one moved to the top (as on the website).
    static func currentFirst(_ list: [String], _ current: String?) -> [String] {
        guard let current, let i = list.firstIndex(of: current) else { return list }
        var l = list
        l.remove(at: i)
        return [current] + l
    }

    /// Tap the icon: a menu of categories; "Always for" also moves others with the same name.
    private func categoryMenu(_ t: TransactionRecord, style: GlyphStyle) -> some View {
        let ids = groupOf[t.id].flatMap { members[$0] } ?? [t.id]
        return Menu {
            Section("Category") {
                // The one it's in now comes first, so you see it straight away.
                ForEach(Self.currentFirst(TxnCategories.list(moneyIn: !isOut(t), yours: yours), t.category), id: \.self) { c in
                    Button {
                        guard c != t.category else { return }
                        if ids.count > 1 && alwaysForName {
                            let set = Set(ids)
                            for x in transactions where set.contains(x.id) { x.category = c }
                        } else {
                            t.category = c
                        }
                        try? context.save()
                        alwaysForName = false
                    } label: {
                        if c == t.category { Label(c, systemImage: "checkmark") } else { Label(c, systemImage: (CategoryStyle.of(c) ?? CategoryStyle.other).symbol) }
                    }
                }
            }
            if ids.count > 1 {
                Section {
                    Toggle("Always for \(t.title) (\(ids.count))", isOn: $alwaysForName)
                }
            }
        } label: {
            Glyph(style: style, size: 30)
        }
        .menuOrder(.fixed)
        .accessibilityLabel("Category: \(t.category ?? "none"). Change")
        .sensoryFeedback(.selection, trigger: t.category)
    }
}

/// Activity's top card (src/components/activity-hero.tsx): spent so far, a bar per day, and a dashed usual day.
private struct ActivityHeroView: View {
    let m: ActivityMonth
    let today: Day

    // A light card in light mode, deep green in dark (only Today keeps the dark hero), as on the website.
    private static let hero = AutoColor.ink
    private static let cream = AutoColor.cream
    private static let soft = AutoColor.soft
    private static let mid = AutoColor.cream
    private static let mint = AutoColor.yours
    private static let grid = Theme.hairline
    private static let over = Theme.danger

    private struct Point: Identifiable { let day: Int; let cents: Cents; var id: Int { day } }

    /// The website's ActivityHero: this month adding up (solid) against a usual month (dashed, to month end).
    var body: some View {
        let month = today.date().formatted(.dateTime.month(.wide))
        let monthDays = Day.daysInMonth(year: today.year, month: today.month)
        let n = m.days.count
        let points = m.days.enumerated().reduce(into: [Point(day: 0, cents: 0)]) { out, e in out.append(Point(day: e.offset + 1, cents: (out.last?.cents ?? 0) + e.element)) }
        let running = points.last?.cents ?? 0
        let usualMonth = m.usualMonthCents
        let big = m.days.indices.max { m.days[$0] < m.days[$1] } ?? 0
        let bigC = m.days.isEmpty ? 0 : m.days[big]
        let showBig = bigC > 0 && bigC > m.usualDayCents * 3
        let ahead = m.usualMonthCents > 0 && m.vsUsualCents < 0
        // The line takes today's colour: coral when more than $25 over a normal month by now, green otherwise.
        let tone = m.usualMonthCents > 0 && m.vsUsualCents <= -2500 ? Self.over : Self.mint
        VStack(alignment: .leading, spacing: 4) {
            HStack(alignment: .firstTextBaseline) {
                Text("Everyday spending in \(month)").font(.footnote).foregroundStyle(Self.soft)
                Spacer()
                if m.usualMonthCents > 0 {
                    Button { explain = true } label: {
                        Image(systemName: "info.circle").font(.body).foregroundStyle(Self.mid)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("What does this mean?")
                }
            }
            Text(Format.dollars(m.spentCents)).scaledFont(34, design: .serif).foregroundStyle(Self.cream)
            if m.usualMonthCents > 0 {
                Group {
                    if abs(m.vsUsualCents) < 2500 {
                        Text("Right where you normally are by now.")
                    } else {
                        Text("\(Text("\(Format.dollars(abs(m.vsUsualCents))) \(ahead ? "more" : "less")").bold().foregroundStyle(ahead ? Self.over : Self.mint)) than you normally spend by now.")
                    }
                }
                .font(.footnote)
                .foregroundStyle(Self.mid)
                .padding(.top, 2)
                if m.oneOffCents >= 100 {
                    Text("\(Format.dollars(m.oneOffCents)) one-off aside.")
                        .font(.footnote)
                        .foregroundStyle(Self.mid)
                }
            }
            Chart {
                if m.usualMonthCents > 0 {
                    LineMark(x: .value("Day", 0), y: .value("Usual", 0), series: .value("Line", "usual"))
                        .foregroundStyle(Self.soft)
                        .lineStyle(StrokeStyle(lineWidth: 1.5, dash: [5, 4]))
                    LineMark(x: .value("Day", monthDays), y: .value("Usual", Double(usualMonth) / 100), series: .value("Line", "usual"))
                        .foregroundStyle(Self.soft)
                        .lineStyle(StrokeStyle(lineWidth: 1.5, dash: [5, 4]))
                        .annotation(position: .top, alignment: .trailing) {
                            Text("normal month \(Format.dollars(usualMonth))").scaledFont(11).foregroundStyle(Self.soft)
                        }
                }
                ForEach(points) { p in
                    AreaMark(x: .value("Day", p.day), y: .value("Spent", Double(p.cents) / 100))
                        .foregroundStyle(tone.opacity(0.14))
                    LineMark(x: .value("Day", p.day), y: .value("Spent", Double(p.cents) / 100), series: .value("Line", "spent"))
                        .foregroundStyle(tone)
                        .lineStyle(StrokeStyle(lineWidth: 2.5, lineCap: .round, lineJoin: .round))
                }
                RuleMark(x: .value("Today", n)).foregroundStyle(Self.soft.opacity(0.35))
                PointMark(x: .value("Day", n), y: .value("Spent", Double(running) / 100))
                    .foregroundStyle(tone)
                    .symbolSize(60)
                if showBig {
                    PointMark(x: .value("Day", big + 1), y: .value("Spent", Double(points[big + 1].cents) / 100))
                        .opacity(0)
                        .annotation(position: .top, spacing: 4) {
                            Text("\(month.prefix(3)) \(big + 1) · \(Format.dollars(bigC))")
                                .scaledFont(11, weight: .semibold)
                                .foregroundStyle(Self.mid)
                                .padding(.horizontal, 6).padding(.vertical, 2)
                                .background(Color(red: 0.114, green: 0.227, blue: 0.157), in: .rect(cornerRadius: 6))
                        }
                }
            }
            .chartXScale(domain: 0...monthDays)
            .chartYScale(domain: 0...(Double(max(1, usualMonth, running)) / 100 * 1.12))
            .chartXAxis {
                AxisMarks(values: [1, n, monthDays].filter { $0 == 1 || $0 == monthDays || ($0 > 3 && $0 < monthDays - 3) }) { v in
                    AxisValueLabel {
                        if let d = v.as(Int.self) {
                            Text(d == n && d != monthDays && d != 1 ? "today" : "\(d)").scaledFont(11, weight: d == n ? .semibold : .regular)
                                .foregroundStyle(d == n ? Self.mid : Self.soft)
                        }
                    }
                }
            }
            .chartYAxis {
                AxisMarks(values: .automatic(desiredCount: 3)) { _ in AxisGridLine().foregroundStyle(Self.grid) }
            }
            .frame(height: 130)
            .padding(.top, 10)
            .accessibilityElement()
            .accessibilityLabel("Spending adds up to \(Format.dollars(m.spentCents)) by day \(n)" + (m.usualMonthCents > 0 ? ", against about \(Format.dollars(m.usualDayCents * Cents(n))) in a normal month by now." : "."))
            HStack(spacing: 14) {
                HStack(spacing: 5) { Capsule().fill(tone).frame(width: 14, height: 2.5); Text("this month, adding up") }
                    .accessibilityHidden(true)
                if m.usualMonthCents > 0 {
                    Button { explain = true } label: {
                        HStack(spacing: 5) {
                            Rectangle().fill(.clear).frame(width: 14, height: 1.5)
                                .overlay(Line().stroke(Self.soft, style: StrokeStyle(lineWidth: 1.5, dash: [3, 2])))
                            Text("a normal month")
                            Text("What's this?").fontWeight(.semibold).foregroundStyle(Self.mint)
                        }
                        .contentShape(.rect)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("What's a normal month?")
                }
            }
            .font(.caption2)
            .foregroundStyle(Self.soft)
            .padding(.top, 4)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 14)
        .background(Self.hero, in: .rect(cornerRadius: 28, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 28, style: .continuous).strokeBorder(Theme.hairline))
        .sheet(isPresented: $explain) {
            UsualMonthSheet(m: m)
                .presentationDetents([.medium, .large])
                .presentationDragIndicator(.visible)
        }
    }

    @State private var explain = false
}

/// The website's UsualMonth pop-up: what the dashed line is made of, and the trips and big buys left out of it.
private struct UsualMonthSheet: View {
    let m: ActivityMonth
    @State private var all = false

    var body: some View {
        let parts = m.usual.filter { $0.usualCents > 0 }
        let shown = all ? parts : Array(parts.prefix(5))
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    VStack(alignment: .leading, spacing: 10) {
                        Text("About \(Format.dollars(m.usualMonthCents)) of everyday spending").font(.title3.weight(.semibold))
                        Text("It's what you usually spend on day-to-day things like groceries, eating out and shopping: the middle of your last 3 months, not their average.")
                        Text("\(Text("Not included:").bold().foregroundStyle(.primary)) rent, bills and subscriptions (they're about the same every month, so they live in Bills), and trips or big one-time buys (so one pricey month doesn't throw it off).")
                        Text("\(Text("Reading the chart:").bold().foregroundStyle(.primary)) the dashed line is a normal month adding up day by day. If your green line is above it, you're spending faster than usual. Below it, slower.")
                    }
                    .font(.subheadline).foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
                    Text("Where it usually goes · this month so far")
                        .font(.caption.weight(.bold)).foregroundStyle(.secondary)
                        .padding(.top, 4)
                    VStack(spacing: 14) {
                        ForEach(shown, id: \.category) { u in row(u) }
                    }
                    if parts.count > shown.count {
                        Button("Show all \(parts.count)") { withAnimation(.snappy) { all = true } }
                            .font(.subheadline.weight(.semibold)).tint(Theme.brand)
                    }
                    if m.lumpyCents > 0 { lumpy }
                    Text("Something here isn't spending, like a card payment or a move to savings? Set it to Card payment or Transfer and it drops out.")
                        .font(.caption).foregroundStyle(.secondary)
                }
                .padding(20)
            }
            .navigationTitle("What's a normal month?")
            .navigationBarTitleDisplayMode(.inline)
        }
    }

    private func row(_ u: ActivityMonth.UsualPart) -> some View {
        let over = u.nowCents > u.usualCents
        let f = min(1, Double(u.nowCents) / Double(max(1, u.usualCents)))
        return HStack(spacing: 12) {
            Glyph(style: CategoryStyle.of(u.category) ?? CategoryStyle.other, size: 30)
            VStack(alignment: .leading, spacing: 6) {
                HStack(alignment: .firstTextBaseline) {
                    Text(u.category).font(.subheadline.weight(.semibold)).lineLimit(1)
                    Spacer(minLength: 8)
                    Text("\(Text(Format.dollars(u.nowCents)).fontWeight(.semibold).foregroundStyle(over ? Theme.danger : .primary)) of \(Format.dollars(u.usualCents))")
                        .font(.subheadline).foregroundStyle(.secondary).monospacedDigit()
                }
                Capsule().fill(Theme.hairline).frame(height: 6)
                    .overlay(alignment: .leading) {
                        GeometryReader { g in Capsule().fill(over ? Theme.danger : Theme.brand).frame(width: g.size.width * f) }
                    }
            }
        }
        .accessibilityElement(children: .combine)
    }

    private var lumpy: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 10) {
                Glyph(style: CategoryStyle.of("Travel") ?? CategoryStyle.other, size: 30)
                Text("Trips & big buys: about \(Format.dollars(m.lumpyCents)) a month on average").font(.subheadline.weight(.bold))
            }
            Text("Mostly \(Self.list(m.lumpyFrom)). These come and go, so they're left out of a normal month. Planning one? Add it in Plan and we'll make room for it.")
                .font(.subheadline).foregroundStyle(.secondary)
                .fixedSize(horizontal: false, vertical: true)
            ForEach(m.bigOnes, id: \.id) { b in
                HStack(alignment: .firstTextBaseline) {
                    Text(b.description).lineLimit(1)
                    Text("· \(b.date.date().formatted(.dateTime.month(.abbreviated).day()))").foregroundStyle(.secondary)
                    Spacer(minLength: 6)
                    Text(Format.dollars(b.amountCents)).fontWeight(.semibold).monospacedDigit()
                }
                .font(.footnote)
            }
        }
        .padding(16)
        .background(Theme.surface, in: .rect(cornerRadius: 18, style: .continuous))
    }

    private static func list(_ xs: [String]) -> String {
        xs.count <= 1 ? xs.joined() : xs.dropLast().joined(separator: ", ") + " and " + xs.last!
    }
}

/// A straight horizontal line across its frame.
nonisolated private struct Line: Shape {
    func path(in rect: CGRect) -> Path {
        Path { p in
            p.move(to: CGPoint(x: rect.minX, y: rect.midY))
            p.addLine(to: CGPoint(x: rect.maxX, y: rect.midY))
        }
    }
}

// MARK: - Select several

/// The categories offered for a purchase or a deposit: the usual ones, then any of your own.
enum TxnCategories {
    static let spending = ["Groceries", "Dining", "Coffee", "Shopping", "Transport", "Car", "Entertainment", "Gifts", "Personal care",
                           "Health", "Travel", "Home", "Housing", "Utilities", "Subscriptions", "Insurance", "Fitness", "Fees", "Services",
                           "Debt", "Savings", "Card payment", "Transfer"]
    static let income = ["Salary", "Income", "Transfer"]

    static func list(moneyIn: Bool, yours: Set<String>) -> [String] {
        let base = moneyIn ? income : spending
        return base + yours.subtracting(base).sorted()
    }
}

/// The bar while selecting (transaction-list.tsx's floating bar): a slim pill with how many, then
/// Category, Exclude (or Count again, when every one chosen is left out), Delete and Done.
struct BulkTxnBar: View {
    @Environment(\.modelContext) private var context
    @Binding var chosen: Set<String>
    let transactions: [TransactionRecord]
    let done: (String) -> Void

    @State private var choosingCategory = false
    @State private var confirmingDelete = false

    private var picked: [TransactionRecord] { transactions.filter { chosen.contains($0.id) } }
    private var allLeftOut: Bool { !chosen.isEmpty && picked.allSatisfy { $0.excluded == true } }

    var body: some View {
        HStack(spacing: 4) {
            Text(chosen.isEmpty ? "Tap to select" : "\(chosen.count) selected")
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(Theme.display)
                .contentTransition(.numericText())
                .lineLimit(1)
                .padding(.leading, 14)
            Spacer(minLength: 6)
            icon("tag", "Category") { choosingCategory = true }
            icon(allLeftOut ? "eye" : "eye.slash", allLeftOut ? "Count again" : "Exclude") {
                let on = !allLeftOut
                let list = picked
                for t in list { t.excluded = on ? true : nil }
                try? context.save()
                done(on ? "\(list.count) left out of your spending" : "\(list.count) counted again")
            }
            icon("trash", "Delete", tint: Theme.danger) { confirmingDelete = true }
            Button { done("") } label: {
                Text("Done")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(Theme.onBrand)
                    .padding(.horizontal, 14)
                    .frame(height: 36)
                    .background(Theme.brandFill, in: .capsule)
            }
            .buttonStyle(.plain)
        }
        .padding(5)
        .glassEffect(.regular, in: .capsule)
        .animation(.snappy, value: chosen.count)
        .confirmationDialog(chosen.count == 1 ? "Delete this transaction?" : "Delete \(chosen.count) transactions?", isPresented: $confirmingDelete, titleVisibility: .visible) {
            Button("Delete", role: .destructive) {
                let list = picked
                for t in list { context.delete(t) }
                try? context.save()
                done("Deleted \(list.count)")
            }
        }
        .sheet(isPresented: $choosingCategory) {
            TxnCategorySheet(count: chosen.count, moneyIn: !picked.contains { $0.directionRaw == TxnDirection.outflow.rawValue },
                             yours: Set(transactions.compactMap(\.category))) { c in
                let list = picked
                for t in list { t.category = c }
                try? context.save()
                done("\(list.count) moved to \(c)")
            }
        }
    }

    private func icon(_ symbol: String, _ label: String, tint: Color = Theme.display, _ run: @escaping () -> Void) -> some View {
        Button(action: run) {
            Image(systemName: symbol)
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(chosen.isEmpty ? Color.secondary.opacity(0.4) : tint)
                .frame(width: 38, height: 36)
                .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .disabled(chosen.isEmpty)
        .accessibilityLabel(label)
    }
}

/// Pick one category for several transactions: a grid of the usual ones and yours.
private struct TxnCategorySheet: View {
    let count: Int
    let moneyIn: Bool
    let yours: Set<String>
    let pick: (String) -> Void
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("\(count) transaction\(count == 1 ? "" : "s")").font(.title3.weight(.bold)).foregroundStyle(Theme.display)
                    Text("Choose a category").font(.footnote).foregroundStyle(.secondary)
                }
                LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 8), count: 4), spacing: 8) {
                    ForEach(TxnCategories.list(moneyIn: moneyIn, yours: yours), id: \.self) { c in
                        Button {
                            dismiss()
                            pick(c)
                        } label: {
                            VStack(spacing: 6) {
                                Glyph(style: CategoryStyle.of(c) ?? CategoryStyle.other, size: 34)
                                Text(c)
                                    .font(.caption2.weight(.semibold))
                                    .lineLimit(1)
                                    .minimumScaleFactor(0.75)
                                    .foregroundStyle(Theme.display)
                            }
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 10)
                            .background(Theme.surface, in: .rect(cornerRadius: 18, style: .continuous))
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
            .padding(20)
        }
        .presentationDetents([.medium, .large])
        .presentationBackground(Theme.background)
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
                    Text("None added by hand. Repeating moves, like savings transfers and card payments, are under Bills.")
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
        .background(Theme.surface, in: .rect(cornerRadius: 28, style: .continuous))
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
                    Text(title)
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
        .background(Theme.surface, in: .rect(cornerRadius: 28, style: .continuous))
    }

    private func chip(_ label: String, on: Bool, action: @escaping () -> Void) -> some View {
        Button(action: { withAnimation(.snappy) { action() } }) {
            Text(label)
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(on ? Theme.onBrand : Theme.display)
                .padding(.horizontal, 14)
                .padding(.vertical, 8)
                .background(on ? AnyShapeStyle(Theme.brandFill) : AnyShapeStyle(Theme.background), in: .capsule)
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
        .background(Theme.surface, in: .rect(cornerRadius: 28, style: .continuous))
    }

    private var noteField: some View {
        HStack(spacing: 10) {
            Image(systemName: "text.bubble").foregroundStyle(.secondary)
            TextField("Add a note", text: $note, prompt: Text("Add a note, like Rent buffer").foregroundStyle(.tertiary))
                .onChange(of: note) { _, v in if v.count > 120 { note = String(v.prefix(120)) } }
        }
        .padding(16)
        .background(Theme.surface, in: .rect(cornerRadius: 28, style: .continuous))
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
