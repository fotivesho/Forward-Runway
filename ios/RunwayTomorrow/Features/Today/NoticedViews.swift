import SwiftData
import SwiftUI
import RunwayKit

// "Noticed", as on the website (noticed-view.tsx): the few things worth knowing about your spending,
// ranked by the dollars at stake. Today shows the lead one as a single line; it opens the full list,
// and each one opens with the months and charges behind it, what to do about it, and "Useful?".
// What's noticed comes from the web's own logic (Noticed.of).

enum NoticedStyle {
    static func tint(_ n: Noticed) -> Color {
        switch n.tone {
        case "good": Theme.brand
        case "warn": Theme.warn
        default: Theme.display
        }
    }

    /// One shape for every value in a list (noticed-view.tsx shortStat): no "~", no "since March",
    /// and "$138 less" as a signed amount.
    static func shortStat(_ stat: String) -> String {
        var t = plainStat(stat)
        if let r = t.range(of: " since ") { t = String(t[..<r.lowerBound]) }
        if t.hasSuffix(" less") { return "\u{2212}" + String(t.dropLast(5)) }
        return t
    }

    /// The value without the "~" in front.
    static func plainStat(_ stat: String) -> String {
        stat.hasPrefix("~") ? String(stat.dropFirst()) : stat
    }

    /// "Haircut every ~3 mo" reads "Haircut, every 3 months"; no other "~" either (noticed-view.tsx tidyTitle).
    static func tidyTitle(_ title: String) -> String {
        var t = title
        if let r = t.range(of: " every ~") {
            let rest = t[r.upperBound...]
            let digits = rest.prefix(while: { $0.isNumber })
            let after = rest.dropFirst(digits.count)
            if !digits.isEmpty, after.hasPrefix(" mo") {
                let tail = after.dropFirst(3)
                let wordEnds = tail.first.map { !$0.isLetter && !$0.isNumber } ?? true
                if wordEnds { t = String(t[..<r.lowerBound]) + ", every \(digits) months" + String(tail) }
            }
        }
        return t.replacingOccurrences(of: "~", with: "")
    }

    /// The small dot before a list value: green or amber for a signed amount, none otherwise (noticed-view.tsx DOT).
    static func dot(_ n: Noticed) -> Color? {
        let v = shortStat(n.stat)
        guard v.hasPrefix("+") || v.hasPrefix("\u{2212}") || v.hasPrefix("-") else { return nil }
        switch n.tone {
        case "good": return Theme.brand
        case "warn": return Theme.warn
        default: return nil
        }
    }

    /// A category's own icon, or the web's names for the rest.
    static func glyph(_ n: Noticed) -> GlyphStyle {
        if let known = CategoryStyle.of(n.icon) { return known }
        switch n.icon {
        case "card": return CategoryStyle.card
        case "cash": return CategoryStyle.wallet
        case "income": return CategoryStyle.income
        case "plan": return CategoryStyle.plan
        case "save": return CategoryStyle.savings
        case "spend": return GlyphStyle(symbol: "sparkles", tint: Theme.brand)
        default: return CategoryStyle.other
        }
    }
}

// MARK: - The line on Today

/// The one thing worth knowing, a tap from the rest.
struct NoticedLine: View {
    let items: [Noticed]
    let open: () -> Void

    var body: some View {
        if let lead = items.first {
            Button(action: open) {
                HStack(spacing: 12) {
                    Glyph(style: NoticedStyle.glyph(lead), size: 36)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(NoticedStyle.tidyTitle(lead.title))
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(.primary)
                            .lineLimit(1)
                            .truncationMode(.tail)
                        Text(items.count > 1 ? "Noticed · \(items.count - 1) more" : "Noticed")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                    Spacer(minLength: 6)
                    Text(NoticedStyle.shortStat(lead.stat))
                        .font(.subheadline.weight(.semibold))
                        .monospacedDigit()
                        .foregroundStyle(.primary)
                        .lineLimit(1)
                        .fixedSize()
                    Image(systemName: "chevron.right")
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(.tertiary)
                }
                .padding(14)
                .background(Theme.surface, in: .rect(cornerRadius: 22, style: .continuous))
            }
            .buttonStyle(.plain)
            .accessibilityHint("Opens everything noticed")
        }
    }
}

