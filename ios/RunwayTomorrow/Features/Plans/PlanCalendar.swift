import SwiftUI
import RunwayKit

/// Plan › Calendar (views/calendar.tsx, plan-calendar.tsx): a month of your plans, paydays and bills, with
/// what's safe to spend each day; tap a day to see just that day. Every plan carries the same answer as
/// "Can I afford it?". Below: how finished plans went.
struct PlanCalendarView: View {
    let state: PlanState
    var add: () -> Void

    @State private var monthIndex: Int?
    @State private var selected: Day?
    @State private var open: EventView?

    struct Mark: Hashable {
        enum Kind { case income, bill, move }
        let kind: Kind
        let label: String
        let cents: Cents
    }

    private var today: Day { state.today }
    private var end: Day { state.limits.forecast90.endDate }
    private var views: [EventView] { state.views }

    private var months: [Day] {
        var out: [Day] = []
        var m = Day(year: today.year, month: today.month, day: 1)
        while m <= end {
            out.append(m)
            m = m.adding(months: 1)
        }
        return out
    }

    /// Paydays and bills, so the calendar gives a sense of the whole month.
    private var marks: [Day: [Mark]] {
        var out: [Day: [Mark]] = [:]
        for d in state.limits.forecast90.days {
            for i in d.items {
                let kind: Mark.Kind
                switch i.kind {
                case .income: kind = .income
                case .bill, .subscription, .loanPayment, .cardPayment: kind = .bill
                case .transfer where i.cashEffectCents > 0: kind = .move
                default: continue
                }
                out[d.date, default: []].append(Mark(kind: kind, label: kind == .move ? "From savings" + (i.label.isEmpty ? "" : " · \(i.label)") : i.label, cents: i.cashEffectCents))
            }
        }
        return out
    }

    private var free: [EventView] { views.filter(\.isFree) }
    private var spending: [EventView] { views.filter { !$0.isFree } }
    private func plansOn(_ d: Day) -> [EventView] { views.filter { $0.event.date == d } }
    private func planCaps(_ d: Day) -> Cents { plansOn(d).reduce(0) { $0 + ($1.advice?.capCents ?? 0) } }
    private func dayTotal(_ d: Day) -> Cents? { state.limits.baselineByDay[d.iso].map { $0 + planCaps(d) } }

    var body: some View {
        VStack(alignment: .leading, spacing: 22) {
            HStack {
                SectionTitle(text: "Your plans")
                Button(action: add) {
                    Label("Add", systemImage: "plus").font(.subheadline.weight(.semibold))
                }
                .buttonStyle(.glassProminent)
                .tint(Theme.brand)
            }
            monthGrid
            if let selected { dayPanel(selected) }
            list
            if !state.duplicates.isEmpty { duplicates }
            PlanResultsCard(state: state)
        }
        .sheet(item: $open) { v in PlanSheet(viewId: v.id) }
        .animation(.snappy, value: selected)
        .sensoryFeedback(.selection, trigger: selected)
    }

    // MARK: Month

    private var currentMonth: Int {
        if let monthIndex { return monthIndex }
        // Open on the month of the next plan, so there's something to see.
        guard let next = views.first(where: { $0.event.date >= today })?.event.date else { return 0 }
        return months.firstIndex(where: { $0.year == next.year && $0.month == next.month }) ?? 0
    }

