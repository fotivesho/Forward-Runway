import SwiftData
import SwiftUI
import RunwayKit

/// Today's limit: what you can spend today with every bill, card payment and savings move still covered
/// until payday. The numbers come from the web's own advisor (DayLimits.of: Advisor.planDailySpending shaped by DayShape).
struct TodayScreen: View {
    @Environment(\.scenePhase) private var scenePhase
    @Query(sort: \AccountRecord.sortOrder) private var accounts: [AccountRecord]
    @Query private var rules: [RuleRecord]
    @Query private var transactions: [TransactionRecord]
    @Query private var statements: [StatementRecord]
    @Query private var goals: [GoalRecord]
    @Query private var overrides: [OverrideRecord]
    @Query private var transfers: [TransferRecord]
    @AppStorage(LimitLogStore.key) private var logsData = Data()
    @Query private var settingsRows: [SettingsRecord]
    @Query(sort: \CategoryBudgetRecord.name) private var budgets: [CategoryBudgetRecord]
    /// Today's number with your budget in it (cash is the ceiling, the budget sets the pace).
    @State private var spend: SpendToday?
    /// Plans that tip their budget this month (planPutsOver): "puts Entertainment $24 over" on their rows.
    @State private var overs: [String: Budget.Over] = [:]
    /// What's left of each plan's budget when it fits (planBudgetRoom), for its sheet.
    @State private var rooms: [String: Budget.Room] = [:]
    @AppStorage(PlanStore.key) private var plansData = Data()

    @State private var today = Day.today()
    @State private var plan: DailyPlan?
    /// Your plans with their advice and answers (the website's dashboard events).
    @State private var plans: [EventView] = []
    /// This pay period's days, then later days as estimates (the website's day-by-day strip).
    @State private var capDays: [DayLimits.CapDay] = []
    /// Usual everyday spending by day (Plan's model), for "Budgets nearly used" under the days ahead.
    @State private var usualByDay: [Day: Cents] = [:]
    @State private var lean: DayLimits.LeanWhy?
    /// Each card's open bill against the most your paychecks can pay (the website's CardGuards).
    @State private var guards: [CardGuardCard.Item] = []
    /// "Not today" on a likely trip: changing it re-reads the forecast.
    @AppStorage(TripLaterStore.key) private var tripLaterData = Data()
    @AppStorage(DayRoomStore.key) private var dayRoomData = Data()
    @State private var openPlan: EventView?
    @State private var addingPlan = false
    @State private var forecast: Forecast?
    @State private var pickedDay: Day?
    /// The shortfall being fixed, kept while the sheet is open (it stays open once fixed, to show the plan and undo).
    @State private var fixing: Fixing?
    @State private var removingMove: TransferRecord?
    @Environment(\.modelContext) private var context

    struct Fixing: Identifiable {
        let cents: Cents
        let date: Day
        let why: [String]
        var id: String { date.iso }
    }
    @State private var showLimitInfo = false
    /// What moved your lowest point since the last visit (real-line.ts lowMoved), and the last look it compares with.
    @State private var lowMove: LowMove?
    @AppStorage("rt.lowSeen") private var lowSeenData = Data()
    @State private var showingAfford = false
    /// Everything noticed (up to eight, as the website's Trends); Today leads with the first few.
    @State private var noticed: [Noticed] = []
    @State private var showingNoticed = false
    @State private var moreOpen = false
    @AppStorage(NoticedStore.key) private var noticedData = Data()
    @AppStorage("rt.tab") private var tab = "today"

    /// What to recompute "noticed" on: your money, and what you've said about insights.
    nonisolated private struct LimitsKey: Equatable {
        let input: EngineInput
        let plans: Data
    }

    nonisolated private struct NoticedKey: Equatable {
        let input: EngineInput
        let memory: Data
    }

    /// Sundays: the week's win sits in the recap, so it isn't told twice.
    private var recapWin: Noticed? {
        today.weekday == 0 ? noticed.prefix(6).first { $0.tone == "good" } : nil
    }

    private var logs: [LimitLog] { LimitLogStore.decode(logsData) }
    /// Days under your limit, from the mornings written down (Streaks.streak, as the website).
    /// Worked out in the background (it reads your history), so tapping around Today stays quick.
    @State private var run: Streaks.Streak?
    @State private var week: Streaks.WeekRecap?
    /// A streak day, tapped: opens it with every day further back.
    @State private var streakDay: StreakSheet.Start?
    /// Smart help's notes from the website (when signed in with it on): this morning's note and why it's tight.
    @State private var smart: SmartNotes?

    nonisolated private struct StreakKey: Equatable {
        let input: EngineInput
        let logs: Data
    }

    private var engineInput: EngineInput {
        _ = tripLaterData // re-read when "Not today" moves a trip
        _ = dayRoomData // and when a weekday gets more room
        return EngineMapping.input(today: today, accounts: accounts, rules: rules, transactions: transactions,
                            statements: statements, goals: goals, overrides: overrides, transfers: transfers, settings: settingsRows.first, plans: PlanStore.decode(plansData).events)
    }

