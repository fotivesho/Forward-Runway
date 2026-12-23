import Foundation
import RunwayKit
import SwiftData

/// Your plans and what you've told the app about their costs: a small list kept in the app's settings
/// (like the daily-limit log), not the main store. The actions match the website's (actions.ts:
/// addManualEvent, correctEvent, applyPlanOption, setEventDuplicate, deleteEvent).
nonisolated struct PlanBook: Codable, Hashable, Sendable {
    var events: [CalendarEvent] = []
    var corrections: [CorrectionRow] = []
    /// Things you want with a price and no date yet (the website keeps them as "someday:" preferences).
    var someday: [SomedayItem] = []

    init(events: [CalendarEvent] = [], corrections: [CorrectionRow] = [], someday: [SomedayItem] = []) {
        self.events = events
        self.corrections = corrections
        self.someday = someday
    }

    /// Lists saved before one existed read as empty.
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        events = try c.decodeIfPresent([CalendarEvent].self, forKey: .events) ?? []
        corrections = try c.decodeIfPresent([CorrectionRow].self, forKey: .corrections) ?? []
        someday = try c.decodeIfPresent([SomedayItem].self, forKey: .someday) ?? []
    }
}

enum PlanStore {
    static let key = "plans"
    /// Set once the sample's plans have been added, so they're added only once.
    static let sampleKey = "samplePlans"
    static let sampleSomedayKey = "sampleSomeday"

    nonisolated static func decode(_ data: Data) -> PlanBook {
        (try? JSONDecoder().decode(PlanBook.self, from: data)) ?? PlanBook()
    }

    static func encode(_ book: PlanBook) -> Data {
        (try? JSONEncoder().encode(book)) ?? Data()
    }

    static func load(_ defaults: UserDefaults = .standard) -> PlanBook {
        decode(defaults.data(forKey: key) ?? Data())
    }

    static func save(_ book: PlanBook, _ defaults: UserDefaults = .standard) {
        defaults.set(encode(book), forKey: key)
        NotificationCenter.default.post(name: .localDataChanged, object: nil)
    }

    static func update(_ defaults: UserDefaults = .standard, _ change: (inout PlanBook) -> Void) {
        var book = load(defaults)
        change(&book)
        save(book, defaults)
    }

    /// No calendars on the phone yet: plans are added by hand, so a buffer is held back for plans we can't see.
    nonisolated static let calendarIncomplete = true

    /// Today's and the Plan tab's limits with your plans set aside, and each plan's answer.
    nonisolated static func limits(_ input: EngineInput, _ book: PlanBook) -> DayLimits {
        DayLimits.of(input, events: book.events, corrections: book.corrections, sources: calendarSources(),
                     calendarIncomplete: calendarIncomplete)
    }

    /// Your calendars' names: your account's when signed in, the sample's otherwise.
    nonisolated static func calendarSources() -> [CalendarSourceName] {
        let mine = CloudSync.sources()
        return mine.isEmpty ? SampleHousehold.Calendar.sources : mine
    }

    /// Your plans as Budget counts them (the website's dashboard plans → budgetMonth): each one's cost as
    /// its advice sets it, in its category; duplicates left out.
    nonisolated static func budgetPlans(_ input: EngineInput, _ book: PlanBook) -> [Budget.MonthPlan] {
        if book.events.isEmpty { return [] }
        return budgetPlans(limits(input, book))
    }

    nonisolated static func budgetPlans(_ limits: DayLimits) -> [Budget.MonthPlan] {
        limits.events.filter { $0.duplicate == nil }.map { v in
            Budget.MonthPlan(id: v.event.id, title: v.event.title, date: v.event.date, cents: v.advice?.capCents ?? 0,
                             category: SmartEstimate.planCategory(title: v.event.title, category: v.event.category, estimateCategory: v.estimate.category))
        }
    }

    /// Today's number (the website's spend-today.ts, as its dashboard works it out): cash is the ceiling,
    /// this month's budget sets the pace, and you see the lower of the two.
    nonisolated static func spendToday(_ input: EngineInput, _ limits: DayLimits, own: [String: Cents], prefs: Budget.Prefs) -> SpendToday {
        // The limits already worked it out, category by category, from the same budgets (dashboard.ts's spendToday).
        if let st = limits.spend, own == (input.budgets ?? [:]) { return st }
        let m = Budget.month(input, month: input.today, own: own, plans: budgetPlans(limits), prefs: prefs)
        return SpendToday.of(m, today: input.today, cashCents: limits.plan.todayCap.capCents,
                             cashTight: limits.leanDates.contains(input.today) || limits.plan.allowance.status == .shortfall,
                             spentTodayCents: limits.plan.todayCap.spentCents, room: input.dayRoom ?? [:])
    }