// MARK: - The full list

struct NoticedSheet: View {
    let items: [Noticed]
    let today: Day

    @Environment(\.dismiss) private var dismiss
    @State private var showingInfo = false

    var body: some View {
        NavigationStack {
            ScrollView {
                NoticedSection(items: items, today: today)
                    .padding(20)
            }
            .scrollIndicators(.hidden)
            .background(Theme.background.ignoresSafeArea())
            .navigationTitle("Noticed")
            .navigationBarTitleDisplayMode(.inline)
            .navigationDestination(for: Noticed.self) { NoticedDetail(n: $0, today: today) }
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button("About", systemImage: "info.circle") { showingInfo = true }
                        .popover(isPresented: $showingInfo) {
                            Text("What stands out in your money right now, ranked by the dollars at stake. Tap one for the months and charges behind it and what you can do. Say if it was useful: the kinds you find useful come first next time.")
                                .font(.footnote)
                                .padding()
                                .frame(width: 290)
                                .presentationCompactAdaptation(.popover)
                        }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done", systemImage: "checkmark") { dismiss() }
                }
            }
        }
    }
}

/// Everything noticed: the lead one large, the rest a tap away. Each opens with NavigationLink
/// (the screen showing it registers `navigationDestination(for: Noticed.self)`).
struct NoticedSection: View {
    let items: [Noticed]
    let today: Day

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            if let lead = items.first {
                LeadCard(n: lead, today: today)
                if items.count > 1 {
                    SurfaceCard {
                        ForEach(Array(items.dropFirst().enumerated()), id: \.element.id) { i, n in
                            if i > 0 { Divider().padding(.leading, 62) }
                            NavigationLink(value: n) { row(n) }
                                .buttonStyle(.plain)
                        }
                    }
                }
            } else {
                empty
            }
        }
    }

    private func row(_ n: Noticed) -> some View {
        HStack(spacing: 12) {
            Glyph(style: NoticedStyle.glyph(n), size: 34)
            Text(NoticedStyle.tidyTitle(n.title))
                .font(.subheadline.weight(.semibold))
                .lineLimit(1)
                .truncationMode(.tail)
            Spacer(minLength: 8)
            HStack(spacing: 6) {
                if let dot = NoticedStyle.dot(n) { Circle().fill(dot).frame(width: 6, height: 6) }
                Text(NoticedStyle.shortStat(n.stat))
                    .font(.subheadline.weight(.semibold))
                    .monospacedDigit()
                    .foregroundStyle(.primary)
                    .lineLimit(1)
            }
            .fixedSize()
            Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(.tertiary)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
        .contentShape(.rect)
    }

    private var empty: some View {
        VStack(spacing: 10) {
            Image(systemName: "lightbulb.max.fill").font(.largeTitle).foregroundStyle(Theme.brand)
            Text("Insights show up here").font(.headline)
            Text("Nothing stands out right now. With a few weeks of spending, we point out habits that changed, what's run high for months and what you're doing well.")
                .font(.subheadline)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
        }
        .padding(28)
        .frame(maxWidth: .infinity)
        .background(Theme.surface, in: .rect(cornerRadius: 22, style: .continuous))
    }
}

/// The lead one, large, with its evidence right there.
private struct LeadCard: View {
    let n: Noticed
    let today: Day
    @State private var selected: String?