    var body: some View {
        // Built once per render (it maps every transaction), not once per use.
        let input = engineInput
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 24) {
                    if let question = forecast.flatMap({ Question.pick($0.issues) }) {
                        QuestionCard(question: question, accounts: accounts, today: today)
                            .id(question.key)
                    }
                    if let plan {
                        hero(plan)
                        // Ranked by usefulness, like a daily brief: what's coming, your days, what we noticed,
                        // then card bills and the cash details.
                        if today.weekday == 0, let week {
                            WeekRecapCard(week: week, today: today, win: recapWin)
                        }
                        UpcomingPlansCard(plans: plans.filter { $0.event.date >= today && $0.event.date <= today.adding(days: 30) && !$0.isFree },
                                          today: today, overs: overs, open: { openPlan = $0 }, add: { addingPlan = true })
                        DayCapsStrip(days: capDays.isEmpty ? plan.days.map { DayLimits.CapDay(cap: $0, estimate: false) } : capDays, today: today,
                                     selected: Binding(get: { pickedDay ?? today }, set: { pickedDay = $0 }),
                                     payday: plan.allowance.periods.dropFirst().first(where: \.startsWithIncome)?.start,
                                     spareCents: max(0, plan.poolCents - plan.days.reduce(0) { $0 + $1.eventCents }),
                                     usualByDay: usualByDay)
                        if let run { StreakRow(past: {
                            // This week from Monday, the same days "Your week" counts (the last 7 early in the week, when that card is hidden).
                            let monday = today.adding(days: -((today.weekday + 6) % 7))
                            let week = run.results.filter { $0.date >= monday && $0.date < today }
                            return week.count >= 3 ? week : Array(run.results.suffix(7))
                        }(), best: run.best) { streakDay = StreakSheet.Start(day: $0) } }
                        // A day's breakdown opens when you tap it (the hero already answers today), as on the website.
                        if pickedDay != nil, let picked = capDays.first(where: { $0.cap.date == (pickedDay ?? today) })
                            ?? plan.days.first.map({ DayLimits.CapDay(cap: $0, estimate: false) }) {
                            let d = picked.cap
                            DayCard(cap: d, estimate: picked.estimate, items: forecast?.days.first(where: { $0.date == d.date }).map { $0.items + $0.nonCashItems.filter { $0.kind == .cardPurchase } } ?? [], today: today,
                                    plans: plans.filter { $0.event.date == d.date && !$0.isFree }, openPlan: { openPlan = $0 }) { it in
                                removingMove = transfers.first { $0.id == it.sourceId }
                            }
                        }
                        NoticedLine(items: noticed.prefix(4).filter { $0.id != recapWin?.id }) { showingNoticed = true }
                        // A card bill that's tight or over stays in view; the rest waits under More, as on the website.
                        let urgent = guards.filter { CardGuardCard.needsLook($0.guard) }
                        let calm = guards.filter { !CardGuardCard.needsLook($0.guard) }
                        if !urgent.isEmpty { CardGuardCard(items: urgent) }
                        DisclosureGroup(isExpanded: $moreOpen.animation(.smooth)) {
                            VStack(spacing: 20) {
                                PeriodCard(plan: plan, today: today)
                                if !calm.isEmpty { CardGuardCard(items: calm) }
                            }
                            .padding(.top, 12)
                        } label: {
                            Text("More for today")
                                .font(.subheadline.weight(.semibold))
                                .foregroundStyle(Theme.display)
                        }
                        .tint(Theme.brand)
                        if let lean, lean.cause != nil, plan.allowance.shortfallDate == nil {
                            LeanWhyCard(lean: lean, today: today)
                        }
                        if !plan.notes.isEmpty { notes(plan) }
                    }
                }
                .padding(.horizontal, 20)
                .padding(.bottom, 32)
            }
            .scrollIndicators(.hidden)
            .background(Theme.background.ignoresSafeArea())
            .navigationTitle("Today")
            .refreshable { today = Day.today() }
            .sheet(isPresented: $showingNoticed) {
                NoticedSheet(items: noticed, today: today)
            }
            .onChange(of: tab) { showingNoticed = false }
            .sheet(item: $openPlan) { v in
                PlanSheet(viewId: v.id, over: overs[v.event.id], room: rooms[v.event.id])
            }
            .sheet(item: $streakDay) { s in
                StreakSheet(input: input, logs: logs, run: run?.run ?? 0, date: s.day)
            }
            .sheet(isPresented: $addingPlan) {
                AddPlanSheet()
            }
            .sheet(item: $fixing) { f in
                ShortfallSheet(input: input, cents: f.cents, date: f.date, why: f.why)
            }
            .confirmationDialog(
                removingMove.map { "Planned move of \(Format.dollars($0.amountCents))" } ?? "",
                isPresented: Binding(get: { removingMove != nil }, set: { if !$0 { removingMove = nil } }),
                titleVisibility: .visible
            ) {
                Button("Remove this move", role: .destructive) {
                    if let t = removingMove { context.delete(t); try? context.save() }
                    removingMove = nil
                }
            } message: {
                Text("It comes out of your forecast. If you already moved it in your bank, keep it.")
            }
        }
        .task(id: LimitsKey(input: input, plans: plansData)) { await recompute(input) }
        .task(id: today) {
            let n = await CloudSync.shared.smartNotes(write: ["today", "guard"])
            withAnimation(.smooth) { smart = n }
        }
        .task(id: StreakKey(input: input, logs: logsData)) {
            let saved = logs
            let sunday = today.weekday == 0
            let (r, w) = await Task.detached(priority: .userInitiated) {
                (Streaks.streak(input, logs: saved), sunday ? Streaks.weekRecap(input, logs: saved) : nil)
            }.value
            run = r
            week = w
        }
        .task(id: NoticedKey(input: input, memory: noticedData)) {
            // Reading months of history takes a moment: done off the main thread.
            let memory = NoticedStore.decode(noticedData)
            let found = await Task.detached(priority: .userInitiated) {
                Noticed.of(input, today: input.today, snoozed: memory.snoozed, ratings: memory.ratings)
            }.value
            withAnimation(.smooth) { noticed = found }
        }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active { today = Day.today() }
        }
    }

    private func recompute(_ input: EngineInput) async {
        // Same as the web: a 90-day forecast without everyday spending (the caps are what fund it), no
        // calendars connected yet (a small buffer is held back for plans we can't see), each day shaped by
        // your habits, and lean days (needs only) when nothing is free.
        // All of it is worked out off the main thread, so the screen opens and scrolls without waiting.
        let book = PlanStore.decode(plansData)
        let own = Dictionary(budgets.map { ($0.name, $0.monthlyCents) }, uniquingKeysWith: { _, last in last })
        let prefs = CloudSync.budgetPrefs()
        let (limits, days, spendNow, cards, over, room) = await Task.detached(priority: .userInitiated) {
            let limits = PlanStore.limits(input, book)
            let cards = input.accounts.filter { $0.kind == .creditCard && $0.archived != true }.compactMap { a in
                CardGuard.of(CardBill.all(input, accountId: a.id), today: input.today)
                    .flatMap { $0.billCents > 0 ? CardGuardCard.Item(id: a.id, name: a.name, guard: $0) : nil }
            }.prefix(2).map { $0 }
            let spend = PlanStore.spendToday(input, limits, own: own, prefs: prefs)
            let bm = Budget.month(input, month: input.today, own: own, plans: PlanStore.budgetPlans(limits), prefs: prefs)
            let over = Dictionary(uniqueKeysWithValues: limits.events.compactMap { v in Budget.planPutsOver(bm, planId: v.event.id).map { (v.event.id, $0) } })
            let room = Dictionary(uniqueKeysWithValues: limits.events.compactMap { v in Budget.planBudgetRoom(bm, planId: v.event.id).map { (v.event.id, $0) } })
            // The same number for each day as everywhere else: cash is the ceiling, the budget sets the pace.
            let days = limits.capDays().map { d -> DayLimits.CapDay in
                var d = d
                let v = SpendToday.paceLimit(spend, today: input.today, date: d.cap.date, base: d.cap.baseCents, event: d.cap.eventCents)
                d.cap.capCents = v
                d.cap.remainingCents = v
                return d
            }
            return (limits, days, spend, cards, over, room)
        }.value
        if Task.isCancelled { return }
        withAnimation(.smooth) {
            self.forecast = limits.forecast90
            plan = limits.plan
            plans = limits.events.filter { $0.duplicate == nil }
            capDays = days
            usualByDay = limits.usualByDay ?? [:]
            lean = limits.lean
            spend = spendNow
            guards = cards
            overs = over
            rooms = room
        }
        if let plan { logToday(plan) }
        // The morning number for the next few mornings, when you've turned it on in Settings.
        if UserDefaults.standard.bool(forKey: MorningNote.key) {
            let titles = Dictionary(limits.events.filter { $0.duplicate == nil }.map { ($0.event.date, $0.event.title) }, uniquingKeysWith: { first, _ in first })
            await MorningNote.schedule(days.filter { $0.cap.date > input.today }.map { MorningNote.Line(date: $0.cap.date, cents: $0.cap.capCents, plan: titles[$0.cap.date]) })
        }
        await updateLowMove(input)
    }

    /// The lowest day and its breakdown are kept once a day, so the next visit can say what moved, as on the website.
    private struct LowStore: Codable { var h: Int; var prev: LowSeen?; var last: LowSeen? }

    private func updateLowMove(_ input: EngineInput) async {
        let horizon = input.settings.defaultHorizonDays
        var store = (try? JSONDecoder().decode(LowStore.self, from: lowSeenData)).flatMap { $0.h == horizon ? $0 : nil } ?? LowStore(h: horizon)
        if let last = store.last, last.day < input.today { store.prev = last }
        let prev = store.prev
        let (seen, move): (LowSeen, LowMove?) = await Task.detached(priority: .utility) {
            let f = ForecastEngine.build(input, horizonDays: horizon)
            let line = RealLine.compute(input, f)
            let seen = LowSeen(day: input.today, date: line.low.date, rows: LowWhy.rows(input, f, byDay: line.byDay, lowDate: line.low.date), soon: LowWhy.soon(f))
            guard let prev, prev.day < seen.day, prev.date >= seen.day else { return (seen, nil) }
            let atPrev = prev.date == seen.date ? nil : LowWhy.rows(input, f, byDay: line.byDay, lowDate: prev.date)
            return (seen, LowWhy.moved(prev, seen, nowAtPrev: atPrev))
        }.value
        if Task.isCancelled { return }
        store.last = seen
        if let data = try? JSONEncoder().encode(store) { lowSeenData = data }
        withAnimation(.smooth) { lowMove = move }
    }

    /// Writes down this morning's limit once a day, so tomorrow can tell whether you stayed under (as the website does).
    private func logToday(_ plan: DailyPlan) {
        var all = logs
        guard !all.contains(where: { $0.date == today }) else { return }
        all.append(LimitLog(date: today, cents: max(0, (spend?.cents ?? plan.todayCap.capCents) + plan.todayCap.spentCents), lean: false))
        logsData = LimitLogStore.encode(all)
    }

    // MARK: Hero

    private func hero(_ plan: DailyPlan) -> some View {
        let a = plan.allowance
        return VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text("Left today")
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(HeroInk.soft)
                Button { showLimitInfo = true } label: {
                    Image(systemName: "info.circle").font(.footnote).foregroundStyle(HeroInk.soft)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("How today's limit is worked out")
                Spacer()
                StatusPill(status: a.status, run: run, budget: spend?.status)
            }
            // Cents show when today's spending had cents, so "left" plus "spent" adds up to today's limit.
            Text(Format.dollars(spend?.cents ?? plan.todayCap.capCents))
                .scaledFont(76, weight: .bold, design: .serif)
                .monospacedDigit()
                .foregroundStyle(a.status == .shortfall ? HeroInk.over : HeroInk.cream)
                .contentTransition(.numericText(value: Double(spend?.cents ?? plan.todayCap.capCents)))
                .minimumScaleFactor(0.5)
                .lineLimit(1)
            if plan.allowance.status == .shortfall || lean != nil {
                Text(subline(plan))
                    .font(.callout)
                    .foregroundStyle(HeroInk.soft)
            }
            if let first = a.cardFirst {
                let name = accounts.first { $0.id == first.accountId }?.name ?? "your card"
                Label {
                    Text("\(Text("Pay by card until \(first.until.short).").fontWeight(.semibold).foregroundStyle(.primary)) Your cash is set aside for bills until then. What you put on \(name) is paid next month, from later paychecks.")
                } icon: {
                    Image(systemName: "creditcard.fill").foregroundStyle(Theme.info)
                }
                .font(.footnote)
                .foregroundStyle(.secondary)
                .padding(12)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Theme.info.opacity(0.1), in: .rect(cornerRadius: 16, style: .continuous))
            }
            if smart?.today == nil, let g = smart?.plainWords {
                Label {
                    Text(g).foregroundStyle(HeroInk.cream).fixedSize(horizontal: false, vertical: true)
                } icon: {
                    Image(systemName: "sparkles").foregroundStyle(HeroInk.mint)
                }
                .font(.footnote)
                .padding(12)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(HeroInk.mint.opacity(0.1), in: .rect(cornerRadius: 16, style: .continuous))
            }
            if let m = lowMove {
                Label {
                    Text(m.text).foregroundStyle(HeroInk.cream).fixedSize(horizontal: false, vertical: true)
                } icon: {
                    Image(systemName: m.cents > 0 ? "arrow.up.right" : "arrow.down.right").foregroundStyle(m.cents > 0 ? HeroInk.mint : HeroInk.over)
                }
                .font(.footnote)
            }
            if let note = smart?.today {
                Divider().overlay(HeroInk.line).padding(.vertical, 4)
                SmartHelpNote(text: note, onHero: true, title: "Your game plan")
            }
            Button { showingAfford = true } label: {
                Label("Can I afford it?", systemImage: "cart.badge.questionmark")
                    .font(.headline)
                    .foregroundStyle(Theme.onBrand)
                    .padding(.horizontal, 6)
            }
            .buttonStyle(.brand)
            .tint(Theme.brand)
            .padding(.top, 6)
            .sheet(isPresented: $showingAfford) {
                AffordSheet(payday: a.periods.dropFirst().first(where: \.startsWithIncome)?.start, leftToday: spend?.cents ?? plan.todayCap.capCents, budgetDaysLeft: spend?.by == .budget ? spend?.daysLeft : nil)
            }
            if let date = a.shortfallDate {
                // A dip below your minimum is cash flow: moving money in fixes it (it only zeroes the limit when
                // spending would deepen it).
                Button { fixing = Fixing(cents: a.shortfallCents, date: date, why: a.explanation) } label: {
                    Label(a.status == .shortfall ? "Fix it" : "Cash dips \(Format.dollars(a.shortfallCents)) below your minimum \(date.short) · cover it",
                          systemImage: "wrench.and.screwdriver.fill")
                        .font(.subheadline.weight(.semibold))
                }
                .buttonStyle(.glass)
                .tint(Theme.danger)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .heroCard(padding: 20)
        .padding(.top, 4)
        .alert("Left today", isPresented: $showLimitInfo) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(limitInfo(plan))
        }
    }

    /// How spare cash is worked out, with the real numbers (the same as the website's Today's limit info).
    private func limitInfo(_ plan: DailyPlan) -> String {
        let a = plan.allowance
        let plans = plan.days.reduce(0) { $0 + $1.eventCents }
        let n = a.current.days
        var t = "This is how much you can still spend today on everyday things (food, coffee, rides, shopping) without missing any bills, card payments, savings or plans before your next paycheck.\n\n"
        // The two rules first, so the number on screen is visibly the lower one; how cash is worked out after (as on the website).
        if let spend, let budget = spend.budgetCents {
            t += "We look at two things and take the lower number:\n"
            t += "Your cash allows today: \(Format.dollars(spend.cashCents))\n"
            t += "(your \(Format.dollars(max(0, plan.poolCents - plans))) spare cash, shared over the \(n) \(n == 1 ? "day" : "days") to payday: more on days you usually spend more)\n"
            t += "Your budgets allow today: \(Format.dollars(budget))\n"
            t += "Left today (the lower): \(Format.dollars(spend.cents))\n\n"
        }
        t += "How your cash is worked out\n"
        t += "Your money for the \(n) \(n == 1 ? "day" : "days") to payday: \(Format.dollars(plan.poolCents))\n"
        if plans > 0 { t += "Plans: −\(Format.dollars(plans))\n" }
        t += "Spare cash: \(Format.dollars(max(0, plan.poolCents - plans)))\n\n"
        t += "We spread spare cash across the days until payday, putting more on the days you usually spend more. "
        t += "Most of what's in checking is for bills before later paydays, so spare cash is smaller than your balance.\n\n"
        t += "Spend less today and tomorrow's number goes up. Spend more and it goes down."
        return t
    }

    private func subline(_ plan: DailyPlan) -> String {
        let a = plan.allowance
        if a.status == .shortfall, let date = a.shortfallDate {
            return "\(Format.dollars(a.shortfallCents)) short on \(date.short)"
        }
        if let lean { return "today · tight until \(lean.until.short)" }
        if let spend, spend.by == .budget {
            let planned = spend.plannedTodayCents > 0 ? "includes \(Format.dollars(spend.plannedTodayCents)) planned · " : ""
            // The same pool "Can I afford it?" uses: this pay period's spending money, less plans already in it.
            let free = max(0, plan.poolCents - plan.days.reduce(0) { $0 + $1.eventCents })
            return "\(planned)\(Format.dollars(free)) spare cash until payday"
        }
        var text = "\(Format.dollars(plan.poolCents)) left to \(a.current.end.short)"
        if let next = a.periods.dropFirst().first(where: \.startsWithIncome) {
            text += " · payday in \(today.days(until: next.start))d"
        }
        return text
    }

    private func notes(_ plan: DailyPlan) -> some View {
        let list = plan.notes.filter { $0 != plan.allowance.explanation.first }
        return SurfaceCard {
            ForEach(Array(list.enumerated()), id: \.element) { i, note in
                HStack(alignment: .top, spacing: 12) {
                    Glyph(style: Self.noteStyle(note), size: 30)
                    Text(note)
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                        .fixedSize(horizontal: false, vertical: true)
                    Spacer(minLength: 0)
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 12)
                if i < list.count - 1 { Divider().overlay(Theme.hairline).padding(.leading, 56) }
            }
        }
    }

    /// An icon for each kind of note: money held back, money already spent, anything else.
    private static func noteStyle(_ note: String) -> GlyphStyle {
        if note.contains("set aside") { return GlyphStyle(symbol: "lock.shield.fill", tint: CategoryStyle.savings.tint) }
        if note.contains("already spent") { return CategoryStyle.shopping }
        return GlyphStyle(symbol: "info", tint: Theme.brand)
    }

}