    // MARK: Actions

    /// A plan you added (addManualEvent): with an amount, it's yours and remembered for similar plans.
    static func add(title: String, date: Day, cents: Cents?, paymentAccountId: String?, category: String?) {
        update { book in
            var e = CalendarEvent(id: UUID().uuidString.lowercased(), date: date, title: String(title.prefix(200)))
            e.estimateCents = cents
            e.estimateSource = cents != nil ? "user" : nil
            e.estimateConfirmed = cents != nil
            e.paymentAccountId = paymentAccountId
            e.category = category
            e.userCorrected = true
            book.events.append(e)
            if let cents { remember(&book, title: e.title, .init(estimateCents: cents)) }
        }
    }

    /// Change a plan (correctEvent). Leaving `estimate` nil keeps the cost it has.
    static func correct(_ id: String, title: String? = nil, date: Day? = nil, estimate: Cents? = nil, notSpending: Bool = false,
                        cap: Cents? = nil, decision: Recommendation? = nil, essential: Bool? = nil, paymentAccountId: String?,
                        rememberForSimilar: Bool = true) {
        update { book in
            guard let i = book.events.firstIndex(where: { $0.id == id }) else { return }
            var e = book.events[i]
            if let title, !title.trimmingCharacters(in: .whitespaces).isEmpty { e.title = String(title.prefix(200)) }
            e.userCorrected = true
            if let essential { e.essential = essential }
            e.decision = decision
            e.capCents = notSpending ? 0 : cap
            e.paymentAccountId = paymentAccountId
            if let date { e.date = date }
            let cost = notSpending ? 0 : estimate
            if let cost {
                e.estimateCents = cost
                e.estimateSource = "user"
                e.estimateConfirmed = true
            }
            book.events[i] = e
            if rememberForSimilar && (cost != nil || notSpending) {
                remember(&book, title: e.title, .init(estimateCents: cost, capCents: cap, notSpending: notSpending))
            }
        }
    }

    /// Just the cost, keeping everything else about the plan (the website's cost box).
    static func setCost(_ e: CalendarEvent, cents: Cents) {
        correct(e.id, estimate: cents, cap: e.capCents, decision: e.decision, essential: e.essential, paymentAccountId: e.paymentAccountId)
    }

    /// Move a plan to another day, keeping everything else (the ⋯ menu's "Move date").
    static func move(_ e: CalendarEvent, to date: Day) {
        correct(e.id, date: date, cap: e.capCents, decision: e.decision, essential: e.essential, paymentAccountId: e.paymentAccountId,
                rememberForSimilar: false)
    }

    /// applyPlanOption "decline": skip it, its money goes back to your days.
    static func skip(_ id: String) {
        update { book in
            guard let i = book.events.firstIndex(where: { $0.id == id }) else { return }
            book.events[i].decision = .skip
            book.events[i].userCorrected = true
        }
    }

    /// applyPlanOption "undo": back to the app's suggestion, and the savings moves planned for it removed.
    static func undo(_ id: String, context: ModelContext? = nil) {
        var title: String?
        update { book in
            guard let i = book.events.firstIndex(where: { $0.id == id }) else { return }
            book.events[i].decision = nil
            title = book.events[i].title
        }
        if let context, let title {
            let note = moveNote(title)
            let planned = (try? context.fetch(FetchDescriptor<TransferRecord>())) ?? []
            for t in planned where t.statusRaw == "planned" && t.note == note { context.delete(t) }
            try? context.save()
        }
    }

    /// The note on a savings move planned for a plan (the website's "For <title>").
    static func moveNote(_ title: String) -> String { "For \(title.prefix(100))" }

