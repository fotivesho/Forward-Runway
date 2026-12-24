import SwiftData
import SwiftUI
import RunwayKit

/// One purchase or deposit, opened, as on the website (transaction-list.tsx TxnBody): its category (this one or
/// all like it), whether it repeats, everything with its name over time (stats by period, a bar per month or per
/// charge, what's expected next) and a note. The numbers are History (src/lib/view/history.ts).
struct TransactionDetail: View {
    @Environment(\.modelContext) private var context
    @Environment(\.dismiss) private var dismiss

    let record: TransactionRecord
    let all: [TransactionRecord]
    let accounts: [AccountRecord]
    let rules: [RuleRecord]
    let today: Day

    @State private var period: History.Period = .all
    @State private var selected: String?
    @State private var showAll = false
    @State private var askCategory: String?
    @State private var note = ""
    /// A plan that already has a charge: the first tap asks, the second moves it (txn-plan.tsx).
    @State private var confirmMove: String?
    @State private var pickingDate = false
    @State private var editing = false
    @State private var repeating = false
    @State private var showRule: RuleRecord?
    @State private var offer: Repeats.Offer?
    @State private var planNote: String?
    @State private var pickingPlan = false
    @AppStorage(PlanStore.key) private var plansData = Data()

    private let aliases = CloudSync.aliases()
    private var txn: OneTimeTransaction? { EngineMapping.transaction(record) }
    private var txns: [OneTimeTransaction] { all.compactMap(EngineMapping.transaction) }
    private var history: History.Summary? { txn.flatMap { History.of($0, in: txns, today: today, aliases: aliases, rules: rules.compactMap(EngineMapping.rule)) } }
    private var isIn: Bool { record.directionRaw == "in" }
    private var style: GlyphStyle { CategoryStyle.of(record.category) ?? (isIn ? CategoryStyle.income : CategoryStyle.other) }
    private var tint: Color { isIn ? Theme.brand : style.tint }

    /// Others with the same name: changing the category asks whether to change just this one or all of them.
    private var sameName: [TransactionRecord] {
        all.filter { $0.directionRaw == record.directionRaw && History.sameThing($0.title, record.title, aliases: aliases) }
    }

    /// Does it repeat? The repeating item it belongs to (from any account that paid it), a suggestion, or a way to make it repeating.
    private var repeats: Repeats {
        guard let txn else { return .none }
        return Repeats.of(txn, in: txns, rules: rules.compactMap(EngineMapping.rule), today: today, aliases: aliases)
    }

    private var rule: RuleRecord? {
        if case let .linked(id) = repeats { return rules.first { $0.id == id } }
        return nil
    }