/// On track / Tight / Shortfall, like the web's status pill.
private struct StatusPill: View {
    let status: AllowanceStatus
    var run: Streaks.Streak?
    /// How the month is going against your budget (as the website's pill).
    var budget: SpendToday.Status?

    var body: some View {
        // As the website: a run of days under comes first, then how the last ten went, then the status.
        let (text, symbol, color): (String, String, Color) = if let run, run.run >= 2 {
            ("\(run.run)-day streak", "checkmark.circle.fill", Theme.brand)
        } else if let run, run.recentOf >= 5, run.recentUnder < run.recentOf {
            ("\(run.recentUnder) of the last \(run.recentOf)", "checkmark.circle.fill", Theme.brand)
        } else if status == .ok, budget == .over {
            ("Over budget", "exclamationmark.circle.fill", Theme.warn)
        } else if status == .ok, budget == .hot {
            ("Tight", "flame.fill", Theme.warn)
        } else {
            switch status {
            case .ok: ("On track", "checkmark.circle.fill", Theme.brand)
            case .tight: ("Tight", "exclamationmark.circle.fill", Theme.warn)
            case .shortfall: ("Short", "xmark.octagon.fill", Theme.danger)
            }
        }
        Label(text, systemImage: symbol)
            .font(.caption.weight(.bold))
            .foregroundStyle(color)
            .padding(.horizontal, 10)
            .padding(.vertical, 5)
            .background(color.opacity(0.14), in: .capsule)
    }
}