    private var monthGrid: some View {
        let i = min(currentMonth, max(0, months.count - 1))
        let month = months.isEmpty ? today : months[i]
        let monthEnd = month.adding(months: 1).adding(days: -1)
        // In the current month, start at this week: past weeks only take up room.
        let first = i == 0 ? max(month, today.adding(days: -today.weekday)) : month
        var days: [Day] = []
        var d = first
        while d <= monthEnd {
            days.append(d)
            d = d.adding(days: 1)
        }
        let cols = Array(repeating: GridItem(.flexible(), spacing: 4), count: 7)
        return VStack(spacing: 8) {
            HStack {
                Button { withAnimation(.snappy) { monthIndex = max(0, i - 1) } } label: { Image(systemName: "chevron.left").frame(width: 36, height: 36) }
                    .disabled(i == 0)
                Spacer()
                Text(month.date().formatted(.dateTime.month(.wide).year()))
                    .font(.headline)
                    .foregroundStyle(Theme.display)
                    .contentTransition(.numericText())
                Spacer()
                Button { withAnimation(.snappy) { monthIndex = min(months.count - 1, i + 1) } } label: { Image(systemName: "chevron.right").frame(width: 36, height: 36) }
                    .disabled(i >= months.count - 1)
            }
            .buttonStyle(.glass)
            LazyVGrid(columns: cols, spacing: 4) {
                ForEach(Array(["S", "M", "T", "W", "T", "F", "S"].enumerated()), id: \.offset) { _, w in
                    Text(w).font(.caption2.weight(.semibold)).foregroundStyle(.tertiary)
                }
                ForEach(0..<first.weekday, id: \.self) { _ in Color.clear.frame(height: 1) }
                ForEach(days, id: \.self) { cell($0) }
            }
            legend
        }
        .padding(12)
        .background(Theme.surface, in: .rect(cornerRadius: 24, style: .continuous))
    }

