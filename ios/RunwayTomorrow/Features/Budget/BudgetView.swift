import SwiftData
import SwiftUI
import RunwayKit

/// Budget, as on the website: one number (what's free after everything planned), one bar of the month
/// (gone, still planned, free), then Bills, Savings & debt and Everyday as sections that open and close.
/// The numbers come from the web's own math (Budget.month, a port of src/lib/view/budget-month.ts).
struct BudgetView: View {
    @Environment(\.modelContext) private var context
    @Query(sort: \AccountRecord.sortOrder) private var accounts: [AccountRecord]
    @Query private var rules: [RuleRecord]
    @Query private var transactions: [TransactionRecord]
    @Query private var statements: [StatementRecord]
    @Query private var goals: [GoalRecord]
    @Query private var overrides: [OverrideRecord]
    @Query private var transfers: [TransferRecord]
    @Query private var settingsRows: [SettingsRecord]
    @AppStorage(PlanStore.key) private var plansData = Data()
    @Query(sort: \CategoryBudgetRecord.name) private var budgets: [CategoryBudgetRecord]

    let today: Day

    @AppStorage("budget.open.bills") private var billsOpen = false
    @AppStorage("budget.open.save") private var saveOpen = false
    @AppStorage("budget.open.everyday") private var everydayOpen = true
    @State private var editing = false
    @State private var opened: BudgetMonth.Category?
    @State private var changing: BudgetMonth.Category?
    @State private var adding = false
    /// The month shown, in months from this one (as on the website: up to 12 back, 3 ahead).
    @State private var offset = 0
    @State private var forward = true
    @State private var drill: BudgetPart?
    @State private var addingPay = false
    /// Smart help's read of this month from the website (headline and a few category notes), when it's on.
    @State private var smart: SmartNotes.Budget?

    private var own: [String: Cents] {
        Dictionary(budgets.map { ($0.name, $0.monthlyCents) }, uniquingKeysWith: { _, last in last })
    }

    private var input: EngineInput {
        EngineMapping.input(today: today, accounts: accounts, rules: rules, transactions: transactions,
                            statements: statements, goals: goals, overrides: overrides, transfers: transfers, settings: settingsRows.first, plans: PlanStore.decode(plansData).events)
    }

    private var shownStart: Day { today.startOfMonth.adding(months: offset) }
    /// The month's numbers, worked out off the main thread whenever your money, budgets or plans change,
    /// so tapping around the screen doesn't redo the whole month each time.
    @State private var computed: BudgetMonth?
    /// Your plans, as Budget counts them (worked out off the main thread when your money or plans change).
    @State private var monthPlans: [Budget.MonthPlan] = []
    /// This month: today's number and how it's going (cash is the ceiling, the budget sets the pace).
    @State private var spend: SpendToday?
    /// Spare cash until payday and the payday (Money's bridge line, as on the website).
    @State private var spare: (cents: Cents, payday: Day)?
    /// The card bill and the month's budgets, as pills (the same ones as Plan).
    @State private var nudges: [BudgetPill] = []

    var body: some View {
        // Built once per render (it maps every transaction); the month itself is worked out off the main thread.
        let input = self.input
        let own = self.own
        let prefs = CloudSync.budgetPrefs()
        let monthKey = BudgetMonthKey(input: input, start: shownStart, own: own, plans: monthPlans, prefs: prefs)
        VStack(alignment: .leading, spacing: 14) {
            Group {
                if let m = computed, m.start == shownStart {
                    monthBody(m)
                } else {
                    // The month switcher keeps its corner while the month loads.
                    BudgetLoading()
                        .overlay(alignment: .topTrailing) {
                            MonthBar(offset: $offset, forward: $forward, start: shownStart, compact: true)
                                .padding(.top, 12).padding(.trailing, 6)
                        }
                }
            }
            .id(offset)
            .transition(.push(from: forward ? .trailing : .leading))
        }
        .clipped()
        .task(id: BudgetPlansKey(input: input, plans: plansData)) { monthPlans = await BudgetPlansKey.plans(input, PlanStore.decode(plansData)) }
        .task(id: monthKey) { computed = await monthKey.month() }
        .task(id: monthKey) {
            let book = PlanStore.decode(plansData)
            let month = input.today.date().formatted(.dateTime.month(.wide))
            let (s, sp, pills) = await Task.detached(priority: .userInitiated) { () -> (SpendToday, (cents: Cents, payday: Day)?, [BudgetPill]) in
                let limits = PlanStore.limits(input, book)
                let today = input.today
                let payday = limits.forecast90.days.first { $0.date > today && $0.items.contains { $0.kind == .income && $0.cashEffectCents > 0 } }?.date
                let sp: (cents: Cents, payday: Day)? = if let first = limits.payPeriods.first, let payday { (first.freeCents, payday) } else { nil }
                return (PlanStore.spendToday(input, limits, own: own, prefs: prefs), sp, Nudges.of(input, budgetDays: limits.budgetDays, usualByDay: limits.usualByDay, monthName: month))
            }.value
            withAnimation(.smooth) { spend = s; spare = sp; nudges = pills }
        }
        .task {
            let n = await CloudSync.shared.smartNotes(write: ["budget"])?.budget
            withAnimation(.smooth) { smart = n }
        }
        .sensoryFeedback(.selection, trigger: editing)
        .sensoryFeedback(.selection, trigger: offset)
        .navigationDestination(item: $drill) { part in
            BudgetDrill(part: part, offset: $offset, forward: $forward, today: today)
        }
        .sheet(isPresented: $addingPay) { RuleEditor(rule: nil, prefill: .blank(.income, accounts: accounts, today: today)) }
        .sheet(item: $opened) { c in
            if let m = computed {
                // Everyday spending only: repeating bills are in Fixed costs (the full picture is Activity's).
                let everyday = Budget.everydayOnly(input)
                let kept = Set(everyday.transactions.map(\.id))
                CategorySheet(category: c, month: m, history: CategoryHistory.of(CategoryHistory.report(everyday), category: c.category, frac: m.pace),
                              transactions: transactions.filter { kept.contains($0.id) }, tone: tone(c, m),
                              usualCents: ActivityMonth.of(input.transactions, today: today, rules: input.rules).usual.first { $0.category == c.category && $0.usualCents > 0 }?.usualCents) { cents in setBudget(c.category, cents) }
                    .presentationDetents([.medium, .large])
            }
        }
        .sheet(item: $changing) { c in
            BudgetAmountSheet(title: c.category, cents: c.budgetCents) { cents in setBudget(c.category, cents) }
                .presentationDetents([.height(320)])
        }
        .sheet(isPresented: $adding) {
            NewCategorySheet { name, cents in setBudget(name, cents) }
                .presentationDetents([.height(420)])
        }
    }