/// This pay period at a glance: how far through it you are and what's left to spread.
private struct PeriodCard: View {
    let plan: DailyPlan
    let today: Day

    var body: some View {
        let p = plan.allowance.current
        let progress = Advisor.periodProgress(plan, today: today)
        let share = Double(progress.dayOf) / Double(max(1, p.days))
        return VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .firstTextBaseline) {
                Text("This pay period")
                    .font(.headline)
                    .foregroundStyle(Theme.display)
                Spacer()
                Text("\(p.start.short) – \(p.end.short)")
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
            }
            GeometryReader { geo in
                ZStack(alignment: .leading) {
                    Capsule().fill(Theme.hairline)
                    Capsule()
                        .fill(Theme.brandFill)
                        .frame(width: max(10, geo.size.width * min(1, share)))
                }
            }
            .frame(height: 8)
            HStack {
                Text("Day \(progress.dayOf) of \(p.days)")
                Spacer()
                Text("\(progress.daysLeft) \(progress.daysLeft == 1 ? "day" : "days") left")
            }
            .font(.footnote.weight(.medium))
            .foregroundStyle(.secondary)
            .monospacedDigit()
        }
        .padding(18)
        .background(Theme.surface, in: .rect(cornerRadius: 28, style: .continuous))
        .accessibilityElement(children: .combine)
    }
}