    private func cell(_ d: Day) -> some View {
        let plans = plansOn(d).filter { !$0.isFree }
        let m = marks[d] ?? []
        let past = d < today, outside = d > end
        let isSel = selected == d
        return Button {
            selected = isSel ? nil : d
        } label: {
            VStack(spacing: 2) {
                Text("\(d.dayOfMonth)")
                    .font(.footnote.weight(d == today ? .heavy : .semibold))
                    .foregroundStyle(d == today ? Theme.brand : Theme.display)
                if !past && !outside, let total = dayTotal(d) {
                    Text(Format.dollars(total))
                        .font(.system(size: 9, weight: plans.isEmpty ? .medium : .bold))
                        .monospacedDigit()
                        .lineLimit(1)
                        .minimumScaleFactor(0.7)
                        .foregroundStyle(plans.isEmpty ? .secondary : Theme.display)
                }
                HStack(spacing: 2) {
                    ForEach(plans.prefix(3)) { v in
                        Circle().fill(v.check.map { PlanTone.color($0.verdict) } ?? Theme.info).frame(width: 5, height: 5)
                    }
                }
                .frame(height: 5)
                HStack(spacing: 2) {
                    if m.contains(where: { $0.kind == .income }) { tag("Pay", Theme.brand) }
                    if m.contains(where: { $0.kind == .bill }) { tag("Bill", Theme.outflow) }
                    if m.contains(where: { $0.kind == .move }) { tag("Save", Theme.warn) }
                }
                .frame(height: 9)
            }
            .frame(maxWidth: .infinity, minHeight: 58, alignment: .top)
            .padding(.top, 5)
            .background(isSel ? Theme.brand.opacity(0.16) : plans.isEmpty ? Color.clear : Theme.background.opacity(0.7), in: .rect(cornerRadius: 10, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(isSel ? Theme.brand : d == today ? Theme.brand.opacity(0.5) : .clear, lineWidth: 1.5))
            .opacity(past || outside ? 0.35 : 1)
        }
        .buttonStyle(.plain)
        .disabled(past || outside)
        .accessibilityLabel("\(Format.weekdayDate(d)): \(plans.count) plan\(plans.count == 1 ? "" : "s")")
    }

    private func tag(_ text: String, _ color: Color) -> some View {
        Text(text.uppercased())
            .font(.system(size: 6.5, weight: .heavy))
            .foregroundStyle(Theme.onBrand)
            .padding(.horizontal, 2)
            .background(color, in: .rect(cornerRadius: 2))
    }

    private var legend: some View {
        HStack(spacing: 10) {
            dot(Theme.brand, "Good")
            dot(Theme.warn, "Doable")
            dot(Theme.danger, "Not yet")
            dot(Theme.info, "Needs a cost")
        }
        .font(.caption2)
        .foregroundStyle(.secondary)
        .frame(maxWidth: .infinity)
    }

    private func dot(_ c: Color, _ t: String) -> some View {
        HStack(spacing: 3) { Circle().fill(c).frame(width: 6, height: 6); Text(t) }
    }

    // MARK: A day

    private func dayPanel(_ d: Day) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text(Format.weekdayDate(d)).font(.headline)
                Spacer()
                Button("Show all") { selected = nil }.font(.subheadline.weight(.semibold))
            }
            if let total = dayTotal(d) {
                HStack(alignment: .firstTextBaseline) {
                    Text("Limit").font(.subheadline.weight(.semibold))
                    Spacer()
                    Text(Format.dollars(total))
                        .font(.system(.title2, design: .serif).weight(.bold))
                        .monospacedDigit()
                        .foregroundStyle(Theme.brand)
                }
                let caps = plansOn(d).filter { ($0.advice?.capCents ?? 0) > 0 }
                if !caps.isEmpty {
                    Text("Includes " + caps.map { "\(Format.dollars($0.advice!.capCents)) for \($0.event.title)" }.joined(separator: " and ") + ".")
                        .font(.footnote).foregroundStyle(.secondary)
                }
                if let p = state.limits.payPeriods.first(where: { d >= $0.start && d <= $0.end }) {
                    Text("\(Format.shortDate(p.start))–\(Format.shortDate(p.end)) · \(Format.dollars(p.freeCents)) free · ~\(Format.dollars(p.perDayCents))/day")
                        .font(.footnote).foregroundStyle(.secondary)
                }
            }
            ForEach(marks[d] ?? [], id: \.self) { k in
                HStack(spacing: 10) {
                    IconBadge(symbol: k.kind == .income ? "banknote.fill" : k.kind == .move ? "arrow.left.arrow.right" : "doc.text.fill",
                              tint: k.kind == .income ? Theme.brand : k.kind == .move ? Theme.warn : Theme.outflow, size: 28)
                    Text(k.label).font(.subheadline)
                    Spacer()
                    Text(Format.signedDollars(k.cents))
                        .font(.subheadline.weight(.semibold))
                        .monospacedDigit()
                        .foregroundStyle(k.cents > 0 ? Theme.brand : .primary)
                }
            }
        }
        .padding(16)
        .background(Theme.brand.opacity(0.07), in: .rect(cornerRadius: 22, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 22, style: .continuous).strokeBorder(Theme.brand.opacity(0.3), lineWidth: 1))
        .transition(.opacity.combined(with: .move(edge: .top)))
    }

    // MARK: The list

    private var list: some View {
        let shown = selected.map { s in views.filter { $0.event.date == s } } ?? spending
        var groups: [(Day, [EventView])] = []
        for v in shown {
            if let i = groups.firstIndex(where: { $0.0 == v.event.date }) { groups[i].1.append(v) } else { groups.append((v.event.date, [v])) }
        }
        return VStack(alignment: .leading, spacing: 16) {
            if shown.isEmpty {
                Button(action: add) {
                    HStack(spacing: 12) {
                        IconBadge(symbol: "calendar.badge.plus", tint: Theme.info)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(selected == nil ? "No plans yet" : "No plans that day").font(.body.weight(.semibold))
                            Text("Add a plan and the amounts update.").font(.footnote).foregroundStyle(.secondary)
                        }
                        Spacer()
                    }
                    .padding(14)
                    .background(Theme.surface, in: .rect(cornerRadius: 22, style: .continuous))
                }
                .buttonStyle(.plain)
            }
            ForEach(groups, id: \.0) { group in
                let date = group.0
                let list = group.1
                VStack(alignment: .leading, spacing: 8) {
                    if selected == nil {
                        Text(Format.weekdayDate(date) + (date == today ? " · today" : date == today.adding(days: 1) ? " · tomorrow" : ""))
                            .font(.footnote.weight(.semibold))
                            .foregroundStyle(.secondary)
                            .padding(.horizontal, 4)
                    }
                    SurfaceCard {
                        ForEach(Array(list.enumerated()), id: \.element.id) { i, v in
                            if i > 0 { RowDivider() }
                            Button { open = v } label: { PlanLine(view: v, today: today, showDate: false).padding(14) }
                                .buttonStyle(.plain)
                        }
                    }
                }
            }
            if selected == nil && !free.isEmpty {
                DisclosureGroup {
                    VStack(spacing: 0) {
                        ForEach(free) { v in
                            Button { open = v } label: { PlanLine(view: v, today: today, size: 30).padding(.vertical, 8) }
                                .buttonStyle(.plain)
                        }
                    }
                } label: {
                    Text("\(free.count) event\(free.count == 1 ? "" : "s") that cost nothing").font(.subheadline.weight(.semibold))
                }
                .padding(14)
                .background(Theme.surface, in: .rect(cornerRadius: 22, style: .continuous))
            }
        }
    }

    private var duplicates: some View {
        DisclosureGroup {
            VStack(spacing: 0) {
                ForEach(state.duplicates) { v in
                    Button { open = v } label: { PlanLine(view: v, today: today, size: 30).padding(.vertical, 8) }
                        .buttonStyle(.plain)
                }
            }
        } label: {
            Text("\(state.duplicates.count) hidden duplicate\(state.duplicates.count == 1 ? "" : "s") (counted once)").font(.subheadline.weight(.semibold))
        }
        .padding(14)
        .background(Theme.surface, in: .rect(cornerRadius: 22, style: .continuous))
    }
}