    /// applyPlanOption with one of a plan's other ways: savings moves (planned transfers into the account that
    /// pays for it), other plans skipped, a lower cap or a new date; then it's going ahead, paid this way.
    static func apply(_ event: CalendarEvent, _ option: AffordAction, paymentAccountId: String?, accounts: [Account], today: Day, context: ModelContext) {
        let a = option.apply ?? AffordAction.Apply()
        if let moves = a.moves, !moves.isEmpty {
            let pay = accounts.first { $0.id == paymentAccountId }
            let payTarget: Account? = pay.flatMap { p in
                p.kind == .creditCard ? accounts.first { $0.id == p.paymentAccountId } : (p.isSpendable ? p : nil)
            }
            let target = payTarget
                ?? accounts.first { $0.isSpendable && $0.kind == .checking && $0.archived != true }
                ?? accounts.first { $0.isSpendable && $0.archived != true }
            if let target {
                let date = a.date.map { $0 >= today ? $0 : today } ?? today
                for m in moves where m.fromAccountId != target.id && m.cents > 0 && m.cents <= 100_000_000 {
                    guard accounts.first(where: { $0.id == m.fromAccountId })?.kind == .savings else { continue }
                    context.insert(TransferRecord(dateISO: date.iso, fromAccountId: m.fromAccountId, toAccountId: target.id, amountCents: m.cents,
                                                  note: moveNote(event.title)))
                }
                try? context.save()
            }
        }
        update { book in
            for id in (a.skipEventIds ?? []).prefix(5) where id != event.id {
                guard let j = book.events.firstIndex(where: { $0.id == id }) else { continue }
                book.events[j].decision = .skip
                book.events[j].userCorrected = true
            }
            guard let i = book.events.firstIndex(where: { $0.id == event.id }) else { return }
            book.events[i].decision = .proceed
            book.events[i].userCorrected = true
            if let cap = a.capCents, cap > 0 {
                book.events[i].decision = .cheaper
                book.events[i].capCents = cap
            }
            if let d = a.newDate { book.events[i].date = d }
            book.events[i].paymentAccountId = paymentAccountId
        }
    }

    /// "This will plan a $410 transfer from savings on Dec 9, cap it at $60. Go ahead?" (afford-result.tsx confirmText)
    static func confirmText(_ option: AffordAction) -> String {
        var parts: [String] = []
        let total = (option.apply?.moves ?? []).reduce(0) { $0 + $1.cents }
        if total > 0 { parts.append("plan a \(Format.dollars(total)) transfer from savings" + (option.apply?.date.map { " on \($0.short)" } ?? "")) }
        if let n = option.apply?.skipEventIds?.count, n > 0 { parts.append("skip \(n == 1 ? "the other plan" : "those plans")") }
        if let c = option.apply?.capCents, c > 0 { parts.append("cap it at \(Format.dollars(c))") }
        if let d = option.apply?.newDate { parts.append("move it to \(d.short)") }
        if parts.isEmpty { parts.append("keep it and spend lighter until then") }
        return "This will \(parts.joined(separator: ", ")). Go ahead?"
    }

    /// applyPlanOption "go": going ahead, paid this way (nil is debit).
    static func go(_ id: String, paymentAccountId: String?) {
        update { book in
            guard let i = book.events.firstIndex(where: { $0.id == id }) else { return }
            book.events[i].decision = .proceed
            book.events[i].userCorrected = true
            book.events[i].paymentAccountId = paymentAccountId
        }
    }

    /// setEventDuplicate: the same plan (hide it, counted once), or a different one.
    static func setDuplicate(_ id: String, of other: String, same: Bool) {
        update { book in
            guard let i = book.events.firstIndex(where: { $0.id == id }) else { return }
            if same {
                book.events[i].duplicateOf = other
                book.events[i].duplicateConfirmed = true
            } else {
                if !book.events[i].notDuplicateOf.contains(other) { book.events[i].notDuplicateOf.append(other) }
                book.events[i].duplicateOf = nil
                book.events[i].duplicateConfirmed = false
            }
        }
    }

    static func delete(_ id: String) {
        update { book in book.events.removeAll { $0.id == id } }
    }

    /// actions.ts checkPlan: "That's the charge" for a finished plan.
    static func checkPlan(_ eventId: String, txnId: String) {
        setCheck(eventId) { _ in .init(ok: true, txnId: txnId) }
    }

    /// actions.ts unmatchPlan: that charge wasn't it. Every charge you rule out is remembered, so it keeps
    /// looking (the real one may not have posted yet). With no charge: you didn't spend on it at all.
    static func unmatchPlan(_ eventId: String, txnId: String?) {
        setCheck(eventId) { was in
            var not = was?.not ?? []
            if let txnId, !not.contains(txnId) { not.append(txnId) }
            return .init(ok: false, txnId: txnId, not: not.isEmpty ? Array(not.suffix(20)) : nil)
        }
    }

    private static func setCheck(_ eventId: String, _ value: (CorrectionRow.Value?) -> CorrectionRow.Value) {
        let key = "plan_check:\(eventId)"
        update { book in
            if let i = book.corrections.firstIndex(where: { $0.kind == "preference" && $0.matchKey == key }) {
                book.corrections[i].value = value(book.corrections[i].value)
            } else {
                book.corrections.append(CorrectionRow(id: UUID().uuidString.lowercased(), kind: "preference", matchKey: key, value: value(nil)))
            }
        }
    }

