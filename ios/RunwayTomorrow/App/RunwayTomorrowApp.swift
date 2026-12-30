import LocalAuthentication
import SwiftData
import SwiftUI
import UIKit
import UserNotifications
import RunwayKit

@main
struct RunwayTomorrowApp: App {
    private let container: ModelContainer = {
        let schema = Schema(AppSchema.models)
        do {
            return try ModelContainer(for: schema)
        } catch {
            // Storage that can't be opened (e.g. an older shape that won't upgrade) would leave a black screen.
            // There's no sign-in or sync yet, so start fresh: the sample household comes back on its own.
            print("Runway: storage couldn't open, starting fresh: \(error)")
            let base = URL.applicationSupportDirectory.appending(path: "default.store")
            for suffix in ["", "-shm", "-wal"] {
                try? FileManager.default.removeItem(at: URL(fileURLWithPath: base.path + suffix))
            }
            UserDefaults.standard.removeObject(forKey: "sampleLimitLogs")
            do {
                return try ModelContainer(for: schema)
            } catch {
                fatalError("Couldn't open Runway's storage: \(error)")
            }
        }
    }()

    init() {
        Self.styleNavigationTitles()
    }

    /// Screen titles in the website's heavy, tight sans, so every tab opens on-brand.
    private static func styleNavigationTitles() {
        let display = UIColor.dynamic(light: 0x0F1210, dark: 0xF6F1E4)
        let bar = UINavigationBar.appearance()
        bar.largeTitleTextAttributes = [.font: UIFont.systemFont(ofSize: 34, weight: .heavy), .foregroundColor: display, .kern: -1.0]
        bar.titleTextAttributes = [.font: UIFont.systemFont(ofSize: 17, weight: .bold), .foregroundColor: display]
    }

    var body: some Scene {
        WindowGroup {
            AppearanceRoot()
                // A bank that signs in on its own site hands you back to the app here.
                .onOpenURL { BankLink.shared.resume($0) }
        }
        .modelContainer(container)
    }
}

/// Seeds the sample household on first launch, then shows the tabs.
struct RootView: View {
    @Environment(\.modelContext) private var context
    @Environment(\.scenePhase) private var scenePhase
    @State private var seeded = false
    /// The open tab, kept so a screen can send you to another (e.g. "See your bills").
    @AppStorage("rt.tab") private var tab = "today"
    @AppStorage("rt.moneyPart") private var moneyPart = "budget"
    @State private var asking = false
    @AppStorage(FirstRun.doneKey) private var setupDone = false
    @State private var settingUp = false
    /// Face ID lock: on when you turn it on in Settings; the app opens locked and locks again when you leave it.
    @AppStorage(AppLock.key) private var lockOn = false
    @State private var locked = UserDefaults.standard.bool(forKey: AppLock.key) && AppLock.available

    var body: some View {
        TabView(selection: $tab) {
            Tab("Today", systemImage: "sunrise", value: "today") {
                TodayScreen()
            }
            Tab("Money", systemImage: "wallet.bifold", value: "money") {
                BillsScreen()
            }
            Tab("Plan", systemImage: "calendar", value: "plan") {
                ForecastScreen()
            }
            Tab("Accounts", systemImage: "building.columns", value: "accounts") {
                AccountsScreen()
            }
        }
        .tint(Theme.brand)
        .foregroundStyle(Theme.text)
        // Ask: a round glass button floating above the menu, there on every tab.
        .overlay(alignment: .bottomTrailing) {
            Button { asking = true } label: {
                Image(systemName: "sparkles")
                    .font(.title3.weight(.semibold))
                    .foregroundStyle(Theme.brand)
                    .frame(width: 52, height: 52)
            }
            .buttonStyle(.plain)
            .glassEffect(.regular.interactive(), in: .circle)
            .padding(.trailing, 18)
            .padding(.bottom, 74)
            .accessibilityLabel("Ask about your money")
            .accessibilityHint("From \(AskSheet.screen(tab: tab, part: moneyPart))")
        }
        // An older build kept "ask" as the open tab: go back to Today.
        .onAppear { if tab == "ask" { tab = "today" } }
        .fullScreenCover(isPresented: $settingUp) { FirstRun() }
        .sheet(isPresented: $asking) {
            AskSheet(screen: AskSheet.screen(tab: tab, part: moneyPart))
                .presentationDetents([.medium, .large])
                .presentationDragIndicator(.visible)
        }
        .task {
            guard !seeded else { return }
            SampleSeeder.upgradeOldSample(context)
            SampleSeeder.seedIfEmpty(context)
            SampleSeeder.seedLimitLogs(context)
            SampleSeeder.seedPlans(context)
            seeded = true
            // First launch only: anyone already signed in or with their own accounts skips setup.
            if !setupDone {
                let own = ((try? context.fetch(FetchDescriptor<AccountRecord>())) ?? []).contains { !SampleSeeder.isSample($0.id) }
                if own || CloudSync.shared.signedIn { setupDone = true } else { settingUp = true }
            }
            await CloudSync.shared.sync(context)
        }
        // Locked: nothing of yours shows until Face ID (or your passcode) says it's you.
        .overlay {
            if locked {
                LockScreen { locked = false }
                    .transition(.opacity)
            }
        }
        .animation(.easeOut(duration: 0.2), value: locked)
        // Signed in: back in the app, catch up with the website.
        .onChange(of: scenePhase) { _, phase in
            if phase == .background, lockOn, AppLock.available { locked = true }
            if phase == .active { Task { await CloudSync.shared.sync(context) } }
        }
        // A change on the phone goes to your account a moment later.
        .task { await watch(ModelContext.didSave) }
        .task { await watch(.localDataChanged) }
    }