    @ViewBuilder private func monthBody(_ m: BudgetMonth) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            Group {
                if m.income.cents == 0 && m.mode != .past {
                    // No card to hold it yet, so the month switcher keeps its own row here (as on the website).
                    VStack(alignment: .leading, spacing: 14) {
                        MonthBar(offset: $offset, forward: $forward, start: shownStart)
                        StartWithPay { addingPay = true }
                    }
                } else {
                    VStack(spacing: 10) {
                        BudgetHero(month: m, top: MonthBar(offset: $offset, forward: $forward, start: shownStart, compact: true),
                                   groups: Autopilot.of(m, rules: rules.compactMap(EngineMapping.rule)).groups, verdict: m.mode == .now ? spend : nil,
                                   bridge: m.mode == .now ? spare.map { "Plus \(Format.dollars($0.cents)) spare cash until payday (\(Format.shortDate($0.payday))). Today's limit uses the lower of the two." } : nil) { drill = .income }
                        // The same nudges as Plan: the card bill against what cash can pay, and the month's budgets.
                        if m.mode == .now, !nudges.isEmpty { HStack { BudgetPillRow(pills: nudges); Spacer(minLength: 0) } }
                    }
                }
            }
            .padding(.bottom, 10)
            if offset == 0, let h = smart?.headline { SmartHelpNote(text: h) }
            if !m.bills.lines.isEmpty {
                FoldingSection(title: "Fixed costs", share: share(m.bills.cents, m), cents: m.bills.cents, open: $billsOpen) {
                    TriBar(spent: m.bills.done, planned: max(0, m.bills.cents - m.bills.done), budget: m.bills.cents, tint: Theme.barNeutral, solidPlanned: true)
                } content: {
                    lines(m.bills.lines, m, .bills)
                }
            }
            if !m.save.lines.isEmpty {
                FoldingSection(title: "Savings & debt", share: share(m.save.cents, m), cents: m.save.cents, open: $saveOpen) {
                    TriBar(spent: m.save.done, planned: max(0, m.save.cents - m.save.done), budget: m.save.cents, tint: Theme.barNeutral, solidPlanned: true)
                } content: {
                    lines(m.save.lines, m, .save)
                }
            }
            // The budgets themselves (the hero's "of $X"); spending past a budget is said beside it, as on the website.
            let everydayBudgets = m.everyday.categories.reduce(0) { $0 + $1.budgetCents }
            let everydayOver = m.everyday.cents - everydayBudgets
            let everydayShare = share(everydayBudgets, m)
            // As the website: the section's amount includes what's over, so Bills + Savings + Everyday add up to "planned".
            FoldingSection(title: "Everyday", share: everydayOver > 0 ? "\(Format.dollars(everydayBudgets)) budget + \(Format.dollars(everydayOver)) over" : everydayShare,
                           cents: everydayBudgets + max(0, everydayOver), open: $everydayOpen,
                           action: everydayOpen ? AnyView(editButton) : nil) {
                TriBar(spent: m.everyday.spent, planned: m.everyday.planned, budget: m.everyday.cents, tint: Theme.brandFill, pace: m.mode == .now ? m.pace : nil)
            } content: {
                ForEach(m.everyday.categories.filter { $0.oneOffRow == true || $0.budgetCents > 0 || $0.spentCents > 0 || !$0.planned.isEmpty }) { c in
                    if c.oneOffRow == true {
                        // The month's one-offs, as a quiet row of their own: nothing to set, nothing "over".
                        HStack(spacing: 12) {
                            Glyph(style: CategoryStyle.other, size: 34)
                            VStack(alignment: .leading, spacing: 2) {
                                Text("One-offs").font(.subheadline.weight(.semibold))
                                Text("Outside your budgets · cash covers these").font(.caption).foregroundStyle(.secondary)
                            }
                            Spacer(minLength: 8)
                            Text(Format.dollars(c.spentCents)).font(.subheadline.weight(.semibold)).monospacedDigit()
                        }
                        .padding(.horizontal, 16)
                        .padding(.vertical, 10)
                    } else {
                        CategoryRow(category: c, share: share(c.budgetCents, m), tone: tone(c, m), editing: editing, pace: m.mode == .now ? m.pace : nil,
                                    note: offset == 0 && !editing ? smart?.notes[c.category] : nil) {
                            if editing { changing = c } else { opened = c }
                        }
                    }
                }
                if editing {
                    Button { adding = true } label: {
                        Label("Add a category", systemImage: "plus")
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(Theme.brand)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(.horizontal, 16)
                            .padding(.vertical, 12)
                    }
                    .buttonStyle(.plain)
                }
            }
        }
    }

    private var editButton: some View {
        Button {
            withAnimation(.snappy) { editing.toggle() }
        } label: {
            Text(editing ? "Done" : "Edit")
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(editing ? Theme.onBrand : Theme.display)
                .padding(.horizontal, 14)
                .padding(.vertical, 7)
                .background(editing ? AnyShapeStyle(Theme.brandFill) : AnyShapeStyle(Theme.background), in: .capsule)
        }
        .buttonStyle(.plain)
    }

    private func lines(_ lines: [BudgetMonth.Line], _ m: BudgetMonth, _ part: BudgetPart) -> some View {
        ForEach(lines) { line in
            Button { drill = part } label: {
                HStack(spacing: 12) {
                    Glyph(style: CategoryStyle.of(line.category) ?? CategoryStyle.bill, size: 30)
                    Text(line.label)
                        .font(.subheadline)
                        .foregroundStyle(.primary)
                        .lineLimit(1)
                    Text(share(line.cents, m))
                        .font(.caption)
                        .monospacedDigit()
                        .foregroundStyle(.tertiary)
                    Spacer(minLength: 8)
                    if line.done {
                        Label("Paid", systemImage: "checkmark")
                            .labelStyle(.titleAndIcon)
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(Theme.brand)
                    } else if let d = line.date {
                        Text(Format.shortDate(d))
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                    Text(Format.dollars(line.cents))
                        .font(.subheadline.weight(.semibold))
                        .monospacedDigit()
                        .foregroundStyle(line.done ? .secondary : .primary)
                        .frame(minWidth: 64, alignment: .trailing)
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 9)
                .contentShape(.rect)
            }
            .buttonStyle(.plain)
        }
    }

    /// Percentages of pay read as noise beside the dollars (as on the website): rows show dollars only.
    private func share(_ cents: Cents, _ m: BudgetMonth) -> String { "" }

    /// Green on pace, amber ahead of pace, red over (the website's rule).
    private func tone(_ c: BudgetMonth.Category, _ m: BudgetMonth) -> Color {
        if c.freeCents < -50 { return Theme.warn }
        if m.mode == .now, Double(c.spentCents) > Double(c.budgetCents) * m.pace + max(2500, Double(c.budgetCents) * 0.1) { return Theme.warn }
        return Theme.brand
    }

    private func setBudget(_ name: String, _ cents: Cents) {
        if let row = budgets.first(where: { $0.name == name }) {
            row.monthlyCents = cents
        } else {
            context.insert(CategoryBudgetRecord(name: name, monthlyCents: cents))
        }
        try? context.save()
    }
}

// MARK: - Hero

/// Your pay as one bar (budget-screen.tsx PayBar): Autopilot in its group colours, then your budgets
/// (cream fills as you spend, a mint tick where you should be today), then what's not planned yet
/// (mint stripes). When plans add up to more than pay, the part past the pay line turns red.
private struct BudgetHero: View {
    /// The hero number grows with the reader's text size.
    @ScaledMetric(relativeTo: .largeTitle) var heroSize: CGFloat = 36
    let month: BudgetMonth
    /// The month switcher, small, in the card's top-right corner (budget-screen.tsx MonthBar compact).
    var top: MonthBar? = nil
    var groups: [Autopilot.Group] = []
    /// This month: how it's going and today's number (spend-today.ts).
    var verdict: SpendToday? = nil
    /// How budgets and spare cash relate (the website's Money bridge line).
    var bridge: String? = nil
    /// Opens Income.
    var openIncome: () -> Void = {}
    /// The pay bar and its key, one tap away (as on the website): the card leads with one number and one line.
    @State private var showBar = false
    @State private var showBridge = false

    private static let mid = AutoColor.cream
    private static let over = Theme.warn
    private static let line = Theme.hairline
    private static let sage = Color(red: 0.31, green: 0.478, blue: 0.369)