    /// rememberEstimate: the cost for plans with this name (one per name).
    private static func remember(_ book: inout PlanBook, title: String, _ value: CorrectionRow.Value) {
        let key = EventCost.normalizeTitle(title)
        guard !key.isEmpty else { return }
        if let i = book.corrections.firstIndex(where: { $0.kind == "event_estimate" && $0.matchKey == key }) {
            book.corrections[i].value = value
        } else {
            book.corrections.append(CorrectionRow(id: UUID().uuidString.lowercased(), kind: "event_estimate", matchKey: key, value: value))
        }
    }

    // MARK: Several at once (actions.ts bulkPlans)

    enum Bulk { case category(String), notSpending, delete }

    /// Give several plans a category (remembered for similar titles), mark them as not spending, or delete the
    /// ones you added yourself (calendar events stay: mark them Not spending instead). Returns how many changed.
    @discardableResult
    static func bulk(_ ids: Set<String>, _ action: Bulk) -> Int {
        var count = 0
        update { book in
            let idx = book.events.indices.filter { ids.contains(book.events[$0].id) }
            switch action {
            case .category(let raw):
                let clean = String(raw.trimmingCharacters(in: .whitespaces).prefix(40))
                guard !clean.isEmpty else { return }
                for i in idx {
                    book.events[i].category = clean
                    let key = EventCost.normalizeTitle(book.events[i].title)
                    guard !key.isEmpty else { continue }
                    let match = String("plan_category:\(key)".prefix(200))
                    if let j = book.corrections.firstIndex(where: { $0.kind == "preference" && $0.matchKey == match }) {
                        book.corrections[j].value = .init(category: clean)
                    } else {
                        book.corrections.append(CorrectionRow(id: UUID().uuidString.lowercased(), kind: "preference", matchKey: match, value: .init(category: clean)))
                    }
                }
                count = idx.count
            case .notSpending:
                for i in idx {
                    book.events[i].estimateCents = 0
                    book.events[i].estimateSource = "user"
                    book.events[i].estimateConfirmed = true
                    book.events[i].capCents = 0
                    book.events[i].userCorrected = true
                    remember(&book, title: book.events[i].title, .init(estimateCents: 0, notSpending: true))
                }
                count = idx.count
            case .delete:
                let mine = Set(idx.filter { book.events[$0].sourceId == nil }.map { book.events[$0].id })
                book.events.removeAll { mine.contains($0.id) }
                count = mine.count
            }
        }
        return count
    }

    // MARK: Someday (actions.ts addSomeday, removeSomeday, planSomeday)

    static func addSomeday(title: String, cents: Cents) {
        let t = String(title.trimmingCharacters(in: .whitespacesAndNewlines).prefix(120))
        guard !t.isEmpty, cents > 0, cents <= 100_000_000 else { return }
        let facts = SmartEstimate.readTitle(t)
        update { $0.someday.append(SomedayItem(id: UUID().uuidString.lowercased(), title: t, cents: cents, category: facts.known == true ? facts.category : nil)) }
    }

    static func removeSomeday(_ id: String) {
        update { $0.someday.removeAll { $0.id == id } }
    }

    /// Make it a plan on that day, the same kind of plan as one you add yourself.
    static func planSomeday(_ id: String, on date: Day) {
        update { book in
            guard let it = book.someday.first(where: { $0.id == id }) else { return }
            var e = CalendarEvent(id: UUID().uuidString.lowercased(), date: date, title: it.title)
            e.estimateCents = it.cents
            e.estimateSource = "user"
            e.estimateConfirmed = true
            e.category = it.category
            e.userCorrected = true
            book.events.append(e)
            book.someday.removeAll { $0.id == id }
        }
    }

    // MARK: Sample

    /// The sample household's plans, once (also for a sample seeded before plans existed).
    static func seedSample(today: Day, hasSample: Bool, defaults: UserDefaults = .standard) {
        guard hasSample, !defaults.bool(forKey: SampleSeeder.removedKey), !defaults.bool(forKey: sampleKey) else { return }
        update(defaults) { book in
            let have = Set(book.events.map(\.id))
            book.events += SampleHousehold.plans(today: today).filter { !have.contains($0.id) }
            let keys = Set(book.corrections.map(\.matchKey))
            book.corrections += SampleHousehold.planCorrections.filter { !keys.contains($0.matchKey) }
        }
        defaults.set(true, forKey: sampleKey)
    }

