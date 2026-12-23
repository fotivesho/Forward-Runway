import SwiftUI
import RunwayKit

/// Add a plan, guided (plan-builder.tsx): start from the paycheck it comes out of (what's already committed
/// and what's free), pick what kind of plan it is (which brings in what you usually spend on it), pick a day
/// and an amount from suggestions, and see the answer before saving.
struct AddPlanSheet: View {
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            PlanStateReader { state in
                PlanBuilder(state: state) { dismiss() }
            }
            .background(Theme.background.ignoresSafeArea())
            .navigationTitle("Add a plan")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel", systemImage: "xmark") { dismiss() }
                }
            }
        }
        .tint(Theme.brand)
        .presentationDragIndicator(.visible)
        .presentationBackground(Theme.background)
    }
}

struct PlanBuilder: View {
    let state: PlanState
    let done: () -> Void

    static let kinds = ["Dining", "Entertainment", "Celebrations", "Travel", "Gifts", "Shopping", "Personal care", "Home", "Health", "Car", "Other"]
    static let placeholder: [String: String] = [
        "Dining": "Brunch, date night", "Entertainment": "Concert, movie, game", "Celebrations": "Birthday, shower, wedding",
        "Travel": "Weekend away, flights", "Gifts": "Birthday gift", "Shopping": "New jacket", "Personal care": "Haircut",
        "Home": "New lamp", "Health": "Dentist", "Car": "Oil change", "Other": "What is it?",
    ]
    static let label: [String: String] = ["Entertainment": "Events", "Celebrations": "Parties", "Personal care": "Self-care"]
    static let billKinds: Set<ItemKind> = [.bill, .subscription, .loanPayment, .expense, .cardPayment]

    @State private var periodIndex = 0
    @State private var kind: String?
    @State private var title = ""
    @State private var date: Day?
    @State private var amount: Decimal = 0
    @State private var amountTouched = false
    @State private var people = 1
    @State private var peopleTouched = false
    @State private var payWith = ""
    @State private var picked: AffordAction?
    @State private var preview: AffordCheck?

    private var today: Day { state.today }
    private var periods: [DayLimits.PayPeriodFree] { Array(state.limits.payPeriods.prefix(4)) }
    private var period: DayLimits.PayPeriodFree? { periods.indices.contains(periodIndex) ? periods[periodIndex] : periods.first }

    /// Words in the name fill in what they can ("with Sam" → 2 people, "at Lucia's" → that place).
    private var facts: PlanFacts { SmartEstimate.readTitle(title, fallbackCategory: kind) }

    private var estimate: PlanEstimate? {
        guard let kind else { return nil }
        var f = facts
        f.category = kind
        f.people = people
        let bias = PlanResults.bias(state.input, events: state.book.events, corrections: state.book.corrections)[kind] ?? 1
        // What your past plans with the same person or place ("with Sam", "at Osteria") really came to.
        let name = title.trimmingCharacters(in: .whitespaces)
        let learned = name.isEmpty ? nil : PlanResults.learnedCost(PlanResults.of(state.input, events: state.book.events, corrections: state.book.corrections, days: 180), title: name, location: nil)
        return SmartEstimate.estimate(f, SmartEstimate.spending(state.input), bias: bias, learned: learned)
    }

    /// What this paycheck already has to cover.
    private var committed: (pay: Cents, bills: Cents, savings: Cents, plans: [EventView], plansCents: Cents)? {
        guard let p = period else { return nil }
        var pay = 0, bills = 0, savings = 0
        for d in state.limits.forecast90.days where d.date >= p.start && d.date <= p.end {
            for it in d.items {
                if it.kind == .income && it.cashEffectCents > 0 { pay += it.cashEffectCents }
                else if it.kind == .savingsTransfer { savings -= it.cashEffectCents }
                // A purchase you already made (still pending) is everyday spending, not a bill (plan-builder.tsx).
                else if Self.billKinds.contains(it.kind) && it.cashEffectCents < 0 && !(it.source == .oneTime && it.date <= today) { bills -= it.cashEffectCents }
            }
        }
        let plans = state.views.filter { $0.event.date >= p.start && $0.event.date <= p.end && $0.event.decision != .skip && ($0.advice?.capCents ?? 0) > 0 }
        return (pay, bills, savings, plans, plans.reduce(0) { $0 + ($1.advice?.capCents ?? 0) })
    }

