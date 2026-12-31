import Foundation
import Observation
import SwiftData
import RunwayKit

/// Keeps this phone and your account on the website in step.
///
/// A sync sends what you changed on the phone since the last one (only that), then loads your account and
/// makes the phone match it. Both sides edit the same rows, so a change on the website shows here on the next
/// sync, and a change here shows on the website right after. While you're signed out, the phone keeps the
/// fictional sample household, as before.
@MainActor @Observable
final class CloudSync {
    static let shared = CloudSync()

    enum Status: Equatable {
        case signedOut
        case syncing
        case synced(Date)
        case problem(String)
    }

    private(set) var status: Status = .signedOut
    private(set) var email: String?
    /// Changes the website wouldn't take on the last sync (rare: a value it doesn't allow).
    private(set) var skipped = 0

    /// Watched, so the Accounts card switches the moment you sign in or out.
    private var session: CloudSession?
    @ObservationIgnored private var config: CloudConfig?
    @ObservationIgnored private var running = false
    @ObservationIgnored private var again = false
    @ObservationIgnored private var lastRun = Date.distantPast

    nonisolated static let siteKey = "cloud.site"
    nonisolated static let configKey = "cloud.config"
    /// The website's calendars (for naming plans' sources) and categories you set as not counted.
    nonisolated static let sourcesKey = "cloud.sources"
    nonisolated static let excludedKey = "cloud.excludedCategories"
    nonisolated static let bufferKey = "cloud.bufferPct"
    nonisolated static let categoriesKey = "cloud.categoryPrefs"
    nonisolated static let monthBudgetsKey = "cloud.monthBudgets"
    nonisolated static let rulesApartKey = "cloud.rulesApart"
    nonisolated static let lookDoneKey = "cloud.lookDone"
    nonisolated static let aliasesKey = "cloud.merchantAliases"
    nonisolated static let everydayPayKey = "cloud.everydayPay"
    /// "Only say yes from spare cash" (the website's afford_strict preference).
    nonisolated static let strictYesKey = "cloud.strictYes"

    var signedIn: Bool { session != nil }
    var site: String { UserDefaults.standard.string(forKey: Self.siteKey) ?? CloudAPI.defaultSite }

    private init() {
        session = CloudKeychain.load()
        email = session?.email
        config = UserDefaults.standard.data(forKey: Self.configKey).flatMap { try? JSONDecoder().decode(CloudConfig.self, from: $0) }
        if session != nil { status = .synced(UserDefaults.standard.object(forKey: "cloud.lastSync") as? Date ?? .distantPast) }
    }

    // MARK: Signing in and out

    /// Signs in and brings your account onto the phone. If your account is empty and the phone has your own
    /// numbers (not the sample), they're sent up instead, so nothing you typed is lost.
    func signIn(email: String, password: String, code: String? = nil, site: String, context: ModelContext) async throws {
        let config = try await CloudAPI.config(site: site)
        let session = try await CloudAPI.signIn(config, email: email, password: password, code: code)
        UserDefaults.standard.set(site, forKey: Self.siteKey)
        UserDefaults.standard.set(try? JSONEncoder().encode(config), forKey: Self.configKey)
        CloudKeychain.save(session)
        self.config = config
        self.session = session
        self.email = session.email
        status = .syncing

        let server: [String: [String: SyncRow]]
        do {
            server = try await pull()
        } catch {
            // Nothing changes on the phone until your account has loaded.
            CloudKeychain.clear()
            self.session = nil
            self.email = nil
            status = .signedOut
            throw error
        }
        let ownOnPhone = ((try? context.fetch(FetchDescriptor<AccountRecord>())) ?? []).contains { !SampleSeeder.isSample($0.id) }
        let accountHasData = !(server[SyncTables.accounts.name] ?? [:]).isEmpty
        // The sample never goes up to a real account, and stays away while you're signed in.
        SampleSeeder.removeSample(context)
        if accountHasData || !ownOnPhone {
            LocalStore.wipe(context)
            LocalStore.apply(server, context: context)
            Base.save(server, user: session.userId)
            finish()
        } else {
            // A new, empty account: what's on the phone becomes your account.
            Base.save(server, user: session.userId)
            status = .synced(.distantPast)
            await sync(context, force: true)
        }
    }