/// Each day's limit, today first: this pay period's firm limits, then later days as faded estimates
/// (the website's DailyCaps), 7, 30 or 90 days at a time.
private struct DayCapsStrip: View {
    let days: [DayLimits.CapDay]
    let today: Day
    @Binding var selected: Day
    /// Next payday and the spare cash until then (the hero's number), for the line under the strip.
    var payday: Day? = nil
    var spareCents: Cents = 0
    var usualByDay: [Day: Cents] = [:]
    @AppStorage("rt.capSpan") private var span = "7"
    @State private var showInfo = false
    @State private var showNearlyUsed = false

    /// dashboard.tsx nearlyUsed: late in a month whose budgets are nearly used, the days left are small. Say why
    /// once: what the budgets have left for those days, beside what they usually take.
    private var nearlyUsed: (left: Cents, usual: Cents, days: Int)? {
        let month = today.iso.prefix(7)
        let rest = days.dropFirst().filter { !$0.estimate && $0.cap.date.iso.prefix(7) == month }
        let room: (DayLimits.CapDay) -> Cents = { max(0, $0.cap.capCents - $0.cap.eventCents) }
        let usual: (DayLimits.CapDay) -> Cents = { usualByDay[$0.cap.date] ?? 0 }
        let small = rest.filter { $0.cap.lean != true && usual($0) >= 1_000 && Double(room($0)) < Double(usual($0)) * 0.25 }
        guard small.count >= 2 else { return nil }
        return (rest.reduce(0) { $0 + room($1) }, rest.reduce(0) { $0 + usual($1) }, rest.count)
    }

    /// Until payday: what the limits add up to (plans on top), beside the spare cash, as on the website.
    private var untilPayday: String? {
        let toPay = days.filter { !$0.estimate && (payday == nil || $0.cap.date < payday!) }
        guard toPay.count > 1 else { return nil }
        // Summed in the whole dollars each day shows, so the total matches the strip to the dollar.
        let whole: (Cents) -> Cents = { Cents(ForecastEngine.jsRound(Double($0) / 100)) * 100 }
        let limits = toPay.reduce(0) { $0 + whole(max(0, $1.cap.capCents - $1.cap.eventCents)) }
        let plans = toPay.reduce(0) { $0 + whole($1.cap.eventCents) }
        // The chips' own total first, so it adds up on screen; then how it splits between plans and spare cash.
        // The chips are everyday limits now (plans are the blue dot), so they add up against spare cash alone.
        var text = "Until payday these add up to \(Format.dollars(limits)) of your \(Format.dollars(spareCents)) spare cash"
        text += spareCents > limits + 500 ? "; the other \(Format.dollars(spareCents - limits)) stays free as a buffer." : "."
        if plans > 0 { text += " Plans (\(Format.dollars(plans))) are set aside on top." }
        return text
    }