    private func accountName(_ id: String) -> String { accounts.first { $0.id == id }?.name ?? "" }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 22) {
                    header
                    repeatsCard
                    planCard
                    if let h = history {
                        insights(h)
                    } else {
                        firstTime
                    }
                    noteField
                    if !isIn { dayToDay }
                    Button { editing = true } label: {
                        Label("Amount, date or name", systemImage: "pencil")
                            .font(.subheadline.weight(.semibold))
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 14)
                            .background(Theme.surface, in: .rect(cornerRadius: 16, style: .continuous))
                    }
                    .buttonStyle(.plain)
                    .foregroundStyle(Theme.brand)
                }
                .padding(20)
            }
            .background(Theme.background.ignoresSafeArea())
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
            }
            .onAppear {
                note = record.note ?? ""
                if let h = history {
                    selected = h.bars.first { $0.kind == .now }?.key ?? h.bars.first { $0.key == record.id }?.key ?? h.bars.last { $0.kind == .past }?.key
                }
            }
            .onDisappear(perform: saveNote)
            .sheet(isPresented: $editing) { OneOffEditor(transaction: record) }
            .sheet(isPresented: $repeating) { RuleEditor(rule: nil, prefill: prefill) }
            .sheet(item: $showRule) { RuleEditor(rule: $0) }
            .confirmationDialog("Change the category", isPresented: Binding(get: { askCategory != nil }, set: { if !$0 { askCategory = nil } }), titleVisibility: .visible) {
                if let c = askCategory {
                    Button("Just this one") { setCategory(c, all: false) }
                    Button("All \(sameName.count) “\(record.title)”") { setCategory(c, all: true) }
                }
            } message: {
                Text("Others have the same name. Change them too, and new ones will follow.")
            }
        }
    }

    // MARK: Header

    private var header: some View {
        VStack(spacing: 14) {
            Glyph(style: style, size: 56)
            VStack(spacing: 4) {
                Text(record.title)
                    .font(.system(.title2).weight(.heavy))
                    .foregroundStyle(Theme.display)
                    .multilineTextAlignment(.center)
                Text("\(isIn ? "+" : "−")\(Format.exact(record.amountCents))")
                    .scaledFont(40, weight: .bold, design: .serif)
                    .monospacedDigit()
                    .foregroundStyle(isIn ? Theme.brand : Theme.display)
                HStack(spacing: 4) {
                    if record.statusRaw == TxnStatus.posted.rawValue, let day = Day(iso: record.dateISO) {
                        // Tap the date to move a charge that posted late to the day it really happened.
                        Button { pickingDate = true } label: {
                            Text(Format.shortDate(day)).underline(pattern: .dot)
                        }
                        .buttonStyle(.plain)
                        .accessibilityHint("Change the date")
                        .popover(isPresented: $pickingDate) { datePicker.presentationCompactAdaptation(.popover) }
                        if let posted = record.postedISO.flatMap({ Day(iso: $0) }), posted != day {
                            Text("(posted \(Format.shortDate(posted)))").foregroundStyle(.tertiary)
                        }
                    } else if let day = Day(iso: record.dateISO) {
                        Text(Format.shortDate(day))
                    }
                    if !accountName(record.accountId).isEmpty { Text("· \(accountName(record.accountId))") }
                }
                .font(.subheadline)
                .foregroundStyle(.secondary)
            }
            categoryMenu
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 24)
        .padding(.horizontal, 16)
        .background {
            HeroGlow(tint: tint).clipShape(.rect(cornerRadius: 28, style: .continuous))
        }
    }

    // MARK: Plan

    /// txn-plan.tsx: "Was this for a plan?" right on the charge. Pair it with one tap, or unpair it; the plan then
    /// uses this charge for "How did it go?" and for how your estimates learn.
    @ViewBuilder private var planCard: some View {
        if !isIn, let txn {
            let book = PlanStore.decode(plansData)
            let all = PlanResults.of(EngineInput(today: today, transactions: txns), events: book.events, corrections: book.corrections)
            let paired = all.first { $0.actual?.txnId == txn.id }
            // Closest first; only plans still waiting for a charge, unless none are (txn-plan.tsx).
            let close = all
                .filter { abs($0.date.days(until: txn.date)) <= 10 && $0.eventId != paired?.eventId }
                // The charge's own category first, then the closest day (txn-plan.tsx).
                .sorted { a, b in
                    let ca = txn.category != nil && a.category == txn.category, cb = txn.category != nil && b.category == txn.category
                    if ca != cb { return ca }
                    return abs(a.date.days(until: txn.date)) < abs(b.date.days(until: txn.date))
                }
            let waiting = close.filter { $0.actual == nil }
            // With none waiting, a plan that already has a charge is offered only when it's the same kind of spending.
            // and close in amount (a $12 lunch isn't offered a $91 dinner that already has its charge).
            let closeAmount = { (p: PlanResult) in p.plannedCents > 0 && txn.amountCents * 2 >= p.plannedCents && txn.amountCents <= p.plannedCents * 2 }
            let near = (waiting.isEmpty ? close.filter { txn.category != nil && $0.category == txn.category && closeAmount($0) } : waiting).prefix(4)
            // Every plan you could pick, newest first, for the picker (the near ones lead).
            let nearIds = Set(near.map(\.eventId))
            let rest = all.filter { $0.eventId != paired?.eventId && !nearIds.contains($0.eventId) }.sorted { $0.date > $1.date }
            if paired != nil || !all.isEmpty {
                VStack(alignment: .leading, spacing: 8) {
                    if let p = paired {
                        HStack(spacing: 10) {
                            Image(systemName: "link").font(.footnote.weight(.semibold)).foregroundStyle(Theme.brand)
                            VStack(alignment: .leading, spacing: 1) {
                                Text(p.title).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.display).lineLimit(1)
                                Text("\(Format.shortDate(p.date)) · planned \(Format.dollars(p.plannedCents)) · spent \(Format.dollars(txn.amountCents))")
                                    .font(.caption).foregroundStyle(.secondary).monospacedDigit()
                            }
                            Spacer(minLength: 8)
                            Button("Undo match") {
                                withAnimation(.smooth) { PlanStore.unmatchPlan(p.eventId, txnId: txn.id) }
                                planNote = "No longer matched. \(p.title) will look for another charge."
                            }
                            .font(.footnote.weight(.semibold))
                            .foregroundStyle(.secondary)
                            .buttonStyle(.plain)
                            .frame(minHeight: 44)
                        }
                    } else {
                        HStack(spacing: 8) {
                            Label("For a plan?", systemImage: "link").font(.footnote).foregroundStyle(.secondary).fixedSize()
                            Spacer(minLength: 4)
                            if let top = near.first {
                                Button { pairPlan(top, txn) } label: {
                                    Text(top.title).font(.footnote.weight(.semibold)).lineLimit(1)
                                        .padding(.horizontal, 12).frame(minHeight: 34)
                                        .background(Theme.surface, in: .capsule)
                                }
                                .buttonStyle(.plain)
                                .foregroundStyle(Theme.display)
                                .accessibilityLabel("Match with \(top.title), \(Format.shortDate(top.date))")
                            }
                            Button { pickingPlan = true } label: {
                                HStack(spacing: 3) {
                                    Text(near.isEmpty ? "Choose" : "Other")
                                    Image(systemName: "chevron.down").font(.caption2.weight(.bold))
                                }
                                .font(.footnote.weight(.semibold)).frame(minHeight: 44)
                            }
                            .buttonStyle(.plain)
                            .foregroundStyle(Theme.brand)
                        }
                    }
                    if let planNote { Text(planNote).font(.caption).foregroundStyle(.secondary) }
                }
                .padding(.horizontal, 4)
                .frame(maxWidth: .infinity, alignment: .leading)
                .sheet(isPresented: $pickingPlan) {
                    PlanPicker(near: Array(near), rest: rest, confirmMove: confirmMove) { pairPlan($0, txn) }
                        .presentationDetents([.medium, .large])
                }
            }
        }
    }

    /// txn-plan.tsx pair: a plan that already has a charge asks first; the second tap moves it here.
    private func pairPlan(_ p: PlanResult, _ txn: OneTimeTransaction) {
        if p.actual != nil && confirmMove != p.eventId {
            confirmMove = p.eventId
            planNote = "\(p.title) already has a charge. Tap it again to move it to this one."
            return
        }
        confirmMove = nil
        pickingPlan = false
        withAnimation(.smooth) { PlanStore.checkPlan(p.eventId, txnId: txn.id) }
        planNote = p.actual != nil ? "Matched with \(p.title). Its old charge is no longer matched." : "Matched with \(p.title)."
    }

    // MARK: Repeats

    /// The same card on every transaction: already repeating, looks like it repeats, or make it repeating.
    @ViewBuilder private var repeatsCard: some View {
        switch repeats {
        case .none:
            EmptyView()
        case .linked:
            if let rule {
                repeatRow(symbol: "repeat", title: "Repeating · \(rule.name)",
                          detail: RuleFrequencyText.describe(rule), action: "Edit", strong: true) { showRule = rule }
            }
        case let .suggest(o):
            repeatRow(symbol: "sparkles", title: "Looks like it repeats",
                      detail: "\(o.often ?? "Regular"), \(o.count) times so far. \(o.varies ? "~" : "")\(Format.exact(o.cents)) · next \(Format.shortDate(o.next)) · \(accountName(o.accountId))",
                      action: "Add", strong: true) { offer = o; repeating = true }
        case let .manual(o):
            repeatRow(symbol: "repeat", title: "Make it repeating", detail: "Count it ahead, like a bill or subscription.",
                      action: "Set up", strong: false) { offer = o; repeating = true }
        }
    }

    private func repeatRow(symbol: String, title: String, detail: String, action: String, strong: Bool, tap: @escaping () -> Void) -> some View {
        Button(action: tap) {
            HStack(spacing: 12) {
                Image(systemName: symbol)
                    .font(.subheadline.weight(.bold))
                    .foregroundStyle(strong ? Theme.brand : .secondary)
                    .frame(width: 36, height: 36)
                    .background((strong ? Theme.brand.opacity(0.15) : Theme.surface), in: .circle)
                VStack(alignment: .leading, spacing: 2) {
                    Text(title).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.display)
                    Text(detail).font(.footnote).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                }
                Spacer(minLength: 8)
                Text(action)
                    .font(.footnote.weight(.semibold))
                    .padding(.horizontal, 12).padding(.vertical, 6)
                    .background(strong ? AnyShapeStyle(Theme.brand) : AnyShapeStyle(Theme.surface), in: .capsule)
                    .foregroundStyle(strong ? Color.white : Theme.brand)
            }
            .padding(14)
            .background(strong ? AnyShapeStyle(Theme.brand.opacity(0.07)) : AnyShapeStyle(Theme.surface), in: .rect(cornerRadius: 20, style: .continuous))
            .overlay {
                RoundedRectangle(cornerRadius: 20, style: .continuous)
                    .strokeBorder(strong ? Theme.brand.opacity(0.3) : Color.secondary.opacity(0.25), style: StrokeStyle(lineWidth: 1, dash: strong ? [] : [5, 4]))
            }
        }
        .buttonStyle(.plain)
    }

    private var categories: [String] {
        ActivityList.currentFirst(TxnCategories.list(moneyIn: isIn, yours: Set(all.compactMap(\.category))), record.category)
    }

    private var categoryMenu: some View {
        Menu {
            ForEach(categories, id: \.self) { c in
                Button {
                    pick(c)
                } label: {
                    Label(c, systemImage: c == record.category ? "checkmark" : (CategoryStyle.of(c) ?? CategoryStyle.other).symbol)
                }
            }
        } label: {
            HStack(spacing: 6) {
                Image(systemName: style.symbol).foregroundStyle(style.tint)
                Text(record.category ?? "Category")
                Image(systemName: "chevron.up.chevron.down").font(.caption2.weight(.bold)).foregroundStyle(.secondary)
            }
            .font(.subheadline.weight(.semibold))
            .foregroundStyle(Theme.display)
            .padding(.horizontal, 14)
            .padding(.vertical, 8)
            .background(Theme.surface, in: .capsule)
        }
        .menuOrder(.fixed)
    }

    private func pick(_ c: String) {
        guard c != record.category else { return }
        if sameName.count > 1 { askCategory = c } else { setCategory(c, all: false) }
    }

    private func setCategory(_ c: String, all everyOne: Bool) {
        for t in everyOne ? sameName : [record] { t.category = c }
        try? context.save()
        askCategory = nil
    }

    // MARK: Over time

    private func insights(_ h: History.Summary) -> some View {
        let items = h.items ?? []
        let st = History.stats(items, period, today: today)
        let now = h.bars.first { $0.kind == .now }
        let ratio = now.flatMap { n in h.perMonthCents.map { $0 > 0 ? Double(n.cents) / Double($0) : 1 } } ?? 1
        let picked = h.bars.first { $0.key == selected }
        let monthPick = h.unit == .month && picked != nil && picked?.kind != .ahead ? picked.map { String($0.key.prefix(7)) } : nil
        let rows = Array(items.filter { i in monthPick.map { i.date.iso.hasPrefix($0) } ?? History.inPeriod(i.date, period, today: today) }.reversed())
        let shown = showAll ? rows : Array(rows.prefix(6))
        return VStack(alignment: .leading, spacing: 14) {
            HStack {
                Text("Over time").font(.title3.weight(.bold)).foregroundStyle(Theme.display)
                Spacer()
                Menu {
                    ForEach(History.Period.allCases) { p in
                        Button { withAnimation(.snappy) { period = p } } label: {
                            if p == period { Label(p.label, systemImage: "checkmark") } else { Text(p.label) }
                        }
                    }
                } label: {
                    HStack(spacing: 4) {
                        Text(period.label)
                        Image(systemName: "chevron.down").font(.caption2.weight(.bold))
                    }
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(Theme.display)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 6)
                    .background(Theme.surface, in: .capsule)
                }
            }
            .padding(.horizontal, 4)

            VStack(alignment: .leading, spacing: 16) {
                if st.count == 0 {
                    Text("Nothing in this period.").font(.subheadline).foregroundStyle(.secondary)
                } else {
                    HStack(spacing: 8) {
                        StatTile(title: "Average", value: Format.dollars(st.avgCents), sub: "each time")
                        StatTile(title: "Total", value: Format.dollars(st.totalCents), sub: "\(st.count) \(st.count == 1 ? "time" : "times")")
                        if h.unit == .month && period == .all {
                            StatTile(title: "This month", value: "~\(Format.dollars(now?.cents ?? 0))", sub: "usually \(Format.dollars(h.perMonthCents ?? 0))",
                                     tone: ratio > 1.15 ? Theme.warn : ratio < 0.85 ? Theme.brand : Theme.display)
                        } else if let next = h.nextDate {
                            StatTile(title: "Next", value: Format.shortDate(next), sub: h.often?.lowercased() ?? "likely")
                        } else if let t = st.trendPct {
                            StatTile(title: "Lately", value: abs(t) < 10 ? "Steady" : "\(t > 0 ? "↑" : "↓")\(Format.dollars(abs(st.trendCents ?? 0)))", sub: abs(t) < 10 ? "last 3 times" : "a time, last 3",
                                     tone: t >= 10 ? Theme.warn : t <= -10 ? Theme.brand : Theme.display)
                        } else {
                            StatTile(title: "How often", value: h.often ?? "Now & then", sub: "")
                        }
                    }
                }
                if !st.findings.isEmpty {
                    VStack(alignment: .leading, spacing: 6) {
                        ForEach(st.findings, id: \.self) { f in
                            Label { Text(f) } icon: { Image(systemName: "lightbulb.fill").foregroundStyle(Theme.brand) }
                                .font(.footnote)
                                .foregroundStyle(.secondary)
                        }
                    }
                }
                HistoryBars(bars: h.bars, tint: tint, selected: $selected)
                if let picked, picked.kind == .ahead {
                    Text("Expected \(picked.title.replacingOccurrences(of: ", expected", with: "")): about **\(Format.dollars(picked.cents))**, from your history.")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                }
                Text(h.unit == .month ? "By month. Tap a month to list it." : "Each time it showed up. Striped bars are what we expect next.")
                    .font(.caption)
                    .foregroundStyle(.tertiary)
            }
            .padding(16)
            .background(Theme.surface, in: .rect(cornerRadius: 28, style: .continuous))

            VStack(alignment: .leading, spacing: 8) {
                Text("\(monthPick != nil ? "In \(picked?.title ?? "")" : "Every time") · \(rows.count)")
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(.secondary)
                    .padding(.horizontal, 4)
                SurfaceCard {
                    ForEach(Array(shown.enumerated()), id: \.element.id) { i, item in
                        HStack(spacing: 10) {
                            Text(Format.shortDate(item.date)).font(.subheadline.weight(.semibold))
                            Text(accountName(item.accountId) + (item.id == record.id ? " · this one" : ""))
                                .font(.caption)
                                .foregroundStyle(.secondary)
                                .lineLimit(1)
                            Spacer(minLength: 8)
                            Text("\(isIn ? "+" : "−")\(Format.exact(item.cents))")
                                .font(.subheadline.weight(.semibold))
                                .monospacedDigit()
                                .foregroundStyle(isIn ? Theme.brand : .primary)
                        }
                        .padding(.horizontal, 16)
                        .padding(.vertical, 11)
                        .background(item.id == record.id || item.id == selected ? Theme.brand.opacity(0.08) : .clear)
                        if i < shown.count - 1 { Divider().overlay(Theme.hairline).padding(.leading, 16) }
                    }
                }
                if rows.count > 6 {
                    Button(showAll ? "Show fewer" : "Show all \(rows.count)") { withAnimation(.snappy) { showAll.toggle() } }
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(Theme.brand)
                        .padding(.horizontal, 4)
                }
            }
        }
    }

    // MARK: First time

    /// No history of its own yet, so its category's month gives the context (the website's FirstTime).
    private var firstTime: some View {
        let cat = record.category
        // The same usual as Insights and the Activity card: this month so far against your usual month by this day.
        let part = cat.flatMap { c in ActivityMonth.of(txns, today: today, rules: rules.compactMap(EngineMapping.rule)).usual.first { $0.category == c } }
        let now = part?.nowCents ?? 0
        let monthLen = Day.daysInMonth(year: today.year, month: today.month)
        let usual = part.map { $0.usualCents > 0 ? Int((Double($0.usualCents * today.dayOfMonth) / Double(monthLen)).rounded()) : 0 } ?? 0
        let gap = Format.whole(now) - Format.whole(usual)  // whole-dollar parts, as shown, so the gap is their difference
        let scale = Double(max(now, usual, 1))
        return VStack(alignment: .leading, spacing: 12) {
            Text("First time at **\(record.title)**.")
                .font(.subheadline)
                .foregroundStyle(.secondary)
            if let cat, now > 0 {
                VStack(alignment: .leading, spacing: 10) {
                    HStack(alignment: .firstTextBaseline) {
                        Text("\(cat) this month").font(.subheadline.weight(.semibold))
                        Spacer()
                        Text(Format.dollars(now)).font(.subheadline.weight(.semibold)).monospacedDigit()
                        if usual > 0 { Text("· usually \(Format.dollars(usual)) by now").font(.footnote).foregroundStyle(.secondary) }
                    }
                    GeometryReader { geo in
                        ZStack(alignment: .leading) {
                            Capsule().fill(Theme.hairline)
                            Capsule().fill(usual > 0 && gap >= 2_500 ? Theme.warn : Theme.brand)
                                .frame(width: geo.size.width * Double(now) / scale)
                            if usual > 0 {
                                Capsule().fill(Color.primary.opacity(0.5)).frame(width: 2, height: 14)
                                    .offset(x: geo.size.width * Double(usual) / scale - 1)
                            }
                        }
                    }
                    .frame(height: 8)
                    if usual > 0 {
                        Text(abs(gap) < 2_500 ? "On your usual pace" : "\(Format.dollars(abs(gap))) \(gap > 0 ? "more" : "less") than usual by this day")
                            .font(.footnote)
                            .foregroundStyle(.secondary)
                    }
                }
                .padding(16)
                .background(Theme.surface, in: .rect(cornerRadius: 28, style: .continuous))
            }
        }
    }

    // MARK: When it happened

    /// Banks often post a charge a day or two late (Friday's dinner shows up Monday): pick the real day.
    /// The bank's day is kept, and a sync never moves it back (the website's TxnDate).
    private var datePicker: some View {
        let posted = Day(iso: record.postedISO ?? record.dateISO) ?? today
        let latest = min(posted.adding(days: 14), today)
        let picked = Binding<Date>(get: { (Day(iso: record.dateISO) ?? posted).date() }, set: { moveTo(Day($0), posted: posted); pickingDate = false })
        return DatePicker("When it happened", selection: picked, in: posted.adding(days: -14).date()...latest.date(), displayedComponents: .date)
            .datePickerStyle(.graphical)
            .tint(Theme.brand)
            .frame(width: 320)
            .padding(8)
    }

    private func moveTo(_ day: Day, posted: Day) {
        withAnimation(.snappy) {
            record.dateISO = day.iso
            record.postedISO = day == posted ? nil : posted.iso
        }
        try? context.save()
    }

    // MARK: Note

    private var noteField: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("Note").font(.footnote.weight(.semibold)).foregroundStyle(.secondary).padding(.horizontal, 4)
            TextField("Who it was with, what it was for", text: $note, axis: .vertical)
                .lineLimit(1...4)
                .padding(14)
                .background(Theme.surface, in: .rect(cornerRadius: 16, style: .continuous))
                .onSubmit(saveNote)
        }
    }

    /// On: everyday spending that shapes your limits, averages and insights. Off for a trip or a one-time buy
    /// (a laptop, a hotel): still spent, just not your usual. Same as the website's switch.
    private var dayToDay: some View {
        VStack(alignment: .leading, spacing: 6) {
            Toggle(isOn: Binding(get: { record.oneOff == nil && record.flexible != false }, set: setDayToDay)) {
                Label {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Day-to-day").font(.subheadline.weight(.semibold))
                        Text(record.oneOff.map { "Left out of your usual as “\($0)”" } ?? "Counts toward your limits, averages and insights")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                } icon: {
                    Image(systemName: record.oneOff == nil ? "cart.fill" : "airplane").foregroundStyle(Theme.brand)
                }
            }
            .tint(Theme.brand)
            .padding(14)
            .background(Theme.surface, in: .rect(cornerRadius: 16, style: .continuous))
            Text("Turn off for a trip or a one-time buy. It still counts as spent.")
                .font(.caption)
                .foregroundStyle(.tertiary)
                .padding(.horizontal, 4)
        }
    }

    private func setDayToDay(_ on: Bool) {
        withAnimation(.snappy) {
            record.flexible = on
            if on {
                record.oneOff = nil
            } else if record.oneOff == nil {
                let name = String(record.title.trimmingCharacters(in: .whitespacesAndNewlines).prefix(60))
                record.oneOff = name.isEmpty ? "One-off" : name
            }
        }
        try? context.save()
    }

    private func saveNote() {
        let clean = note.trimmingCharacters(in: .whitespacesAndNewlines)
        guard clean != (record.note ?? "") else { return }
        record.note = clean.isEmpty ? nil : clean
        try? context.save()
    }

    // MARK: Make repeating

    private var prefill: RuleEditor.Prefill {
        let o = offer
        let kind: RuleKind = isIn ? .income
            : record.category == "Subscriptions" ? .subscription
            : record.category == "Debt" ? .loanPayment
            : record.category == "Savings" ? .savingsTransfer : .bill
        let freq: Frequency = switch o?.frequency ?? .monthly { case .weekly: .weekly; case .biweekly: .biweekly; case .monthly: .monthly }
        return RuleEditor.Prefill(name: record.title, amountCents: o?.cents ?? record.amountCents, kind: kind,
                                  accountId: o?.accountId ?? record.accountId, next: o?.next ?? today.adding(months: 1),
                                  frequency: freq, varies: o?.varies ?? false)
    }
}

