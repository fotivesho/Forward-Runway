import Foundation

// The website's tables (supabase/migrations) as the phone reads and writes them, following
// src/lib/data/mappers.ts (rows → app shapes) and the server actions that write them (app shapes → rows).
// Only the columns below are compared and sent; everything else on a row (created_at, bank fields, a
// calendar's feed id) stays as the website keeps it.

public struct SyncTable: Sendable, Hashable {
    /// The table in the app schema.
    public let name: String
    /// Columns the phone keeps, compares and sends.
    public let columns: [String]
    /// Upserts match on these (PostgREST on_conflict).
    public let conflict: String

    /// The comparable shape of a server row.
    public func comparable(_ row: SyncRow) -> SyncRow { Sync.pick(row, columns) }
}

public enum SyncTables {
    public static let accounts = SyncTable(name: "accounts", columns: [
        "id", "name", "kind", "balance_cents", "balance_as_of", "is_spendable", "credit_limit_cents", "statement_close_day",
        "payment_due_day", "payment_account_id", "pay_in_full", "apr_bps", "minimum_payment_cents", "archived", "sort_order",
    ], conflict: "id")
    public static let rules = SyncTable(name: "recurring_rules", columns: [
        "id", "name", "kind", "amount_cents", "account_id", "to_account_id", "category", "frequency", "start_date", "end_date",
        "day_of_month", "second_day_of_month", "weekend_adjust", "is_estimate", "active",
    ], conflict: "id")
    public static let overrides = SyncTable(name: "occurrence_overrides", columns: [
        "id", "rule_id", "original_date", "action", "new_date", "amount_cents",
    ], conflict: "id")
    public static let events = SyncTable(name: "calendar_events", columns: [
        "id", "date", "title", "location", "cancelled", "estimate_cents", "estimate_source", "estimate_confirmed", "category",
        "cap_cents", "decision", "essential", "payment_account_id", "duplicate_of", "duplicate_confirmed", "not_duplicate_of",
        "user_corrected",
    ], conflict: "id")
    public static let transactions = SyncTable(name: "transactions", columns: [
        "id", "account_id", "date", "amount_cents", "direction", "description", "category", "status", "cleared", "is_estimate",
        "flexible", "calendar_event_id",
    ], conflict: "id")
    public static let transfers = SyncTable(name: "transfers", columns: [
        "id", "from_account_id", "to_account_id", "date", "amount_cents", "note", "status", "cleared",
    ], conflict: "id")
    public static let statements = SyncTable(name: "card_statements", columns: [
        "id", "account_id", "closing_date", "statement_balance_cents", "minimum_due_cents", "due_date", "paid_cents", "status",
    ], conflict: "id")
    public static let goals = SyncTable(name: "savings_goals", columns: [
        "id", "name", "kind", "account_id", "target_cents", "target_date", "monthly_contribution_cents", "protected",
    ], conflict: "id")
    public static let settings = SyncTable(name: "forecast_settings", columns: [
        "cash_floor_cents", "default_horizon_days", "stale_after_days", "auto_pay_statements",
    ], conflict: "user_id")
    /// Your monthly budgets by category (the website also keeps a group, symbol and colour there).
    public static let budgets = SyncTable(name: "category_settings", columns: ["name", "monthly_budget_cents"], conflict: "user_id,name")
    public static let corrections = SyncTable(name: "corrections", columns: ["kind", "match_key", "value"], conflict: "user_id,kind,match_key")

    /// Parents before children, so every row's account (or rule, or plan) is already there. Deletes go in reverse.
    public static let order: [SyncTable] = [accounts, rules, overrides, events, transactions, transfers, statements, goals, settings, budgets, corrections]

    /// How far back history is loaded (load.ts: 760 days), so the phone holds what the website shows.
    public static func historyFrom(_ today: Day) -> Day { today.adding(days: -760) }

    // MARK: Keys

    /// A row's key within its table.
    public static func key(_ table: SyncTable, _ row: SyncRow) -> String? {
        switch table.name {
        case settings.name: return "settings"
        case budgets.name: return row["name"]?.string
        case corrections.name:
            guard let kind = row["kind"]?.string, let match = row["match_key"]?.string else { return nil }
            return kind + "|" + match
        default: return row["id"]?.string.map(Sync.id)
        }
    }

    // MARK: Rows from the app's shapes