    /// Signs out: the phone forgets your numbers and shows the sample household again.
    func signOut(context: ModelContext) async {
        if let config, let session { await CloudAPI.signOut(config, session) }
        if let id = session?.userId { Base.clear(user: id) }
        CloudKeychain.clear()
        session = nil
        email = nil
        status = .signedOut
        LocalStore.wipe(context)
        for key in [SampleSeeder.removedKey, PlanStore.sampleKey, PlanStore.sampleSomedayKey, Self.sourcesKey, Self.excludedKey, Self.bufferKey, Self.everydayPayKey, Self.strictYesKey, Self.categoriesKey, Self.monthBudgetsKey, Self.rulesApartKey, Self.aliasesKey, "cloud.lastSync"] {
            UserDefaults.standard.removeObject(forKey: key)
        }
        SampleSeeder.seedIfEmpty(context)
        SampleSeeder.seedPlans(context)
    }

    /// Deletes your account on the website, then signs out here. Returns a note when the login itself was kept.
    func deleteAccount(context: ModelContext) async throws -> String? {
        let (_, s) = try await live()
        let note = try await CloudAPI.deleteAccount(site: site, s)
        await signOut(context: context)
        return note
    }

    // MARK: Syncing

    /// A sync, unless one just ran (pass `force` for "Sync now"). Safe to call often.
    func sync(_ context: ModelContext, force: Bool = false) async {
        guard session != nil else { return }
        if running { again = true; return }
        guard force || Date().timeIntervalSince(lastRun) > 20 else { return }
        running = true
        defer { running = false }
        repeat {
            again = false
            lastRun = Date()
            await runOnce(context)
        } while again
    }

    /// After a change on the phone: syncs only if something you keep in your account actually changed.
    func changed(_ context: ModelContext) async {
        guard let session, !running else { return }
        let base = Base.load(user: session.userId)
        let local = LocalStore.rows(context, base: base)
        if SyncTables.order.contains(where: { !Self.changes($0, local: local, base: base).isEmpty }) {
            await sync(context, force: true)
        }
    }

    private func runOnce(_ context: ModelContext) async {
        guard let user = session?.userId else { return }
        status = .syncing
        do {
            let base = Base.load(user: user)
            let local = LocalStore.rows(context, base: base)
            skipped = 0
            try await push(local: local, base: base)
            let server = try await pull()
            // You changed something while this ran: send that first, then load (next time round).
            if LocalStore.rows(context, base: base) != local {
                again = true
                return
            }
            LocalStore.apply(server, context: context)
            Base.save(server, user: user)
            finish()
        } catch CloudError.signedOut {
            status = .problem(CloudError.signedOut.localizedDescription)
            CloudKeychain.clear()
            session = nil
        } catch {
            status = .problem((error as? LocalizedError)?.errorDescription ?? "Couldn't sync just now. It'll try again shortly.")
        }
    }

    private func finish() {
        let now = Date()
        UserDefaults.standard.set(now, forKey: "cloud.lastSync")
        status = .synced(now)
    }

    /// A table's push: the phone's rows against base.
    static func changes(_ table: SyncTable, local: [String: [String: SyncRow]], base: [String: [String: SyncRow]]) -> Sync.Changes {
        let corrections = table.name == SyncTables.corrections.name
        return Sync.changes(
            local: local[table.name] ?? [:], base: base[table.name] ?? [:],
            comparable: corrections ? SyncTables.comparableCorrection : table.comparable,
            payload: corrections ? { SyncTables.correctionPayload($0, base: $1) } : { l, _ in l }
        )
    }