/// A small stat: a label, a value, a line under it.
struct StatTile: View {
    let title: String
    let value: String
    let sub: String
    var tone: Color = Theme.display

    var body: some View {
        VStack(spacing: 3) {
            Text(title).font(.caption2).foregroundStyle(.secondary)
            Text(value).font(.headline).monospacedDigit().foregroundStyle(tone).lineLimit(1).minimumScaleFactor(0.7)
            Text(sub).font(.caption2).foregroundStyle(.secondary).lineLimit(1).minimumScaleFactor(0.7)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 10)
        .background(Theme.background.opacity(0.6), in: .rect(cornerRadius: 14, style: .continuous))
    }
}

/// Bars over time: what happened (solid), this month so far and the rest (solid, then striped), what's
/// expected next (striped). Tapping one shows its amount and lists it below; it changes nothing.
struct HistoryBars: View {
    let bars: [History.Bar]
    let tint: Color
    @Binding var selected: String?

    var body: some View {
        let height: CGFloat = 120
        let top = CGFloat(max(1, bars.map(\.cents).max() ?? 1))
        let picked = bars.first { $0.key == selected }
        VStack(alignment: .leading, spacing: 10) {
            if let picked {
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Text(picked.title).font(.footnote.weight(.semibold)).foregroundStyle(.secondary)
                    Text(picked.kind == .ahead ? "~\(Format.dollars(picked.cents))" : Format.dollars(picked.cents))
                        .font(.headline).monospacedDigit().foregroundStyle(Theme.display)
                    if picked.kind == .now, let done = picked.doneCents {
                        Text("\(Format.dollars(done)) so far").font(.footnote).foregroundStyle(.secondary)
                    }
                }
                .contentTransition(.numericText())
            }
            HStack(alignment: .bottom, spacing: 8) {
                ForEach(bars) { bar in
                    let on = bar.key == selected
                    Button {
                        withAnimation(.snappy) { selected = bar.key }
                    } label: {
                        VStack(spacing: 6) {
                            column(bar, h: max(bar.cents > 0 ? 4 : 0, height * CGFloat(bar.cents) / top))
                                .frame(width: 22)
                                .opacity(selected == nil || on ? 1 : 0.45)
                                .shadow(color: on ? tint.opacity(0.45) : .clear, radius: 6)
                                .frame(height: height, alignment: .bottom)
                            Text(bar.label)
                                .font(.caption2.weight(on ? .bold : .regular))
                                .foregroundStyle(on ? .primary : .secondary)
                                .lineLimit(1)
                                .minimumScaleFactor(0.7)
                        }
                        .frame(maxWidth: .infinity)
                        .contentShape(.rect)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("\(bar.title): \(Format.dollars(bar.cents))")
                }
            }
            .sensoryFeedback(.selection, trigger: selected)
            HStack(spacing: 14) {
                key(Capsule().fill(tint), tint == Theme.inflow ? "Came in" : "Spent")
                if bars.contains(where: { $0.kind == .ahead || ($0.kind == .now && $0.cents > ($0.doneCents ?? 0)) }) { key(StripedCapsule(tint: tint), "Expected") }
            }
            .accessibilityElement(children: .combine)
        }
    }

