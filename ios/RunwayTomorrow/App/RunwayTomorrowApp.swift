import SwiftData
import SwiftUI
import UIKit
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

    /// Screen titles in the website's serif and deep green, so every tab opens on-brand.
    private static func styleNavigationTitles() {
        let display = UIColor.dynamic(light: 0x1F4531, dark: 0xF1E9CF)
        func serif(_ size: CGFloat, _ weight: UIFont.Weight) -> UIFont {
            let base = UIFont.systemFont(ofSize: size, weight: weight)
            return base.fontDescriptor.withDesign(.serif).map { UIFont(descriptor: $0, size: size) } ?? base
        }
        let bar = UINavigationBar.appearance()
        bar.largeTitleTextAttributes = [.font: serif(34, .bold), .foregroundColor: display, .kern: -0.4]
        bar.titleTextAttributes = [.font: serif(17, .semibold), .foregroundColor: display]
    }

    var body: some Scene {
        WindowGroup {
            RootView()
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
        .task {
            guard !seeded else { return }
            SampleSeeder.upgradeOldSample(context)
            SampleSeeder.seedIfEmpty(context)
            SampleSeeder.seedLimitLogs(context)
            SampleSeeder.seedPlans(context)
            seeded = true
            await CloudSync.shared.sync(context)
        }
        // Signed in: back in the app, catch up with the website.
        .onChange(of: scenePhase) { _, phase in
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