    private func watch(_ name: Notification.Name) async {
        var pending: Task<Void, Never>?
        for await _ in NotificationCenter.default.notifications(named: name) {
            guard CloudSync.shared.signedIn else { continue }
            pending?.cancel()
            pending = Task {
                try? await Task.sleep(for: .seconds(2))
                guard !Task.isCancelled else { return }
                await CloudSync.shared.changed(context)
            }
        }
    }
}

/// The morning number, as the website's morning notification ("Today's limit: $56"), scheduled on the
/// phone for the next few mornings from the same limits Today shows. Refreshed each time Today is worked out.
enum MorningNote {
    static let key = "rt.morningNote"
    private static let prefix = "rt.morning."

    nonisolated struct Line: Sendable { let date: Day; let cents: Cents; let plan: String? }

    /// Asks the iPhone for permission. True when notifications are allowed.
    static func allow() async -> Bool {
        (try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound])) ?? false
    }

    /// Replaces the mornings already scheduled with these (none clears them).
    static func schedule(_ lines: [Line]) async {
        let center = UNUserNotificationCenter.current()
        let old = await center.pendingNotificationRequests().map(\.identifier).filter { $0.hasPrefix(prefix) }
        center.removePendingNotificationRequests(withIdentifiers: old)
        // Only a few mornings ahead: a number from an older forecast would be out of date.
        for line in lines.prefix(3) {
            let content = UNMutableNotificationContent()
            content.title = "Today's limit: \(Format.dollars(max(0, line.cents)))"
            content.body = line.plan.map { "\($0) today" } ?? "Tap to see your day."
            content.sound = .default
            var at = DateComponents()
            at.year = line.date.year
            at.month = line.date.month
            at.day = line.date.dayOfMonth
            at.hour = 8
            let trigger = UNCalendarNotificationTrigger(dateMatching: at, repeats: false)
            try? await center.add(UNNotificationRequest(identifier: prefix + line.date.iso, content: content, trigger: trigger))
        }
    }
}

/// Face ID lock. Uses the iPhone's own check (Face ID, Touch ID, or the passcode as a fallback); nothing is stored by the app.
nonisolated enum AppLock {
    static let key = "rt.lock"

    /// The lock can be offered: the app has its Face ID permission line and the iPhone has a passcode set.
    static var available: Bool {
        guard Bundle.main.object(forInfoDictionaryKey: "NSFaceIDUsageDescription") != nil else { return false }
        return LAContext().canEvaluatePolicy(.deviceOwnerAuthentication, error: nil)
    }

    /// "Face ID", "Touch ID" or "passcode", whichever this iPhone uses.
    static var method: String {
        let context = LAContext()
        _ = context.canEvaluatePolicy(.deviceOwnerAuthentication, error: nil)
        switch context.biometryType {
        case .faceID: return "Face ID"
        case .touchID: return "Touch ID"
        default: return "passcode"
        }
    }

    /// Asks the iPhone to check it's you. True when it is.
    static func check(reason: String) async -> Bool {
        await withCheckedContinuation { done in
            let context = LAContext()
            context.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: reason) { ok, _ in
                done.resume(returning: ok)
            }
        }
    }
}

/// What you see while the app is locked: the name, and one button.
private struct LockScreen: View {
    let unlocked: () -> Void
    @Environment(\.scenePhase) private var scenePhase
    @State private var checking = false