    var body: some View {
        let income = month.income.cents
        let auto = month.bills.cents + month.save.cents
        let budgets = month.everyday.cents
        let spent = month.mode == .plan ? 0 : month.everyday.spent
        let planned = auto + budgets
        let free = income - planned
        let balanced = abs(free) < 500
        // Over (or not planned) from the rounded numbers on screen, so it matches Bills to the dollar (as on the website).
        let wholeC: (Cents) -> Cents = { Cents(ForecastEngine.jsRound(Double($0) / 100)) * 100 }
        let freeW = wholeC(income) - wholeC(auto) - wholeC(budgets)
        let spentIn = min(spent, budgets)
        // Plans still ahead are spoken for: left is what the rows below add up to, as on the website.
        let aheadIn = month.mode == .plan ? 0 : min(month.everyday.planned, max(0, budgets - spentIn))
        // Left is the rows' own sum: a category past its budget (spent plus plans) counts against it, as on the website.
        let overInRows = month.mode == .plan ? 0 : month.everyday.categories.reduce(0) { $0 + max(0, $1.spentCents + $1.plannedCents - $1.budgetCents) }
        let net = budgets - spent - aheadIn - overInRows
        let leftIn = max(0, net)
        // Spent past a category's budget: part of "planned", so it gets its own piece, as on the website.
        let overIn = max(0, min(overInRows, budgets - spentIn - aheadIn - leftIn))
        let aheadColor = Color(red: 0.561, green: 0.722, blue: 0.871).opacity(0.8)
        let total = Double(max(income, planned, 1))
        let incomeAt = Double(income) / total
        let worst = month.everyday.categories.map { ($0.category, $0.spentCents - $0.budgetCents) }.filter { $0.1 > 50 }.max { $0.1 < $1.1 }
        let ahead = month.mode == .now && Double(month.everyday.spent) > Double(budgets) * month.pace + max(2500, Double(budgets) * 0.05)
        // One colour per meaning; the key lists them in the bar's order.
        // One green family: bills deep sage, spent mint, left a mint tint; what's not planned is cream stripes.
        let billsColor = Self.sage
        let spentColor = AutoColor.yours
        let leftColor = AutoColor.yours.opacity(0.22)
        let freeColor = AutoColor.cream.opacity(0.55)
        VStack(alignment: .leading, spacing: 0) {
            // The one answer. This month: how it's going. Another month: does your pay cover it?
            if let v = verdict, v.status != .none {
                // The month at a glance: spent against budget, and one word for how it's going.
                // One word for how spending is going; planned past your pay gets its own plain line under the number.
                // "On track" can't sit over a line saying you'll run past your pay: then the one word says so.
                let pastPay = v.status == .onTrack && free < 0 && !balanced
                let headColor = pastPay ? AutoColor.yours : Self.color(v.status)
                HStack(spacing: 6) {
                    Circle().fill(headColor).frame(width: 8, height: 8)
                    Text(pastPay ? "Bills and plans covered" : Self.title(v.status))
                        .font(.caption.weight(.bold))
                        .lineLimit(1)
                        .minimumScaleFactor(0.75)
                    if bridge != nil {
                        Button { showBridge = true } label: {
                            Image(systemName: "info.circle").font(.footnote).foregroundStyle(.secondary)
                        }
                        .buttonStyle(.plain)
                        .frame(minWidth: 44, minHeight: 32)
                        .contentShape(.rect)
                        .accessibilityLabel("About left to spend")
                        .alert("Left to spend", isPresented: $showBridge) {
                            Button("OK", role: .cancel) {}
                        } message: {
                            Text("What your budgets still have left this month, after spending and plans.\n\n\(bridge ?? "")\n\nThe tick on each bar shows an even pace. If you're past it, you're spending faster than that pace.")
                        }
                    }
                }
                .foregroundStyle(headColor)
                // Level with the month switcher in the corner, and clear of it.
                .frame(minHeight: 32)
                .padding(.trailing, top == nil ? 0 : 118)
                // Calm first: what's left to spend; how far budgets run past pay is the small line under it (as on the website).
                let overPay = pastPay && net >= 0
                Text("\(Text(Format.dollars(abs(net))).font(.system(size: heroSize, weight: .heavy)).foregroundStyle(net < 0 ? Self.over : AutoColor.cream)) \(Text(net < 0 ? "over budget" : "left to spend").font(.system(size: heroSize * 16 / 44, weight: .heavy)).foregroundStyle(AutoColor.soft))")
                    .monospacedDigit()
                    .contentTransition(.numericText())
                    .padding(.top, 10)
                if overPay {
                    Text("\(Format.dollars(-freeW)) of budgets past your pay")
                        .font(.footnote)
                        .foregroundStyle(AutoColor.soft)
                }
            } else if balanced {
                Text("All your pay is planned")
                    .scaledFont(28, design: .serif)
                    .foregroundStyle(AutoColor.yours)
            } else {
                Text("\(Text(Format.dollars(abs(freeW))).font(.system(size: 34, weight: .heavy))) \(Text(free > 0 ? (month.mode == .past ? "left over" : "not planned yet") : "over your income").font(.system(size: 20, weight: .heavy)))")
                    .monospacedDigit()
                    .foregroundStyle(free > 0 ? AutoColor.yours : Self.over)
                    .contentTransition(.numericText())
            }
            Button(action: openIncome) {
                if verdict.map({ $0.status != .none }) == true && free < 0 && !balanced {
                    // Two ideas, linked: how spending is going, and what's planned against pay.
                    let calm = verdict?.status == .onTrack && net >= 0
                    Text("\(calm ? "Every bill and plan is covered. Budgets add up to more than your" : "Bills, budgets and plans are running \(Format.dollars(-freeW)) ahead of your") \(Text(Format.dollars(income)).underline()) pay\(calm ? ", so lower one by \(Format.dollars(-freeW)) to fit." : ".")")
                        .font(.caption)
                        .foregroundStyle(AutoColor.soft)
                        .multilineTextAlignment(.leading)
                } else if verdict.map({ $0.status != .none }) == true && !balanced && free > 0 {
                    // One short line: on track with money still unplanned, that's the thing to say.
                    Text("\(Format.dollars(freeW)) not planned yet")
                        .font(.footnote.weight(.semibold))
                        .monospacedDigit()
                        .foregroundStyle(AutoColor.yours)
                        .lineLimit(1)
                } else {
                    Text("\(Text("\(Format.dollars(income)) in").underline(color: AutoColor.soft.opacity(0.5))) · \(Format.dollars(wholeC(auto) + wholeC(budgets))) planned")
                        .font(.footnote)
                        .monospacedDigit()
                        .foregroundStyle(AutoColor.soft)
                        .lineLimit(1)
                }
            }
            .buttonStyle(.plain)
            .padding(.top, verdict.map { $0.status != .none } == true ? 12 : 6)
            Button {
                withAnimation(.snappy) { showBar.toggle() }
            } label: {
                HStack(spacing: 4) {
                    Text("See where your pay goes")
                    Image(systemName: "chevron.down").rotationEffect(.degrees(showBar ? 180 : 0))
                }
                .font(.caption.weight(.semibold))
                .foregroundStyle(Self.mid)
                .frame(minHeight: 36)
            }
            .buttonStyle(.plain)
            .padding(.top, 6)
            if showBar {
            GeometryReader { geo in
                let W = geo.size.width
                ZStack(alignment: .leading) {
                    HStack(spacing: 2) {
                        if auto > 0 { Rectangle().fill(billsColor).frame(width: max(0, W * Double(auto) / total - 2)) }
                        if spentIn > 0 { Rectangle().fill(spentColor).frame(width: max(0, W * Double(spentIn) / total - 2)) }
                        if aheadIn > 0 { Rectangle().fill(aheadColor).frame(width: max(0, W * Double(aheadIn) / total - 2)) }
                        if leftIn > 0 { Rectangle().fill(leftColor).frame(width: max(0, W * Double(leftIn) / total - 2)) }
                        if overIn > 0 { Rectangle().fill(Self.over).frame(width: max(0, W * Double(overIn) / total - 2)) }
                        if free > 0 && !balanced { Hatch(color: freeColor) }
                    }
                    .frame(width: W, alignment: .leading)
                    .clipShape(.rect(cornerRadius: 8, style: .continuous))
                    if free < 0 && !balanced {
                        Hatch(color: Self.over).opacity(0.9)
                            .frame(width: W * (1 - incomeAt))
                            .clipShape(UnevenRoundedRectangle(bottomTrailingRadius: 8, topTrailingRadius: 8))
                            .offset(x: W * incomeAt)
                        Rectangle().fill(AutoColor.cream).frame(width: 2).padding(.vertical, -6).offset(x: W * incomeAt - 1)
                    }
                }
            }
            .frame(height: 26)
            .padding(.top, 8)
            .accessibilityElement()
            .accessibilityLabel("Income \(Format.dollars(income)): bills and savings \(Format.dollars(auto)), spent \(Format.dollars(spentIn)), plans ahead \(Format.dollars(aheadIn)), left to spend \(Format.dollars(leftIn)), \(free >= 0 ? "\(Format.dollars(free)) not planned" : "\(Format.dollars(-free)) over your income")")
            // The key in whole dollars that add up exactly: any rounding lands on "left to spend", the one
            // piece no other screen totals, so fixed & savings still matches Bills (as on the website).
            let whole: (Cents) -> Cents = { Cents(ForecastEngine.jsRound(Double($0) / 100)) * 100 }
            let everydayW = whole(spentIn + aheadIn + leftIn + overIn)
            let keySum = whole(auto) + everydayW
            let leftShown = max(0, everydayW - whole(spentIn) - whole(aheadIn) - whole(overIn))
            Grid(alignment: .leading, horizontalSpacing: 16, verticalSpacing: 6) {
                GridRow {
                    key(billsColor, "Fixed & savings", auto)
                    key(spentColor, "Spent", spentIn)
                }
                if aheadIn > 0 {
                    GridRow {
                        key(aheadColor, "Plans ahead", aheadIn)
                        key(leftColor, "Left to spend", leftShown)
                    }
                }
                GridRow {
                    if aheadIn == 0 { key(leftColor, "Left to spend", leftShown) }
                    // Past your pay is said on the total line below, not as another piece of the bar.
                    if !balanced && free > 0 { key(freeColor, month.mode == .past ? "Left over" : "Not planned", freeW, stripes: true) }
                }
                if overIn > 0 {
                    GridRow { key(Self.over, "Over after plans", overIn) }
                }
            }
            .font(.caption)
            .foregroundStyle(Self.mid)
            .padding(.top, 12)
            // The sum, said once, so the key visibly adds up to the number on top (as on the website).
            Divider().overlay(Self.line).padding(.top, 8)
            Text("Together \(Format.dollars(keySum)) against \(Format.dollars(income)) pay\(balanced ? "" : free < 0 ? " · \(Format.dollars(-freeW)) over" : " · \(Format.dollars(freeW)) not planned")")
                .font(.caption)
                .monospacedDigit()
                .foregroundStyle(AutoColor.soft)
                .padding(.top, 6)
            }
            if month.mode != .plan && (month.mode == .now || worst != nil) && verdict.map({ $0.status != .none }) != true {
                Divider().overlay(Self.line).padding(.vertical, 10)
                Text(noteText(ahead: ahead, worst: worst))
                    .font(.footnote)
                    .foregroundStyle(AutoColor.soft)
            }
        }
        .foregroundStyle(AutoColor.cream)
        .padding(18)
        // Without the status line, the headline starts under the month switcher.
        .padding(.top, top != nil && verdict.map({ $0.status != .none }) != true ? 34 : 0)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(AutoColor.ink, in: .rect(cornerRadius: 28, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 28, style: .continuous).strokeBorder(Theme.hairline))
        .overlay(alignment: .topTrailing) {
            if let top { top.padding(.top, 12).padding(.trailing, 6) }
        }
    }

    private static func title(_ s: SpendToday.Status) -> String {
        switch s {
        case .onTrack: "Spending on track"
        case .hot: "Spending is tight"
        case .over: "Over budget"
        case .tight: "Cash is tight"
        case .none: ""
        }
    }

    private static func color(_ s: SpendToday.Status) -> Color {
        switch s {
        case .onTrack, .none: AutoColor.yours
        case .hot: Theme.warn
        case .over, .tight: over
        }
    }

    private func noteText(ahead: Bool, worst: (String, Cents)?) -> AttributedString {
        var out = AttributedString()
        if month.mode == .now {
            out += AttributedString("Spending is ")
            var p = AttributedString(ahead ? "ahead of pace" : "on pace")
            p.foregroundColor = ahead ? Theme.warn : AutoColor.yours
            p.inlinePresentationIntent = .stronglyEmphasized
            out += p
            out += AttributedString(" for this point in the month.")
        }
        if let worst { out += AttributedString(" \(worst.0) is \(Format.dollars(worst.1)) over.") }
        return out
    }

    /// One line of the key: its swatch (striped where the bar is striped), name and amount.
    private func key(_ c: Color, _ label: String, _ cents: Cents, stripes: Bool = false) -> some View {
        HStack(spacing: 6) {
            Group {
                if stripes { Hatch(color: c) } else { c }
            }
            .frame(width: 10, height: 10)
            .clipShape(.rect(cornerRadius: 3))
            Text(label).lineLimit(1)
            Spacer(minLength: 4)
            Text(Format.dollars(cents)).fontWeight(.semibold).monospacedDigit()
        }
    }
}

extension BudgetHero {
    fileprivate func legend(still: Cents, free: Cents) -> [FlowLegend.Item] {
        var items: [FlowLegend.Item] = []
        if month.goneCents > 0 { items.append(FlowLegend.Item(kind: .solid, text: "\(Format.dollars(month.goneCents)) gone")) }
        if still > 0 { items.append(FlowLegend.Item(kind: .striped, text: "\(Format.dollars(still)) planned")) }
        if free > 0 { items.append(FlowLegend.Item(kind: .dashed, text: "\(Format.dollars(free)) \(month.mode == .past ? "left" : "free")")) }
        return items
    }
}

/// Gone, still planned, free: three parts of one bar, sized by amount.
private struct MonthStack: View {
    let gone: Cents
    let still: Cents
    let free: Cents