    var body: some View {
        let tint = NoticedStyle.tint(n)
        VStack(alignment: .leading, spacing: 14) {
            HStack(alignment: .top, spacing: 12) {
                Glyph(style: NoticedStyle.glyph(n), size: 44)
                VStack(alignment: .leading, spacing: 4) {
                    Text(n.title)
                        .font(.system(.title3, design: .serif).weight(.bold))
                        .foregroundStyle(Theme.display)
                        .fixedSize(horizontal: false, vertical: true)
                    Text(NoticedStyle.plainStat(n.stat))
                        .scaledFont(46, weight: .bold, design: .serif)
                        .monospacedDigit()
                        .foregroundStyle(tint)
                        .minimumScaleFactor(0.6)
                        .lineLimit(1)
                }
            }
            Text(n.detail)
                .font(.subheadline)
                .foregroundStyle(.secondary)
                .fixedSize(horizontal: false, vertical: true)
            if let bars = n.bars, bars.count > 1 {
                HistoryBars(bars: bars.map(\.historyBar), tint: n.tone == "good" ? Theme.brand : Theme.outflow, selected: $selected)
            }
            NoticedActions(n: n, today: today)
            NavigationLink(value: n) {
                Label("The details", systemImage: "chevron.right")
                    .font(.subheadline.weight(.semibold))
            }
            .buttonStyle(.glass)
        }
        .padding(20)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background {
            LinearGradient(colors: [tint.opacity(0.16), Theme.surface], startPoint: .topLeading, endPoint: .bottomTrailing)
                .clipShape(.rect(cornerRadius: 26, style: .continuous))
        }
        .overlay(RoundedRectangle(cornerRadius: 26, style: .continuous).strokeBorder(tint.opacity(0.25), lineWidth: 0.5))
    }
}

// MARK: - One, in full

/// One insight, in full: the number, why, the evidence, what to do, and was it useful.
struct NoticedDetail: View {
    let n: Noticed
    let today: Day

    @Environment(\.dismiss) private var dismiss
    @Query(sort: \TransactionRecord.dateISO, order: .reverse) private var transactions: [TransactionRecord]
    @Query(sort: \AccountRecord.sortOrder) private var accounts: [AccountRecord]
    @Query private var rules: [RuleRecord]
    @AppStorage(NoticedStore.key) private var memoryData = Data()
    @State private var selected: String?
    @State private var rated: Bool?

    /// The charges behind it: the ones it names, or this month's (or the picked month's) in its category or at its merchant.
    private var evidence: [TransactionRecord] {
        if let ids = n.txnIds, !ids.isEmpty {
            let wanted = Set(ids)
            return transactions.filter { wanted.contains($0.id) }
        }
        let month = String((selected ?? today.startOfMonth.iso).prefix(7))
        return Array(transactions.filter { t in
            guard t.directionRaw == "out", t.statusRaw == "posted", t.dateISO.hasPrefix(month) else { return false }
            if let m = n.merchant { return History.sameThing(t.title, m) }
            if let c = n.category { return (t.category ?? "") == c }
            return false
        }.prefix(12))
    }

