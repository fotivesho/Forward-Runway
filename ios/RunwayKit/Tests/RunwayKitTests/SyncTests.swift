import Foundation
import Testing
@testable import RunwayKit

struct SyncTests {
    @Test func decodesDatabaseRows() throws {
        let data = Data(#"[{"id":"A1","amount_cents":"125000","cleared":true,"note":null,"tags":["x"],"value":{"label":"Trip"}}]"#.utf8)
        let rows = try JSONDecoder().decode([SyncRow].self, from: data)
        #expect(rows[0]["amount_cents"]?.int == 125_000)
        #expect(rows[0]["cleared"]?.bool == true)
        #expect(rows[0]["note"]?.isNull == true)
        #expect(rows[0]["value"]?.object?["label"]?.string == "Trip")
        // Whole numbers go back out as integers (bigint columns reject 1.0).
        let out = String(decoding: try JSONEncoder().encode(JSON(Int?(42))), as: UTF8.self)
        #expect(out == "42")
    }

    @Test func onlyChangesArePushed() {
        let base: [String: SyncRow] = [
            "a": ["id": .string("a"), "name": .string("Rent"), "created_at": .string("2026-01-01")],
            "b": ["id": .string("b"), "name": .string("Gym")],
            "c": ["id": .string("c"), "name": .string("Old")],
        ]
        let local: [String: SyncRow] = [
            "a": ["id": .string("a"), "name": .string("Rent")],          // same (server-only column ignored)
            "b": ["id": .string("b"), "name": .string("Gym & pool")],    // changed
            "d": ["id": .string("d"), "name": .string("New")],           // new
        ]
        let c = Sync.changes(local: local, base: base, comparable: { Sync.pick($0, ["id", "name"]) })
        #expect(c.upserts.map { $0["id"]?.string } == ["b", "d"])
        #expect(c.deletes.map { $0["id"]?.string } == ["c"])
    }

    @Test func missingAndNullAreTheSame() {
        let base: [String: SyncRow] = ["a": ["id": .string("a"), "note": .null]]
        let local: [String: SyncRow] = ["a": ["id": .string("a")]]
        #expect(Sync.changes(local: local, base: base).isEmpty)
    }

    @Test func rowsNeverLoadedAreNeverDeleted() {
        // Base only holds what was pulled; anything else on the server isn't the phone's to delete.
        let c = Sync.changes(local: [:], base: [:])
        #expect(c.isEmpty)
    }

    @Test func payloadKeepsWhatThePhoneDoesntKnow() {
        let base: [String: SyncRow] = ["k": ["value": .object(["estimateCents": .number(5000), "extra": .string("keep")])]]
        let local: [String: SyncRow] = ["k": ["value": .object(["estimateCents": .number(6000)])]]
        let c = Sync.changes(
            local: local, base: base,
            comparable: { row in
                var r = row
                r["value"] = .object((row["value"]?.object ?? [:]).filter { $0.key == "estimateCents" })
                return r
            },
            payload: { l, b in
                var v = b?["value"]?.object ?? [:]
                for (k, x) in l["value"]?.object ?? [:] { v[k] = x }
                return ["value": .object(v)]
            }
        )
        #expect(c.upserts.first?["value"]?.object?["extra"]?.string == "keep")
        #expect(c.upserts.first?["value"]?.object?["estimateCents"]?.int == 6000)
    }

    @Test func aWipeIsStopped() {
        let many = Sync.Changes(deletes: Array(repeating: [:], count: 6))
        #expect(Sync.looksLikeWipe(many, baseCount: 10))
        #expect(!Sync.looksLikeWipe(Sync.Changes(deletes: [[:]]), baseCount: 10))
        #expect(!Sync.looksLikeWipe(Sync.Changes(deletes: [[:], [:]]), baseCount: 3))
    }

    @Test func codableValuesRoundTrip() {
        let v = CorrectionRow.Value(estimateCents: 7000, notSpending: true)
        let json = JSON.from(v)
        #expect(json.object?["estimateCents"]?.int == 7000)
        #expect(json.object?["capCents"] == nil)
        #expect(json.decode(CorrectionRow.Value.self) == v)
    }
}

struct SyncTablesTests {
    let today = Day(year: 2026, month: 12, day: 10)