    var body: some View {
        GeometryReader { geo in
            let parts = [gone, still, free].filter { $0 > 0 }
            let gaps = CGFloat(max(0, parts.count - 1)) * 3
            let total = CGFloat(max(1, gone + still + free))
            let w: (Cents) -> CGFloat = { c in max(6, (geo.size.width - gaps) * CGFloat(c) / total) }
            HStack(spacing: 3) {
                if gone > 0 { Capsule().fill(Theme.brandFill).frame(width: w(gone)) }
                if still > 0 { StripedCapsule(tint: Theme.brand).frame(width: w(still)) }
                if free > 0 {
                    Capsule().strokeBorder(Theme.brand.opacity(0.6), style: StrokeStyle(lineWidth: 1, dash: [3, 3]))
                        .frame(maxWidth: .infinity)
                }
            }
        }
        .accessibilityElement()
        .accessibilityLabel("\(Format.dollars(gone)) gone, \(Format.dollars(still)) still planned, \(Format.dollars(free)) free")
    }
}

/// The key under the hero bar: what each kind of fill means.
private struct FlowLegend: View {
    struct Item: Hashable {
        enum Kind { case solid, striped, dashed }
        let kind: Kind
        let text: String
    }

    let items: [Item]

    var body: some View {
        HStack(spacing: 14) {
            ForEach(items, id: \.self) { item in
                HStack(spacing: 6) {
                    swatch(item.kind).frame(width: 10, height: 10)
                    Text(item.text)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                        .minimumScaleFactor(0.8)
                }
            }
        }
    }

    @ViewBuilder private func swatch(_ kind: Item.Kind) -> some View {
        switch kind {
        case .solid: RoundedRectangle(cornerRadius: 3).fill(Theme.brandFill)
        case .striped: StripedCapsule(tint: Theme.brand, corner: 3)
        case .dashed: RoundedRectangle(cornerRadius: 3).strokeBorder(Theme.brand.opacity(0.7), style: StrokeStyle(lineWidth: 1, dash: [2, 2]))
        }
    }
}

// MARK: - Bars

/// Already planned, not yet gone: diagonal stripes in the row's colour.
struct StripedCapsule: View {
    let tint: Color
    var corner: CGFloat? = nil

    var body: some View {
        Canvas { ctx, size in
            ctx.fill(Path(CGRect(origin: .zero, size: size)), with: .color(tint.opacity(0.28)))
            var x: CGFloat = -size.height
            while x < size.width + size.height {
                var p = Path()
                p.move(to: CGPoint(x: x, y: size.height))
                p.addLine(to: CGPoint(x: x + size.height, y: 0))
                ctx.stroke(p, with: .color(tint), lineWidth: 2)
                x += 5
            }
        }
        .clipShape(corner.map { AnyShape(RoundedRectangle(cornerRadius: $0)) } ?? AnyShape(Capsule()))
    }
}

/// Spent (solid), planned (striped), the rest empty; a tick for where today is in the month.
struct TriBar: View {
    let spent: Cents
    let planned: Cents
    let budget: Cents
    let tint: Color
    var pace: Double? = nil
    var height: CGFloat = 8
    /// Draw the planned part as a soft solid rather than stripes (bills still to come).
    var solidPlanned = false

    var body: some View {
        GeometryReader { geo in
            let scale = CGFloat(max(budget, spent + planned, 1))
            let w = geo.size.width
            ZStack(alignment: .leading) {
                Capsule().fill(Theme.hairline.opacity(0.7))
                HStack(spacing: 2) {
                    if spent > 0 { Capsule().fill(tint).frame(width: max(4, w * CGFloat(spent) / scale)) }
                    if planned > 0 {
                        Group {
                            if solidPlanned { Capsule().fill(tint.opacity(0.3)) } else { StripedCapsule(tint: tint) }
                        }
                        .frame(width: max(4, w * CGFloat(planned) / scale))
                    }
                }
                // Where an even pace would have you today; only while the bar is to budget scale (not once over).
                if let pace, pace > 0, pace < 1, spent + planned <= budget {
                    Capsule().fill(Color.primary.opacity(0.45))
                        .frame(width: 2, height: height + 6)
                        .offset(x: w * CGFloat(pace) - 1)
                }
            }
        }
        .frame(height: height)
        .animation(.smooth, value: spent + planned + budget)
    }
}

// MARK: - Sections

/// A section that opens and closes: name and share of income, the total, one thin bar.
private struct FoldingSection<Bar: View, Content: View>: View {
    let title: String
    let share: String
    let cents: Cents
    @Binding var open: Bool
    var action: AnyView? = nil
    @ViewBuilder let bar: Bar
    @ViewBuilder let content: Content

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 10) {
                Button {
                    withAnimation(.snappy(duration: 0.3)) { open.toggle() }
                } label: {
                    HStack(spacing: 12) {
                        Image(systemName: "chevron.right")
                            .font(.caption.weight(.bold))
                            .foregroundStyle(.tertiary)
                            .rotationEffect(.degrees(open ? 90 : 0))
                        VStack(alignment: .leading, spacing: 8) {
                            HStack(alignment: .firstTextBaseline) {
                                Text(title)
                                    .font(.body.weight(.semibold))
                                    .foregroundStyle(.primary)
                                if !share.isEmpty {
                                    Text(share)
                                        .font(.footnote.weight(.medium))
                                        .monospacedDigit()
                                        .foregroundStyle(.tertiary)
                                }
                                Spacer(minLength: 8)
                                Text(Format.dollars(cents))
                                    .font(.body.weight(.semibold))
                                    .monospacedDigit()
                                    .foregroundStyle(.primary)
                            }
                            bar
                        }
                    }
                    .contentShape(.rect)
                }
                .buttonStyle(.plain)
                .sensoryFeedback(.selection, trigger: open)
                if let action { action }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 14)
            if open {
                Divider().overlay(Theme.hairline)
                VStack(spacing: 0) { content }
                    .padding(.vertical, 4)
                    .transition(.opacity.combined(with: .move(edge: .top)))
            }
        }
        .background(Theme.surface, in: .rect(cornerRadius: 28, style: .continuous))
        .clipShape(.rect(cornerRadius: 28, style: .continuous))
    }
}

/// One everyday category: name and share, what's free (or the budget while editing), one thin bar.
private struct CategoryRow: View {
    let category: BudgetMonth.Category
    let share: String
    let tone: Color
    let editing: Bool
    var pace: Double? = nil
    /// Smart help's few words on it this month, if any.
    var note: String? = nil
    let tap: () -> Void

    /// Over is amber, whether it's spent or only planned (as on the website).
    private var overTint: Color { Theme.warn }

    var body: some View {
        Button(action: tap) {
            VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 12) {
                Glyph(style: CategoryStyle.of(category.category) ?? CategoryStyle.other, size: 34)
                VStack(alignment: .leading, spacing: 7) {
                    HStack(alignment: .firstTextBaseline) {
                        Text(category.category)
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(.primary)
                            .lineLimit(1)
                        Text(share)
                            .font(.caption)
                            .monospacedDigit()
                            .foregroundStyle(.tertiary)
                        Spacer(minLength: 8)
                    }
                    TriBar(spent: category.spentCents, planned: category.plannedCents, budget: category.budgetCents,
                           tint: category.freeCents < -50 ? Theme.warnFill : Theme.brandFill, pace: pace, height: 8)
                }
                if !editing {
                    VStack(alignment: .trailing, spacing: 1) {
                        Text(category.plannedCents > 0 && category.freeCents >= -50 && category.freeCents < 50
                             ? "\(Format.dollars(category.plannedCents)) planned"
                             : "\(Format.dollars(abs(category.freeCents))) \(category.freeCents < -50 ? (category.spentCents <= category.budgetCents && category.plannedCents > 0 ? "over with plans" : "over") : "left")")
                            .font(.subheadline.weight(.bold))
                            .foregroundStyle(category.freeCents < -50 ? overTint : Color.primary)
                        // Left counts what's planned in it too: say so (as on the website).
                        Text("of \(Format.dollars(category.budgetCents))" + (category.plannedCents > 0 && !(category.freeCents >= -50 && category.freeCents < 50) ? " · \(Format.dollars(category.plannedCents)) planned" : "")).font(.caption).foregroundStyle(.secondary)
                    }
                    .monospacedDigit()
                    .frame(minWidth: 80, alignment: .trailing)
                }
                if editing {
                    Text(Format.dollars(category.budgetCents))
                        .font(.subheadline.weight(.semibold))
                        .monospacedDigit()
                        .foregroundStyle(.primary)
                        .padding(.horizontal, 10)
                        .frame(minWidth: 76, minHeight: 32, alignment: .trailing)
                        .background(Theme.background, in: .rect(cornerRadius: 9, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: 9, style: .continuous).strokeBorder(Theme.hairline, lineWidth: 1))
                        .transition(.scale(scale: 0.8).combined(with: .opacity))
                }
            }
            if let note {
                Text(note)
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.leading, 46)
            }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 10)
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
    }
}

// MARK: - Sheets

/// One category, opened: its budget (change it here), what's spent and planned, and this month's purchases.
private struct CategorySheet: View {
    let category: BudgetMonth.Category
    let month: BudgetMonth
    let history: CategoryHistory
    let transactions: [TransactionRecord]
    let tone: Color
    /// Your usual month for it: the same number Insights shows.
    var usualCents: Cents? = nil
    let save: (Cents) -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var amount: Decimal = 0
    /// The month the list shows: this one until you tap another bar.
    @State private var picked: Day?

    private var shownMonth: Day { picked ?? month.start }

