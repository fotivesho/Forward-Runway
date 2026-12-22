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
    /// Select several plans at once: give them a category, mark them as not spending, or delete them.
    @State private var picking = false
    @State private var chosen: Set<String> = []
    @State private var note: String?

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
    /// After this pay period a day's limit is an estimate: "~", as Today shows it.
    private func about(_ d: Day) -> String {
        let end = state.limits.payPeriods.first { $0.start <= today && today <= $0.end }?.end ?? today
        return d > end ? "~" : ""
    }

    private func dayTotal(_ d: Day) -> Cents? {
        state.limits.baselineByDay[d.iso].map { max(0, SpendToday.paceLimit(state.spend, today: today, date: d, base: $0, event: planCaps(d)) - planCaps(d)) }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 22) {
            HStack {
                SectionTitle(text: "Your plans")
                Button(action: add) {
                    Label("Add", systemImage: "plus").font(.subheadline.weight(.semibold))
                }
                .buttonStyle(.brand)
                .tint(Theme.brand)
            }
            monthGrid
            if let selected { dayPanel(selected) }
            list
            SomedayCard(state: state)
            if !state.duplicates.isEmpty { duplicates }
            PlanResultsCard(state: state)
        }
        .sheet(item: $open) { v in PlanSheet(viewId: v.id, over: state.overs[v.event.id], room: state.rooms[v.event.id]) }
        .sheet(isPresented: $picking, onDismiss: { chosen = [] }) {
            BulkPlanBar(chosen: $chosen, canDelete: views.contains { chosen.contains($0.id) && $0.event.sourceId == nil }) { message in
                withAnimation(.snappy) {
                    note = message.isEmpty ? nil : message
                    picking = false
                }
            }
        }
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
                    Text(about(d) + (d != today || total % 100 == 0 ? Format.dollars(total) : Format.exact(total)))
                        .scaledFont(11, weight: plans.isEmpty ? .medium : .bold)
                        .monospacedDigit()
                        .lineLimit(1)
                        .minimumScaleFactor(0.7)
                        .foregroundStyle(plans.isEmpty ? .secondary : Theme.display)
                }
                HStack(spacing: 2) {
                    ForEach(plans.prefix(3)) { v in
                        Circle().fill(v.check.map { PlanTone.color($0.verdict) } ?? Color.secondary.opacity(0.6)).frame(width: 5, height: 5)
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
            .scaledFont(11, weight: .heavy)
            .lineLimit(1)
            .minimumScaleFactor(0.7)
            .foregroundStyle(Theme.onBrand)
            .padding(.horizontal, 2)
            .background(color, in: .rect(cornerRadius: 2))
    }

    private var legend: some View {
        HStack(spacing: 10) {
            dot(Theme.brand, "Fits")
            dot(Theme.warn, "Heads-up")
            dot(Theme.danger, "Not yet")
            dot(Color.secondary.opacity(0.6), "Add a price")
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
                    Text(about(d) + (d != today || total % 100 == 0 ? Format.dollars(total) : Format.exact(total)))
                        .font(.system(.title2, design: .serif).weight(.bold))
                        .monospacedDigit()
                        .foregroundStyle(Theme.brand)
                }
                let caps = plansOn(d).filter { ($0.advice?.capCents ?? 0) > 0 }
                if !caps.isEmpty {
                    Text("Plus " + caps.map { "\(Format.dollars($0.advice!.capCents)) set aside for \($0.event.title)" }.joined(separator: " and ") + ".")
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
            if selected == nil && !shown.isEmpty {
                HStack {
                    if let note {
                        Label(note, systemImage: "checkmark.circle.fill")
                            .font(.footnote.weight(.semibold))
                            .foregroundStyle(Theme.brand)
                            .transition(.opacity)
                    }
                    Spacer()
                    Button(picking ? "Done" : "Select") {
                        withAnimation(.snappy) {
                            note = nil
                            picking.toggle()
                        }
                    }
                    .font(.subheadline.weight(.semibold))
                    .buttonStyle(.glass)
                    .tint(Theme.brand)
                }
            }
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
                            if picking {
                                pickRow(v)
                            } else {
                                Button { open = v } label: { PlanLine(view: v, today: today, showDate: false).padding(14) }
                                    .buttonStyle(.plain)
                            }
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

    private func pickRow(_ v: EventView) -> some View {
        let on = chosen.contains(v.id)
        return Button {
            withAnimation(.snappy) {
                if on { chosen.remove(v.id) } else { chosen.insert(v.id) }
            }
        } label: {
            HStack(spacing: 12) {
                Image(systemName: on ? "checkmark.circle.fill" : "circle")
                    .font(.title3)
                    .foregroundStyle(on ? AnyShapeStyle(Theme.brand) : AnyShapeStyle(.tertiary))
                    .contentTransition(.symbolEffect(.replace))
                Glyph(style: v.glyph, size: 34)
                Text(v.event.title)
                    .font(.body.weight(.semibold))
                    .lineLimit(1)
                Spacer(minLength: 8)
                if v.plannedCents > 0 {
                    Text(Format.dollars(v.plannedCents))
                        .font(.body.weight(.semibold))
                        .monospacedDigit()
                }
            }
            .padding(14)
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .sensoryFeedback(.selection, trigger: on)
        .accessibilityAddTraits(on ? .isSelected : [])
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
        let waiting = Array(results.filter { $0.actual == nil }.prefix(3))
        let acc = PlanResults.accuracy(results)
        if !matched.isEmpty || !waiting.isEmpty {
            // The total is the rows you see, each rounded as shown, so it always adds up on screen.
            // A row that reads "on plan ✓" counts as $0, as it shows.
            let net = matched.prefix(5).reduce(0) { t, r in
                let d = r.diffCents ?? 0
                return Double(abs(d)) < max(200, Double(r.plannedCents) * 0.03) ? t : t + Cents((Double(d) / 100 + 0.5).rounded(.down)) * 100
            }
            VStack(alignment: .leading, spacing: 12) {
                SectionTitle(text: "How your plans went", trailing: matched.isEmpty ? nil : net > 0 ? "+\(Format.dollars(net)) over" : "\(Format.dollars(-net)) under")
                if !matched.isEmpty {
                    SurfaceCard {
                        ForEach(Array(matched.prefix(5).enumerated()), id: \.element.eventId) { i, r in
                            if i > 0 { RowDivider() }
                            row(r)
                        }
                    }
                }
                if !waiting.isEmpty {
                    VStack(alignment: .leading, spacing: 0) {
                        Text("WAITING FOR A CHARGE").font(.caption2.weight(.bold)).foregroundStyle(.secondary)
                            .padding(.horizontal, 14).padding(.top, 12)
                        ForEach(Array(waiting.enumerated()), id: \.element.eventId) { i, r in
                            if i > 0 { RowDivider() }
                            waitingRow(r)
                        }
                    }
                    .background(Theme.surface, in: .rect(cornerRadius: 22, style: .continuous))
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
                Text("\(Format.shortDate(r.date)) · \(r.confirmed == true ? "✓" : "matched") \(r.actual?.description ?? "")").font(.caption).foregroundStyle(.secondary).lineLimit(1)
            }
            Spacer(minLength: 8)
            VStack(alignment: .trailing, spacing: 2) {
                Text(Format.dollars(r.actual?.cents ?? 0)).font(.subheadline.weight(.bold)).monospacedDigit()
                Text(close ? "on plan ✓" : d > 0 ? "+\(Format.dollars(d)) over" : "\(Format.dollars(-d)) under ✓")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(close || d < 0 ? Theme.brand : Theme.warn)
            }
            if let txn = r.actual?.txnId {
                Menu {
                    if r.confirmed != true {
                        Button("That's the charge", systemImage: "checkmark") { withAnimation(.smooth) { PlanStore.checkPlan(r.eventId, txnId: txn) } }
                    }
                    pickMenu(r, current: txn)
                    Button("Unpair · keeps looking", systemImage: "arrow.uturn.backward") {
                        withAnimation(.smooth) { PlanStore.unmatchPlan(r.eventId, txnId: txn) }
                    }
                    Divider()
                    Button("I didn't spend on it", systemImage: "nosign") { withAnimation(.smooth) { PlanStore.unmatchPlan(r.eventId, txnId: nil) } }
                } label: {
                    Image(systemName: "ellipsis")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(.secondary)
                        .frame(width: 30, height: 30)
                        .contentShape(.rect)
                }
                .accessibilityLabel("Is this the charge for \(r.title)?")
            }
        }
        .padding(14)
    }

    /// plan-result-menu.tsx "Pick a different charge": charges ten days either side, closest first.
    @ViewBuilder private func pickMenu(_ r: PlanResult, current: String?) -> some View {
        let options = PlanResults.pairOptions(state.input, date: r.date, plannedCents: r.plannedCents).filter { $0.id != current }
        if !options.isEmpty {
            Menu(current == nil ? "Pick the charge" : "Pick a different charge", systemImage: "arrow.left.arrow.right") {
                ForEach(options, id: \.id) { o in
                    Button("\(o.description) · \(Format.shortDate(o.date)) · \(Format.exact(o.cents))") {
                        withAnimation(.smooth) { PlanStore.checkPlan(r.eventId, txnId: o.id) }
                    }
                }
            }
        }
    }

    private func waitingRow(_ r: PlanResult) -> some View {
        HStack(spacing: 12) {
            Glyph(style: CategoryStyle.of(r.category) ?? CategoryStyle.plan, size: 34)
            VStack(alignment: .leading, spacing: 2) {
                Text(r.title).font(.subheadline.weight(.semibold)).lineLimit(2)
                Text("\(Format.shortDate(r.date)) · planned \(Format.dollars(r.plannedCents))").font(.caption).foregroundStyle(.secondary)
            }
            Spacer(minLength: 8)
            Menu {
                pickMenu(r, current: nil)
                Divider()
                Button("I didn't spend on it", systemImage: "nosign") { withAnimation(.smooth) { PlanStore.unmatchPlan(r.eventId, txnId: nil) } }
            } label: {
                Text("Pair ›")
                    .font(.footnote.weight(.semibold))
                    .padding(.horizontal, 12).padding(.vertical, 6)
                    .background(Theme.brand.opacity(0.15), in: .capsule)
                    .foregroundStyle(Theme.brand)
            }
            .accessibilityLabel("Pair \(r.title) with a charge")
        }
        .padding(14)
    }
}


// MARK: Someday

/// Things you want with a price and no date (someday.tsx): each shows the first day it fits, checked the same
/// way as a plan, and one tap makes it a plan on that day.
struct SomedayCard: View {
    let state: PlanState
    @State private var open: SomedayItem?
    @State private var adding = false

    static func when(_ d: Day?, today: Day, way: String? = nil) -> String {
        // Not as is in the next 3 months: what would make it fit now (savings, usually), as on the website.
        guard let d else { return way.map { $0.hasSuffix(".") ? String($0.dropLast()) : $0 } ?? "Not in the next 3 months" }
        return d == today ? "Fits now" : "Fits \(d.short)"
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            SectionTitle(text: "Someday")
            SurfaceCard {
                ForEach(state.someday) { it in
                    Button { open = it } label: { row(it) }
                        .buttonStyle(.plain)
                    RowDivider()
                }
                Button { adding = true } label: {
                    HStack(spacing: 12) {
                        Image(systemName: "plus")
                            .scaledFont(16, weight: .bold)
                            .foregroundStyle(Theme.brand)
                            .frame(width: 38, height: 38)
                            .background(Theme.brand.opacity(0.15), in: .rect(cornerRadius: 12, style: .continuous))
                        Text("Something you want")
                            .font(.body.weight(.semibold))
                            .foregroundStyle(Theme.brand)
                        Spacer()
                    }
                    .padding(14)
                    .contentShape(.rect)
                }
                .buttonStyle(.plain)
            }
            Text("Things you want with a price and no date. We check when each one fits, the same way as a plan.")
                .font(.footnote)
                .foregroundStyle(.secondary)
                .padding(.horizontal, 4)
        }
        .sheet(item: $open) { it in SomedaySheet(item: it, fits: state.somedayFits[it.id], way: state.somedayWays[it.id], slows: state.somedaySlows[it.id], today: state.today) }
        .sheet(isPresented: $adding) { AddSomedaySheet() }
    }

    private func row(_ it: SomedayItem) -> some View {
        let fit = state.somedayFits[it.id]
        return HStack(spacing: 12) {
            Glyph(style: CategoryStyle.of(it.category) ?? CategoryStyle.plan)
            VStack(alignment: .leading, spacing: 2) {
                Text(it.title)
                    .font(.body.weight(.semibold))
                    .foregroundStyle(.primary)
                    .lineLimit(1)
                Label(Self.when(fit, today: state.today, way: state.somedayWays[it.id]), systemImage: fit == nil ? "hourglass" : "checkmark.circle.fill")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(fit == nil ? AnyShapeStyle(.secondary) : AnyShapeStyle(Theme.brand))
                if let goal = state.somedaySlows[it.id] {
                    Text("Slows \(goal)")
                        .font(.caption)
                        .foregroundStyle(Theme.warn)
                }
            }
            Spacer(minLength: 8)
            Text(Format.dollars(it.cents))
                .font(.body.weight(.semibold))
                .monospacedDigit()
            Image(systemName: "chevron.right")
                .font(.caption.weight(.semibold))
                .foregroundStyle(.tertiary)
        }
        .padding(14)
        .contentShape(.rect)
        .accessibilityElement(children: .combine)
    }
}

/// One wish: its price, when it fits, and "Plan it" on that day.
struct SomedaySheet: View {
    let item: SomedayItem
    let fits: Day?
    var way: String? = nil
    var slows: String? = nil
    let today: Day
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        VStack(spacing: 18) {
            Glyph(style: CategoryStyle.of(item.category) ?? CategoryStyle.plan, size: 52)
                .padding(.top, 28)
            VStack(spacing: 6) {
                Text(item.title)
                    .font(.title3.weight(.bold))
                    .foregroundStyle(Theme.display)
                    .multilineTextAlignment(.center)
                Text(SomedayCard.when(fits, today: today, way: way))
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(fits == nil ? AnyShapeStyle(.secondary) : AnyShapeStyle(Theme.brand))
            }
            Text(Format.dollars(item.cents))
                .scaledFont(48, weight: .bold, design: .serif)
                .monospacedDigit()
                .foregroundStyle(Theme.display)
            if fits != nil, let slows {
                Text("It fits, but it slows your \(slows) savings.")
                    .font(.footnote)
                    .foregroundStyle(Theme.warn)
                    .multilineTextAlignment(.center)
            }
            if fits == nil {
                Text(way.map { "It doesn't fit as is in the next 3 months. \($0) Plan it today and move the money first." } ?? "It doesn't fit in the next 3 months without going under your minimum. We'll keep checking.")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
            }
            Spacer(minLength: 0)
            VStack(spacing: 10) {
                if let fits {
                    Button {
                        PlanStore.planSomeday(item.id, on: fits)
                        dismiss()
                    } label: {
                        Text("Plan it \(fits == today ? "today" : fits.short)")
                            .font(.headline)
                            .frame(maxWidth: .infinity, minHeight: 34)
                    }
                    .buttonStyle(.brand)
                    .tint(Theme.brand)
                } else if way != nil {
                    Button {
                        PlanStore.planSomeday(item.id, on: today)
                        dismiss()
                    } label: {
                        Text("Plan it today")
                            .font(.headline)
                            .frame(maxWidth: .infinity, minHeight: 34)
                    }
                    .buttonStyle(.glass)
                }
                Button(role: .destructive) {
                    PlanStore.removeSomeday(item.id)
                    dismiss()
                } label: {
                    Text("Remove").font(.subheadline.weight(.semibold))
                }
                .buttonStyle(.plain)
                .foregroundStyle(.secondary)
                .padding(.vertical, 6)
            }
        }
        .padding(.horizontal, 24)
        .padding(.bottom, 16)
        .presentationDetents([.height(fits == nil ? 440 : 420)])
        .presentationBackground(Theme.background)
    }
}

/// Add a wish: what it is and its price.
struct AddSomedaySheet: View {
    @State private var title = ""
    @State private var amount: Decimal = 0
    @Environment(\.dismiss) private var dismiss

    private var cents: Cents { amount.cents }
    private var ready: Bool { !title.trimmingCharacters(in: .whitespaces).isEmpty && cents > 0 }

    var body: some View {
        NavigationStack {
            VStack(spacing: 20) {
                AmountField(caption: "Price", amount: $amount, autofocus: true)
                TextField("What is it?", text: $title, prompt: Text("New couch, AirPods, a ski weekend…").foregroundStyle(.tertiary))
                    .font(.body.weight(.semibold))
                    .padding(14)
                    .background(Theme.surface, in: .rect(cornerRadius: 16, style: .continuous))
                    .submitLabel(.done)
                Text("No date needed: we'll show the first day it fits.")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                Spacer()
            }
            .padding(20)
            .background(Theme.background.ignoresSafeArea())
            .navigationTitle("Someday")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel", systemImage: "xmark") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Add", systemImage: "checkmark") {
                        PlanStore.addSomeday(title: title, cents: cents)
                        dismiss()
                    }
                    .disabled(!ready)
                }
            }
        }
        .presentationDetents([.medium])
    }
}