    private var shown: ArraySlice<DayLimits.CapDay> { days.prefix(Int(span) ?? 7) }
    /// A new month starts its own budgets: the 1st where the limit steps.
    private var monthStep: Day? {
        let s = Array(shown)
        return s.indices.dropFirst().first { i in
            s[i].cap.date.iso.hasSuffix("-01")
                && abs((s[i].cap.capCents - s[i].cap.eventCents) - (s[i - 1].cap.capCents - s[i - 1].cap.eventCents)) >= 500
        }.map { s[$0].cap.date }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                SectionTitle(text: "Days ahead")
                // How the days add up sits behind ⓘ, so Today leads with one number (as on the website).
                Button { showInfo = true } label: {
                    Image(systemName: "info.circle").font(.footnote).foregroundStyle(.secondary)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("About the days ahead")
                .alert("Days ahead", isPresented: $showInfo) {
                    Button("OK", role: .cancel) {}
                } message: {
                    Text("Each light is a day: the taller it is, the more room that day has. A solid light is known; an outlined one is an estimate until its pay period starts. A dot above means a plan sits on that day, with its money set aside on top." + (untilPayday.map { " " + $0 } ?? ""))
                }
                Spacer(minLength: 0)
                if days.count > 7 {
                    PillSwitch(options: [PillOption(value: "7", label: "7d"), PillOption(value: "30", label: "30d"), PillOption(value: "90", label: "90d")],
                               selection: $span)
                        .frame(width: 176)
                }
            }
            ScrollView(.horizontal) {
                // The lights: one capsule per day on one baseline (as on the website).
                LazyHStack(alignment: .bottom, spacing: wide ? 6 : 4) {
                    ForEach(shown, id: \.cap.date) { day in
                        Button {
                            withAnimation(.snappy) { selected = day.cap.date }
                        } label: { tile(day) }
                        .buttonStyle(.plain)
                    }
                }
                .padding(.vertical, 2)
            }
            .scrollIndicators(.hidden)
            .onChange(of: span) {
                if !shown.contains(where: { $0.cap.date == selected }) { selected = today }
            }
            if let n = nearlyUsed {
                Button { showNearlyUsed = true } label: {
                    HStack(spacing: 6) {
                        Circle().fill(Theme.warnFill).frame(width: 6, height: 6)
                        Text("Budgets nearly used").font(.caption.weight(.semibold)).foregroundStyle(Theme.warn)
                        Image(systemName: "info.circle").font(.caption).foregroundStyle(Theme.warn)
                    }
                    .padding(.horizontal, 10)
                    .padding(.vertical, 6)
                    .background(Theme.warnFill.opacity(0.15), in: .capsule)
                }
                .buttonStyle(.plain)
                .alert("Budgets nearly used", isPresented: $showNearlyUsed) {
                    Button("OK", role: .cancel) {}
                } message: {
                    Text("This month's budgets have about \(Format.dollars(n.left)) left for the next \(n.days) days, where you'd usually spend about \(Format.dollars(n.usual)). That's why these days are small. Budgets start fresh on the 1st.")
                }
            }
            if let step = monthStep {
                Text("From \(step.short), limits follow \(step.date().formatted(.dateTime.month(.wide)))'s budgets.")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    private var wide: Bool { (Int(span) ?? 7) == 7 }
    /// The tallest light: the biggest day in view (today counted at its morning size).
    private var tallest: Cents {
        max(1, shown.map { max(0, $0.cap.capCents - $0.cap.eventCents) + ($0.cap.date == today ? $0.cap.spentCents : 0) }.max() ?? 1)
    }

    /// One light: height is that day's room; solid is known, outline is an estimate; a dot above is a plan;
    /// today is the wide first light and drains as you spend.
    private func tile(_ day: DayLimits.CapDay) -> some View {
        let d = day.cap
        let isToday = d.date == today
        let isSelected = d.date == selected
        let isPay = payday != nil && d.date == payday
        let limit = max(0, d.capCents - d.eventCents)
        let full = isToday ? limit + d.spentCents : limit
        let h: CGFloat = 24 + 48 * min(1, CGFloat(full) / CGFloat(tallest))
        let tone: Color = d.lean == true ? Theme.warnFill : Theme.brandFill
        let w: CGFloat = wide ? (isToday ? 44 : 24) : 10
        return VStack(spacing: 6) {
            Circle().fill(d.eventCents > 0 ? Color.primary : Color.clear).frame(width: 6, height: 6)
            ZStack(alignment: .bottom) {
                if day.estimate {
                    Capsule().strokeBorder(tone.opacity(0.55), lineWidth: 1.5)
                } else {
                    Capsule().fill(isToday ? tone.opacity(0.22) : tone)
                    if isToday {
                        Capsule().fill(tone).frame(height: full > 0 ? h * CGFloat(limit) / CGFloat(full) : 0)
                    }
                }
            }
            .frame(width: w, height: h)
            .clipShape(Capsule())
            .padding(3)
            .overlay { if isSelected { Capsule().strokeBorder(Color.primary, lineWidth: 2) } }
            .frame(height: 78, alignment: .bottom)
            if wide {
                Text(Format.dollars(limit))
                    .font(.system(.footnote).weight(.heavy))
                    .monospacedDigit()
                    .lineLimit(1)
                    .minimumScaleFactor(0.7)
                    .foregroundStyle(day.estimate ? Color.secondary : Theme.display)
                Text(isToday ? "Today" : isPay ? "Pay" : d.date.date().formatted(.dateTime.weekday(.abbreviated)))
                    .font(.caption.weight(isToday || isPay ? .bold : .regular))
                    .foregroundStyle(isToday || isPay ? Theme.brand : Color.secondary)
            }
        }
        .frame(width: wide ? (isToday ? 60 : 44) : 12)
        .contentShape(.rect)
        .accessibilityElement(children: .combine)
        .accessibilityLabel(Text("\(d.date.short), \(Format.dollars(max(0, d.capCents - d.eventCents)))\(day.estimate ? ", estimate" : "")\(d.eventCents > 0 ? ", plus \(Format.dollars(d.eventCents)) for plans" : "")\(d.lean == true ? ", needs only" : "")"))
        .accessibilityAddTraits(isSelected ? .isSelected : [])
    }
}

/// The picked day, as on the website's day card: what's left (or to spend) that day, why, and what moves money then.
private struct DayCard: View {
    let cap: DayCap
    var estimate = false
    let items: [ForecastItem]
    let today: Day
    /// That day's plans, each opening its own pop-up.
    var plans: [EventView] = []
    var openPlan: (EventView) -> Void = { _ in }
    /// Tapping a planned move (e.g. from savings) offers to remove it.
    var openTransfer: (ForecastItem) -> Void = { _ in }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .firstTextBaseline) {
                Text(cap.date == today ? "Today" : cap.date.date().formatted(.dateTime.weekday(.wide).month(.abbreviated).day()))
                    .font(.headline)
                Spacer()
                Text(Format.dollars(max(0, cap.capCents - cap.eventCents)))
                    .font(.system(.title2).weight(.heavy))
                    .monospacedDigit()
                    .foregroundStyle(Theme.display)
                    .contentTransition(.numericText())
                Text(cap.date == today || cap.spentCents > 0 ? "left" : "to spend")
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
            }
            // A day with a plan: how its number splits, in the same whole dollars, so it adds up (as on the website).
            if cap.eventCents > 0 {
                let name = cap.eventIds.count == 1 ? (plans.first { $0.event.id == cap.eventIds[0] }?.event.title ?? "a plan") : "plans"
                Text("plus \(Format.dollars(cap.eventCents)) set aside for \(name)")
                    .font(.caption)
                    .monospacedDigit()
                    .foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity, alignment: .trailing)
            }
            if estimate {
                Label("An estimate: it firms up when this pay period starts.", systemImage: "sparkles")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            }
            if let reasons = cap.reasons, !reasons.isEmpty {
                ReasonRows(reasons: reasons, date: cap.date, today: today, compact: true, capCents: cap.capCents)
            }
            if !plans.isEmpty {
                VStack(spacing: 8) {
                    ForEach(plans) { v in
                        Button { openPlan(v) } label: { PlanLine(view: v, today: today, showDate: false, size: 28) }
                            .buttonStyle(.plain)
                    }
                }
            }
            if items.isEmpty && plans.isEmpty {
                Text("No bills, paydays or plans this day.")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            } else {
                VStack(spacing: 8) {
                    ForEach(items, id: \.id) { it in
                        HStack(spacing: 10) {
                            Glyph(style: CategoryStyle.of(kind: it.kind, category: it.category), size: 28)
                            // A card purchase (like the weekly groceries) moves no cash that day: shown at its price, on your card.
                            let onCard = it.cashEffectCents == 0 && it.kind == .cardPurchase
                            let cents = onCard ? -it.postings.reduce(0) { $0 + max(0, -$1.deltaCents) } : it.cashEffectCents
                            Text(onCard ? "\(it.label) · on your card, set aside already" : it.label).font(.subheadline).lineLimit(2)
                            Spacer(minLength: 8)
                            Text("\(cents > 0 ? "+" : cents < 0 ? "−" : "")\(Format.dollars(abs(cents)))")
                                .font(.subheadline.weight(.semibold))
                                .monospacedDigit()
                                .foregroundStyle(cents > 0 ? Theme.brand : .primary)
                            if it.source == .transfer {
                                Image(systemName: "chevron.right").font(.caption.weight(.semibold)).foregroundStyle(.tertiary)
                            }
                        }
                        .contentShape(.rect)
                        .onTapGesture { if it.source == .transfer { openTransfer(it) } }
                    }
                }
            }
        }
        .padding(16)
        .background(Theme.surface, in: .rect(cornerRadius: 28, style: .continuous))
        .animation(.snappy, value: cap.date)
    }
}

