import Foundation
import Security
import RunwayKit

/// Your account on the website: where it lives, signing in, and reading and writing your rows.
///
/// The app asks the website for its public Supabase address and key (/api/mobile/config), so nothing is
/// built into the app. Every read and write runs as you (your sign-in token), and the database's row-level
/// security only ever lets you see your own rows, exactly as on the website.
nonisolated struct CloudConfig: Codable, Sendable, Equatable {
    var supabaseUrl: String
    var anonKey: String
    var schema: String
}

/// The website's answer about a bank connection: Plaid Link's token to start with, or how it went.
nonisolated struct BankReply: Decodable, Sendable {
    let ok: Bool
    var message: String? = nil
    var token: String? = nil
}

nonisolated struct CloudSession: Codable, Sendable, Equatable {
    var accessToken: String
    var refreshToken: String
    var expiresAt: Date
    var userId: String
    var email: String
}

nonisolated enum CloudError: LocalizedError, Equatable {
    case offline
    case wrongPassword
    case notConfirmed
    case signedOut
    /// Two-step sign-in is on for this account: the 6-digit code is needed next.
    case needsCode
    case wrongCode
    case server(String)

    var errorDescription: String? {
        switch self {
        case .offline: "Couldn't reach your account. Check your connection and try again."
        case .wrongPassword: "That email and password don't match. Try again, or reset your password on the website."
        case .notConfirmed: "Confirm your email first: open the link we sent you, then sign in here."
        case .signedOut: "You've been signed out. Sign in again to keep syncing."
        case .needsCode: "Enter the 6-digit code from your authenticator app."
        case .wrongCode: "That code didn't match. Codes change every 30 seconds, so try the newest one."
        case .server(let m): m
        }
    }
}