    private var accountNames: [String: String] { Dictionary(accounts.map { ($0.id, $0.name) }, uniquingKeysWith: { a, _ in a }) }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                VStack(alignment: .leading, spacing: 10) {
                    HStack(spacing: 12) {
                        Glyph(style: NoticedStyle.glyph(n), size: 44)
                        Text(NoticedStyle.plainStat(n.stat))
                            .scaledFont(44, weight: .bold, design: .serif)
                            .monospacedDigit()
                            .foregroundStyle(NoticedStyle.tint(n))
                            .minimumScaleFactor(0.6)
                            .lineLimit(1)
                    }
                    Text(n.detail)
                        .font(.body)
                        .fixedSize(horizontal: false, vertical: true)
                }
                if let bars = n.bars, bars.count > 1 {
                    HistoryBars(bars: bars.map(\.historyBar), tint: n.tone == "good" ? Theme.brand : Theme.outflow, selected: $selected)
                        .padding(16)
                        .background(Theme.surface, in: .rect(cornerRadius: 22, style: .continuous))
                }
                if !evidence.isEmpty { charges }
                NoticedActions(n: n, today: today) { dismiss() }
                feedback
            }
            .padding(20)
        }
        .scrollIndicators(.hidden)
        .background(Theme.background.ignoresSafeArea())
        .navigationTitle(n.title)
        .navigationBarTitleDisplayMode(.inline)
        .navigationDestination(for: TransactionRecord.self) { t in
            TransactionDetail(record: t, all: transactions, accounts: accounts, rules: rules, today: today)
        }
    }

    private var charges: some View {
        VStack(alignment: .leading, spacing: 10) {
            SectionTitle(text: n.txnIds?.isEmpty == false ? "The charges" : selected != nil ? "That month" : "This month")
            SurfaceCard {
                ForEach(Array(evidence.enumerated()), id: \.element.id) { i, t in
                    if i > 0 { Divider().padding(.leading, 16) }
                    NavigationLink(value: t) {
                        HStack(spacing: 10) {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(t.title).font(.subheadline.weight(.medium)).lineLimit(1)
                                Text("\(Day(iso: t.dateISO)?.short ?? t.dateISO) · \(accountNames[t.accountId] ?? "")")
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                            }
                            Spacer(minLength: 8)
                            Text("−\(Format.dollars(t.amountCents))")
                                .font(.subheadline.weight(.semibold))
                                .monospacedDigit()
                                .foregroundStyle(Theme.outflow)
                            Image(systemName: "chevron.right").font(.caption.weight(.semibold)).foregroundStyle(.tertiary)
                        }
                        .padding(.horizontal, 16)
                        .padding(.vertical, 11)
                        .contentShape(.rect)
                    }
                    .buttonStyle(.plain)
                }
            }
        }
    }

    private var feedback: some View {
        HStack(spacing: 10) {
            if let rated {
                Label(rated ? "Thanks: more like this first." : "Got it: fewer like this.", systemImage: "checkmark.circle.fill")
                    .foregroundStyle(Theme.brand)
            } else {
                Text("Useful?").foregroundStyle(.secondary)
                Button { rate(true) } label: { Image(systemName: "hand.thumbsup") }
                    .buttonStyle(.glass)
                    .accessibilityLabel("Useful")
                Button { rate(false) } label: { Image(systemName: "hand.thumbsdown") }
                    .buttonStyle(.glass)
                    .accessibilityLabel("Not useful")
            }
            Spacer()
            Button("Hide 30 days", systemImage: "eye.slash") {
                var memory = NoticedStore.decode(memoryData)
                memory.snooze(n.id, days: 30, today: today)
                memoryData = NoticedStore.encode(memory)
                dismiss()
            }
            .foregroundStyle(.secondary)
        }
        .font(.footnote.weight(.semibold))
        .padding(.top, 10)
        .overlay(alignment: .top) { Rectangle().fill(Theme.hairline).frame(height: 0.5) }
        .sensoryFeedback(.success, trigger: rated)
    }

    private func rate(_ useful: Bool) {
        var memory = NoticedStore.decode(memoryData)
        memory.rate(n.kind, useful: useful)
        memoryData = NoticedStore.encode(memory)
        withAnimation(.smooth) { rated = useful }
    }
}

// MARK: - What to do about it

/// The one-tap answers on an insight: cap the category, exclude the charge, plan for it, say it's fine,
/// or go where it's fixed. Each one, once done, hides the insight (as on the website).
struct NoticedActions: View {
    let n: Noticed
    let today: Day
    var done: (() -> Void)? = nil

    @Environment(\.modelContext) private var context
    @Query private var budgets: [CategoryBudgetRecord]
    @Query private var transactions: [TransactionRecord]
    @Query(sort: \AccountRecord.sortOrder) private var accounts: [AccountRecord]
    @AppStorage(NoticedStore.key) private var memoryData = Data()
    @AppStorage("rt.tab") private var tab = "today"
    @AppStorage("rt.moneyPart") private var moneyPart = "budget"
    @State private var note: String?

    private var cashAccount: AccountRecord? {
        accounts.first { $0.isSpendable && !$0.archived && $0.kindRaw == AccountKind.checking.rawValue }
            ?? accounts.first { $0.isSpendable && !$0.archived }
    }