    private var purchases: [TransactionRecord] {
        let start = shownMonth.iso, end = shownMonth.endOfMonth.iso
        return transactions.filter { t in
            t.directionRaw == "out" && t.statusRaw == "posted" && t.excluded != true && (t.category ?? "Other") == category.category
                && t.dateISO >= start && t.dateISO <= end
        }
        .sorted { $0.dateISO > $1.dateISO }
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 22) {
                    VStack(alignment: .leading, spacing: 10) {
                        AmountField(caption: "Budget for \(month.start.date().formatted(.dateTime.month(.wide)))", amount: $amount, tint: Theme.display)
                        TriBar(spent: category.spentCents, planned: category.plannedCents, budget: category.budgetCents, tint: tone == Theme.warn ? Theme.warnFill : Theme.brandFill, pace: month.mode == .now ? month.pace : nil, height: 8)
                        HStack(spacing: 0) {
                            stat("Spent", category.spentCents, .primary)
                            // A one-off inside that: cash covers it, it takes nothing from your days.
                            if (category.oneOffCents ?? 0) >= 100 { stat("One-off aside", category.oneOffCents ?? 0, .secondary) }
                            if category.plannedCents > 0 { stat("Planned", category.plannedCents, .primary) }
                            stat(category.freeCents < -50 ? "Over" : "Free", abs(category.freeCents), tone)
                        }
                        .padding(.top, 6)
                        if let fixed = category.fixed {
                            Text("\(fixed.label) (\(Format.dollars(fixed.cents)) in \(month.start.date().formatted(.dateTime.month(.wide)))) is in Fixed costs, not part of this budget.")
                                .font(.footnote)
                                .foregroundStyle(.secondary)
                        }
                    }
                    .padding(18)
                    .background(Theme.surface, in: .rect(cornerRadius: 28, style: .continuous))

                    if history.bars.contains(where: { $0.cents > 0 }) {
                        HistoryCard(history: history, picked: $picked, usualCents: usualCents)
                    }

                    if !category.planned.isEmpty {
                        VStack(alignment: .leading, spacing: 10) {
                            SectionTitle(text: "Planned inside it", trailing: Format.dollars(category.plannedCents))
                            SurfaceCard {
                                ForEach(Array(category.planned.enumerated()), id: \.element.id) { i, p in
                                    row(title: p.label, sub: Format.shortDate(p.date), cents: p.cents)
                                    if i < category.planned.count - 1 { RowDivider() }
                                }
                            }
                        }
                    }

                    VStack(alignment: .leading, spacing: 10) {
                        SectionTitle(text: picked.map { $0.date().formatted(.dateTime.month(.wide).year()) } ?? (month.mode == .now ? "This month" : month.start.date().formatted(.dateTime.month(.wide).year())),
                                     trailing: Format.dollars(purchases.reduce(0) { $0 + $1.amountCents }))
                        if purchases.isEmpty {
                            Text(picked != nil ? "Nothing spent here that month." : month.mode == .plan ? "Nothing spent here yet." : month.mode == .past ? "Nothing spent here that month." : "Nothing spent here yet this month.")
                                .font(.subheadline)
                                .foregroundStyle(.secondary)
                                .padding(.horizontal, 4)
                        } else {
                            SurfaceCard {
                                ForEach(Array(purchases.enumerated()), id: \.element.id) { i, t in
                                    row(title: t.title, sub: Day(iso: t.dateISO).map(Format.shortDate) ?? "", cents: t.amountCents, exact: true)
                                    if i < purchases.count - 1 { RowDivider() }
                                }
                            }
                        }
                    }
                }
                .padding(20)
            }
            .background(Theme.background.ignoresSafeArea())
            .navigationTitle(category.category)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") {
                        save(amount.cents)
                        dismiss()
                    }
                    .disabled(amount.cents == category.budgetCents)
                }
            }
            .onAppear { amount = Decimal(cents: category.budgetCents) }
        }
    }

    private func stat(_ label: String, _ cents: Cents, _ color: Color) -> some View {
        VStack(spacing: 3) {
            Text(Format.dollars(cents))
                .font(.title3.weight(.semibold))
                .monospacedDigit()
                .foregroundStyle(color)
            Text(label)
                .font(.caption)
                .foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity)
    }

    private func row(title: String, sub: String, cents: Cents, exact: Bool = false) -> some View {
        HStack(spacing: 12) {
            Glyph(style: CategoryStyle.of(category.category) ?? CategoryStyle.other, size: 34)
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.subheadline.weight(.semibold)).lineLimit(1)
                Text(sub).font(.caption).foregroundStyle(.secondary)
            }
            Spacer(minLength: 8)
            Text(exact ? Format.exact(cents) : Format.dollars(cents))
                .font(.subheadline.weight(.semibold))
                .monospacedDigit()
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 11)
    }
}

/// A category over the last six months, as on the website: this month against the average, the trend,
/// and a bar per month with the average as a dotted line. Tap a bar to list that month.
struct HistoryCard: View {
    let history: CategoryHistory
    @Binding var picked: Day?
    /// Your usual month for it (the same number as the row that opened this), shown instead of a plain average so the two agree.
    var usualCents: Cents? = nil
    private var avg: Cents { usualCents ?? history.avgCents }

    /// With your usual month known: this month against where you usually are by today, the same "vs usual" as Insights.
    /// How far into this month today is, and what you'd usually have spent by now: the number that ties "this month" to "usually".
    private var monthFrac: Double {
        let today = Day.today()
        let start = today.startOfMonth
        return min(1, Double(start.days(until: today) + 1) / Double(start.days(until: start.endOfMonth) + 1))
    }
    private var byNow: Cents? { usualCents.map { Cents((Double($0) * monthFrac).rounded()) } }
    /// One rule for amber (reports-view.tsx): the bar still going is judged against usual by now, $25 or more past it.
    private func isHot(_ bar: CategoryHistory.Bar) -> Bool {
        if bar.current, let byNow { return Format.whole(bar.cents) - Format.whole(byNow) >= 2_500 }
        return avg > 0 && Double(bar.cents) > Double(avg) * 1.1
    }
    private var vs: (text: String, tone: CategoryHistory.Tone)? {
        guard let byNow else { return history.vs.map { ($0.text, $0.tone) } }
        // From the whole dollars shown (as on the website).
        let d = Format.whole(history.nowCents) - Format.whole(byNow)
        if abs(d) < 2_500 { return ("about usual so far", .muted) }
        // Says what "usual so far" is, so the numbers add up on screen.
        let base = monthFrac < 1 ? "the \(Format.dollars(byNow)) usual by now" : "usual so far"
        return ("\(Format.dollars(abs(d))) \(d > 0 ? "more" : "less") than \(base)", d > 0 ? .warn : .brand)
    }

    private func color(_ tone: CategoryHistory.Tone) -> Color {
        switch tone {
        case .warn: Theme.warn
        case .brand: Theme.brand
        case .muted: .secondary
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            HStack(spacing: 8) {
                tile(Day.today().date().formatted(.dateTime.month(.wide)), Format.dollars(history.nowCents), sub: vs?.text ?? "", subTone: vs?.tone ?? .muted,
                     valueTone: (vs?.tone ?? .muted) == .warn ? Theme.warn : Theme.display)
                // Nothing before this month: new, not "average $0" (as on the website).
                tile(usualCents != nil ? "Usually" : avg > 0 ? "Average" : "History", usualCents != nil || avg > 0 ? Format.dollars(avg) : "New",
                     sub: usualCents != nil || avg > 0 ? "for a whole month" : "this month", subTone: .muted, valueTone: Theme.display)
                // Last month: a plain fact, so it can't disagree with what Insights noticed (as on the website).
                if let i = history.bars.firstIndex(where: { $0.current }), i > 0 {
                    let prev = history.bars[i - 1]
                    tile("Last month", Format.dollars(prev.cents), sub: prev.label, subTone: .muted, valueTone: Theme.display)
                }
            }
            chart
        }
        .padding(16)
        .background(Theme.surface, in: .rect(cornerRadius: 28, style: .continuous))
    }

    private func tile(_ title: String, _ value: String, sub: String, subTone: CategoryHistory.Tone, valueTone: Color, symbol: String? = nil) -> some View {
        VStack(spacing: 3) {
            Text(title).font(.caption2).foregroundStyle(.secondary)
            HStack(spacing: 3) {
                if let symbol { Image(systemName: symbol).font(.caption.weight(.bold)) }
                Text(value).font(.headline).monospacedDigit()
            }
            .foregroundStyle(valueTone)
            Text(sub)
                .font(.caption2.weight(subTone == .muted ? .regular : .semibold))
                .foregroundStyle(color(subTone))
                .lineLimit(1)
                .minimumScaleFactor(0.7)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 10)
        .background(Theme.background.opacity(0.6), in: .rect(cornerRadius: 14, style: .continuous))
    }

