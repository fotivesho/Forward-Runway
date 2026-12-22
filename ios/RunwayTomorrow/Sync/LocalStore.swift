import Foundation
import SwiftData
import RunwayKit

/// The phone's side of sync: everything you keep in your account, as rows (to compare and send), and your
/// account's rows written back into the phone's storage.
@MainActor
enum LocalStore {
    typealias Tables = [String: [String: SyncRow]]

    // MARK: Phone → rows

    static func rows(_ context: ModelContext, base: Tables) -> Tables {
        var out: Tables = [:]
        func put(_ table: SyncTable, _ rows: [SyncRow]) {
            var byKey = out[table.name] ?? [:]
            for r in rows {
                // The fictional sample never goes to a real account.
                if let id = r["id"]?.string, SampleSeeder.isSample(id) { continue }
                if let k = SyncTables.key(table, r) { byKey[k] = r }
            }
            out[table.name] = byKey
        }
        func all<T: PersistentModel>(_: T.Type) -> [T] { (try? context.fetch(FetchDescriptor<T>())) ?? [] }

        put(SyncTables.accounts, all(AccountRecord.self).compactMap { r in EngineMapping.account(r).map { SyncTables.row($0, sortOrder: r.sortOrder) } })
        put(SyncTables.rules, all(RuleRecord.self).compactMap { EngineMapping.rule($0).map(SyncTables.row) })
        put(SyncTables.overrides, all(OverrideRecord.self).compactMap { EngineMapping.override($0).map(SyncTables.row) })
        let txns = all(TransactionRecord.self)
        put(SyncTables.transactions, txns.compactMap { r in transaction(r).map(SyncTables.row) })
        put(SyncTables.transfers, all(TransferRecord.self).compactMap { EngineMapping.transfer($0).map(SyncTables.row) })
        put(SyncTables.statements, all(StatementRecord.self).compactMap { EngineMapping.statement($0).map(SyncTables.row) })
        put(SyncTables.goals, all(GoalRecord.self).compactMap { EngineMapping.goal($0).map(SyncTables.row) })
        if let s = all(SettingsRecord.self).first {
            put(SyncTables.settings, [SyncTables.row(ForecastSettings(cashFloorCents: s.cashFloorCents, defaultHorizonDays: s.horizonDays,
                                                                      staleAfterDays: s.staleAfterDays, autoPayStatements: s.autoPayStatements))])
        }
        put(SyncTables.budgets, all(CategoryBudgetRecord.self).map { SyncTables.budgetRow(name: $0.name, cents: $0.monthlyCents) })

        let book = PlanStore.load()
        put(SyncTables.events, book.events.map(SyncTables.row))
        var corrections: [SyncRow] = []
        // The website's own preferences: kept exactly as loaded.
        for r in (base[SyncTables.corrections.name] ?? [:]).values
        where SyncTables.owner(kind: r["kind"]?.string ?? "", matchKey: r["match_key"]?.string ?? "") == .website {
            corrections.append(SyncTables.comparableCorrection(r))
        }
        for c in book.corrections where SyncTables.owner(kind: c.kind, matchKey: c.matchKey) == .plans {
            corrections.append(SyncTables.correctionRow(kind: c.kind, matchKey: c.matchKey, value: JSON.from(c.value)))
        }
        corrections += book.someday.map(SyncTables.somedayRow)
        for t in txns {
            corrections += SyncTables.transactionPrefs(id: t.id, note: t.note, excluded: t.excluded ?? false, oneOff: t.oneOff)
            if let posted = t.postedISO, posted != t.dateISO, let moved = Day(iso: t.dateISO) {
                corrections.append(SyncTables.txnDateRow(id: t.id, date: moved))
            }
        }
        for (category, until) in TripLaterStore.load() {
            corrections.append(SyncTables.tripLaterRow(category: category, until: until))
        }
        for (id, cents) in PayVariesStore.load() {
            corrections.append(SyncTables.payVariesRow(ruleId: id, cents: cents))
        }
        for (wd, mult) in DayRoomStore.load() {
            corrections.append(SyncTables.dayRoomRow(weekday: wd, mult: mult))
        }
        put(SyncTables.corrections, corrections)
        return out
    }