    /// Every row the phone sends reads back as the same row (so a pull right after a push changes nothing).
    @Test func sampleRoundTrips() {
        let input = SampleHousehold.input(today: today)
        for (i, a) in input.accounts.enumerated() {
            let row = SyncTables.row(a, sortOrder: i)
            #expect(SyncTables.row(SyncTables.account(row)!, sortOrder: i) == row)
        }
        for r in input.rules { let row = SyncTables.row(r); #expect(SyncTables.row(SyncTables.rule(row)!) == row) }
        for o in input.overrides { let row = SyncTables.row(o); #expect(SyncTables.row(SyncTables.override(row)!) == row) }
        for t in input.transactions { let row = SyncTables.row(t); #expect(SyncTables.row(SyncTables.transaction(row)!) == row) }
        for t in input.transfers { let row = SyncTables.row(t); #expect(SyncTables.row(SyncTables.transfer(row)!) == row) }
        for s in input.statements { let row = SyncTables.row(s); #expect(SyncTables.row(SyncTables.statement(row)!) == row) }
        for g in input.goals { let row = SyncTables.row(g); #expect(SyncTables.row(SyncTables.goal(row)!) == row) }
        for e in SampleHousehold.plans(today: today) { let row = SyncTables.row(e); #expect(SyncTables.row(SyncTables.event(row)!) == row) }
        let settings = SyncTables.row(input.settings)
        #expect(SyncTables.row(SyncTables.settings(settings)!) == settings)
    }

    @Test func rowsFitTheDatabase() {
        let card = Account(id: "ABC", name: "  ", kind: .creditCard, balanceCents: 5000, balanceAsOf: nil, isSpendable: true, statementCloseDay: 40)
        let row = SyncTables.row(card, sortOrder: 0)
        #expect(row["id"]?.string == "abc")
        #expect(row["name"]?.string == "Account")
        #expect(row["is_spendable"]?.bool == false)        // cards never count as spending money
        #expect(row["balance_cents"]?.isNull == true)       // a balance needs its date
        #expect(row["statement_close_day"]?.isNull == true)
        let income = RecurringRule(id: "r", name: "Pay", kind: .income, amountCents: 0, accountId: "a", toAccountId: "b",
                                   schedule: Schedule(frequency: .monthly, startDate: today, endDate: today.adding(days: -3)))
        let r = SyncTables.row(income)
        #expect(r["to_account_id"]?.isNull == true)
        #expect(r["amount_cents"]?.int == 1)
        #expect(r["end_date"]?.string == today.iso)
        let plan = CalendarEvent(id: "e", date: today, title: "Dinner", estimateSource: "made_up")
        #expect(SyncTables.row(plan)["estimate_source"]?.isNull == true)
    }

    @Test func correctionsGoToTheirOwners() {
        #expect(SyncTables.owner(kind: "event_estimate", matchKey: "dinner sam") == .plans)
        #expect(SyncTables.owner(kind: "preference", matchKey: "plan_check:E1") == .plans)
        #expect(SyncTables.owner(kind: "preference", matchKey: "someday:AB") == .someday("ab"))
        #expect(SyncTables.owner(kind: "preference", matchKey: "txn_date:T1") == .txnDate("t1"))
        #expect(SyncTables.txnDate(SyncTables.txnDateRow(id: "T1", date: Day(iso: "2026-12-11")!)["value"]) == Day(iso: "2026-12-11"))
        #expect(SyncTables.owner(kind: "preference", matchKey: "txn_note:t1") == .txnNote("t1"))
        #expect(SyncTables.owner(kind: "preference", matchKey: "exclude_txn:t1") == .excludeTxn("t1"))
        #expect(SyncTables.owner(kind: "preference", matchKey: "oneoff_txn:t1") == .oneOff("t1"))
        #expect(SyncTables.owner(kind: "preference", matchKey: "trip_later:Groceries") == .tripLater("Groceries"))
        #expect(SyncTables.owner(kind: "preference", matchKey: "hide_category:Pets") == .website)
        #expect(SyncTables.key(SyncTables.corrections, ["kind": .string("preference"), "match_key": .string("x")]) == "preference|x")
    }

    @Test func planCorrectionsKeepTheWebsitesExtraFields() {
        let server: SyncRow = ["id": .string("c1"), "kind": .string("event_estimate"), "match_key": .string("dinner sam"),
                               "value": .object(["estimateCents": .number(7000), "partySize": .number(4)])]
        // The phone sees only what it knows, so an untouched row isn't pushed.
        let local = SyncTables.correctionRow(kind: "event_estimate", matchKey: "dinner sam", value: JSON.from(CorrectionRow.Value(estimateCents: 7000)))
        #expect(Sync.same(SyncTables.comparableCorrection(server), local))
        // A change keeps what the website added.
        let changed = SyncTables.correctionRow(kind: "event_estimate", matchKey: "dinner sam", value: JSON.from(CorrectionRow.Value(estimateCents: 9000)))
        let sent = SyncTables.correctionPayload(changed, base: server)
        #expect(sent["value"]?.object?["partySize"]?.int == 4)
        #expect(sent["value"]?.object?["estimateCents"]?.int == 9000)
    }

    @Test func transactionPrefsAndSomeday() {
        let rows = SyncTables.transactionPrefs(id: "T1", note: " lunch ", excluded: true, oneOff: "Trip to Rome")
        #expect(rows.map { $0["match_key"]?.string } == ["txn_note:t1", "exclude_txn:t1", "oneoff_txn:t1"])
        #expect(SyncTables.transactionPrefs(id: "t", note: "", excluded: false, oneOff: nil).isEmpty)
        let item = SomedayItem(id: "S1", title: "Ski weekend", cents: 80_000, category: "Travel")
        let row = SyncTables.somedayRow(item)
        #expect(SyncTables.someday("s1", row["value"]) == SomedayItem(id: "s1", title: "Ski weekend", cents: 80_000, category: "Travel"))
        let excluded = SyncTables.excludedCategories([
            ["kind": .string("preference"), "match_key": .string("exclude_category:Work"), "value": .object([:])],
            ["kind": .string("preference"), "match_key": .string("exclude_category:Gifts"), "value": .object(["on": .bool(false)])],
        ])
        #expect(excluded == ["Work"])
    }
}

/// What the website does as it loads your data (src/lib/data/load.ts), against results written by the web.
struct LoadStepsTests {
    struct Name: Decodable { let name: String; let nice: String }
    struct Auto: Decodable {
        let today: Day
        let rules: [RecurringRule]
        let transactions: [OneTimeTransaction]
        let overrides: [OccurrenceOverride]
        let expected: [OccurrenceOverride]
    }
    struct Links: Decodable { let transactions: [OneTimeTransaction]; let corrections: [CorrectionRow]; let expected: [OneTimeTransaction] }
    struct File: Decodable { let names: [Name]; let autoPosted: [Auto]; let planLinks: Links }

    @Test("Bank names in capitals read like the website's, and real charges mark bills done")
    func steps() throws {
        let file = try Fixtures.load(File.self, "load-steps")
        for n in file.names { #expect(LoadSteps.niceName(n.name) == n.nice, "\(n.name)") }
        #expect(file.autoPosted.contains { !$0.expected.isEmpty })
        #expect(LoadSteps.planLinks(file.planLinks.transactions, corrections: file.planLinks.corrections) == file.planLinks.expected)
        #expect(file.planLinks.expected != file.planLinks.transactions)
        for c in file.autoPosted {
            let mine = LoadSteps.autoPosted(rules: c.rules, transactions: c.transactions, overrides: c.overrides, today: c.today)
            #expect(mine == c.expected, "\(c.today.iso) \(c.transactions.count)")
        }
    }
}

/// "Compare with website" reads what the website sends and finds exactly what differs.
struct InputCheckTests {
    @Test("The phone reads the website's answer, agrees on the same data, and names a difference")
    func check() throws {
        let web = try Fixtures.load(InputCheck.Web.self, "check")
        let days = ForecastEngine.build(web.input, horizonDays: 90).days
        let low = NetWorth.of(web.input, forecast: ForecastEngine.build(web.input, horizonDays: 90)).lowAhead
        #expect(low == web.lowAhead)
        #expect(InputCheck.findings(phone: web.input, web: web, phoneDays: days, phoneLow: low).isEmpty)

        let budget = try #require(web.budget)
        let month = Budget.month(web.input, month: web.input.today, own: budget.own, plans: budget.plans, prefs: budget.prefs)
        #expect(month == budget.month)
        #expect(InputCheck.budgetFindings(phone: budget, web: budget, input: web.input).isEmpty)
        var other = budget
        other.prefs.groups["Dining"] = "savings"
        other.month = Budget.month(web.input, month: web.input.today, own: other.own, plans: other.plans, prefs: other.prefs)
        let found0 = InputCheck.budgetFindings(phone: other, web: budget, input: web.input)
        #expect(found0.contains { $0.section == "Budget setup" && $0.lines.joined().contains("Dining savings → —") })
        #expect(found0.contains { $0.section.hasPrefix("Budget this month") && $0.lines.last!.contains("difference is in what it read") })

        var phone = web.input
        phone.transactions[0].amountCents += 100
        phone.transactions.removeLast()
        phone.accounts[0].name = "Changed"
        let found = InputCheck.findings(phone: phone, web: web, phoneDays: days, phoneLow: low)
        let tx = try #require(found.first { $0.section == "Transactions" })
        #expect(tx.lines.contains { $0.hasPrefix("1 only on the website") })
        #expect(tx.lines.contains { $0.contains("amountCents") })
        #expect(found.contains { $0.section == "Accounts" && $0.lines.joined().contains("name Changed →") })
    }
}

/// "More room on Saturdays" round-trips as the website's day_room correction.
struct DayRoomSyncTests {
    @Test("day_room rows are the phone's")
    func dayRoom() {
        #expect(SyncTables.owner(kind: "preference", matchKey: "day_room:6") == .dayRoom("6"))
        let row = SyncTables.dayRoomRow(weekday: "6", mult: 1.6)
        #expect(row["match_key"]?.string == "day_room:6")
        #expect(row["value"]?.object?["mult"]?.double == 1.6)
    }
}