    private func key(_ swatch: some View, _ label: String) -> some View {
        HStack(spacing: 5) {
            swatch.frame(width: 10, height: 10)
            Text(label).font(.caption2).foregroundStyle(.secondary)
        }
    }

    @ViewBuilder private func column(_ bar: History.Bar, h: CGFloat) -> some View {
        switch bar.kind {
        case .past:
            Capsule().fill(LinearGradient(colors: [tint, tint.opacity(0.55)], startPoint: .top, endPoint: .bottom)).frame(height: h)
        case .ahead:
            StripedCapsule(tint: tint).opacity(0.7).frame(height: h)
        case .now:
            let done = CGFloat(bar.doneCents ?? 0)
            let doneH = bar.cents > 0 ? h * done / CGFloat(bar.cents) : 0
            VStack(spacing: 2) {
                if h - doneH > 2 { StripedCapsule(tint: tint).frame(height: h - doneH - 2) }
                if doneH > 0 { Capsule().fill(tint).frame(height: doneH) }
            }
            .frame(height: h, alignment: .bottom)
        }
    }
}


/// "Was this for a plan?": every plan you could pair this charge with, the near ones first, then newest first, with search.
private struct PlanPicker: View {
    let near: [PlanResult]
    let rest: [PlanResult]
    let confirmMove: String?
    let pick: (PlanResult) -> Void
    @State private var query = ""
    @Environment(\.dismiss) private var dismiss