    /// A transaction's own columns as you set them (not as the forecast reads them: a one-off isn't
    /// "flexible" there, but that's its label's doing, not a change to the transaction).
    private static func transaction(_ r: TransactionRecord) -> OneTimeTransaction? {
        // The bank's own day stays on the transaction; the day you moved it to is a correction.
        guard let date = Day(iso: r.postedISO ?? r.dateISO), let direction = TxnDirection(rawValue: r.directionRaw), let status = TxnStatus(rawValue: r.statusRaw) else { return nil }
        return OneTimeTransaction(id: r.id, date: date, amountCents: r.amountCents, direction: direction, accountId: r.accountId, description: r.title,
                                  category: r.category, status: status, cleared: r.cleared, isEstimate: r.isEstimate, flexible: r.flexible,
                                  calendarEventId: r.calendarEventId)
    }

    // MARK: Rows → phone

    /// Makes the phone match your account. Only what differs is touched.
    static func apply(_ server: Tables, context: ModelContext) {
        func rows(_ t: SyncTable) -> [String: SyncRow] { server[t.name] ?? [:] }
        func all<T: PersistentModel>(_: T.Type) -> [T] { (try? context.fetch(FetchDescriptor<T>())) ?? [] }

        /// Records by key; a second record with the same key is a duplicate and goes.
        func index<T: PersistentModel>(_ list: [T], _ key: (T) -> String) -> [String: T] {
            var out: [String: T] = [:]
            for r in list {
                let k = key(r)
                if out[k] == nil { out[k] = r } else { context.delete(r) }
            }
            return out
        }
        func prune<T: PersistentModel>(_ have: [String: T], keep: [String: SyncRow]) {
            for (k, r) in have where keep[k] == nil { context.delete(r) }
        }

        // Accounts
        let accounts = index(all(AccountRecord.self)) { Sync.id($0.id) }
        for (k, row) in rows(SyncTables.accounts) {
            guard let a = SyncTables.account(row) else { continue }
            let r = accounts[k] ?? {
                let n = AccountRecord(id: k, name: a.name, kindRaw: a.kind.rawValue, balanceCents: nil, balanceAsOfISO: nil, isSpendable: a.isSpendable, sortOrder: 0)
                context.insert(n)
                return n
            }()
            set(r, \.id, k); set(r, \.name, a.name); set(r, \.kindRaw, a.kind.rawValue); set(r, \.balanceCents, a.balanceCents)
            set(r, \.balanceAsOfISO, a.balanceAsOf?.iso); set(r, \.isSpendable, a.isSpendable); set(r, \.creditLimitCents, a.creditLimitCents)
            set(r, \.statementCloseDay, a.statementCloseDay); set(r, \.paymentDueDay, a.paymentDueDay); set(r, \.paymentAccountId, a.paymentAccountId)
            set(r, \.payInFull, a.payInFull ?? true); set(r, \.aprBps, a.aprBps); set(r, \.minimumPaymentCents, a.minimumPaymentCents)
            set(r, \.archived, a.archived ?? false); set(r, \.sortOrder, row["sort_order"]?.int ?? 0)
            set(r, \.balanceSourceRaw, a.balanceSource.rawValue); set(r, \.bankConnectionId, a.bankConnectionId)
        }
        prune(accounts, keep: rows(SyncTables.accounts))

        // Repeating items
        let rules = index(all(RuleRecord.self)) { Sync.id($0.id) }
        for (k, row) in rows(SyncTables.rules) {
            guard let x = SyncTables.rule(row) else { continue }
            let r = rules[k] ?? {
                let n = RuleRecord(id: k, name: x.name, kindRaw: x.kind.rawValue, amountCents: x.amountCents, accountId: x.accountId,
                                   frequencyRaw: x.schedule.frequency.rawValue, startISO: x.schedule.startDate.iso)
                context.insert(n)
                return n
            }()
            set(r, \.id, k); set(r, \.name, x.name); set(r, \.kindRaw, x.kind.rawValue); set(r, \.amountCents, x.amountCents)
            set(r, \.accountId, x.accountId); set(r, \.toAccountId, x.toAccountId); set(r, \.category, x.category)
            set(r, \.frequencyRaw, x.schedule.frequency.rawValue); set(r, \.startISO, x.schedule.startDate.iso); set(r, \.endISO, x.schedule.endDate?.iso)
            set(r, \.dayOfMonth, x.schedule.dayOfMonth); set(r, \.secondDayOfMonth, x.schedule.secondDayOfMonth)
            set(r, \.weekendAdjustRaw, x.schedule.weekendAdjust?.rawValue); set(r, \.isEstimate, x.isEstimate ?? false); set(r, \.active, x.active ?? true)
        }
        prune(rules, keep: rows(SyncTables.rules))

        // One date of a repeating item, changed
        let overrides = index(all(OverrideRecord.self)) { Sync.id($0.id) }
        for (k, row) in rows(SyncTables.overrides) {
            guard let o = SyncTables.override(row) else { continue }
            let r = overrides[k] ?? {
                let n = OverrideRecord(ruleId: o.ruleId, originalDateISO: o.originalDate.iso, actionRaw: o.action.rawValue)
                context.insert(n)
                return n
            }()
            set(r, \.id, k); set(r, \.ruleId, o.ruleId); set(r, \.originalDateISO, o.originalDate.iso); set(r, \.actionRaw, o.action.rawValue)
            set(r, \.newDateISO, o.newDate?.iso); set(r, \.amountCents, o.amountCents)
        }
        prune(overrides, keep: rows(SyncTables.overrides))

        // Transactions, with their note, "not counted" and one-off label (kept as corrections)
        var notes: [String: String] = [:], excluded = Set<String>(), oneOffs: [String: String] = [:], moved: [String: Day] = [:]
        for row in rows(SyncTables.corrections).values {
            switch SyncTables.owner(kind: row["kind"]?.string ?? "", matchKey: row["match_key"]?.string ?? "") {
            case .txnNote(let id): notes[id] = row["value"]?.object?["text"]?.string
            case .excludeTxn(let id): excluded.insert(id)
            case .oneOff(let id): oneOffs[id] = row["value"]?.object?["label"]?.string ?? "One-off"
            case .txnDate(let id): moved[id] = SyncTables.txnDate(row["value"])
            default: break
            }
        }
        let txns = index(all(TransactionRecord.self)) { Sync.id($0.id) }
        for (k, row) in rows(SyncTables.transactions) {
            guard let t = SyncTables.transaction(row) else { continue }
            let r = txns[k] ?? {
                let n = TransactionRecord(id: k, dateISO: t.date.iso, amountCents: t.amountCents, directionRaw: t.direction.rawValue,
                                          accountId: t.accountId, title: t.description, statusRaw: t.status.rawValue)
                context.insert(n)
                return n
            }()
            let to = moved[k].flatMap { $0 != t.date ? $0 : nil }
            set(r, \.id, k); set(r, \.dateISO, (to ?? t.date).iso); set(r, \.postedISO, to == nil ? nil : t.date.iso)
            set(r, \.amountCents, t.amountCents); set(r, \.directionRaw, t.direction.rawValue)
            set(r, \.accountId, t.accountId); set(r, \.title, t.description); set(r, \.category, t.category); set(r, \.statusRaw, t.status.rawValue)
            set(r, \.cleared, t.cleared ?? false); set(r, \.isEstimate, t.isEstimate); set(r, \.flexible, t.flexible)
            set(r, \.calendarEventId, t.calendarEventId); set(r, \.note, notes[k]); set(r, \.excluded, excluded.contains(k) ? true : nil)
            set(r, \.oneOff, oneOffs[k]); set(r, \.pending, t.pending == true ? true : nil)
        }
        prune(txns, keep: rows(SyncTables.transactions))

        // Transfers
        let transfers = index(all(TransferRecord.self)) { Sync.id($0.id) }
        for (k, row) in rows(SyncTables.transfers) {
            guard let t = SyncTables.transfer(row) else { continue }
            let r = transfers[k] ?? {
                let n = TransferRecord(dateISO: t.date.iso, fromAccountId: t.fromAccountId, toAccountId: t.toAccountId, amountCents: t.amountCents)
                context.insert(n)
                return n
            }()
            set(r, \.id, k); set(r, \.dateISO, t.date.iso); set(r, \.fromAccountId, t.fromAccountId); set(r, \.toAccountId, t.toAccountId)
            set(r, \.amountCents, t.amountCents); set(r, \.note, t.note); set(r, \.statusRaw, (t.status ?? .planned).rawValue); set(r, \.cleared, t.cleared ?? false)
        }
        prune(transfers, keep: rows(SyncTables.transfers))

        // Card statements
        let statements = index(all(StatementRecord.self)) { Sync.id($0.id) }
        for (k, row) in rows(SyncTables.statements) {
            guard let s = SyncTables.statement(row) else { continue }
            let r = statements[k] ?? {
                let n = StatementRecord(id: k, accountId: s.accountId, closingISO: s.closingDate.iso, balanceCents: s.statementBalanceCents,
                                        dueISO: s.dueDate.iso, paidCents: s.paidCents, statusRaw: s.status.rawValue)
                context.insert(n)
                return n
            }()
            set(r, \.id, k); set(r, \.accountId, s.accountId); set(r, \.closingISO, s.closingDate.iso); set(r, \.balanceCents, s.statementBalanceCents)
            set(r, \.minimumDueCents, s.minimumDueCents); set(r, \.dueISO, s.dueDate.iso); set(r, \.paidCents, s.paidCents); set(r, \.statusRaw, s.status.rawValue)
        }
        prune(statements, keep: rows(SyncTables.statements))

        // Goals
        let goals = index(all(GoalRecord.self)) { Sync.id($0.id) }
        for (k, row) in rows(SyncTables.goals) {
            guard let g = SyncTables.goal(row) else { continue }
            let r = goals[k] ?? {
                let n = GoalRecord(id: k, name: g.name, kindRaw: g.kind.rawValue, accountId: g.accountId, targetCents: g.targetCents)
                context.insert(n)
                return n
            }()
            set(r, \.id, k); set(r, \.name, g.name); set(r, \.kindRaw, g.kind.rawValue); set(r, \.accountId, g.accountId)
            set(r, \.targetCents, g.targetCents); set(r, \.targetISO, g.targetDate?.iso); set(r, \.monthlyContributionCents, g.monthlyContributionCents)
            set(r, \.isProtected, g.protected ?? true)
        }
        prune(goals, keep: rows(SyncTables.goals))

        // Settings (one row; your everyday amount stays the phone's own)
        if let s = SyncTables.settings(rows(SyncTables.settings)["settings"]) {
            let r = all(SettingsRecord.self).first ?? {
                let n = SettingsRecord(cashFloorCents: s.cashFloorCents, everydayPerDayCents: 0, horizonDays: s.defaultHorizonDays)
                context.insert(n)
                return n
            }()
            set(r, \.cashFloorCents, s.cashFloorCents); set(r, \.horizonDays, s.defaultHorizonDays)
            set(r, \.staleAfterDays, s.staleAfterDays); set(r, \.autoPayStatements, s.autoPayStatements)
            // The cushion for plans not on your calendar yet is set on the website.
            UserDefaults.standard.set(s.unseenPlansBufferPct, forKey: CloudSync.bufferKey)
        }

        // Category budgets
        let budgets = index(all(CategoryBudgetRecord.self)) { $0.name }
        for (k, row) in rows(SyncTables.budgets) {
            guard let cents = row["monthly_budget_cents"]?.int else { continue }
            let r = budgets[k] ?? {
                let n = CategoryBudgetRecord(name: k, monthlyCents: cents)
                context.insert(n)
                return n
            }()
            set(r, \.monthlyCents, cents)
        }
        prune(budgets, keep: rows(SyncTables.budgets))

        try? context.save()

        // Plans, their remembered costs and your wish list
        var book = PlanBook()
        book.events = rows(SyncTables.events).values.compactMap(SyncTables.event).sorted { ($0.date, $0.id) < ($1.date, $1.id) }
        var trips: [String: String] = [:]
        var floors: [String: Cents] = [:]
        var room: [String: Double] = [:]
        for row in rows(SyncTables.corrections).values.sorted(by: { ($0["match_key"]?.string ?? "") < ($1["match_key"]?.string ?? "") }) {
            switch SyncTables.owner(kind: row["kind"]?.string ?? "", matchKey: row["match_key"]?.string ?? "") {
            case .plans: if let c = SyncTables.correction(row) { book.corrections.append(c) }
            case .someday(let id): if let item = SyncTables.someday(id, row["value"]) { book.someday.append(item) }
            case .tripLater(let category): if let until = row["value"]?.object?["until"]?.string { trips[category] = until }
            case .payVaries(let id): if let c = row["value"]?.object?["cents"]?.int, c > 0 { floors[id] = c }
            case .dayRoom(let wd): if let m = row["value"]?.object?["mult"]?.double, m >= 1, m <= 3 { room[wd] = m }
            default: break
            }
        }
        if PlanStore.load() != book { PlanStore.save(book) }
        UserDefaults.standard.set((try? JSONEncoder().encode(trips)) ?? Data(), forKey: TripLaterStore.key)
        UserDefaults.standard.set((try? JSONEncoder().encode(floors)) ?? Data(), forKey: PayVariesStore.key)
        UserDefaults.standard.set((try? JSONEncoder().encode(room)) ?? Data(), forKey: DayRoomStore.key)
        UserDefaults.standard.set(SyncTables.excludedCategories(Array(rows(SyncTables.corrections).values)), forKey: CloudSync.excludedKey)
        // Month-by-month budgets set on the website ("budget_for:2026-12:Dining"), newest change first, as it reads them.
        let monthly = rows(SyncTables.corrections).values
            .filter { $0["kind"]?.string == "preference" }
            .sorted { ($0["updated_at"]?.string ?? "", $1["id"]?.string ?? "") > ($1["updated_at"]?.string ?? "", $0["id"]?.string ?? "") }
            .compactMap { row -> Budget.Prefs.MonthBudget? in
                let parts = (row["match_key"]?.string ?? "").split(separator: ":", maxSplits: 2).map(String.init)
                guard parts.count == 3, parts[0] == "budget_for" || parts[0] == "budget_from", let cents = row["value"]?.object?["cents"]?.int else { return nil }
                return .init(kind: parts[0] == "budget_for" ? "for" : "from", month: parts[1], category: parts[2], cents: cents)
            }
        UserDefaults.standard.set(try? JSONEncoder().encode(monthly), forKey: CloudSync.monthBudgetsKey)
        // Repeating items you said are different ("rules_apart:<ids>").
        let apart = rows(SyncTables.corrections).values.compactMap { row -> String? in
            guard row["kind"]?.string == "preference", let k = row["match_key"]?.string, k.hasPrefix("rules_apart:") else { return nil }
            return String(k.dropFirst("rules_apart:".count))
        }
        UserDefaults.standard.set(apart.sorted(), forKey: CloudSync.rulesApartKey)
        // Autopilot's "Needs a look" answers ("look_done:<kind>:<ruleId>:<date>").
        let looked = rows(SyncTables.corrections).values.compactMap { row -> String? in
            guard row["kind"]?.string == "preference", let k = row["match_key"]?.string, k.hasPrefix("look_done:") else { return nil }
            return String(k.dropFirst("look_done:".count))
        }
        UserDefaults.standard.set(looked.sorted(), forKey: CloudSync.lookDoneKey)
        // Merchant names smart help matched as the same company ("merchant_alias:<name>" → { as }).
        let aliases = Series.aliases(from: rows(SyncTables.corrections).values
            .filter { $0["kind"]?.string == "preference" }
            .map { (matchKey: $0["match_key"]?.string ?? "", as: $0["value"]?.object?["as"]?.string) })
        UserDefaults.standard.set(aliases, forKey: CloudSync.aliasesKey)
        // Which card or account pays for everyday spending (the website's pay_everyday_with).
        let pay = rows(SyncTables.corrections).values.first { $0["kind"]?.string == "preference" && $0["match_key"]?.string == "pay_everyday_with" }
        if let with = pay?["value"]?.object?["with"]?.string {
            UserDefaults.standard.set(with, forKey: CloudSync.everydayPayKey)
        } else {
            UserDefaults.standard.removeObject(forKey: CloudSync.everydayPayKey)
        }
        // "Only say yes from spare cash", as set on the website (the phone's own switch is kept when the website has none).
        let strict = rows(SyncTables.corrections).values.first { $0["kind"]?.string == "preference" && $0["match_key"]?.string == "afford_strict" }
        if let on = strict?["value"]?.object?["on"]?.bool {
            UserDefaults.standard.set(on, forKey: CloudSync.strictYesKey)
        }
    }