nonisolated enum CloudAPI {
    static let defaultSite = "https://runwaytomorrow.com"

    // MARK: Config

    static func config(site: String) async throws -> CloudConfig {
        guard let url = URL(string: site.trimmingCharacters(in: .whitespacesAndNewlines).trimmingCharacters(in: CharacterSet(charactersIn: "/")) + "/api/mobile/config") else {
            throw CloudError.server("That website address doesn't look right.")
        }
        let (data, response) = try await fetch(URLRequest(url: url))
        guard (response as? HTTPURLResponse)?.statusCode == 200, let config = try? JSONDecoder().decode(CloudConfig.self, from: data) else {
            throw CloudError.server("That website isn't ready for the app yet.")
        }
        return config
    }

    // MARK: Auth (Supabase Auth's REST endpoints)

    private struct TokenResponse: Decodable {
        struct Factor: Decodable { let id: String; let factor_type: String?; let status: String? }
        struct User: Decodable { let id: String; let email: String?; let factors: [Factor]? }
        let access_token: String
        let refresh_token: String
        let expires_in: Double?
        let user: User
    }

    /// Email and password, then the authenticator code when the account has two-step sign-in on
    /// (the same second step as the website). Without a code, such an account answers `needsCode`.
    static func signIn(_ c: CloudConfig, email: String, password: String, code: String? = nil) async throws -> CloudSession {
        let (first, factor) = try await tokenAndFactor(c, grant: "password", body: ["email": email.trimmingCharacters(in: .whitespaces).lowercased(), "password": password])
        guard let factor else { return first }
        guard let code, code.count == 6 else {
            await signOut(c, first)
            throw CloudError.needsCode
        }
        do {
            return try await verify(c, first, factor: factor, code: code)
        } catch {
            await signOut(c, first)
            throw error
        }
    }

    private struct Challenge: Decodable { let id: String }

    /// Setting two-step sign-in up: the new authenticator's id, the key to type in, and the link that adds it to an authenticator app.
    struct TwoStepSetup: Sendable, Equatable {
        let id: String
        let secret: String
        let uri: String
    }

    private struct UserReply: Decodable { let factors: [TokenResponse.Factor]? }
    private struct EnrollReply: Decodable {
        struct Totp: Decodable { let secret: String; let uri: String }
        let id: String
        let totp: Totp
    }

    private static func auth(_ c: CloudConfig, _ s: CloudSession, _ method: String, _ path: String, body: [String: String]? = nil) async throws -> (Data, Int) {
        var req = URLRequest(url: URL(string: "\(c.supabaseUrl)/auth/v1/\(path)")!)
        req.httpMethod = method
        req.setValue(c.anonKey, forHTTPHeaderField: "apikey")
        req.setValue("Bearer \(s.accessToken)", forHTTPHeaderField: "Authorization")
        if let body {
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.httpBody = try JSONEncoder().encode(body)
        }
        let (data, response) = try await fetch(req)
        return (data, (response as? HTTPURLResponse)?.statusCode ?? 0)
    }

    /// Whether two-step sign-in is on for this account.
    static func twoStepOn(_ c: CloudConfig, _ s: CloudSession) async throws -> Bool {
        let (data, status) = try await auth(c, s, "GET", "user")
        guard status == 200, let u = try? JSONDecoder().decode(UserReply.self, from: data) else { throw CloudError.server("Couldn't check just now. Try again in a moment.") }
        return (u.factors ?? []).contains { $0.status == "verified" }
    }

    /// Starts setting it up (clearing any set-up that was started and never finished).
    static func startTwoStep(_ c: CloudConfig, _ s: CloudSession) async throws -> TwoStepSetup {
        let (userData, _) = try await auth(c, s, "GET", "user")
        let old = (try? JSONDecoder().decode(UserReply.self, from: userData))?.factors ?? []
        for f in old where f.status != "verified" { _ = try? await auth(c, s, "DELETE", "factors/\(f.id)") }
        let name = "iPhone \(Int(Date().timeIntervalSince1970))"
        let (data, status) = try await auth(c, s, "POST", "factors", body: ["factor_type": "totp", "friendly_name": name])
        guard (200..<300).contains(status), let e = try? JSONDecoder().decode(EnrollReply.self, from: data) else {
            throw CloudError.server("Couldn't start just now (\(status)). Try again in a moment.")
        }
        return TwoStepSetup(id: e.id, secret: e.totp.secret, uri: e.totp.uri)
    }

    /// The second step: ask for a challenge on the authenticator, answer it with the code, and get the full session back.
    static func verify(_ c: CloudConfig, _ s: CloudSession, factor: String, code: String) async throws -> CloudSession {
        func post(_ path: String, _ body: [String: String]) async throws -> (Data, Int) {
            var req = URLRequest(url: URL(string: "\(c.supabaseUrl)/auth/v1/factors/\(factor)/\(path)")!)
            req.httpMethod = "POST"
            req.setValue(c.anonKey, forHTTPHeaderField: "apikey")
            req.setValue("Bearer \(s.accessToken)", forHTTPHeaderField: "Authorization")
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.httpBody = try JSONEncoder().encode(body)
            let (data, response) = try await fetch(req)
            return (data, (response as? HTTPURLResponse)?.statusCode ?? 0)
        }
        let (asked, askedStatus) = try await post("challenge", [:])
        guard askedStatus == 200, let challenge = try? JSONDecoder().decode(Challenge.self, from: asked) else {
            throw CloudError.server("Couldn't check your code just now (\(askedStatus)). Try again in a moment.")
        }
        let (data, status) = try await post("verify", ["challenge_id": challenge.id, "code": code])
        guard status == 200, let t = try? JSONDecoder().decode(TokenResponse.self, from: data) else {
            if status == 400 || status == 401 || status == 422 { throw CloudError.wrongCode }
            throw CloudError.server("Couldn't check your code just now (\(status)). Try again in a moment.")
        }
        return CloudSession(accessToken: t.access_token, refreshToken: t.refresh_token,
                            expiresAt: Date().addingTimeInterval(t.expires_in ?? 3600), userId: t.user.id.lowercased(), email: t.user.email ?? s.email)
    }

    static func refresh(_ c: CloudConfig, _ s: CloudSession) async throws -> CloudSession {
        try await token(c, grant: "refresh_token", body: ["refresh_token": s.refreshToken])
    }

    private static func token(_ c: CloudConfig, grant: String, body: [String: String]) async throws -> CloudSession {
        try await tokenAndFactor(c, grant: grant, body: body).0
    }

    /// The session, and the id of the account's authenticator when two-step sign-in is on.
    private static func tokenAndFactor(_ c: CloudConfig, grant: String, body: [String: String]) async throws -> (CloudSession, String?) {
        var req = URLRequest(url: URL(string: "\(c.supabaseUrl)/auth/v1/token?grant_type=\(grant)")!)
        req.httpMethod = "POST"
        req.setValue(c.anonKey, forHTTPHeaderField: "apikey")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try JSONEncoder().encode(body)
        let (data, response) = try await fetch(req)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard status == 200, let t = try? JSONDecoder().decode(TokenResponse.self, from: data) else {
            let text = String(decoding: data, as: UTF8.self).lowercased()
            if text.contains("not confirmed") { throw CloudError.notConfirmed }
            if grant == "refresh_token" { throw CloudError.signedOut }
            if status == 400 || text.contains("invalid") { throw CloudError.wrongPassword }
            throw CloudError.server("Sign-in didn't work just now (\(status)). Try again in a moment.")
        }
        let factor = t.user.factors?.first { $0.status == "verified" && ($0.factor_type ?? "totp") == "totp" }?.id
        return (CloudSession(accessToken: t.access_token, refreshToken: t.refresh_token,
                             expiresAt: Date().addingTimeInterval(t.expires_in ?? 3600), userId: t.user.id.lowercased(), email: t.user.email ?? body["email"] ?? ""), factor)
    }

    static func signOut(_ c: CloudConfig, _ s: CloudSession) async {
        var req = URLRequest(url: URL(string: "\(c.supabaseUrl)/auth/v1/logout?scope=local")!)
        req.httpMethod = "POST"
        req.setValue(c.anonKey, forHTTPHeaderField: "apikey")
        req.setValue("Bearer \(s.accessToken)", forHTTPHeaderField: "Authorization")
        _ = try? await fetch(req)
    }

    // MARK: Rows (PostgREST)

    /// Every row of a table you can see (page by page), optionally from a date on.
    static func select(_ c: CloudConfig, _ s: CloudSession, table: String, order: String, since: (column: String, day: Day)? = nil) async throws -> [SyncRow] {
        var all: [SyncRow] = []
        let page = 1000
        while true {
            var q = "select=*&order=\(order)&limit=\(page)&offset=\(all.count)"
            if let since { q += "&\(since.column)=gte.\(since.day.iso)" }
            var req = request(c, s, path: "\(table)?\(q)")
            req.setValue(c.schema, forHTTPHeaderField: "Accept-Profile")
            let data = try await send(req)
            let rows = (try? JSONDecoder().decode([SyncRow].self, from: data)) ?? []
            all += rows
            // Stop on an empty page (not a short one: a database set to hand out fewer rows would end early).
            if rows.isEmpty || all.count >= 20_000 { return all }
        }
    }

    static func upsert(_ c: CloudConfig, _ s: CloudSession, table: String, conflict: String, rows: [SyncRow]) async throws {
        guard !rows.isEmpty else { return }
        let allowed = CharacterSet.urlQueryAllowed.subtracting(CharacterSet(charactersIn: ",&="))
        var req = request(c, s, path: "\(table)?on_conflict=\(conflict.addingPercentEncoding(withAllowedCharacters: allowed) ?? conflict)")
        req.httpMethod = "POST"
        req.setValue(c.schema, forHTTPHeaderField: "Content-Profile")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue("resolution=merge-duplicates,return=minimal", forHTTPHeaderField: "Prefer")
        req.httpBody = try JSONEncoder().encode(rows)
        _ = try await send(req)
    }

    static func delete(_ c: CloudConfig, _ s: CloudSession, table: String, ids: [String]) async throws {
        for chunk in stride(from: 0, to: ids.count, by: 80).map({ Array(ids[$0..<min($0 + 80, ids.count)]) }) {
            var req = request(c, s, path: "\(table)?id=in.(\(chunk.joined(separator: ",")))")
            req.httpMethod = "DELETE"
            req.setValue(c.schema, forHTTPHeaderField: "Content-Profile")
            req.setValue("return=minimal", forHTTPHeaderField: "Prefer")
            _ = try await send(req)
        }
    }

    // MARK: Compare with website

    /// What the website reads from your account and the balances it works out (/api/mobile/check).
    static func check(site: String, _ s: CloudSession) async throws -> InputCheck.Web {
        guard let url = URL(string: site.trimmingCharacters(in: .whitespacesAndNewlines).trimmingCharacters(in: CharacterSet(charactersIn: "/")) + "/api/mobile/check") else {
            throw CloudError.server("That website address doesn't look right.")
        }
        var req = URLRequest(url: url)
        req.setValue("Bearer \(s.accessToken)", forHTTPHeaderField: "Authorization")
        req.timeoutInterval = 60
        let (data, response) = try await fetch(req)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        if status == 401 { throw CloudError.signedOut }
        if status == 404 { throw CloudError.server("The website doesn't have this check yet. Try again in a few minutes.") }
        guard status == 200 else { throw CloudError.server("The website couldn't answer (error \(status)).") }
        do { return try JSONDecoder().decode(InputCheck.Web.self, from: data) } catch {
            throw CloudError.server("Couldn't read the website's answer: \(String(describing: error).prefix(300))")
        }
    }

    /// Insights' smart read from the website (/api/mobile/insights): the same saved answer the site shows.
    /// make: write one if there isn't one yet (counts against the monthly smart help limit).
    static func insights(site: String, _ s: CloudSession, make: Bool) async throws -> SmartRead.Answer {
        guard let url = URL(string: site.trimmingCharacters(in: .whitespacesAndNewlines).trimmingCharacters(in: CharacterSet(charactersIn: "/")) + "/api/mobile/insights") else {
            throw CloudError.server("That website address doesn't look right.")
        }
        var req = URLRequest(url: url)
        req.httpMethod = make ? "POST" : "GET"
        req.setValue("Bearer \(s.accessToken)", forHTTPHeaderField: "Authorization")
        req.timeoutInterval = 70
        let (data, response) = try await fetch(req)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        if status == 401 { throw CloudError.signedOut }
        guard status == 200 else { throw CloudError.server("The website couldn't answer (error \(status)).") }
        return try JSONDecoder().decode(SmartRead.Answer.self, from: data)
    }

    /// Today's and Budget's smart notes from the website (/api/mobile/notes): the same saved words the site shows.
    /// kind: write that missing note first (counts against the monthly smart help limit); nil only reads.
    static func notes(site: String, _ s: CloudSession, make kind: String?) async throws -> SmartNotes {
        var req = try mobile(site, s, "notes")
        if let kind {
            req.httpMethod = "POST"
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.httpBody = try JSONSerialization.data(withJSONObject: ["kind": kind])
        }
        req.timeoutInterval = 70
        let (data, response) = try await fetch(req)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        if status == 401 { throw CloudError.signedOut }
        guard status == 200 else { throw CloudError.server("The website couldn't answer (error \(status)).") }
        return try JSONDecoder().decode(SmartNotes.self, from: data)
    }

    /// How smart help writes (/api/mobile/voice): read it, or set it (style: plain, friendly or brief).
    static func voice(site: String, _ s: CloudSession, set style: String?) async throws -> SmartVoice? {
        var req = try mobile(site, s, "voice")
        if let style {
            req.httpMethod = "POST"
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.httpBody = try JSONSerialization.data(withJSONObject: ["style": style])
        }
        let (data, response) = try await fetch(req)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        if status == 401 { throw CloudError.signedOut }
        guard status == 200 else { throw CloudError.server("The website couldn't save that (error \(status)).") }
        return style == nil ? try JSONDecoder().decode(SmartVoice.self, from: data) : nil
    }

    /// Deletes your account on the website (/api/mobile/account): banks disconnected, data wiped, login removed.
    /// Returns a note when the login itself couldn't be removed on this server.
    static func deleteAccount(site: String, _ s: CloudSession) async throws -> String? {
        var req = try mobile(site, s, "account")
        req.httpMethod = "DELETE"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try JSONSerialization.data(withJSONObject: ["confirm": "DELETE MY ACCOUNT"])
        req.timeoutInterval = 60
        let (data, response) = try await fetch(req)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        let json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
        if status == 401 { throw CloudError.signedOut }
        if status == 404 { throw CloudError.server("The website can't do this yet. Try again in a few minutes, or delete your account in Settings on runwaytomorrow.com.") }
        guard status == 200 else { throw CloudError.server((json?["error"] as? String) ?? "The website couldn't answer (error \(status)).") }
        return json?["message"] as? String
    }

    private static func mobile(_ site: String, _ s: CloudSession, _ path: String) throws -> URLRequest {
        guard let url = URL(string: site.trimmingCharacters(in: .whitespacesAndNewlines).trimmingCharacters(in: CharacterSet(charactersIn: "/")) + "/api/mobile/" + path) else {
            throw CloudError.server("That website address doesn't look right.")
        }
        var req = URLRequest(url: url)
        req.setValue("Bearer \(s.accessToken)", forHTTPHeaderField: "Authorization")
        req.timeoutInterval = 30
        return req
    }

    /// Connecting a bank (/api/mobile/bank): start Plaid Link, finish it, or ask the bank for what's new.
    static func bank(site: String, _ s: CloudSession, body: [String: String]) async throws -> BankReply {
        var req = try mobile(site, s, "bank")
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.timeoutInterval = 90
        req.httpBody = try JSONSerialization.data(withJSONObject: body)
        let (data, response) = try await fetch(req)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        if status == 401 { throw CloudError.signedOut }
        if let reply = try? JSONDecoder().decode(BankReply.self, from: data) { return reply }
        throw CloudError.server("The website couldn't connect the bank (error \(status)).")
    }

    /// Ask about your money through the website (/api/mobile/ask): the same facts and limits as the site.
    static func ask(site: String, _ s: CloudSession, question: String, screen: String, before: (q: String, a: String)?) async throws -> AskReply {
        guard let url = URL(string: site.trimmingCharacters(in: .whitespacesAndNewlines).trimmingCharacters(in: CharacterSet(charactersIn: "/")) + "/api/mobile/ask") else {
            throw CloudError.server("That website address doesn't look right.")
        }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue("Bearer \(s.accessToken)", forHTTPHeaderField: "Authorization")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.timeoutInterval = 70
        var body: [String: Any] = ["question": question, "screen": screen]
        if let before { body["before"] = ["q": before.q, "a": before.a] }
        req.httpBody = try JSONSerialization.data(withJSONObject: body)
        let (data, response) = try await fetch(req)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        if status == 401 { throw CloudError.signedOut }
        guard status == 200 else { throw CloudError.server("The website couldn't answer (error \(status)).") }
        return try JSONDecoder().decode(AskReply.self, from: data)
    }

    private static func request(_ c: CloudConfig, _ s: CloudSession, path: String) -> URLRequest {
        var req = URLRequest(url: URL(string: "\(c.supabaseUrl)/rest/v1/\(path)")!)
        req.setValue(c.anonKey, forHTTPHeaderField: "apikey")
        req.setValue("Bearer \(s.accessToken)", forHTTPHeaderField: "Authorization")
        req.timeoutInterval = 30
        return req
    }

    /// A row error the database explains (a rule it won't take), kept short.
    struct RowError: LocalizedError {
        let status: Int
        let message: String
        var errorDescription: String? { message }
    }

    private static func send(_ req: URLRequest) async throws -> Data {
        let (data, response) = try await fetch(req)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        if status == 401 { throw CloudError.signedOut }
        guard (200..<300).contains(status) else {
            let body = (try? JSONDecoder().decode([String: JSON].self, from: data))?["message"]?.string ?? "Error \(status)"
            throw RowError(status: status, message: String(body.prefix(200)))
        }
        return data
    }

    private static func fetch(_ req: URLRequest) async throws -> (Data, URLResponse) {
        do { return try await URLSession.shared.data(for: req) } catch { throw CloudError.offline }
    }
}