// MARK: Several at once

/// The panel while selecting plans (plan-calendar.tsx's bar): it floats over the list, so you can keep tapping
/// plans behind it.
private struct BulkPlanBar: View {
    @Binding var chosen: Set<String>
    let canDelete: Bool
    let done: (String) -> Void
    @State private var choosingCategory = false
    @State private var confirmingDelete = false

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack {
                Text(chosen.isEmpty ? "Tap plans" : "\(chosen.count) selected")
                    .font(.headline)
                    .contentTransition(.numericText())
                Spacer()
                Button("Done") { done("") }
                    .font(.subheadline.weight(.semibold))
                    .tint(Theme.brand)
            }
            HStack(spacing: 8) {
                action("Category", "tag") { choosingCategory = true }
                action("Not spending", "minus.circle") {
                    let n = PlanStore.bulk(chosen, .notSpending)
                    done("\(n) marked not spending")
                }
                Button(role: .destructive) { confirmingDelete = true } label: {
                    Label("Delete", systemImage: "trash")
                        .font(.subheadline.weight(.semibold))
                        .frame(maxWidth: .infinity, minHeight: 30)
                }
                .buttonStyle(.glass)
                .tint(Theme.danger)
                .disabled(chosen.isEmpty || !canDelete)
            }
            .labelStyle(.titleOnly)
        }
        .padding(20)
        .presentationDetents([.height(140)])
        .presentationBackgroundInteraction(.enabled)
        .interactiveDismissDisabled()
        .animation(.snappy, value: chosen.count)
        .confirmationDialog(chosen.count == 1 ? "Delete this plan?" : "Delete \(chosen.count) plans?", isPresented: $confirmingDelete, titleVisibility: .visible) {
            Button("Delete", role: .destructive) {
                let n = PlanStore.bulk(chosen, .delete)
                done("Deleted \(n)")
            }
        } message: {
            Text("Plans from your calendar stay (mark them Not spending instead).")
        }
        .sheet(isPresented: $choosingCategory) {
            CategoryPickSheet(count: chosen.count) { c in
                let n = PlanStore.bulk(chosen, .category(c))
                done("\(n) moved to \(c)")
            }
        }
    }

    private func action(_ title: String, _ symbol: String, _ run: @escaping () -> Void) -> some View {
        Button(action: run) {
            Label(title, systemImage: symbol)
                .font(.subheadline.weight(.semibold))
                .lineLimit(1)
                .minimumScaleFactor(0.85)
                .frame(maxWidth: .infinity, minHeight: 30)
        }
        .buttonStyle(.glass)
        .tint(Theme.display)
        .disabled(chosen.isEmpty)
    }
}