    var body: some View {
        ZStack {
            Theme.background.ignoresSafeArea()
            VStack(spacing: 18) {
                Image(systemName: "lock.fill")
                    .font(.system(size: 30, weight: .bold))
                    .foregroundStyle(Theme.onInk)
                    .frame(width: 72, height: 72)
                    .background(Theme.ink, in: .circle)
                Text("Runway is locked")
                    .scaledFont(28, weight: .heavy)
                    .tracking(-0.8)
                    .foregroundStyle(Theme.display)
                Button { ask() } label: {
                    Label("Unlock", systemImage: AppLock.method == "Face ID" ? "faceid" : AppLock.method == "Touch ID" ? "touchid" : "lock.open.fill")
                        .frame(minWidth: 160)
                }
                .buttonStyle(BrandButtonStyle())
                .disabled(checking)
            }
            .padding(32)
        }
        .onAppear { if scenePhase == .active { ask() } }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active { ask() }
        }
    }

    private func ask() {
        guard !checking else { return }
        checking = true
        Task {
            let ok = await AppLock.check(reason: "Unlock Runway Tomorrow")
            checking = false
            if ok { unlocked() }
        }
    }
}

#Preview {
    RootView()
        .modelContainer(PreviewStore.container)
}

/// An in-memory store with the sample household, for previews.
enum PreviewStore {
    static let container: ModelContainer = {
        let container = try! ModelContainer(for: Schema(AppSchema.models), configurations: ModelConfiguration(isStoredInMemoryOnly: true))
        SampleSeeder.seed(container.mainContext, input: SampleHousehold.input(today: .today()))
        return container
    }()
}

/// Ask about your money, from any tab: questions that fit the screen you're on, answered by the website
/// from your own numbers (the website's AskFab). Nothing in your budget changes.
struct AskSheet: View {
    let screen: String
    @Environment(\.dismiss) private var dismiss
    @State private var turns: [Turn] = []
    @State private var text = ""
    @State private var busy = false
    @FocusState private var typing: Bool
    /// Smart help is off (the website said so): offer only the questions answered from the app's own numbers.
    @AppStorage("askBuiltinOnly") private var builtinOnly = false

    /// The questions the website answers without smart help (ask-chips.ts BUILTIN_QUESTIONS).
    static let builtin: Set<String> = [
        "Why is today's limit this number?", "What's coming up this week?", "Am I on track this month?",
        "What's my biggest cost coming up?", "How much have I set aside for plans?", "Which budget am I furthest over?",
        "How long would my savings last?", "When is my lowest balance?", "What's coming out before payday?", "What are all my subscriptions?", "How much cash do I have?",
    ]

    struct Turn: Identifiable {
        let id = UUID()
        let q: String
        var a: String?
        var error: String?
        var followUps: [String] = []
        var whatIf: AskWhatIf?
    }

    /// The screen's name, as the website names it.
    static func screen(tab: String, part: String) -> String {
        switch tab {
        case "money":
            switch part {
            case "bills": "Bills"
            case "activity": "Activity"
            case "insights": "Insights"
            default: "Budget"
            }
        case "plan": "Plan"
        case "accounts": "Accounts"
        default: "Today"
        }
    }

    private var chips: [String] {
        if let last = turns.last { return last.followUps }
        let all = Self.chips(screen)
        guard builtinOnly else { return all }
        // As the website's builtinChips: the screen's answerable ones, or Today's when it has none.
        let own = all.filter { Self.builtin.contains($0) }
        return own.isEmpty ? Self.chips("Today") : own
    }

    static func chips(_ screen: String) -> [String] {
        switch screen {
        case "Bills": return ["What's coming out before payday?", "What are all my subscriptions?", "Which bills went up lately?"]
        case "Activity": return ["What did I spend most on this week?", "Any charges that look unusual?", "How much do I spend on coffee?"]
        case "Insights": return ["What kind of spender am I?", "Why do my weekends cost more?", "What's one easy thing I could change?"]
        case "Budget": return ["Which budget am I furthest over?", "How does this month compare to usual?", "Where is most of my money going?"]
        case "Plan": return ["What's my biggest cost coming up?", "When is my lowest balance?", "How much have I set aside for plans?"]
        case "Accounts": return ["How is my net worth changing?", "Which card should I pay down first?", "How long would my savings last?", "How much cash do I have?"]
        default: return ["Why is today's limit this number?", "What's coming up this week?", "Am I on track this month?"]
        }
    }

