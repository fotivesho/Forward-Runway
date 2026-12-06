import Foundation
import RunwayKit

/// Your plans and what you've told the app about their costs: a small list kept in the app's settings
/// (like the daily-limit log), not the main store. The actions match the website's (actions.ts:
/// addManualEvent, correctEvent, applyPlanOption, setEventDuplicate, deleteEvent).
nonisolated struct PlanBook: Codable, Hashable, Sendable {
    var events: [CalendarEvent] = []
    var corrections: [CorrectionRow] = []
}

enum PlanStore {
    static let key = "plans"
    /// Set once the sample's plans have been added, so they're added only once.
    static let sampleKey = "samplePlans"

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
        DayLimits.of(input, events: book.events, corrections: book.corrections, sources: SampleHousehold.Calendar.sources,
                     calendarIncomplete: calendarIncomplete)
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

    /// applyPlanOption "undo": back to the app's suggestion.
    static func undo(_ id: String) {
        update { book in
            guard let i = book.events.firstIndex(where: { $0.id == id }) else { return }
            book.events[i].decision = nil
        }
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

    static func removeSample(_ defaults: UserDefaults = .standard) {
        update(defaults) { book in
            book.events.removeAll { SampleSeeder.isSample($0.id) }
            book.corrections.removeAll { SampleSeeder.isSample($0.id) }
        }
    }
}