    var body: some View {
        if let note {
            Label(note, systemImage: "checkmark.circle.fill")
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(Theme.brand)
                .transition(.opacity)
        } else if hasAny {
            ScrollView(.horizontal) {
                HStack(spacing: 8) {
                    if let cap = n.cap {
                        button("Cap \(cap.category) at \(Format.dollars(cap.cents))", primary: true) { setCap(cap) }
                    }
                    ForEach(quicks, id: \.label) { q in
                        button(q.label, primary: q.primary == true) { run(q) }
                    }
                    ForEach(n.actions, id: \.path) { a in
                        button(a.label, primary: false) { go(a.path) }
                    }
                }
                .padding(.vertical, 2)
            }
            .scrollIndicators(.hidden)
        }
    }

    /// A plan needs an account to come out of; without one, that answer isn't offered.
    private var quicks: [Noticed.Quick] {
        (n.quick ?? []).filter { $0.kind != "plan" || cashAccount != nil }
    }

    private var hasAny: Bool { n.cap != nil || !quicks.isEmpty || !n.actions.isEmpty }

    @ViewBuilder private func button(_ title: String, primary: Bool, _ action: @escaping () -> Void) -> some View {
        if primary {
            Button(action: action) { Text(title).foregroundStyle(Theme.onBrand) }
                .font(.subheadline.weight(.semibold))
                .buttonStyle(.brand)
                .tint(Theme.brand)
        } else {
            Button(title, action: action)
                .font(.subheadline.weight(.semibold))
                .buttonStyle(.glass)
        }
    }

    private func setCap(_ cap: Noticed.Cap) {
        if let row = budgets.first(where: { $0.name == cap.category }) {
            row.monthlyCents = cap.cents
        } else {
            context.insert(CategoryBudgetRecord(name: cap.category, monthlyCents: cap.cents))
        }
        try? context.save()
        withAnimation(.smooth) { note = "\(cap.category) capped at \(Format.dollars(cap.cents))" }
    }

    private func run(_ q: Noticed.Quick) {
        switch q.kind {
        case "link":
            go(q.path ?? "")
            return
        case "exclude":
            guard let id = q.txnId, let t = transactions.first(where: { $0.id == id }) else { return }
            t.excluded = true
            try? context.save()
            finish("Excluded from spending", days: 3650)
        case "plan":
            guard let p = q.plan, let account = cashAccount else { return }
            // A planned one-off: it's in your forecast from now on.
            let r = TransactionRecord(id: UUID().uuidString, dateISO: p.date.iso, amountCents: p.cents, directionRaw: "out",
                                      accountId: account.id, title: p.title, statusRaw: TxnStatus.planned.rawValue)
            r.category = p.category
            r.isEstimate = true
            context.insert(r)
            try? context.save()
            finish("Added as a plan on \(p.date.short)", days: 3650)
        default:
            finish("Got it", days: q.days ?? 30)
        }
    }

    private func finish(_ message: String, days: Int) {
        var memory = NoticedStore.decode(memoryData)
        memory.snooze(n.id, days: days, today: today)
        memoryData = NoticedStore.encode(memory)
        withAnimation(.smooth) { note = message }
        done?()
    }

    /// The web's paths, on the phone: bills and the month live under Money.
    private func go(_ path: String) {
        moneyPart = path.contains("bills") ? "bills" : "budget"
        tab = "money"
    }
}