    /// The sample's wish list, once (the website demo's, with sample ids so removing the sample removes them).
    static func seedSampleSomeday(hasSample: Bool, defaults: UserDefaults = .standard) {
        guard hasSample, !defaults.bool(forKey: SampleSeeder.removedKey), !defaults.bool(forKey: sampleSomedayKey) else { return }
        update(defaults) { book in
            for (i, it) in Someday.demo.enumerated() {
                let id = SampleHousehold.ID.prefix + "5000-00000000000\(i + 1)"
                if !book.someday.contains(where: { $0.id == id }) {
                    book.someday.append(SomedayItem(id: id, title: it.title, cents: it.cents, category: it.category))
                }
            }
        }
        defaults.set(true, forKey: sampleSomedayKey)
    }

    static func removeSample(_ defaults: UserDefaults = .standard) {
        update(defaults) { book in
            book.events.removeAll { SampleSeeder.isSample($0.id) }
            book.corrections.removeAll { SampleSeeder.isSample($0.id) }
            book.someday.removeAll { SampleSeeder.isSample($0.id) }
        }
    }
}

/// "Not today" on a likely trip (groceries, a haircut): category → the day it starts again. The website keeps
/// these as corrections "trip_later:<category>"; the phone keeps them here, and every forecast reads them.
enum TripLaterStore {
    nonisolated static let key = "tripLater"

    nonisolated static func decode(_ data: Data) -> [String: Day] {
        let raw = (try? JSONDecoder().decode([String: String].self, from: data)) ?? [:]
        return raw.compactMapValues { Day(iso: $0) }
    }

    static func load(_ defaults: UserDefaults = .standard) -> [String: Day] {
        decode(defaults.data(forKey: key) ?? Data())
    }

    /// actions.ts laterTrip: it's not expected before `until` (tomorrow, a day you pick, or skipped to its next
    /// usual time); you can say it again then. Ones already past are dropped.
    static func later(_ category: String, until: Day, today: Day, _ defaults: UserDefaults = .standard) {
        var all = load(defaults).filter { $0.value > today }
        all[category] = until
        let raw = all.mapValues(\.iso)
        defaults.set((try? JSONEncoder().encode(raw)) ?? Data(), forKey: key)
        NotificationCenter.default.post(name: .localDataChanged, object: nil)
    }
}

/// "My pay varies": paycheck rule id → the amount it's planned at. The website keeps these as corrections
/// "pay_varies:<ruleId>"; the phone keeps them here, and every forecast reads them (PayVaries.withFloors).
enum PayVariesStore {
    nonisolated static let key = "payVaries"

    nonisolated static func decode(_ data: Data) -> [String: Cents] {
        ((try? JSONDecoder().decode([String: Cents].self, from: data)) ?? [:]).filter { $0.value > 0 }
    }

    nonisolated static func load(_ defaults: UserDefaults = .standard) -> [String: Cents] {
        decode(defaults.data(forKey: key) ?? Data())
    }

    /// actions.ts setPayFloor: plan this paycheck at `cents`, or back at its usual amount (nil).
    static func set(_ ruleId: String, cents: Cents?, _ defaults: UserDefaults = .standard) {
        var all = load(defaults)
        all[ruleId] = cents.flatMap { $0 > 0 ? $0 : nil }
        defaults.set((try? JSONEncoder().encode(all)) ?? Data(), forKey: key)
        NotificationCenter.default.post(name: .localDataChanged, object: nil)
    }
}

/// "More room on Saturdays": weekday ("0"-"6") → its share (1 = you said keep it even). The website keeps these as
/// corrections "day_room:<weekday>"; the phone keeps them here, and every limit reads them (day-shape.ts dayRoom).
enum DayRoomStore {
    nonisolated static let key = "dayRoom"

    nonisolated static func decode(_ data: Data) -> [String: Double] {
        ((try? JSONDecoder().decode([String: Double].self, from: data)) ?? [:]).filter { $0.value >= 1 && $0.value <= 3 }
    }

    nonisolated static func load(_ defaults: UserDefaults = .standard) -> [String: Double] {
        decode(defaults.data(forKey: key) ?? Data())
    }

    /// actions.ts setDayRoom.
    static func set(_ weekday: Int, mult: Double, _ defaults: UserDefaults = .standard) {
        var all = load(defaults)
        all[String(weekday)] = (mult * 10).rounded() / 10
        defaults.set((try? JSONEncoder().encode(all)) ?? Data(), forKey: key)
        NotificationCenter.default.post(name: .localDataChanged, object: nil)
    }
}

extension Notification.Name {
    /// Plans, wish list or "Not today" changed (kept outside the database, so sync listens for this).
    static let localDataChanged = Notification.Name("rt.localDataChanged")
}