    private static func day(_ d: Day?) -> JSON { JSON(d?.iso) }
    private static func text(_ s: String?, max: Int) -> JSON {
        guard let s else { return .null }
        let t = s.trimmingCharacters(in: .whitespacesAndNewlines)
        return t.isEmpty ? .null : .string(String(t.prefix(max)))
    }
    private static func name(_ s: String, max: Int, fallback: String) -> JSON {
        let t = s.trimmingCharacters(in: .whitespacesAndNewlines)
        return .string(String((t.isEmpty ? fallback : t).prefix(max)))
    }
    /// Day-of-month columns take 1–31 or -1 (the last day).
    private static func dom(_ v: Int?) -> JSON {
        guard let v, v == -1 || (1...31).contains(v) else { return .null }
        return JSON(v)
    }

    public static func row(_ a: Account, sortOrder: Int) -> SyncRow {
        let liability = a.kind.isLiability
        return [
            "id": .string(Sync.id(a.id)), "name": name(a.name, max: 60, fallback: "Account"), "kind": .string(a.kind.rawValue),
            "balance_cents": JSON(a.balanceAsOf == nil ? nil : a.balanceCents), "balance_as_of": a.balanceCents == nil ? .null : day(a.balanceAsOf),
            // The database keeps cards and loans from counting as spending money.
            "is_spendable": .bool(a.isSpendable && !liability),
            "credit_limit_cents": JSON(a.creditLimitCents.map { max(0, $0) }), "statement_close_day": dom(a.statementCloseDay),
            "payment_due_day": dom(a.paymentDueDay), "payment_account_id": Sync.id(a.paymentAccountId),
            "pay_in_full": .bool(a.payInFull ?? true), "apr_bps": JSON(a.aprBps.map { min(10_000, max(0, $0)) }),
            "minimum_payment_cents": JSON(a.minimumPaymentCents.map { max(0, $0) }), "archived": .bool(a.archived ?? false),
            "sort_order": JSON(sortOrder),
        ]
    }

    public static func row(_ r: RecurringRule) -> SyncRow {
        [
            "id": .string(Sync.id(r.id)), "name": name(r.name, max: 80, fallback: "Untitled"), "kind": .string(r.kind.rawValue),
            "amount_cents": JSON(max(1, r.amountCents)), "account_id": .string(Sync.id(r.accountId)),
            "to_account_id": r.kind == .income ? .null : Sync.id(r.toAccountId), "category": text(r.category, max: 40),
            "frequency": .string(r.schedule.frequency.rawValue), "start_date": .string(r.schedule.startDate.iso),
            "end_date": day(r.schedule.endDate.map { max($0, r.schedule.startDate) }),
            "day_of_month": dom(r.schedule.dayOfMonth), "second_day_of_month": dom(r.schedule.secondDayOfMonth),
            "weekend_adjust": .string(r.schedule.weekendAdjust?.rawValue ?? "none"),
            "is_estimate": .bool(r.isEstimate ?? false), "active": .bool(r.active ?? true),
        ]
    }

    public static func row(_ o: OccurrenceOverride) -> SyncRow {
        [
            "id": .string(Sync.id(o.id)), "rule_id": .string(Sync.id(o.ruleId)), "original_date": .string(o.originalDate.iso),
            "action": .string(o.action.rawValue), "new_date": day(o.newDate),
            "amount_cents": JSON(o.amountCents.flatMap { $0 > 0 ? $0 : nil }),
        ]
    }

    public static let estimateSources: Set<String> = ["your_correction", "similar_correction", "your_history", "typical", "not_spending", "unknown", "user"]

    public static func row(_ e: CalendarEvent) -> SyncRow {
        [
            "id": .string(Sync.id(e.id)), "date": .string(e.date.iso), "title": name(e.title, max: 200, fallback: "Plan"),
            "location": text(e.location, max: 200), "cancelled": .bool(e.cancelled),
            "estimate_cents": JSON(e.estimateCents.map { max(0, $0) }),
            "estimate_source": e.estimateSource.flatMap { estimateSources.contains($0) ? JSON($0) : nil } ?? .null,
            "estimate_confirmed": .bool(e.estimateConfirmed), "category": text(e.category, max: 40),
            "cap_cents": JSON(e.capCents.map { max(0, $0) }), "decision": JSON(e.decision?.rawValue), "essential": .bool(e.essential),
            "payment_account_id": Sync.id(e.paymentAccountId), "duplicate_of": Sync.id(e.duplicateOf),
            "duplicate_confirmed": .bool(e.duplicateConfirmed), "not_duplicate_of": .array(e.notDuplicateOf.map { .string(Sync.id($0)) }),
            "user_corrected": .bool(e.userCorrected),
        ]
    }