    /// Days you can pick in this pay period.
    private var days: [Day] {
        guard let p = period else { return [] }
        var out: [Day] = []
        var d = max(p.start, today)
        while d <= p.end {
            out.append(d)
            d = d.adding(days: 1)
        }
        return out
    }

    private var name: String {
        let t = title.trimmingCharacters(in: .whitespaces)
        if !t.isEmpty { return t }
        guard let kind else { return "" }
        return "\(kind == "Other" ? "Plan" : kind) plan"
    }

    private var request: AffordRequest? {
        guard amount > 0, amount.cents <= 5_000_000, let date else { return nil }
        return AffordRequest(amountCents: amount.cents, date: date, paymentAccountId: payWith.isEmpty ? nil : payWith)
    }

    private var check: AffordCheck? { request.map { Afford.check(state.context(), $0) } }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                if let p = period, let c = committed { periodSection(p, c) }
                kindSection
                if kind != nil { whenSection }
                answer
                if kind != nil {
                    Button(action: save) {
                        Text("Add “\(name.count > 24 ? String(name.prefix(24)) + "…" : name)”")
                            .font(.headline)
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 4)
                    }
                    .buttonStyle(.brand)
                    .tint(Theme.brand)
                    .disabled(date == nil)
                }
            }
            .padding(.horizontal, 16)
            .padding(.bottom, 32)
            .animation(.snappy, value: kind)
            .animation(.snappy, value: check?.verdict)
        }
        .scrollIndicators(.hidden)
        .scrollDismissesKeyboard(.interactively)
        .onChange(of: facts.people) { _, n in if !peopleTouched { people = n } }
        .onChange(of: estimate?.cents) { _, c in if let c, !amountTouched { amount = Decimal(cents: c) } }
        .onChange(of: periodIndex, initial: true) { pickDefaultDay() }
        .onChange(of: request) {
            picked = nil
            preview = nil
        }
    }

    /// The first weekend day in the period (most plans happen then), else the first day.
    private func pickDefaultDay() {
        let ds = days
        guard !ds.isEmpty else { return }
        if let date, ds.contains(date) { return }
        date = ds.first { $0.weekday == 5 || $0.weekday == 6 } ?? ds[0]
    }

    private func save() {
        guard let date else { return }
        PlanStore.add(title: name, date: date, cents: amount > 0 ? amount.cents : nil, paymentAccountId: payWith.isEmpty ? nil : payWith, category: kind)
        done()
    }

    // MARK: 1 · Which paycheck

    private func periodSection(_ p: DayLimits.PayPeriodFree, _ c: (pay: Cents, bills: Cents, savings: Cents, plans: [EventView], plansCents: Cents)) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            stepTitle("1", "From which paycheck")
            ChoiceChips(
                choices: periods.enumerated().map { i, p in
                    Choice(value: i, label: "\(i == 0 ? "Now" : Format.shortDate(p.start)) – \(Format.shortDate(p.end))", symbol: i == 0 ? "sun.max.fill" : "banknote.fill")
                },
                selection: $periodIndex
            )
            VStack(alignment: .leading, spacing: 10) {
                HStack(alignment: .firstTextBaseline) {
                    Text("Free to plan with").font(.subheadline).foregroundStyle(.secondary)
                    Spacer()
                    Text(Format.dollars(p.freeCents))
                        .scaledFont(30, weight: .bold, design: .serif)
                        .monospacedDigit()
                        .foregroundStyle(Theme.display)
                        .contentTransition(.numericText())
                }
                let segs: [(String, Cents, Color)] = [("Bills", c.bills, Theme.outflow), ("Savings", c.savings, Theme.warn), ("Plans", c.plansCents, Theme.info), ("Free", p.freeCents, Theme.brand),
                    // Nothing free: everyday needs still get a small amount a day (lean days), from the cushion (as on the website).
                    ("Needs (lean days)", p.freeCents > 0 ? 0 : Day.range(p.start, through: p.end).reduce(0) { $0 + (state.limits.baselineByDay[$1.iso] ?? 0) }, Theme.warn.opacity(0.6))].filter { $0.1 > 0 }
                let total = max(1, segs.reduce(0) { $0 + $1.1 })
                GeometryReader { g in
                    HStack(spacing: 2) {
                        ForEach(segs, id: \.0) { s in
                            Capsule().fill(s.2.gradient)
                                .frame(width: max(4, (g.size.width - CGFloat(segs.count - 1) * 2) * CGFloat(s.1) / CGFloat(total)))
                        }
                    }
                }
                .frame(height: 8)
                ViewThatFits(in: .horizontal) {
                    HStack(spacing: 12) { legends(p, c, segs) }
                    VStack(alignment: .leading, spacing: 4) { legends(p, c, segs) }
                }
            }
            .padding(16)
            .background(Theme.surface, in: .rect(cornerRadius: 22, style: .continuous))
        }
    }

    @ViewBuilder private func legends(_ p: DayLimits.PayPeriodFree, _ c: (pay: Cents, bills: Cents, savings: Cents, plans: [EventView], plansCents: Cents), _ segs: [(String, Cents, Color)]) -> some View {
        if c.pay > 0 { legend("Paycheck", c.pay, nil) }
        // Money left from before this paycheck, so the parts add up (plan-builder.tsx).
        let before = p.freeCents - (c.pay - c.bills - c.savings - c.plansCents)
        if c.pay > 0 && before >= 1_000 { legend("+ from before", before, nil) }
        // Free last, the same spare cash Budget shows (no per-day average that could differ from a day's limit).
        ForEach(segs, id: \.0) { s in legend(s.0, s.1, s.2) }
    }

    private func legend(_ label: String, _ cents: Cents, _ color: Color?) -> some View {
        HStack(spacing: 4) {
            if let color { Circle().fill(color).frame(width: 6, height: 6) }
            Text(label).foregroundStyle(.secondary)
            Text(Format.dollars(cents)).fontWeight(.semibold).monospacedDigit()
        }
        .font(.caption)
    }

    // MARK: 2 · What kind

    private var kindSection: some View {
        VStack(alignment: .leading, spacing: 10) {
            stepTitle("2", "What kind of plan")
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 8), count: 4), spacing: 8) {
                ForEach(Self.kinds, id: \.self) { k in
                    let on = kind == k
                    let style = k == "Other" ? CategoryStyle.plan : (CategoryStyle.of(k) ?? CategoryStyle.plan)
                    Button {
                        withAnimation(.snappy) { kind = k }
                    } label: {
                        VStack(spacing: 6) {
                            Glyph(style: on ? GlyphStyle(symbol: style.symbol, tint: Theme.onBrand) : style, size: 34)
                            Text(Self.label[k] ?? k)
                                .font(.caption2.weight(.semibold))
                                .lineLimit(1)
                                .minimumScaleFactor(0.8)
                                .foregroundStyle(on ? Theme.onBrand : Theme.display)
                        }
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 10)
                        .background(on ? AnyShapeStyle(style.tint.gradient) : AnyShapeStyle(Theme.surface), in: .rect(cornerRadius: 18, style: .continuous))
                        .shadow(color: on ? style.tint.opacity(0.3) : .clear, radius: 8, y: 3)
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(on ? .isSelected : [])
                }
            }
            .sensoryFeedback(.selection, trigger: kind)
            if let kind {
                profileCard(kind)
                    .id(kind)
                    .transition(.opacity.combined(with: .move(edge: .top)))
                HStack(spacing: 12) {
                    IconBadge(symbol: "pencil", tint: Theme.brand, size: 34)
                    TextField("Name it (optional)", text: $title, prompt: Text("Name it: \(Self.placeholder[kind] ?? "What is it?")").foregroundStyle(.tertiary))
                        .font(.body.weight(.semibold))
                        .submitLabel(.done)
                }
                .padding(14)
                .background(Theme.surface, in: .rect(cornerRadius: 18, style: .continuous))
            }
        }
    }

    private static let dowShort = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]

    /// What you usually spend on this kind of plan (plan-builder.tsx, from explore.ts profileCategory), and
    /// what's already planned of it this pay period.
    private func profileCard(_ kind: String) -> some View {
        let p = SmartEstimate.profileCategory(SmartEstimate.spending(state.input), today: today, kind)
        let same = committed?.plans.filter { $0.category == kind && $0.plannedCents > 0 } ?? []
        return VStack(alignment: .leading, spacing: 6) {
            if let p, p.count >= 3 {
                // The likely cost below already gives the amount; here it's how often and when (plan-builder.tsx).
                let often = p.perWeek >= 0.9 ? ", about \(Self.times(p.perWeek))× a week." : "."
                Group {
                    if estimate != nil {
                        Text("You spend on \(kind.lowercased()) \(p.perWeek >= 0.9 ? "about \(Self.times(p.perWeek))× a week" : "now and then").")
                    } else {
                        Text("You usually spend \(Text(Format.dollars(p.avgCents)).bold()) each time on \(kind.lowercased())\(often)")
                    }
                }
                .font(.subheadline)
                .foregroundStyle(Theme.display)
                let more = Self.usually(p, range: estimate == nil)
                if !more.isEmpty {
                    Text(more)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
            } else {
                Text("No \(kind.lowercased()) history yet, so here are typical amounts to start from.")
                    .font(.subheadline)
                    .foregroundStyle(Theme.display)
            }
            if !same.isEmpty {
                Text("Already planned this pay period: " + same.map { "\($0.event.title) (\(Format.dollars($0.plannedCents)))" }.joined(separator: ", "))
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .padding(.top, 2)
            }
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.brand.opacity(0.08), in: .rect(cornerRadius: 18, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(Theme.brand.opacity(0.25), lineWidth: 1))
    }

    /// "Usually $25–$60 · most on Fris · up 18% lately"
    private static func usually(_ p: CategoryProfile, range: Bool) -> String {
        var parts: [String] = []
        if range { parts.append("Usually \(Format.dollars(p.lowCents))–\(Format.dollars(p.highCents))") }
        if let d = p.busiestDow { parts.append("Most on \(dowShort[d])s") }
        if let t = p.trendPct, abs(t) > 0.1 { parts.append("\(t > 0 ? "Up" : "Down") \(abs(ForecastEngine.jsRound(t * 100)))% lately") }
        return parts.joined(separator: " · ")
    }

    /// 1.0 → "1", 2.34 → "2.3" (toFixed(1) without a trailing .0).
    private static func times(_ x: Double) -> String {
        let s = String(format: "%.1f", x)
        return s.hasSuffix(".0") ? String(s.dropLast(2)) : s
    }

    // MARK: 3 · When and how much

    private var whenSection: some View {
        VStack(alignment: .leading, spacing: 12) {
            stepTitle("3", "When and how much")
            ScrollViewReader { proxy in
                ScrollView(.horizontal) {
                    HStack(spacing: 6) {
                        ForEach(days, id: \.self) { d in dayTile(d).id(d) }
                    }
                    .padding(.vertical, 2)
                }
                .scrollIndicators(.hidden)
                .onAppear { if let date { proxy.scrollTo(date, anchor: .center) } }
            }
            .sensoryFeedback(.selection, trigger: date)
            PeopleStepper(value: Binding(get: { people }, set: { people = $0; peopleTouched = true }))
            if let estimate {
                EstimateCard(estimate: estimate, selected: amount.cents) { c in
                    amount = Decimal(cents: c)
                    amountTouched = true
                }
            }
            VStack(spacing: 14) {
                AmountField(caption: "About how much?", amount: Binding(get: { amount }, set: { amount = $0; amountTouched = true }))
                if !state.cards.isEmpty { PayWithSwitch(cards: state.cards, selection: $payWith) }
            }
            .padding(16)
            .background(Theme.surface, in: .rect(cornerRadius: 22, style: .continuous))
        }
        .transition(.opacity.combined(with: .move(edge: .bottom)))
    }

    private var dayCaps: [Day: DayCap] { Dictionary(state.limits.capDays().map { ($0.cap.date, $0.cap) }, uniquingKeysWith: { a, _ in a }) }

    private func dayTile(_ d: Day) -> some View {
        let on = date == d
        return Button { withAnimation(.snappy) { date = d } } label: {
            VStack(spacing: 2) {
                Text(d.date().formatted(.dateTime.weekday(.abbreviated)))
                    .font(.caption2)
                    .foregroundStyle(on ? Theme.onBrand.opacity(0.8) : .secondary)
                Text("\(d.dayOfMonth)")
                    .font(.headline)
                    .foregroundStyle(on ? Theme.onBrand : Theme.display)
                // Each day's limit as Today and Plan's days show it (budgets' pace included; plans aside).
                if let c = dayCaps[d] {
                    Text(Format.dollars(max(0, SpendToday.paceLimit(state.spend, today: state.today, date: d, base: c.baseCents, event: c.eventCents) - c.eventCents)))
                        .scaledFont(11, weight: .semibold)
                        .monospacedDigit()
                        .foregroundStyle(on ? Theme.onBrand.opacity(0.85) : .secondary)
                }
            }
            .frame(width: 56)
            .padding(.vertical, 8)
            .background(on ? AnyShapeStyle(Theme.brand.gradient) : AnyShapeStyle(Theme.surface), in: .rect(cornerRadius: 16, style: .continuous))
        }
        .buttonStyle(.plain)
    }

    // MARK: The answer

    @ViewBuilder private var answer: some View {
        if let check, let request {
            VStack(alignment: .leading, spacing: 14) {
                VerdictHero(check: check, title: name)
                MoneyCard(check: check, today: today, purchaseDay: request.date)
                OptionsList(check: check, picked: picked, preview: preview) { option in
                    withAnimation(.snappy) {
                        if picked == option {
                            picked = nil
                            preview = nil
                        } else {
                            picked = option
                            preview = Afford.preview(state.context(), request, option: option)
                        }
                    }
                }
            }
            .transition(.opacity.combined(with: .move(edge: .bottom)))
        } else if kind != nil {
            Label("Pick an amount to see if it fits before you save it.", systemImage: "hand.tap")
                .font(.subheadline)
                .foregroundStyle(.secondary)
                .padding(14)
                .frame(maxWidth: .infinity, alignment: .leading)
                .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(Theme.hairline, style: StrokeStyle(lineWidth: 1, dash: [5, 4])))
        }
    }

    private func stepTitle(_ n: String, _ text: String) -> some View {
        HStack(spacing: 8) {
            Text(n)
                .font(.caption.weight(.heavy))
                .foregroundStyle(Theme.onBrand)
                .frame(width: 20, height: 20)
                .background(Theme.brand.gradient, in: .circle)
            Text(text)
                .font(.footnote.weight(.semibold))
                .textCase(.uppercase)
                .tracking(0.6)
                .foregroundStyle(.secondary)
        }
    }
}
