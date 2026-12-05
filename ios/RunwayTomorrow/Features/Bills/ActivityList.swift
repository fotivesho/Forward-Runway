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