/// Choose one category for the selected plans (the same kinds as adding a plan).
private struct CategoryPickSheet: View {
    let count: Int
    let pick: (String) -> Void
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            VStack(alignment: .leading, spacing: 2) {
                Text("\(count) plan\(count == 1 ? "" : "s")").font(.title3.weight(.bold)).foregroundStyle(Theme.display)
                Text("Choose a category. Similar plans will get it too.").font(.footnote).foregroundStyle(.secondary)
            }
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 8), count: 4), spacing: 8) {
                ForEach(PlanBuilder.kinds, id: \.self) { k in
                    let style = k == "Other" ? CategoryStyle.plan : (CategoryStyle.of(k) ?? CategoryStyle.plan)
                    Button {
                        dismiss()
                        pick(k)
                    } label: {
                        VStack(spacing: 6) {
                            Glyph(style: style, size: 34)
                            Text(PlanBuilder.label[k] ?? k)
                                .font(.caption2.weight(.semibold))
                                .lineLimit(1)
                                .minimumScaleFactor(0.8)
                                .foregroundStyle(Theme.display)
                        }
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 10)
                        .background(Theme.surface, in: .rect(cornerRadius: 18, style: .continuous))
                    }
                    .buttonStyle(.plain)
                }
            }
            Spacer(minLength: 0)
        }
        .padding(20)
        .presentationDetents([.medium])
        .presentationBackground(Theme.background)
    }
}