/// Your sign-in, kept in the iPhone's Keychain (never in plain storage, never in backups to another phone).
nonisolated enum CloudKeychain {
    private static let service = "com.runwaytomorrow.app.session"

    static func load() -> CloudSession? {
        let q: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service,
                                kSecAttrAccount as String: "session", kSecReturnData as String: true, kSecMatchLimit as String: kSecMatchLimitOne]
        var out: CFTypeRef?
        guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let data = out as? Data else { return nil }
        return try? JSONDecoder().decode(CloudSession.self, from: data)
    }

    static func save(_ s: CloudSession) {
        guard let data = try? JSONEncoder().encode(s) else { return }
        clear()
        let q: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: "session",
                                kSecValueData as String: data, kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly]
        SecItemAdd(q as CFDictionary, nil)
    }

    static func clear() {
        let q: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: "session"]
        SecItemDelete(q as CFDictionary)
    }
}

/// Smart help's read of your last few months (src/lib/ai/trends.ts TrendsRead), numbers already checked by the website.
nonisolated struct SmartRead: Decodable, Sendable, Hashable {
    struct Observation: Decodable, Sendable, Hashable { let kind: String; let title: String; let detail: String; let category: String }
    struct Idea: Decodable, Sendable, Hashable { let title: String; let detail: String }
    struct Answer: Decodable, Sendable { let on: Bool; let read: SmartRead?; let reason: String? }

    let profile: String?
    let summary: String
    let move: String?
    let observations: [Observation]
    let suggestions: [Idea]
}