    private var chart: some View {
        let height: CGFloat = 120
        let max = CGFloat(history.maxCents)
        let anyCurrent = history.bars.contains { $0.current }
        let anyHot = history.bars.contains { isHot($0) }
        return VStack(alignment: .leading, spacing: 6) {
        // The usual line's name sits above the chart, so it never covers a bar (as on the website).
        if avg > 0 {
            HStack(spacing: 6) {
                Spacer()
                Line().stroke(Color.secondary.opacity(0.6), style: StrokeStyle(lineWidth: 1, dash: [3, 3])).frame(width: 20, height: 1)
                Text("\(usualCents != nil ? "usually" : "avg") \(Format.dollars(avg))").font(.caption2).foregroundStyle(.secondary).fixedSize()
            }
        }
        ZStack(alignment: .bottom) {
            if avg > 0 {
                let y = height * CGFloat(avg) / max
                Line().stroke(Color.secondary.opacity(0.6), style: StrokeStyle(lineWidth: 1, dash: [3, 3])).frame(height: 1)
                .offset(y: -(y + 13))
                .frame(maxHeight: .infinity, alignment: .bottom)
            }
            HStack(alignment: .bottom, spacing: 8) {
                ForEach(history.bars) { bar in
                    let on = picked == bar.month || (picked == nil && bar.current)
                    let hot = isHot(bar)
                    let tint = hot ? Theme.warnFill : Theme.brandFill
                    Button {
                        withAnimation(.snappy) { picked = bar.current || picked == bar.month ? nil : bar.month }
                    } label: {
                        VStack(spacing: 6) {
                            Capsule()
                                .fill(LinearGradient(colors: [tint, tint.opacity(0.5)], startPoint: .top, endPoint: .bottom))
                                .frame(width: 22, height: Swift.max(bar.cents > 0 ? 4 : 0, height * CGFloat(bar.cents) / max))
                                .opacity(bar.current ? 0.6 : 1)
                                .opacity(on ? 1 : 0.45)
                                .shadow(color: on ? tint.opacity(0.5) : .clear, radius: 6)
                                .frame(height: height, alignment: .bottom)
                            Text(bar.label)
                                .font(.caption2.weight(on ? .bold : .regular))
                                .foregroundStyle(on ? .primary : .secondary)
                        }
                        .frame(maxWidth: .infinity)
                        .contentShape(.rect)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("\(bar.label): \(Format.dollars(bar.cents))")
                }
            }
        }
        .frame(height: height + 22)
            if anyCurrent || anyHot {
                HStack(spacing: 12) {
                    if anyCurrent { key(Color.secondary.opacity(0.5), "Faded = this month so far") }
                    if anyHot { key(Theme.warn, "Over \(usualCents != nil ? "usual" : "avg")") }
                }
            }
        }
        .sensoryFeedback(.selection, trigger: picked)
    }

    private func key(_ color: Color, _ text: String) -> some View {
        HStack(spacing: 4) {
            Circle().fill(color).frame(width: 8, height: 8)
            Text(text).font(.caption2).foregroundStyle(.secondary)
        }
    }
}

/// A horizontal line across its frame.
nonisolated private struct Line: Shape {
    func path(in rect: CGRect) -> Path {
        var p = Path()
        p.move(to: CGPoint(x: 0, y: rect.midY))
        p.addLine(to: CGPoint(x: rect.maxX, y: rect.midY))
        return p
    }
}

/// Edit mode: change one category's monthly budget.
private struct BudgetAmountSheet: View {
    let title: String
    let cents: Cents
    let save: (Cents) -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var amount: Decimal = 0

    var body: some View {
        NavigationStack {
            AmountField(caption: "\(title) each month", amount: $amount, autofocus: true)
                .padding(.top, 12)
                .frame(maxHeight: .infinity, alignment: .top)
                .background(Theme.background.ignoresSafeArea())
                .navigationTitle(title)
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                    ToolbarItem(placement: .confirmationAction) {
                        Button("Save") {
                            save(amount.cents)
                            dismiss()
                        }
                    }
                }
                .onAppear { amount = Decimal(cents: cents) }
        }
    }
}

/// Edit mode: a new everyday category with its monthly budget.
private struct NewCategorySheet: View {
    let save: (String, Cents) -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var amount: Decimal = 0

    var body: some View {
        NavigationStack {
            VStack(spacing: 18) {
                TextField("Name, like Pets or Gym", text: $name)
                    .font(.title3.weight(.semibold))
                    .padding(14)
                    .background(Theme.surface, in: .rect(cornerRadius: 14, style: .continuous))
                AmountField(caption: "Each month", amount: $amount)
                Spacer()
            }
            .padding(20)
            .background(Theme.background.ignoresSafeArea())
            .navigationTitle("New category")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Add") {
                        save(name.trimmingCharacters(in: .whitespaces), amount.cents)
                        dismiss()
                    }
                    .disabled(name.trimmingCharacters(in: .whitespaces).isEmpty || amount <= 0)
                }
            }
        }
    }
}

// MARK: - Months

/// Budget's parts that open their own page, as on the website (?part=income|bills|save).
enum BudgetPart: String, Hashable, Identifiable {
    case income, bills, save
    var id: String { rawValue }

    var title: String {
        switch self {
        case .income: "Income"
        case .bills: "Fixed costs"
        case .save: "Savings & debt"
        }
    }
}

/// The month you're looking at, with arrows to step back (up to a year) or ahead (up to three months),
/// and a way back to this month. The same bar sits on every page inside Budget.
struct MonthBar: View {
    @Binding var offset: Int
    @Binding var forward: Bool
    let start: Day
    var align: HorizontalAlignment = .center
    /// Small, for a card's top-right corner: the month without its year, quiet chevrons.
    var compact = false

    static let back = -12
    static let ahead = 3

    var body: some View {
        if compact { small } else { full }
    }

    private var small: some View {
        HStack(spacing: 0) {
            if offset != 0 {
                Button { step(-offset) } label: {
                    Text("This month")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(Theme.brand)
                        .frame(minHeight: 44)
                        .contentShape(.rect)
                }
                .buttonStyle(.plain)
                .padding(.trailing, 4)
                .transition(.opacity)
            }
            smallArrow("chevron.left", by: -1, enabled: offset > Self.back, label: "Previous month")
            Text(start.date().formatted(.dateTime.month(.wide)))
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(.primary)
                .lineLimit(1)
                .fixedSize()
                .contentTransition(.numericText(countsDown: !forward))
            smallArrow("chevron.right", by: 1, enabled: offset < Self.ahead, label: "Next month")
        }
        .animation(.snappy, value: offset)
    }

    /// A small chevron with a full 44pt hit area; it overlaps its neighbours a little so the row stays compact.
    private func smallArrow(_ symbol: String, by: Int, enabled: Bool, label: String) -> some View {
        Button { step(by) } label: {
            Image(systemName: symbol)
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(enabled ? Color.secondary : Color.secondary.opacity(0.3))
                .frame(width: 44, height: 44)
                .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .disabled(!enabled)
        .padding(.horizontal, -7)
        .accessibilityLabel(label)
    }

    private var full: some View {
        VStack(alignment: align, spacing: 4) {
            HStack(spacing: 8) {
                arrow("chevron.left", by: -1, enabled: offset > Self.back, label: "Previous month")
                if align == .center { Spacer(minLength: 0) }
                Text(start.date().formatted(.dateTime.month(.wide).year()))
                    .font(.headline)
                    .foregroundStyle(Theme.display)
                    .contentTransition(.numericText(countsDown: !forward))
                    .frame(minWidth: 150)
                if align == .center { Spacer(minLength: 0) }
                arrow("chevron.right", by: 1, enabled: offset < Self.ahead, label: "Next month")
            }
            if offset != 0 {
                Button {
                    step(-offset)
                } label: {
                    Text("Back to this month")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(Theme.brand)
                }
                .buttonStyle(.plain)
                .transition(.opacity.combined(with: .scale(scale: 0.9)))
            }
        }
        .frame(maxWidth: .infinity, alignment: align == .center ? .center : .leading)
        .animation(.snappy, value: offset)
    }

    private func arrow(_ symbol: String, by: Int, enabled: Bool, label: String) -> some View {
        // A real glass button (not glass painted on a plain one), so every tap lands.
        Button { step(by) } label: {
            Image(systemName: symbol)
                .font(.subheadline.weight(.bold))
                .foregroundStyle(enabled ? Theme.display : Color.secondary.opacity(0.4))
                .frame(width: 22, height: 22)
                .contentShape(.circle)
        }
        .buttonStyle(.glass)
        .buttonBorderShape(.circle)
        .disabled(!enabled)
        .accessibilityLabel(label)
    }

    private func step(_ by: Int) {
        forward = by > 0
        withAnimation(.smooth(duration: 0.35)) { offset = min(Self.ahead, max(Self.back, offset + by)) }
    }
}

/// A month with no pay set up yet: the one thing to do first.
private struct StartWithPay: View {
    let add: () -> Void

    var body: some View {
        VStack(spacing: 14) {
            IconBadge(symbol: "banknote.fill", tint: Theme.brand, size: 52)
            Text("Start with your income")
                .scaledFont(32, weight: .bold, design: .serif)
                .foregroundStyle(Theme.display)
            Text("Budget works from what comes in: add your paycheck and every dollar gets a job.")
                .font(.subheadline)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
            Button("Add your paycheck", action: add)
                .buttonStyle(.brand)
                .padding(.top, 4)
        }
        .padding(24)
        .frame(maxWidth: .infinity)
        .background {
            HeroGlow(tint: Theme.brand)
                .clipShape(.rect(cornerRadius: 28, style: .continuous))
        }
    }
}

extension RuleEditor.Prefill {
    /// An empty new item of one kind (Add a paycheck, Add a bill...).
    static func blank(_ kind: RuleKind, accounts: [AccountRecord], today: Day) -> Self {
        let spend = accounts.first(where: { !$0.archived && $0.isSpendable }) ?? accounts.first(where: { !$0.archived })
        return .init(name: "", amountCents: 0, kind: kind, accountId: spend?.id ?? "", next: today)
    }
}

// MARK: - Inside Budget: Income, Bills, Savings & debt

/// One part of the month on its own page (budget-screen.tsx DrillHeader + DrillStage, spend.tsx part=...):
/// one big number, the month as a bar and as a line with each item on its day, then every item.
private struct BudgetDrill: View {
    let part: BudgetPart
    @Binding var offset: Int
    @Binding var forward: Bool
    let today: Day

    // Its own data, so the month follows the arrows on this page too.
    @Query(sort: \AccountRecord.sortOrder) private var accounts: [AccountRecord]
    @Query private var rules: [RuleRecord]
    @Query private var transactions: [TransactionRecord]
    @Query private var statements: [StatementRecord]
    @Query private var goals: [GoalRecord]
    @Query private var overrides: [OverrideRecord]
    @Query private var transfers: [TransferRecord]
    @Query private var settingsRows: [SettingsRecord]
    @AppStorage(PlanStore.key) private var plansData = Data()
    @Query(sort: \CategoryBudgetRecord.name) private var budgets: [CategoryBudgetRecord]

    private var input: EngineInput {
        EngineMapping.input(today: today, accounts: accounts, rules: rules, transactions: transactions,
                            statements: statements, goals: goals, overrides: overrides, transfers: transfers, settings: settingsRows.first, plans: PlanStore.decode(plansData).events)
    }