/// Why it's lean, in one line (the website's LeanWhy): the payment that takes the room, and how much more
/// cash would bring back limits at your usual pace. One tap plans that move from savings into checking.
private struct LeanWhyCard: View {
    let lean: DayLimits.LeanWhy
    let today: Day
    @Environment(\.modelContext) private var context
    @Query(sort: \AccountRecord.sortOrder) private var accounts: [AccountRecord]
    @State private var done: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .top, spacing: 12) {
                Glyph(style: GlyphStyle(symbol: "leaf.fill", tint: Theme.warn), size: 30)
                if let cause = lean.cause {
                    Text("\(Text("Why lean: ").fontWeight(.semibold).foregroundStyle(.primary))\(cause.label) (\(Text(Format.dollars(cause.cents)).fontWeight(.semibold).foregroundStyle(.primary))) on \(cause.date.short) takes almost all your cash.\(lean.moveCents > 0 ? " About \(Format.dollars(lean.moveCents)) more would bring back limits at your usual pace." : "")")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            if let done {
                Label(done, systemImage: "checkmark.circle.fill")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(Theme.brand)
            } else if lean.moveCents > 0, let from = lean.from {
                Button(action: move) {
                    Text("Move \(Format.dollars(lean.moveCents)) from \(from.name) by \(lean.moveBy.short)")
                        .font(.footnote.weight(.semibold))
                        .padding(.horizontal, 14)
                        .padding(.vertical, 8)
                        .glassEffect(.regular.tint(Theme.warn.opacity(0.18)).interactive(), in: .capsule)
                }
                .buttonStyle(.plain)
                .padding(.leading, 42)
            }
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.warn.opacity(0.08), in: .rect(cornerRadius: 20, style: .continuous))
    }

    /// As the website's coverShortfall: a planned move from that savings account to checking, in your forecast.
    private func move() {
        guard let from = lean.from else { return }
        let live = accounts.filter { !$0.archived }
        guard let to = live.first(where: { $0.isSpendable && $0.kindRaw == "checking" }) ?? live.first(where: { $0.isSpendable && $0.kindRaw != "savings" }) else {
            done = "Couldn't find checking"
            return
        }
        let date = lean.moveBy >= today ? lean.moveBy : today
        context.insert(TransferRecord(dateISO: date.iso, fromAccountId: from.id, toAccountId: to.id, amountCents: lean.moveCents, note: "Cover the shortfall"))
        try? context.save()
        withAnimation(.smooth) { done = "Planned for \(date.short). It's in your forecast now." }
    }
}

/// The spending guardrail (the website's CardGuards): what you buy on a card now is paid next month, so the
/// question is whether that bill stays within what you can pay when it's due. One bar per card:
/// on it so far, still coming at your usual pace (and plans), against the most you can pay.
struct CardGuardCard: View {
    nonisolated struct Item: Identifiable, Equatable, Sendable {
        let id: String
        let name: String
        let `guard`: CardGuard
    }

    let items: [Item]
    /// The card whose sums are open.
    @State private var open: String?
    /// Cards shown in full (tap a row); ones that need a look start open.
    @State private var shown: Set<String>?

    /// Over what you can pay, or within 5% of it.
    static func needsLook(_ g: CardGuard) -> Bool { g.gapCents < 0 || Double(g.gapCents) < Double(g.maxCents) * 0.05 }