    private func push(local: [String: [String: SyncRow]], base: [String: [String: SyncRow]]) async throws {
        let (config, session) = try await live()
        let user = JSON.string(session.userId)
        var deletes: [(SyncTable, Sync.Changes)] = []
        for table in SyncTables.order {
            var c = Self.changes(table, local: local, base: base)
            if Sync.looksLikeWipe(c, baseCount: base[table.name]?.count ?? 0) { c.deletes = [] }
            // Rows keyed by you (not by their own id) say whose they are.
            if table.conflict.hasPrefix("user_id") { c.upserts = c.upserts.map { var r = $0; r["user_id"] = user; return r } }
            try await upsert(config, session, table, c.upserts)
            deletes.append((table, c))
        }
        // Children first, so nothing is left pointing at a deleted row.
        for (table, c) in deletes.reversed() where !c.deletes.isEmpty {
            if table.name == SyncTables.settings.name { continue }
            if table.name == SyncTables.budgets.name {
                // A budget you removed: the category stays on the website (it keeps its group and colour).
                let rows = c.deletes.compactMap { r -> SyncRow? in
                    guard let name = r["name"] else { return nil }
                    return ["user_id": user, "name": name, "monthly_budget_cents": .null]
                }
                try await upsert(config, session, table, rows)
                continue
            }
            let ids = c.deletes.compactMap { $0["id"]?.string }
            do { try await CloudAPI.delete(config, session, table: table.name, ids: ids) } catch is CloudAPI.RowError { skipped += ids.count }
        }
    }

    /// Sends rows; if the website refuses the batch, one at a time, so one odd row doesn't hold up the rest.
    private func upsert(_ config: CloudConfig, _ session: CloudSession, _ table: SyncTable, _ rows: [SyncRow]) async throws {
        guard !rows.isEmpty else { return }
        do {
            try await CloudAPI.upsert(config, session, table: table.name, conflict: table.conflict, rows: rows)
        } catch is CloudAPI.RowError {
            for row in rows {
                do { try await CloudAPI.upsert(config, session, table: table.name, conflict: table.conflict, rows: [row]) } catch is CloudAPI.RowError { skipped += 1 }
            }
        }
    }

    /// Everything in your account the phone keeps, by table and key.
    private func pull() async throws -> [String: [String: SyncRow]] {
        let (config, session) = try await live()
        let since = SyncTables.historyFrom(.today())
        var out: [String: [String: SyncRow]] = [:]
        for table in SyncTables.order {
            let rows: [SyncRow]
            switch table.name {
            case SyncTables.transactions.name, SyncTables.transfers.name, SyncTables.events.name:
                rows = try await CloudAPI.select(config, session, table: table.name, order: "id", since: ("date", since))
            case SyncTables.settings.name:
                rows = try await CloudAPI.select(config, session, table: table.name, order: "user_id")
            default:
                rows = try await CloudAPI.select(config, session, table: table.name, order: "id")
            }
            if table.name == SyncTables.budgets.name {
                // Groups and symbols you set on the website, budget or not (the budget screen reads them).
                var groups: [String: String] = [:]
                var named: [String] = []
                var looks: [String: CategoryStyle.Look] = [:]
                for r in rows {
                    guard let name = r["name"]?.string else { continue }
                    if let g = r["grp"]?.string, ["needs", "wants", "savings"].contains(g) { groups[name] = g }
                    if r["icon"]?.string != nil { named.append(name) }
                    if r["icon"]?.string != nil || r["color"]?.string != nil { looks[name] = CategoryStyle.Look(icon: r["icon"]?.string, color: r["color"]?.string) }
                }
                UserDefaults.standard.set(try? JSONEncoder().encode(looks), forKey: CategoryStyle.looksKey)
                UserDefaults.standard.set(try? JSONEncoder().encode(Budget.Prefs(groups: groups, named: named)), forKey: Self.categoriesKey)
            }
            var byKey: [String: SyncRow] = [:]
            for r in rows {
                // A category without a budget isn't one of the phone's budgets.
                if table.name == SyncTables.budgets.name, r["monthly_budget_cents"]?.int == nil { continue }
                if let key = SyncTables.key(table, r) { byKey[key] = r }
            }
            out[table.name] = byKey
        }
        let sources = try await CloudAPI.select(config, session, table: "calendar_sources", order: "id")
        let names = sources.compactMap { r in r["id"]?.string.map { CalendarSourceName(id: Sync.id($0), name: r["name"]?.string ?? "Calendar") } }
        UserDefaults.standard.set(try? JSONEncoder().encode(names), forKey: Self.sourcesKey)
        return out
    }

    /// Ask about your money (through the website). Signed out or offline: a short reason instead.
    func ask(_ question: String, screen: String, before: (q: String, a: String)?) async -> AskReply {
        guard signedIn else { return AskReply(ok: false, answer: nil, followUps: nil, message: "Sign in under Accounts to ask about your money.", whatIf: nil) }
        do {
            let (_, session) = try await live()
            return try await CloudAPI.ask(site: site, session, question: question, screen: screen, before: before)
        } catch {
            return AskReply(ok: false, answer: nil, followUps: nil, message: "Couldn't reach the website. Try again in a moment.", whatIf: nil)
        }
    }