    private func matches(_ p: PlanResult) -> Bool {
        let q = query.trimmingCharacters(in: .whitespaces).lowercased()
        return q.isEmpty || p.title.lowercased().contains(q) || Format.shortDate(p.date).lowercased().contains(q)
    }

    var body: some View {
        let n = near.filter(matches), r = rest.filter(matches)
        NavigationStack {
            List {
                if !n.isEmpty { Section("Near this charge") { ForEach(n, id: \.eventId, content: row) } }
                if !r.isEmpty { Section(n.isEmpty ? "Plans, newest first" : "All plans") { ForEach(r, id: \.eventId, content: row) } }
            }
            .overlay {
                if n.isEmpty && r.isEmpty { ContentUnavailableView.search(text: query) }
            }
            .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Search plans")
            .navigationTitle("Which plan?")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } } }
        }
        .tint(Theme.brand)
    }

    private func row(_ p: PlanResult) -> some View {
        Button { pick(p) } label: {
            HStack(spacing: 12) {
                Glyph(style: CategoryStyle.of(p.category) ?? CategoryStyle.plan, size: 32)
                VStack(alignment: .leading, spacing: 2) {
                    Text(p.title).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.display).lineLimit(1)
                    if p.actual != nil {
                        Text(confirmMove == p.eventId ? "Tap again to move its charge here" : "Already has a charge")
                            .font(.caption).foregroundStyle(.secondary)
                    }
                }
                Spacer(minLength: 8)
                Text(Format.shortDate(p.date)).font(.footnote).foregroundStyle(.secondary).monospacedDigit()
            }
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
    }
}