    @State private var monthPlans: [Budget.MonthPlan] = []
    /// The month and everything landing in it, worked out off the main thread so this page opens at once.
    @State private var shown: (month: BudgetMonth, ins: [Budget.FlowItem], outs: [Budget.FlowItem])?

    @State private var openedRule: RuleRecord?
    @State private var adding = false

    private func section(_ month: BudgetMonth) -> BudgetMonth.Part {
        switch part {
        case .income: month.income
        case .bills: month.bills
        case .save: month.save
        }
    }

    /// Everything landing this month in this part (the same items Budget.month adds up).
    private func items(_ flow: (ins: [Budget.FlowItem], outs: [Budget.FlowItem])) -> [Budget.FlowItem] {
        // Plans for bills or savings sit with them, as Budget.month counts them.
        func plan(_ i: Budget.FlowItem, _ set: Set<String>) -> Bool { i.kind == .plan && i.key.hasPrefix("p-") && (i.category.map { set.contains($0) } ?? false) }
        switch part {
        case .income: return flow.ins
        case .bills: return flow.outs.filter { $0.kind == .bill || plan($0, Budget.planBill) }
        case .save: return flow.outs.filter { $0.kind == .savings || plan($0, Budget.planSave) }
        }
    }

    private func monthName(_ month: BudgetMonth) -> String { month.start.date().formatted(.dateTime.month(.wide)) }

    var body: some View {
        let input = self.input
        let start = today.startOfMonth.adding(months: offset)
        let own = Dictionary(budgets.map { ($0.name, $0.monthlyCents) }, uniquingKeysWith: { _, last in last })
        let key = BudgetMonthKey(input: input, start: start, own: own, plans: monthPlans, prefs: CloudSync.budgetPrefs())
        Group {
            if let shown {  // the last month stays up (label and numbers together) while the next is worked out
                content(shown.month, section(shown.month), items((shown.ins, shown.outs)), input)
            } else {
                ProgressView().tint(Theme.brand).frame(maxWidth: .infinity, maxHeight: .infinity)
                    .background(Theme.background.ignoresSafeArea())
                    .navigationTitle(part.title)
            }
        }
        .task(id: BudgetPlansKey(input: input, plans: plansData)) { monthPlans = await BudgetPlansKey.plans(input, PlanStore.decode(plansData)) }
        .task(id: key) {
            let r = await Task.detached(priority: .userInitiated) { () -> (BudgetMonth, [Budget.FlowItem], [Budget.FlowItem]) in
                let m = Budget.month(key.input, month: key.start, own: key.own, plans: key.plans, prefs: key.prefs)
                let flow = Budget.flowItems(key.input, start: m.start, end: m.end, plans: key.plans)
                return (m, flow.ins, flow.outs)
            }.value
            if !Task.isCancelled { shown = (r.0, r.1, r.2) }
        }
    }

    @ViewBuilder private func content(_ month: BudgetMonth, _ section: BudgetMonth.Part, _ items: [Budget.FlowItem], _ input: EngineInput) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                MonthBar(offset: $offset, forward: $forward, start: month.start, align: .leading)
                VStack(alignment: .leading, spacing: 24) {
                    DrillStage(part: part, month: month, section: section, dots: items.map { MonthDot(date: $0.date, cents: $0.cents, label: stripPlanned($0.label), done: $0.when == .done) },
                               today: today, monthName: monthName(month))
                    if part == .save { SaveTrend(input: input, month: month.start) }
                    list(month, section)
                }
                .id(offset)
                .transition(.push(from: forward ? .trailing : .leading))
            }
            .padding(.horizontal, 20)
            .padding(.bottom, 32)
        }
        .scrollIndicators(.hidden)
        .background(Theme.background.ignoresSafeArea())
        .navigationTitle(part.title)
        .sensoryFeedback(.selection, trigger: offset)
        .sheet(item: $openedRule) { RuleDetail(record: $0, today: today) }
        .sheet(isPresented: $adding) { RuleEditor(rule: nil, prefill: .blank(newKind, accounts: accounts, today: today)) }
    }

    private var newKind: RuleKind {
        switch part {
        case .income: .income
        case .bills: .bill
        case .save: .savingsTransfer
        }
    }

    private var addLabel: String {
        switch part {
        case .income: "Add a paycheck"
        case .bills: "Add a bill"
        case .save: "Add savings or a loan payment"
        }
    }

    private func list(_ month: BudgetMonth, _ section: BudgetMonth.Part) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            SectionTitle(text: month.mode == .now ? "This month" : monthName(month), trailing: part == .income ? nil : "Tap one to change it")
            SurfaceCard {
                if section.lines.isEmpty {
                    Text(part == .income ? "No paychecks yet. Add one, or connect your bank." : part == .bills ? "No bills yet." : "Nothing set up yet.")
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(16)
                    RowDivider()
                }
                ForEach(section.lines) { line in
                    let rule = line.ruleId.flatMap { id in rules.first(where: { $0.id == id }) }
                    Button { openedRule = rule } label: { row(line) }
                        .buttonStyle(.plain)
                        .disabled(rule == nil)
                    RowDivider()
                }
                Button { adding = true } label: {
                    HStack(spacing: 12) {
                        Image(systemName: "plus")
                            .font(.subheadline.weight(.bold))
                            .foregroundStyle(Theme.brand)
                            .frame(width: 34, height: 34)
                            .background(Theme.brand.opacity(0.15), in: .rect(cornerRadius: 10, style: .continuous))
                        Text(addLabel)
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(Theme.brand)
                        Spacer()
                    }
                    .padding(.horizontal, 16)
                    .padding(.vertical, 11)
                    .contentShape(.rect)
                }
                .buttonStyle(.plain)
                .disabled(accounts.isEmpty)
            }
        }
    }

    private func row(_ line: BudgetMonth.Line) -> some View {
        HStack(spacing: 12) {
            Glyph(style: CategoryStyle.of(line.category) ?? (part == .income ? CategoryStyle.income : CategoryStyle.bill), size: 34)
            VStack(alignment: .leading, spacing: 2) {
                Text(line.label)
                    .font(.subheadline.weight(.medium))
                    .foregroundStyle(.primary)
                    .lineLimit(1)
                Group {
                    if line.done {
                        Label(part == .income ? "In" : part == .bills ? "Paid" : "Done", systemImage: "checkmark")
                            .foregroundStyle(Theme.brand)
                    } else if let d = line.date {
                        Text(line.doneCents > 0 ? "\(Format.dollars(line.doneCents)) so far · next \(Format.shortDate(d))" : Format.shortDate(d))
                            .foregroundStyle(.secondary)
                    }
                }
                .font(.caption.weight(.medium))
            }
            Spacer(minLength: 8)
            Text(Format.dollars(line.cents))
                .font(.subheadline.weight(.semibold))
                .monospacedDigit()
                .foregroundStyle(line.done ? .secondary : .primary)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 10)
        .contentShape(.rect)
    }

    private func stripPlanned(_ s: String) -> String {
        s.hasSuffix(" (planned)") ? String(s.dropLast(" (planned)".count)) : s
    }
}

/// Something landing on a day of the month, for a page's month line.
private struct MonthDot: Hashable {
    let date: Day
    let cents: Cents
    let label: String
    let done: Bool
}

/// The top of Income, Bills and Savings: one number, one bar (done solid, still to come striped),
/// the month as a line with each item on its day, and what's left of the whole month.
private struct DrillStage: View {
    let part: BudgetPart
    let month: BudgetMonth
    let section: BudgetMonth.Part
    let dots: [MonthDot]
    let today: Day
    let monthName: String

    var body: some View {
        let now = month.mode == .now
        let done = month.mode == .plan ? 0 : section.done
        let still = max(0, section.cents - done)
        VStack(alignment: .leading, spacing: 0) {
            Text(eyebrow)
                .font(.caption.weight(.semibold))
                .foregroundStyle(.secondary)
            Text(Format.dollars(now ? still : section.cents))
                .scaledFont(48, weight: .bold, design: .serif)
                .monospacedDigit()
                .foregroundStyle(Theme.display)
                .contentTransition(.numericText())
                .padding(.top, 6)
            Group {
                if now {
                    Text("**\(Format.dollars(done))** \(words.done) so far of **\(Format.dollars(section.cents))**")
                } else {
                    Text(caption)
                }
            }
            .font(.subheadline)
            .foregroundStyle(.secondary)
            .padding(.top, 4)

            DoneBar(done: done, still: still)
                .frame(height: 12)
                .padding(.top, 22)
            HStack(spacing: 14) {
                if done > 0 { key(solid: true, "\(Format.dollars(done)) \(words.done)") }
                if still > 0 { key(solid: false, "\(Format.dollars(still)) \(words.still)") }
            }
            .padding(.top, 12)

            if !dots.isEmpty {
                MonthGrid(dots: dots, start: month.start, end: month.end, today: today,
                          doneWord: part == .income ? "Came in" : part == .bills ? "Paid" : "Done",
                          stillWord: part == .income ? "Still coming" : part == .bills ? "Still due" : "Still to move")
                    .padding(.top, 22)
            }
            monthLeft
                .padding(.top, 18)
        }
        .padding(22)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background {
            HeroGlow(tint: Theme.brand)
                .clipShape(.rect(cornerRadius: 28, style: .continuous))
        }
        .overlay(RoundedRectangle(cornerRadius: 28, style: .continuous).strokeBorder(Theme.hairline.opacity(0.6), lineWidth: 1))
    }

    private var eyebrow: String {
        switch (part, month.mode) {
        case (.income, .plan): "Coming in"
        case (.income, .past): "Came in"
        case (.income, .now): "Still coming in"
        case (.bills, .now): "Still to pay"
        case (.bills, _): "Fixed costs"
        case (.save, .now): "Still to move"
        case (.save, _): "Savings & debt"
        }
    }