    /// One step of connecting a bank, through the website (which keeps the bank's keys; the phone never sees them).
    func bank(_ body: [String: String]) async -> BankReply {
        guard signedIn else { return BankReply(ok: false, message: "Sign in first.") }
        do {
            let (_, session) = try await live()
            return try await CloudAPI.bank(site: site, session, body: body)
        } catch CloudError.signedOut {
            return BankReply(ok: false, message: "Sign in again, then try once more.")
        } catch {
            return BankReply(ok: false, message: "Couldn't reach the website. Try again in a moment.")
        }
    }

    /// Insights' smart read, when you're signed in and smart help is on; nil otherwise or offline.
    func smartRead(make: Bool) async -> SmartRead.Answer? {
        guard signedIn, let pair = try? await live() else { return nil }
        return try? await CloudAPI.insights(site: site, pair.1, make: make)
    }

    /// Today's and Budget's smart notes, when you're signed in and smart help is on; nil otherwise or offline.
    /// write: the missing notes to ask the website for, one at a time (each counts against the monthly limit).
    func smartNotes(write kinds: [String] = []) async -> SmartNotes? {
        guard signedIn, let pair = try? await live() else { return nil }
        guard var n = try? await CloudAPI.notes(site: site, pair.1, make: nil) else { return nil }
        for k in kinds where n.on && n.missing.contains(k) && n.reason == nil {
            guard let next = try? await CloudAPI.notes(site: site, pair.1, make: k) else { break }
            n = next
        }
        return n
    }

    /// How smart help writes (same setting as the website), or nil when signed out or offline.
    func smartVoice() async -> SmartVoice? {
        guard signedIn, let pair = try? await live() else { return nil }
        return try? await CloudAPI.voice(site: site, pair.1, set: nil)
    }

    /// Change how smart help writes. Saved notes are cleared on the website, so the next ones use the new voice.
    func setSmartVoice(_ style: String) async -> Bool {
        guard signedIn, let pair = try? await live() else { return false }
        do { _ = try await CloudAPI.voice(site: site, pair.1, set: style); return true } catch { return false }
    }

    /// "Compare with website": syncs first, then lists where the phone's numbers part from the website's.
    func compare(_ context: ModelContext) async throws -> [InputCheck.Finding] {
        await sync(context, force: true)
        let (_, session) = try await live()
        let web = try await CloudAPI.check(site: site, session)
        func all<T: PersistentModel>(_: T.Type) -> [T] { (try? context.fetch(FetchDescriptor<T>())) ?? [] }
        let input = EngineMapping.input(today: .today(), accounts: all(AccountRecord.self), rules: all(RuleRecord.self),
                                        transactions: all(TransactionRecord.self), statements: all(StatementRecord.self), goals: all(GoalRecord.self),
                                        overrides: all(OverrideRecord.self), transfers: all(TransferRecord.self), settings: all(SettingsRecord.self).first,
                                        plans: PlanStore.load().events)
        let forecast = ForecastEngine.build(input, horizonDays: 90)
        var found = InputCheck.findings(phone: input, web: web, phoneDays: forecast.days, phoneLow: NetWorth.of(input, forecast: forecast).lowAhead)
        if let theirs = web.budget {
            let own = Dictionary(all(CategoryBudgetRecord.self).map { ($0.name, $0.monthlyCents) }, uniquingKeysWith: { _, last in last })
            let prefs = Self.budgetPrefs()
            let plans = PlanStore.budgetPlans(input, PlanStore.load())
            let mine = InputCheck.BudgetCheck(own: own, prefs: prefs, plans: plans,
                                              month: Budget.month(input, month: input.today, own: own, plans: plans, prefs: prefs))
            found += InputCheck.budgetFindings(phone: mine, web: theirs, input: web.input)
        }
        return found
    }

    // MARK: Two-step sign-in (the same setting as the website's)

    func twoStepOn() async -> Bool? {
        guard let (config, session) = try? await live() else { return nil }
        return try? await CloudAPI.twoStepOn(config, session)
    }