    /// A transaction's own columns. Its note, "not counted" and one-off label are corrections (see below).
    public static func row(_ t: OneTimeTransaction) -> SyncRow {
        [
            "id": .string(Sync.id(t.id)), "account_id": .string(Sync.id(t.accountId)), "date": .string(t.date.iso),
            "amount_cents": JSON(max(1, t.amountCents)), "direction": .string(t.direction.rawValue),
            "description": name(t.description, max: 120, fallback: "Transaction"), "category": text(t.category, max: 40),
            "status": .string(t.status.rawValue), "cleared": .bool(t.cleared ?? false), "is_estimate": .bool(t.isEstimate ?? false),
            "flexible": .bool(t.flexible ?? true), "calendar_event_id": Sync.id(t.calendarEventId),
        ]
    }

    public static func row(_ t: Transfer) -> SyncRow {
        [
            "id": .string(Sync.id(t.id)), "from_account_id": .string(Sync.id(t.fromAccountId)), "to_account_id": .string(Sync.id(t.toAccountId)),
            "date": .string(t.date.iso), "amount_cents": JSON(max(1, t.amountCents)), "note": text(t.note, max: 120),
            "status": .string((t.status ?? .planned).rawValue), "cleared": .bool(t.cleared ?? false),
        ]
    }

    public static func row(_ s: CardStatement) -> SyncRow {
        [
            "id": .string(Sync.id(s.id)), "account_id": .string(Sync.id(s.accountId)), "closing_date": .string(s.closingDate.iso),
            "statement_balance_cents": JSON(max(0, s.statementBalanceCents)), "minimum_due_cents": JSON(s.minimumDueCents.map { max(0, $0) }),
            "due_date": .string(max(s.dueDate, s.closingDate.adding(days: 1)).iso), "paid_cents": JSON(max(0, s.paidCents)),
            "status": .string(s.status.rawValue),
        ]
    }

    public static func row(_ g: SavingsGoal) -> SyncRow {
        [
            "id": .string(Sync.id(g.id)), "name": name(g.name, max: 60, fallback: "Goal"), "kind": .string(g.kind.rawValue),
            "account_id": Sync.id(g.accountId), "target_cents": JSON(max(1, g.targetCents)), "target_date": day(g.targetDate),
            "monthly_contribution_cents": JSON(g.monthlyContributionCents.map { max(0, $0) }), "protected": .bool(g.protected ?? true),
        ]
    }

    public static func row(_ s: ForecastSettings) -> SyncRow {
        [
            "cash_floor_cents": JSON(max(0, s.cashFloorCents)),
            "default_horizon_days": JSON([30, 60, 90].contains(s.defaultHorizonDays) ? s.defaultHorizonDays : 90),
            "stale_after_days": JSON(min(60, max(1, s.staleAfterDays))), "auto_pay_statements": .bool(s.autoPayStatements),
        ]
    }

    public static func budgetRow(name: String, cents: Cents) -> SyncRow {
        ["name": .string(String(name.prefix(40))), "monthly_budget_cents": JSON(max(0, cents))]
    }

    // MARK: The app's shapes from rows (mappers.ts)

    private static func d(_ r: SyncRow, _ c: String) -> Day? { r[c]?.string.flatMap { Day(iso: String($0.prefix(10))) } }
    private static func s(_ r: SyncRow, _ c: String) -> String? { r[c]?.string }
    private static func n(_ r: SyncRow, _ c: String) -> Int? { r[c]?.int }
    private static func b(_ r: SyncRow, _ c: String, _ fallback: Bool) -> Bool { r[c]?.bool ?? fallback }

    public static func account(_ r: SyncRow) -> Account? {
        guard let id = s(r, "id"), let kind = s(r, "kind").flatMap(AccountKind.init(rawValue:)) else { return nil }
        return Account(
            id: Sync.id(id), name: s(r, "name") ?? "", kind: kind, balanceCents: n(r, "balance_cents"), balanceAsOf: d(r, "balance_as_of"),
            balanceSource: s(r, "balance_source").flatMap(BalanceSource.init(rawValue:)) ?? .manual, balanceUpdatedAt: s(r, "balance_updated_at"),
            isSpendable: b(r, "is_spendable", false), creditLimitCents: n(r, "credit_limit_cents"), statementCloseDay: n(r, "statement_close_day"),
            paymentDueDay: n(r, "payment_due_day"), paymentAccountId: s(r, "payment_account_id").map(Sync.id), payInFull: b(r, "pay_in_full", true),
            aprBps: n(r, "apr_bps"), minimumPaymentCents: n(r, "minimum_payment_cents"), archived: b(r, "archived", false),
            bankConnectionId: s(r, "bank_connection_id")
        )
    }