/// This week's digest (noticed-view.tsx DigestView): the top few insights as swipeable cards, each with its
/// time frame, the number, one sentence and a way in, ending on "You're caught up". The full list stays below.
struct DigestSection: View {
    let items: [Noticed]
    let today: Day
    /// Last week's forecast against what happened (patterns.ts weekCheck), first in the row.
    var checkIn: CheckIn? = nil
    @AppStorage(NoticedStore.key) private var memoryData = Data()

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text("This week").font(.headline)
                Text(items.isEmpty && checkIn == nil ? "quiet so far" : "\(items.count + (checkIn == nil ? 0 : 1)) \(items.count + (checkIn == nil ? 0 : 1) == 1 ? "thing" : "things") worth knowing")
                    .font(.footnote).foregroundStyle(.secondary)
            }
            ScrollView(.horizontal) {
                LazyHStack(spacing: 12) {
                    if let checkIn {
                        CheckInCard(c: checkIn).containerRelativeFrame(.horizontal) { w, _ in w * 0.86 }
                    }
                    ForEach(items) { n in
                        card(n).containerRelativeFrame(.horizontal) { w, _ in w * 0.86 }
                    }
                    caughtUp.containerRelativeFrame(.horizontal) { w, _ in w * 0.86 }
                }
                .scrollTargetLayout()
            }
            .scrollTargetBehavior(.viewAligned)
            .scrollIndicators(.hidden)
            .contentMargins(.horizontal, 0, for: .scrollContent)
        }
    }

    private func card(_ n: Noticed) -> some View {
        NavigationLink(value: n) {
            VStack(alignment: .leading, spacing: 10) {
                HStack(alignment: .top) {
                    Text(n.frame.uppercased()).font(.caption2.weight(.bold)).tracking(1).foregroundStyle(.secondary)
                    Spacer()
                    Menu {
                        Button("Snooze for a week", systemImage: "moon.zzz") { hide(n, useful: nil) }
                        Button("Not useful", systemImage: "hand.thumbsdown") { hide(n, useful: false) }
                    } label: {
                        Image(systemName: "ellipsis").font(.body.weight(.semibold)).foregroundStyle(.secondary)
                            .frame(width: 44, height: 32).contentShape(.rect)
                    }
                    .accessibilityLabel("More options")
                }
                HStack(spacing: 12) {
                    Glyph(style: NoticedStyle.glyph(n), size: 40)
                    Text(NoticedStyle.plainStat(n.stat)).scaledFont(28, weight: .semibold).monospacedDigit()
                        .foregroundStyle(NoticedStyle.tint(n)).lineLimit(2).minimumScaleFactor(0.7)
                }
                Text(n.title).font(.headline).foregroundStyle(.primary).multilineTextAlignment(.leading)
                Text(firstSentence(n.detail)).font(.subheadline).foregroundStyle(.secondary)
                    .lineLimit(3).multilineTextAlignment(.leading)
                Spacer(minLength: 0)
                Text("Tell me more").font(.subheadline.weight(.semibold)).foregroundStyle(Theme.brand)
            }
            .padding(18)
            .frame(maxWidth: .infinity, minHeight: 230, alignment: .topLeading)
            .background(
                LinearGradient(colors: [NoticedStyle.tint(n).opacity(0.12), .clear], startPoint: .topLeading, endPoint: .bottomTrailing),
                in: .rect(cornerRadius: 20, style: .continuous))
            .background(Theme.surface, in: .rect(cornerRadius: 20, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 20, style: .continuous).strokeBorder(Theme.hairline))
        }
        .buttonStyle(.plain)
    }

    private var caughtUp: some View {
        VStack(spacing: 10) {
            Image(systemName: "checkmark").font(.title3.weight(.bold)).foregroundStyle(Theme.brand)
                .frame(width: 44, height: 44).background(Theme.brand.opacity(0.15), in: .circle)
            Text("You're caught up").font(.system(.title2, design: .serif))
            Text("New ones show up as your week unfolds. Everything else is below.")
                .font(.subheadline).foregroundStyle(.secondary).multilineTextAlignment(.center)
        }
        .padding(18)
        .frame(maxWidth: .infinity, minHeight: 230)
        .overlay(RoundedRectangle(cornerRadius: 20, style: .continuous).strokeBorder(Theme.hairline, style: StrokeStyle(lineWidth: 1, dash: [5, 4])))
    }

    private func firstSentence(_ s: String) -> String {
        guard let r = s.range(of: ". ") else { return s }
        return String(s[..<r.lowerBound]) + "."
    }

    private func hide(_ n: Noticed, useful: Bool?) {
        var memory = NoticedStore.decode(memoryData)
        if useful == false { memory.rate(n.kind, useful: false) }
        memory.snooze(n.id, days: useful == false ? 3650 : 7, today: today)
        withAnimation(.smooth) { memoryData = NoticedStore.encode(memory) }
    }
}