/// Finished plans: planned vs what they really cost, and how close the estimates get (plan-results.tsx).
struct PlanResultsCard: View {
    let state: PlanState

    var body: some View {
        let results = PlanResults.of(state.input, events: state.book.events, corrections: state.book.corrections)
        let matched = results.filter { $0.actual != nil }
        let acc = PlanResults.accuracy(results)
        if !matched.isEmpty {
            let net = matched.reduce(0) { $0 + ($1.diffCents ?? 0) }
            VStack(alignment: .leading, spacing: 12) {
                SectionTitle(text: "How your plans went", trailing: net > 0 ? "+\(Format.dollars(net)) over" : "\(Format.dollars(-net)) under")
                SurfaceCard {
                    ForEach(Array(matched.prefix(5).enumerated()), id: \.element.eventId) { i, r in
                        if i > 0 { RowDivider() }
                        row(r)
                    }
                }
                if !acc.isEmpty {
                    VStack(alignment: .leading, spacing: 10) {
                        Text("How close your estimates run").font(.footnote.weight(.bold))
                        ForEach(acc.prefix(3), id: \.category) { a in
                            let within = Int((a.withinPct * 100).rounded())
                            VStack(alignment: .leading, spacing: 4) {
                                HStack {
                                    Glyph(style: CategoryStyle.of(a.category) ?? CategoryStyle.plan, size: 20)
                                    Text("\(a.category) · \(a.plans) plan\(a.plans == 1 ? "" : "s")")
                                    Spacer()
                                    Text("within \(within)%" + (abs(a.bias - 1) >= 0.03 && a.plans >= 2 ? " · runs \(Int((abs(a.bias - 1) * 100).rounded()))% \(a.bias > 1 ? "over" : "under"), adjusted" : ""))
                                        .foregroundStyle(.secondary)
                                }
                                .font(.caption)
                                GeometryReader { g in
                                    Capsule().fill(Theme.hairline)
                                        .overlay(alignment: .leading) {
                                            Capsule().fill((within <= 10 ? Theme.brand : Theme.warn).gradient)
                                                .frame(width: g.size.width * CGFloat(max(8, 100 - within)) / 100)
                                        }
                                }
                                .frame(height: 6)
                            }
                        }
                    }
                    .padding(14)
                    .background(Theme.surface, in: .rect(cornerRadius: 22, style: .continuous))
                }
            }
        }
    }

    private func row(_ r: PlanResult) -> some View {
        let d = r.diffCents ?? 0
        let close = Double(abs(d)) < max(200, Double(r.plannedCents) * 0.03)
        return HStack(spacing: 12) {
            Glyph(style: CategoryStyle.of(r.category) ?? CategoryStyle.plan, size: 34)
            VStack(alignment: .leading, spacing: 2) {
                Text(r.title).font(.subheadline.weight(.semibold)).lineLimit(2)
                Text("\(Format.shortDate(r.date)) · matched \(r.actual?.description ?? "")").font(.caption).foregroundStyle(.secondary).lineLimit(1)
            }
            Spacer(minLength: 8)
            VStack(alignment: .trailing, spacing: 2) {
                Text(Format.dollars(r.actual?.cents ?? 0)).font(.subheadline.weight(.bold)).monospacedDigit()
                Text(close ? "on plan ✓" : d > 0 ? "+\(Format.dollars(d)) over" : "\(Format.dollars(-d)) under ✓")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(close || d < 0 ? Theme.brand : Theme.warn)
            }
        }
        .padding(14)
    }
}