    public static func rule(_ r: SyncRow) -> RecurringRule? {
        guard let id = s(r, "id"), let kind = s(r, "kind").flatMap(RuleKind.init(rawValue:)), let account = s(r, "account_id"),
              let frequency = s(r, "frequency").flatMap(Frequency.init(rawValue:)), let start = d(r, "start_date") else { return nil }
        return RecurringRule(
            id: Sync.id(id), name: s(r, "name") ?? "", kind: kind, amountCents: n(r, "amount_cents") ?? 0, accountId: Sync.id(account),
            toAccountId: s(r, "to_account_id").map(Sync.id), category: s(r, "category"),
            schedule: Schedule(frequency: frequency, startDate: start, endDate: d(r, "end_date"), dayOfMonth: n(r, "day_of_month"),
                               secondDayOfMonth: n(r, "second_day_of_month"), weekendAdjust: s(r, "weekend_adjust").flatMap(WeekendAdjust.init(rawValue:)) ?? .stay),
            isEstimate: b(r, "is_estimate", false), active: b(r, "active", true)
        )
    }

    public static func override(_ r: SyncRow) -> OccurrenceOverride? {
        guard let id = s(r, "id"), let rule = s(r, "rule_id"), let original = d(r, "original_date"),
              let action = s(r, "action").flatMap(OverrideAction.init(rawValue:)) else { return nil }
        return OccurrenceOverride(id: Sync.id(id), ruleId: Sync.id(rule), originalDate: original, action: action, newDate: d(r, "new_date"),
                                  amountCents: n(r, "amount_cents"), note: s(r, "note"))
    }

    public static func event(_ r: SyncRow) -> CalendarEvent? {
        guard let id = s(r, "id"), let date = d(r, "date"), let title = s(r, "title") else { return nil }
        return CalendarEvent(
            id: Sync.id(id), sourceId: s(r, "source_id").map(Sync.id), date: date, title: title, location: s(r, "location"),
            cancelled: b(r, "cancelled", false), estimateCents: n(r, "estimate_cents"), estimateSource: s(r, "estimate_source"),
            estimateConfirmed: b(r, "estimate_confirmed", false), category: s(r, "category"), capCents: n(r, "cap_cents"),
            decision: s(r, "decision").flatMap(Recommendation.init(rawValue:)), essential: b(r, "essential", false),
            paymentAccountId: s(r, "payment_account_id").map(Sync.id), duplicateOf: s(r, "duplicate_of").map(Sync.id),
            duplicateConfirmed: b(r, "duplicate_confirmed", false),
            notDuplicateOf: (r["not_duplicate_of"]?.array ?? []).compactMap { $0.string.map(Sync.id) },
            userCorrected: b(r, "user_corrected", false)
        )
    }

    public static func transaction(_ r: SyncRow) -> OneTimeTransaction? {
        guard let id = s(r, "id"), let date = d(r, "date"), let account = s(r, "account_id"),
              let direction = s(r, "direction").flatMap(TxnDirection.init(rawValue:)),
              let status = s(r, "status").flatMap(TxnStatus.init(rawValue:)) else { return nil }
        return OneTimeTransaction(
            id: Sync.id(id), date: date, amountCents: n(r, "amount_cents") ?? 0, direction: direction, accountId: Sync.id(account),
            description: s(r, "description") ?? "", category: s(r, "category"), status: status, cleared: b(r, "cleared", false),
            isEstimate: b(r, "is_estimate", false), flexible: b(r, "flexible", true), pending: b(r, "pending", false),
            externalId: s(r, "external_id"), calendarEventId: s(r, "calendar_event_id").map(Sync.id)
        )
    }

    public static func transfer(_ r: SyncRow) -> Transfer? {
        guard let id = s(r, "id"), let date = d(r, "date"), let from = s(r, "from_account_id"), let to = s(r, "to_account_id") else { return nil }
        return Transfer(id: Sync.id(id), date: date, fromAccountId: Sync.id(from), toAccountId: Sync.id(to), amountCents: n(r, "amount_cents") ?? 0,
                        note: s(r, "note"), cleared: b(r, "cleared", false), status: s(r, "status").flatMap(TxnStatus.init(rawValue:)) ?? .planned)
    }