/// What the weekly check-in card shows (noticed-view.tsx CheckIn): worked out off the main thread.
nonisolated struct CheckIn: Sendable, Hashable {
    let grade: Patterns.ForecastGrade
    let days: [Patterns.WeekCheck.DayCheck]
    let missDate: Day?
    let text: Patterns.CheckInText

    static func of(_ input: EngineInput, today: Day, plans: [PlanResult]) -> CheckIn? {
        guard let g = Patterns.grade(input, today: today), let c = Patterns.weekCheck(input, grade: g, plans: plans) else { return nil }
        return CheckIn(grade: g, days: c.days, missDate: c.miss?.date, text: Patterns.checkInText(g, c))
    }
}

/// The weekly check-in (noticed-view.tsx CheckInCard): what the forecast expected last week against what
/// you spent, day by day, and the day that ran over, with why. The forecast grading itself.
struct CheckInCard: View {
    let c: CheckIn

    private var top: Cents { max(1, c.days.map { max($0.expectedCents, $0.actualCents) }.max() ?? 1) }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .firstTextBaseline) {
                Text("WEEKLY CHECK-IN").font(.caption2.weight(.bold)).tracking(1).foregroundStyle(Theme.brand)
                Spacer()
                Text("\(c.grade.from.short) – \(c.grade.to.short)").font(.caption2).foregroundStyle(.secondary)
            }
            Text(c.text.headline).font(.system(.title2, design: .serif)).foregroundStyle(.primary)
            Text("The forecast expected \(Format.dollars(c.grade.expectedCents)) of everyday spending. You spent \(Format.dollars(c.grade.actualCents)).")
                .font(.footnote).foregroundStyle(.secondary)
            // Each day: what it expected (the pale bar) and what you spent (the solid one).
            HStack(alignment: .bottom, spacing: 6) {
                ForEach(c.days) { d in
                    VStack(spacing: 4) {
                        HStack(alignment: .bottom, spacing: 2) {
                            bar(d.expectedCents, Color.secondary.opacity(0.25))
                            bar(d.actualCents, d.date == c.missDate ? Theme.warn : Theme.brand)
                        }
                        .frame(height: 56, alignment: .bottom)
                        Text(String(Self.letters[d.date.weekday]))
                            .font(.caption2.weight(d.date == c.missDate ? .bold : .regular))
                            .foregroundStyle(d.date == c.missDate ? .primary : .secondary)
                    }
                    .frame(maxWidth: .infinity)
                }
            }
            .padding(.top, 4)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(c.days.map { "\(Self.names[$0.date.weekday]): expected \(Format.dollars($0.expectedCents)), spent \(Format.dollars($0.actualCents))" }.joined(separator: "; "))
            HStack(spacing: 12) {
                key(Color.secondary.opacity(0.25), "Expected")
                key(Theme.brand, "Spent")
            }
            .accessibilityHidden(true)
            if let miss = c.text.miss {
                Text(miss).font(.subheadline).foregroundStyle(.primary).padding(.top, 4)
            }
            if let note = c.text.note {
                Text(note).font(.footnote).foregroundStyle(.secondary)
            }
            Spacer(minLength: 0)
        }
        .padding(18)
        .frame(maxWidth: .infinity, minHeight: 230, alignment: .topLeading)
        .background(Theme.surface, in: .rect(cornerRadius: 20, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 20, style: .continuous).strokeBorder(Theme.hairline))
    }

    private static let letters = ["S", "M", "T", "W", "T", "F", "S"]
    private static let names = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]

    private func bar(_ cents: Cents, _ color: Color) -> some View {
        UnevenRoundedRectangle(topLeadingRadius: 3, topTrailingRadius: 3, style: .continuous)
            .fill(color)
            .frame(width: 6, height: cents > 0 ? max(6, 56 * CGFloat(cents) / CGFloat(top)) : 0)
    }

    private func key(_ color: Color, _ label: String) -> some View {
        HStack(spacing: 4) {
            RoundedRectangle(cornerRadius: 2).fill(color).frame(width: 6, height: 8)
            Text(label).font(.caption2).foregroundStyle(.secondary)
        }
    }
}