/// Smart help's notes on Today and Budget (src/app/api/mobile/notes), numbers already checked by the website.
nonisolated struct SmartNotes: Decodable, Sendable, Hashable {
    struct Budget: Decodable, Sendable, Hashable { let headline: String?; let notes: [String: String] }
    let on: Bool
    /// This morning's note (the website's "Smart help" line in the Today hero).
    let today: String?
    /// Why money's tight, in plain words: only while the day is lean or a shortfall is coming.
    let plainWords: String?
    let budget: Budget?
    /// Notes the website hasn't written yet: "today", "guard", "budget".
    let missing: [String]
    let reason: String?

    enum CodingKeys: String, CodingKey { case on, today, plainWords = "guard", budget, missing, reason }
}

/// How smart help writes, and the choices with a sample of each (src/lib/ai/voice.ts).
nonisolated struct SmartVoice: Decodable, Sendable, Hashable {
    struct Choice: Decodable, Sendable, Hashable, Identifiable { let id: String; let label: String; let sample: String }
    let style: String
    let voices: [Choice]
}

/// The website's answer to a question (src/app/api/mobile/ask).
nonisolated struct AskReply: Decodable, Sendable {
    let ok: Bool
    let answer: String?
    let followUps: [String]?
    let message: String?
    /// A what-if the website's forecast ran for this question, to draw (src/lib/ai/ask-whatif.ts).
    let whatIf: AskWhatIf?
}

/// The website's what-if: your cash as things stand and with the change, day by day.
nonisolated struct AskWhatIf: Decodable, Sendable, Hashable {
    struct Point: Decodable, Sendable, Hashable { let cents: Int; let date: String }
    struct Low: Decodable, Sendable, Hashable { let now: Point; let then: Point }
    struct Chart: Decodable, Sendable, Hashable {
        let dates: [String]
        let now: [Int]
        let then: [Int]
        let floorCents: Int
        let mark: String
        let low: Low
    }
    struct Labels: Decodable, Sendable, Hashable { let now: String; let then: String }
    let kind: String
    let title: String
    let verdict: String
    let answer: String
    let chart: Chart
    let labels: Labels
}