    public static func statement(_ r: SyncRow) -> CardStatement? {
        guard let id = s(r, "id"), let account = s(r, "account_id"), let closing = d(r, "closing_date"), let due = d(r, "due_date"),
              let status = s(r, "status").flatMap(StatementStatus.init(rawValue:)) else { return nil }
        return CardStatement(id: Sync.id(id), accountId: Sync.id(account), closingDate: closing, statementBalanceCents: n(r, "statement_balance_cents") ?? 0,
                             minimumDueCents: n(r, "minimum_due_cents"), dueDate: due, paidCents: n(r, "paid_cents") ?? 0, status: status)
    }

    public static func goal(_ r: SyncRow) -> SavingsGoal? {
        guard let id = s(r, "id"), let kind = s(r, "kind").flatMap(GoalKind.init(rawValue:)) else { return nil }
        return SavingsGoal(id: Sync.id(id), name: s(r, "name") ?? "", kind: kind, accountId: s(r, "account_id").map(Sync.id),
                           targetCents: n(r, "target_cents") ?? 0, targetDate: d(r, "target_date"),
                           monthlyContributionCents: n(r, "monthly_contribution_cents"), protected: b(r, "protected", true))
    }

    public static func settings(_ r: SyncRow?) -> ForecastSettings? {
        guard let r else { return nil }
        let horizon = n(r, "default_horizon_days") ?? 30
        return ForecastSettings(cashFloorCents: n(r, "cash_floor_cents") ?? 50_000, defaultHorizonDays: [30, 60, 90].contains(horizon) ? horizon : 90,
                                staleAfterDays: n(r, "stale_after_days") ?? 3, autoPayStatements: b(r, "auto_pay_statements", true),
                                unseenPlansBufferPct: n(r, "unseen_plans_buffer_pct") ?? 15)
    }

    // MARK: Corrections

    /// Who on the phone keeps a correction.
    public enum Owner: Equatable, Sendable {
        /// Plan costs and plan matches (PlanBook.corrections).
        case plans
        /// "someday:<id>": a wish-list item.
        case someday(String)
        /// "txn_note:<id>", "exclude_txn:<id>", "oneoff_txn:<id>", "txn_date:<id>": kept on the transaction.
        case txnNote(String), excludeTxn(String), oneOff(String), txnDate(String)
        /// "trip_later:<category>": not expected before a day.
        case tripLater(String)
        /// "pay_varies:<ruleId>": that paycheck is planned at a lower amount you chose.
        case payVaries(String)
        /// "day_room:<weekday>": that weekday gets more room (or you said no).
        case dayRoom(String)
        /// Everything else (the website's own preferences): kept as it is and never changed by the phone.
        case website
    }

    public static func owner(kind: String, matchKey: String) -> Owner {
        if kind == "event_estimate" || kind == "category_rename" { return .plans }
        guard kind == "preference" else { return .website }
        func after(_ prefix: String) -> String? { matchKey.hasPrefix(prefix) ? String(matchKey.dropFirst(prefix.count)) : nil }
        if matchKey.hasPrefix("plan_check:") || matchKey.hasPrefix("plan_category:") { return .plans }
        if let id = after("someday:") { return .someday(Sync.id(id)) }
        if let id = after("txn_note:") { return .txnNote(Sync.id(id)) }
        if let id = after("exclude_txn:") { return .excludeTxn(Sync.id(id)) }
        if let id = after("oneoff_txn:") { return .oneOff(Sync.id(id)) }
        if let id = after("txn_date:") { return .txnDate(Sync.id(id)) }
        if let cat = after("trip_later:") { return .tripLater(cat) }
        if let id = after("pay_varies:") { return .payVaries(Sync.id(id)) }
        if let wd = after("day_room:") { return .dayRoom(wd) }
        return .website
    }

    public static func correctionRow(kind: String, matchKey: String, value: JSON) -> SyncRow {
        ["kind": .string(kind), "match_key": .string(String(matchKey.prefix(200))), "value": value.droppingNulls]
    }

    /// A server correction in the phone's shape: for plans, only the fields the phone knows; for the
    /// website's own, as it is.
    public static func comparableCorrection(_ row: SyncRow) -> SyncRow {
        let kind = row["kind"]?.string ?? "", key = row["match_key"]?.string ?? ""
        let value = row["value"] ?? .object([:])
        switch owner(kind: kind, matchKey: key) {
        case .plans: return correctionRow(kind: kind, matchKey: key, value: JSON.from(value.decode(CorrectionRow.Value.self) ?? .init()))
        default: return correctionRow(kind: kind, matchKey: key, value: value)
        }
    }