    /// Empties the phone's money data (your account, or the sample, is loaded again after).
    static func wipe(_ context: ModelContext) {
        try? context.delete(model: AccountRecord.self)
        try? context.delete(model: RuleRecord.self)
        try? context.delete(model: TransactionRecord.self)
        try? context.delete(model: StatementRecord.self)
        try? context.delete(model: GoalRecord.self)
        try? context.delete(model: CategoryBudgetRecord.self)
        try? context.delete(model: OverrideRecord.self)
        try? context.delete(model: TransferRecord.self)
        try? context.save()
        PlanStore.save(PlanBook())
        UserDefaults.standard.removeObject(forKey: TripLaterStore.key)
        UserDefaults.standard.removeObject(forKey: PayVariesStore.key)
        UserDefaults.standard.removeObject(forKey: DayRoomStore.key)
        UserDefaults.standard.removeObject(forKey: CloudSync.excludedKey)
        UserDefaults.standard.removeObject(forKey: CloudSync.bufferKey)
        UserDefaults.standard.removeObject(forKey: CloudSync.everydayPayKey)
        UserDefaults.standard.removeObject(forKey: CloudSync.categoriesKey)
        UserDefaults.standard.removeObject(forKey: CloudSync.monthBudgetsKey)
    }

    /// Writes only when the value differs, so a sync that changes nothing doesn't count as a change.
    private static func set<R, V: Equatable>(_ r: R, _ path: ReferenceWritableKeyPath<R, V>, _ value: V) {
        if r[keyPath: path] != value { r[keyPath: path] = value }
    }
}