    func startTwoStep() async throws -> CloudAPI.TwoStepSetup {
        let (config, session) = try await live()
        return try await CloudAPI.startTwoStep(config, session)
    }

    /// Proves the authenticator with its first code; this sign-in then counts as fully checked.
    func finishTwoStep(_ setup: CloudAPI.TwoStepSetup, code: String) async throws {
        let (config, session) = try await live()
        let checked = try await CloudAPI.verify(config, session, factor: setup.id, code: code)
        CloudKeychain.save(checked)
        self.session = checked
    }

    /// The current sign-in, refreshed when it's about to run out.
    private func live() async throws -> (CloudConfig, CloudSession) {
        guard var session else { throw CloudError.signedOut }
        guard let config else { throw CloudError.server("Sign in again to keep syncing.") }
        if session.expiresAt.timeIntervalSinceNow < 120 {
            session = try await CloudAPI.refresh(config, session)
            CloudKeychain.save(session)
            self.session = session
        }
        return (config, session)
    }

    /// The website's calendars, by id (plans keep which calendar they came from).
    nonisolated static func sources() -> [CalendarSourceName] {
        UserDefaults.standard.data(forKey: sourcesKey).flatMap { try? JSONDecoder().decode([CalendarSourceName].self, from: $0) } ?? []
    }

    nonisolated static func excludedCategories() -> Set<String> {
        Set(UserDefaults.standard.stringArray(forKey: excludedKey) ?? [])
    }

    /// The website's cushion for plans not on your calendar yet (15% until it says otherwise).
    nonisolated static func bufferPct() -> Int {
        (UserDefaults.standard.object(forKey: bufferKey) as? Int) ?? 15
    }

    /// Your categories as set up on the website: groups, symbols, not counted, month-by-month budgets.
    nonisolated static func budgetPrefs() -> Budget.Prefs {
        let d = UserDefaults.standard
        var p = d.data(forKey: categoriesKey).flatMap { try? JSONDecoder().decode(Budget.Prefs.self, from: $0) } ?? Budget.Prefs()
        p.excluded = Array(excludedCategories()).sorted()
        p.monthly = d.data(forKey: monthBudgetsKey).flatMap { try? JSONDecoder().decode([Budget.Prefs.MonthBudget].self, from: $0) } ?? []
        return p
    }

    /// Repeating items you said on the website are different, not the same bill set up twice.
    nonisolated static func rulesApart() -> Set<String> {
        Set(UserDefaults.standard.stringArray(forKey: rulesApartKey) ?? [])
    }

    /// Autopilot's "Needs a look" answers given on the website ("<kind>:<ruleId>:<date>").
    nonisolated static func lookDone() -> Set<String> {
        Set(UserDefaults.standard.stringArray(forKey: lookDoneKey) ?? [])
    }

    /// Merchant names smart help matched as the same company, as the website uses them.
    nonisolated static func aliases() -> [String: String] {
        (UserDefaults.standard.dictionary(forKey: aliasesKey) as? [String: String]) ?? [:]
    }

    /// What pays for everyday spending, as chosen on the website ("auto" until then).
    nonisolated static func everydayPay() -> String {
        UserDefaults.standard.string(forKey: everydayPayKey) ?? "auto"
    }

    /// "Only say yes from spare cash": nil when off, so the engine input matches the website's.
    nonisolated static func strictYes() -> Bool? {
        UserDefaults.standard.bool(forKey: strictYesKey) ? true : nil
    }
}

/// Your account as last loaded ("base"), kept in a file beside the app's data.
private enum Base {
    static func url(_ user: String) -> URL {
        URL.applicationSupportDirectory.appending(path: "cloud-base-\(user).json")
    }

    static func load(user: String) -> [String: [String: SyncRow]] {
        (try? Data(contentsOf: url(user))).flatMap { try? JSONDecoder().decode([String: [String: SyncRow]].self, from: $0) } ?? [:]
    }

    static func save(_ base: [String: [String: SyncRow]], user: String) {
        try? FileManager.default.createDirectory(at: .applicationSupportDirectory, withIntermediateDirectories: true)
        try? JSONEncoder().encode(base).write(to: url(user), options: [.atomic, .completeFileProtection])
    }

    static func clear(user: String) {
        try? FileManager.default.removeItem(at: url(user))
    }
}