    private func isShown(_ it: Item) -> Bool { (shown ?? Set(items.filter { Self.needsLook($0.guard) }.map(\.id))).contains(it.id) }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            SectionTitle(text: items.count == 1 ? "Next card bill" : "Next card bills")
            VStack(spacing: 0) {
                ForEach(Array(items.enumerated()), id: \.element.id) { i, it in
                    if i > 0 { Divider().overlay(Theme.hairline) }
                    row(it)
                }
            }
            .background(Theme.surface, in: .rect(cornerRadius: 28, style: .continuous))
        }
    }

    private func row(_ it: Item) -> some View {
        let g = it.guard
        let fits = g.gapCents >= 0
        let tight = fits && Double(g.gapCents) < Double(g.maxCents) * 0.05
        let tone = !fits ? Theme.danger : tight ? Theme.warn : Theme.brand
        let full = isShown(it)
        return VStack(alignment: .leading, spacing: 12) {
            Button {
                withAnimation(.smooth) {
                    var s = shown ?? Set(items.filter { Self.needsLook($0.guard) }.map(\.id))
                    if s.contains(it.id) { s.remove(it.id) } else { s.insert(it.id) }
                    shown = s
                }
            } label: {
                HStack(spacing: 12) {
                    Glyph(style: CategoryStyle.card, size: 34)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(it.name).font(.subheadline.weight(.semibold)).foregroundStyle(.primary).lineLimit(1).minimumScaleFactor(0.85)
                        Text("Due \(g.due.short)" + (full ? "" : " · " + Format.dollars(g.billCents))).font(.caption).monospacedDigit().foregroundStyle(.secondary)
                    }
                    Spacer(minLength: 6)
                    Image(systemName: !fits ? "exclamationmark.triangle.fill" : tight ? "minus.circle.fill" : "checkmark.circle.fill")
                        .font(.subheadline)
                        .foregroundStyle(tone)
                        .accessibilityLabel(!fits ? "Over" : tight ? "Tight" : "Fits")
                    Image(systemName: "chevron.down")
                        .font(.caption2.weight(.bold))
                        .foregroundStyle(.tertiary)
                        .rotationEffect(.degrees(full ? 180 : 0))
                }
                .contentShape(.rect)
            }
            .buttonStyle(.plain)
            .accessibilityHint(full ? "Show less" : "Show the details")
            if full { detail(it, g: g, fits: fits, tone: tone) }
        }
        .padding(16)
    }

    @ViewBuilder
    private func detail(_ it: Item, g: CardGuard, fits: Bool, tone: Color) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            if let closes = g.closes {
                Text("This bill closes \(closes.short): card spending until then lands on it or the one before.").font(.caption).foregroundStyle(.secondary)
            }
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Text(Format.dollars(g.billCents))
                    .scaledFont(30, weight: .bold, design: .serif)
                    .monospacedDigit()
                    .foregroundStyle(Theme.display)
                Text("of \(Format.dollars(max(0, g.maxCents))) you can pay")
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
            }
            bar(g, tone: tone)
            HStack(spacing: 14) {
                legend(Circle().fill(tone), "\(Format.dollars(g.onCardCents)) on it")
                legend(StripeFill(color: tone).clipShape(Circle()), "\(Format.dollars(g.comingCents)) coming")
                legend(Capsule().fill(Color.primary.opacity(0.7)).frame(width: 2), "most you can pay")
            }
            .font(.caption)
            .foregroundStyle(.secondary)
            Group {
                if fits {
                    Text("\(Text("✓ Room for about \(Format.dollars(g.gapCents)) more").fontWeight(.semibold).foregroundStyle(.primary)) at your usual pace. You can still pay this in full on \(g.due.short) and stay above your minimum.")
                } else if let per = g.perDayCents, let closes = g.closes {
                    Text("\(Text("\(Format.dollars(-g.gapCents)) more than you can pay").fontWeight(.semibold).foregroundStyle(.primary)) on \(g.due.short). Spend about \(Text("\(Format.dollars(per)) a day less").fontWeight(.semibold).foregroundStyle(.primary)) on it until \(closes.short) and it fits.")
                } else {
                    Text("\(Text("\(Format.dollars(-g.gapCents)) more than you can pay").fontWeight(.semibold).foregroundStyle(.primary)) on \(g.due.short). Spending less on it brings it back in line.")
                }
            }
            .font(.footnote)
            .foregroundStyle(.secondary)
            .padding(12)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background((fits ? Theme.brand : Theme.danger).opacity(0.08), in: .rect(cornerRadius: 14, style: .continuous))
            Button {
                withAnimation(.smooth) { open = open == it.id ? nil : it.id }
            } label: {
                HStack(spacing: 4) {
                    Text("How it adds up")
                    Image(systemName: "chevron.down")
                        .font(.caption2.weight(.bold))
                        .rotationEffect(.degrees(open == it.id ? 180 : 0))
                }
                .font(.footnote.weight(.semibold))
                .foregroundStyle(Theme.brand)
            }
            .buttonStyle(.plain)
            if open == it.id {
                VStack(spacing: 10) {
                    sums("The bill on \(g.due.short)", g.billLines, total: ("Expected bill", g.billCents))
                    sums("Most you can pay on \(g.due.short)", g.maxLines, total: ("Most you can pay", g.maxCents))
                }
                .transition(.opacity.combined(with: .move(edge: .top)))
            }
        }
        .transition(.opacity.combined(with: .move(edge: .top)))
    }

    private func sums(_ title: String, _ lines: [CardRoomLine], total: (String, Cents), note: String? = nil) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(title).font(.caption.weight(.semibold))
            ForEach(Array(lines.enumerated()), id: \.offset) { _, l in
                HStack(alignment: .firstTextBaseline) {
                    Text(l.label).foregroundStyle(.secondary)
                    Spacer(minLength: 8)
                    Text((l.cents < 0 ? "−" : "") + Format.dollars(abs(l.cents))).monospacedDigit()
                }
            }
            Divider().overlay(Theme.hairline)
            HStack {
                Text(total.0).fontWeight(.semibold)
                Spacer()
                Text(Format.dollars(total.1)).fontWeight(.semibold).monospacedDigit()
            }
            if let note { Text(note).font(.caption2).foregroundStyle(.tertiary) }
        }
        .font(.footnote)
        .padding(12)
        .background(Theme.hairline.opacity(0.35), in: .rect(cornerRadius: 14, style: .continuous))
    }

    private func legend(_ mark: some View, _ text: String) -> some View {
        HStack(spacing: 5) {
            mark.frame(width: 8, height: 8)
            Text(text).monospacedDigit().lineLimit(1)
        }
    }

    private func bar(_ g: CardGuard, tone: Color) -> some View {
        GeometryReader { geo in
            let scale = Double(max(g.billCents, g.maxCents, 1)) * 1.04
            let w = geo.size.width
            let on = w * Double(max(0, g.onCardCents)) / scale
            let coming = w * Double(max(0, g.comingCents)) / scale
            ZStack(alignment: .leading) {
                Capsule().fill(Theme.hairline.opacity(0.6))
                HStack(spacing: 0) {
                    Rectangle().fill(tone).frame(width: on)
                    StripeFill(color: tone).frame(width: coming)
                }
                .clipShape(.capsule)
                if g.maxCents > 0 {
                    Capsule().fill(Color.primary.opacity(0.7))
                        .frame(width: 2.5, height: 22)
                        .offset(x: min(w, w * Double(g.maxCents) / scale) - 1.25)
                }
            }
            .frame(height: 12)
            .frame(maxHeight: .infinity)
        }
        .frame(height: 22)
        .accessibilityHidden(true)
    }
}