    var body: some View {
        NavigationStack {
            ScrollViewReader { proxy in
                ScrollView {
                    VStack(alignment: .leading, spacing: 14) {
                        if turns.isEmpty {
                            Text("Ask anything, or start with one of these.").font(.subheadline).foregroundStyle(.secondary)
                        }
                        ForEach(turns) { t in
                            VStack(alignment: .leading, spacing: 8) {
                                Text(t.q)
                                    .font(.subheadline)
                                    .foregroundStyle(Theme.onBrand)
                                    .padding(.horizontal, 12).padding(.vertical, 8)
                                    .background(Theme.brandFill, in: .rect(cornerRadius: 16, style: .continuous))
                                    .frame(maxWidth: .infinity, alignment: .trailing)
                                if let a = t.a {
                                    Text(a)
                                        .font(.subheadline)
                                        .padding(.horizontal, 12).padding(.vertical, 8)
                                        .background(Theme.surface, in: .rect(cornerRadius: 16, style: .continuous))
                                        .textSelection(.enabled)
                                    if let w = t.whatIf { AskWhatIfChart(w: w) }
                                } else if let e = t.error {
                                    Text(e).font(.footnote).foregroundStyle(.secondary)
                                } else {
                                    HStack(spacing: 8) { ProgressView(); Text("Thinking").font(.footnote).foregroundStyle(.secondary) }
                                }
                            }
                            .id(t.id)
                        }
                        if !chips.isEmpty, !busy {
                            ChipColumn(chips: chips) { ask($0) }
                        }
                        Text("Just answers and ideas. Nothing in your budget changes unless you change it.")
                            .font(.caption2).foregroundStyle(.tertiary)
                    }
                    .padding(20)
                }
                .onChange(of: turns.count) { _, _ in
                    if let id = turns.last?.id { withAnimation(.smooth) { proxy.scrollTo(id, anchor: .top) } }
                }
            }
            .background(Theme.background.ignoresSafeArea())
            .safeAreaInset(edge: .bottom) {
                HStack(spacing: 10) {
                    TextField("Ask anything about your money", text: $text, axis: .vertical)
                        .lineLimit(1...4)
                        .focused($typing)
                        .submitLabel(.send)
                        .onSubmit { ask(text) }
                        .padding(.horizontal, 14).padding(.vertical, 10)
                        .glassEffect(.regular, in: .capsule)
                    Button { ask(text) } label: {
                        Image(systemName: "arrow.up").font(.body.weight(.bold)).frame(width: 40, height: 40)
                    }
                    .buttonStyle(.glassProminent)
                    .buttonBorderShape(.circle)
                    .tint(Theme.brand)
                    .disabled(busy || text.trimmingCharacters(in: .whitespaces).count < 3)
                    .accessibilityLabel("Ask")
                }
                .padding(.horizontal, 16).padding(.vertical, 10)
            }
            .navigationTitle("Ask")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .principal) {
                    VStack(spacing: 0) {
                        Label("Ask about your money", systemImage: "sparkles").font(.headline).labelStyle(.titleAndIcon)
                        Text("From \(screen)").font(.caption2).foregroundStyle(.secondary)
                    }
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Done") { dismiss() }
                }
            }
        }
    }

    private func ask(_ question: String) {
        let q = question.trimmingCharacters(in: .whitespacesAndNewlines)
        guard q.count >= 3, !busy else { return }
        let before = turns.last.flatMap { t in t.a.map { (q: t.q, a: $0) } }
        text = ""
        busy = true
        turns.append(Turn(q: q))
        Task {
            let r = await CloudSync.shared.ask(q, screen: screen, before: before)
            if let i = turns.indices.last {
                if r.ok, let a = r.answer {
                    turns[i].a = a
                    turns[i].followUps = r.followUps ?? []
                    turns[i].whatIf = r.whatIf
                    // A smart answer comes with follow-ups; a built-in one doesn't.
                    if !(r.followUps ?? []).isEmpty { builtinOnly = false }
                } else {
                    turns[i].error = r.message ?? "Smart help couldn't answer just now."
                    if r.message?.contains("smart help on the website") == true || r.message?.contains("used this month's smart help") == true { builtinOnly = true }
                }
            }
            busy = false
        }
    }
}

/// Suggested questions, one per line, as tappable glass chips.
private struct ChipColumn: View {
    let chips: [String]
    let tap: (String) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            ForEach(chips, id: \.self) { c in
                Button { tap(c) } label: {
                    Text(c).font(.footnote).multilineTextAlignment(.leading)
                        .padding(.horizontal, 12).padding(.vertical, 8)
                }
                .buttonStyle(.glass)
            }
        }
    }
}


/// Auto, Light or Dark from Settings (as on the website); Auto follows the phone.
private struct AppearanceRoot: View {
    @AppStorage("rt.appearance") private var appearance = "auto"
    var body: some View {
        RootView().preferredColorScheme(appearance == "light" ? .light : appearance == "dark" ? .dark : nil)
    }
}