    /// What's sent: the phone's fields over whatever else the website keeps in that value.
    public static func correctionPayload(_ local: SyncRow, base: SyncRow?) -> SyncRow {
        var out = local
        let kind = local["kind"]?.string ?? "", key = local["match_key"]?.string ?? ""
        if owner(kind: kind, matchKey: key) == .plans, let kept = base?["value"]?.object {
            let known = Set((JSON.from(CorrectionRow.Value(estimateCents: 0, capCents: 0, notSpending: false, category: "", ai: false, basis: "",
                                                            ok: false, txnId: "", not: [])).object ?? [:]).keys)
            var merged = kept.filter { !known.contains($0.key) }
            for (k, v) in local["value"]?.object ?? [:] { merged[k] = v }
            out["value"] = .object(merged)
        }
        return out
    }

    public static func correction(_ r: SyncRow) -> CorrectionRow? {
        guard let kind = r["kind"]?.string, let key = r["match_key"]?.string else { return nil }
        return CorrectionRow(id: Sync.id(r["id"]?.string ?? UUID().uuidString), kind: kind, matchKey: key,
                             value: r["value"]?.decode(CorrectionRow.Value.self) ?? .init())
    }

    public static func someday(_ id: String, _ value: JSON?) -> SomedayItem? {
        guard let v = value?.object, let title = v["title"]?.string, let cents = v["cents"]?.int else { return nil }
        return SomedayItem(id: id, title: title, cents: cents, category: v["category"]?.string)
    }

    public static func somedayRow(_ item: SomedayItem) -> SyncRow {
        correctionRow(kind: "preference", matchKey: "someday:\(Sync.id(item.id))", value: .object([
            "title": .string(String(item.title.prefix(120))), "cents": JSON(max(0, item.cents)), "category": JSON(item.category.map { String($0.prefix(40)) }),
        ]))
    }

    /// The corrections a transaction carries: its note, "not counted", and its one-off label.
    public static func transactionPrefs(id: String, note: String?, excluded: Bool, oneOff: String?) -> [SyncRow] {
        let id = Sync.id(id)
        var out: [SyncRow] = []
        if let note = note?.trimmingCharacters(in: .whitespacesAndNewlines), !note.isEmpty {
            out.append(correctionRow(kind: "preference", matchKey: "txn_note:\(id)", value: .object(["text": .string(String(note.prefix(500)))])))
        }
        if excluded { out.append(correctionRow(kind: "preference", matchKey: "exclude_txn:\(id)", value: .object(["on": .bool(true)]))) }
        if let label = oneOff?.trimmingCharacters(in: .whitespacesAndNewlines), !label.isEmpty {
            out.append(correctionRow(kind: "preference", matchKey: "oneoff_txn:\(id)", value: .object(["label": .string(String(label.prefix(60)))])))
        }
        return out
    }

    /// A charge moved to the day it really happened (load.ts txnDates): kept apart from the bank's own date.
    public static func txnDateRow(id: String, date: Day) -> SyncRow {
        correctionRow(kind: "preference", matchKey: "txn_date:\(Sync.id(id))", value: .object(["date": .string(date.iso)]))
    }

    /// The day a "txn_date" correction moves its charge to.
    public static func txnDate(_ value: JSON?) -> Day? {
        value?.object?["date"]?.string.flatMap { Day(iso: $0) }
    }

    public static func payVariesRow(ruleId: String, cents: Cents) -> SyncRow {
        correctionRow(kind: "preference", matchKey: "pay_varies:\(ruleId)", value: .object(["cents": .number(Double(cents))]))
    }

    public static func dayRoomRow(weekday: String, mult: Double) -> SyncRow {
        correctionRow(kind: "preference", matchKey: "day_room:\(weekday)", value: .object(["mult": .number(mult)]))
    }

    public static func tripLaterRow(category: String, until: Day) -> SyncRow {
        correctionRow(kind: "preference", matchKey: "trip_later:\(category)", value: .object(["until": .string(until.iso)]))
    }

    /// Categories you set as not counted on the website ("exclude_category:<name>").
    public static func excludedCategories(_ rows: [SyncRow]) -> [String] {
        rows.compactMap { r in
            guard r["kind"]?.string == "preference", let key = r["match_key"]?.string, key.hasPrefix("exclude_category:") else { return nil }
            if r["value"]?.object?["on"]?.bool == false { return nil }
            return String(key.dropFirst(17))
        }
    }
}