    private var caption: String {
        switch part {
        case .income: "in \(monthName)"
        case .bills: "in bills in \(monthName)"
        case .save: "to savings and debt in \(monthName)"
        }
    }

    private var words: (done: String, still: String) {
        switch part {
        case .income: ("in", "coming")
        case .bills: ("paid", "still due")
        case .save: ("done", "still to move")
        }
    }

    private func key(solid: Bool, _ text: String) -> some View {
        HStack(spacing: 6) {
            Group {
                if solid { RoundedRectangle(cornerRadius: 3).fill(Theme.brandFill) } else { StripedCapsule(tint: Theme.brand, corner: 3) }
            }
            .frame(width: 10, height: 10)
            Text(text)
                .font(.caption)
                .foregroundStyle(.secondary)
                .lineLimit(1)
        }
    }

    /// "December: $120 with no job yet" / "$756 over your income" / "Balanced": the whole month.
    private var monthLeft: some View {
        // From the rounded parts, the same as the pay key ("$79 over" everywhere).
        let left = Format.whole(month.income.cents) - Format.whole(month.bills.cents + month.save.cents) - Format.whole(month.everyday.cents)
        let balanced = abs(left) < 500
        let over = left < 0 && !balanced
        let tint = over ? Theme.warn : Theme.brand
        return HStack(spacing: 4) {
            Text("\(monthName):").foregroundStyle(.secondary)
            if balanced {
                Label("Balanced", systemImage: "checkmark").fontWeight(.semibold)
            } else {
                Text(Format.dollars(abs(left))).fontWeight(.semibold)
                Text(over ? "over your income" : month.mode == .past ? "left over" : "with no job yet")
            }
        }
        .font(.footnote)
        .foregroundStyle(tint)
        .padding(.horizontal, 12)
        .padding(.vertical, 7)
        .background(tint.opacity(0.12), in: .capsule)
    }
}

/// Done (solid) and still to come (striped), sized by amount.
private struct DoneBar: View {
    let done: Cents
    let still: Cents

    var body: some View {
        GeometryReader { geo in
            let total = CGFloat(max(1, done + still))
            let gap: CGFloat = done > 0 && still > 0 ? 3 : 0
            HStack(spacing: gap) {
                if done > 0 { Capsule().fill(Theme.brandFill).frame(width: max(6, (geo.size.width - gap) * CGFloat(done) / total)) }
                if still > 0 { StripedCapsule(tint: Theme.brand) }
                if done + still == 0 { Capsule().fill(Theme.hairline) }
            }
        }
    }
}

/// The month as a small calendar: a mark on each day money lands (filled once it's done, a ring while it's
/// still coming), today circled, then the next one in words.
private struct MonthGrid: View {
    let dots: [MonthDot]
    let start: Day
    let end: Day
    let today: Day
    let doneWord: String
    let stillWord: String

    private let cols = Array(repeating: GridItem(.flexible(), spacing: 0), count: 7)

    var body: some View {
        let byDay = Dictionary(grouping: dots.filter { $0.date >= start && $0.date <= end }, by: \.date.dayOfMonth)
        let lead = start.weekday % 7
        let next = byDay.filter { $0.value.contains { !$0.done } }.min { $0.key < $1.key }
        VStack(alignment: .leading, spacing: 12) {
            // Weekday letters in their own row: in the same grid their ids would clash with the days'.
            LazyVGrid(columns: cols, spacing: 0) {
                ForEach(Array(["S", "M", "T", "W", "T", "F", "S"].enumerated()), id: \.offset) { _, d in
                    Text(d).font(.caption2.weight(.semibold)).foregroundStyle(.tertiary)
                }
            }
            LazyVGrid(columns: cols, spacing: 6) {
                // Blanks before the 1st (negative ids, so they never clash with the days).
                ForEach(-lead..<0, id: \.self) { _ in Color.clear.frame(height: 30) }
                ForEach(1...end.dayOfMonth, id: \.self) { n in
                    cell(n, items: byDay[n] ?? [])
                }
            }
            HStack(spacing: 14) {
                legend(filled: true, doneWord)
                legend(filled: false, stillWord)
                Spacer(minLength: 0)
            }
            if let next {
                let open = next.value.filter { !$0.done }
                Text("Next: **\(open.map(\.label).joined(separator: ", "))**, \(Format.shortDate(open[0].date)), \(Format.dollars(open.reduce(0) { $0 + $1.cents }))")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .lineLimit(2)
            }
        }
    }

    private func cell(_ n: Int, items: [MonthDot]) -> some View {
        let day = Day(year: start.year, month: start.month, day: n)
        let isToday = day == today
        let past = day < today
        let done = !items.isEmpty && items.allSatisfy(\.done)
        return Text("\(n)")
            .font(.footnote.weight(items.isEmpty ? .regular : .bold))
            .monospacedDigit()
            .foregroundStyle(done ? AnyShapeStyle(Theme.onBrand) : items.isEmpty ? (past ? AnyShapeStyle(.tertiary) : AnyShapeStyle(.secondary)) : AnyShapeStyle(Theme.brand))
            .frame(width: 30, height: 30)
            .background {
                if done { Circle().fill(Theme.brandFill) }
                else if !items.isEmpty { Circle().strokeBorder(Theme.brand, lineWidth: 2) }
            }
            .overlay {
                if isToday { Circle().strokeBorder(Color.primary.opacity(0.6), style: StrokeStyle(lineWidth: 1.5, dash: [3, 2])).padding(-3) }
            }
            .frame(maxWidth: .infinity)
            .accessibilityLabel(items.isEmpty ? "\(n)" : "\(n): \(items.map(\.label).joined(separator: ", ")), \(Format.dollars(items.reduce(0) { $0 + $1.cents }))")
    }

    private func legend(filled: Bool, _ text: String) -> some View {
        HStack(spacing: 6) {
            Group {
                if filled { Circle().fill(Theme.brandFill) } else { Circle().strokeBorder(Theme.brand, lineWidth: 2) }
            }
            .frame(width: 11, height: 11)
            Text(text).font(.caption).foregroundStyle(.secondary)
        }
    }
}

/// Saved and paid down, month by month: solid for what's done, lighter for what's still to come.
private struct SaveTrend: View {
    let input: EngineInput
    let month: Day

    private struct Bar: Identifiable {
        let start: Day
        let cents: Cents
        let done: Cents
        let now: Bool
        var id: Day { start }
    }

    var body: some View {
        let bars = (-5...0).map { k -> Bar in
            let m = month.adding(months: k)
            let list = Budget.flowItems(input, start: m, end: m.endOfMonth).outs.filter { $0.kind == .savings }
            return Bar(start: m, cents: list.reduce(0) { $0 + $1.cents }, done: list.filter { $0.when == .done }.reduce(0) { $0 + $1.cents }, now: k == 0)
        }
        let top = CGFloat(max(1, bars.map(\.cents).max() ?? 1))
        let past = bars.filter { !$0.now && $0.cents > 0 }
        let avg = past.isEmpty ? 0 : past.reduce(0) { $0 + $1.cents } / past.count
        VStack(alignment: .leading, spacing: 10) {
            SectionTitle(text: "By month", trailing: avg > 0 ? "Average \(Format.dollars(avg))" : nil)
            SurfaceCard {
                HStack(alignment: .bottom, spacing: 8) {
                    ForEach(bars) { b in
                        VStack(spacing: 6) {
                            Text(Format.dollars(b.cents))
                                .font(.caption2)
                                .monospacedDigit()
                                .foregroundStyle(.tertiary)
                                .lineLimit(1)
                                .minimumScaleFactor(0.7)
                            ZStack(alignment: .bottom) {
                                RoundedRectangle(cornerRadius: 8, style: .continuous).fill(Theme.hairline.opacity(0.5))
                                VStack(spacing: 0) {
                                    if b.now && b.cents > b.done {
                                        Rectangle().fill(Theme.brand.opacity(0.35)).frame(height: 96 * CGFloat(b.cents - b.done) / top)
                                    }
                                    Rectangle().fill(Theme.brandFill).frame(height: 96 * CGFloat(b.now ? b.done : b.cents) / top)
                                }
                                .clipShape(.rect(cornerRadius: 8, style: .continuous))
                            }
                            .frame(maxWidth: 36)
                            .frame(height: 96)
                            Text(b.start.date().formatted(.dateTime.month(.abbreviated)))
                                .font(.caption.weight(b.now ? .semibold : .regular))
                                .foregroundStyle(b.now ? .primary : .tertiary)
                        }
                        .frame(maxWidth: .infinity)
                    }
                }
                .padding(16)
            }
        }
    }
}

/// When your money or plans change, Budget's plans are worked out again (off the main thread: it runs the advisor).
/// The moment while the month is worked out: the hero's shape, quietly.
private struct BudgetLoading: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            RoundedRectangle(cornerRadius: 28, style: .continuous)
                .fill(AutoColor.ink)
                .frame(height: 220)
                .overlay { ProgressView().tint(AutoColor.soft) }
            RoundedRectangle(cornerRadius: 20, style: .continuous)
                .fill(Theme.hairline.opacity(0.4))
                .frame(height: 140)
        }
        .accessibilityLabel("Loading this month")
    }
}

nonisolated struct BudgetMonthKey: Equatable, Sendable {
    let input: EngineInput
    let start: Day
    let own: [String: Cents]
    let plans: [Budget.MonthPlan]
    let prefs: Budget.Prefs

    func month() async -> BudgetMonth {
        let k = self
        return await Task.detached(priority: .userInitiated) { Budget.month(k.input, month: k.start, own: k.own, plans: k.plans, prefs: k.prefs) }.value
    }
}

nonisolated struct BudgetPlansKey: Equatable {
    let input: EngineInput
    let plans: Data

    static func plans(_ input: EngineInput, _ book: PlanBook) async -> [Budget.MonthPlan] {
        await Task.detached(priority: .userInitiated) { PlanStore.budgetPlans(input, book) }.value
    }
}
