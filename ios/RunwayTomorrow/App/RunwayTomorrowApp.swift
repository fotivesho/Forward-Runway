import SwiftData
import SwiftUI
import UIKit
import RunwayKit

@main
struct RunwayTomorrowApp: App {
    private let container: ModelContainer = {
        do {
            return try ModelContainer(for: Schema(AppSchema.models))
        } catch {
            fatalError("Couldn't open Runway's storage: \(error)")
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
    @State private var seeded = false

    var body: some View {
        TabView {
            Tab("Today", systemImage: "sunrise") {
                TodayScreen()
            }
            Tab("Money", systemImage: "wallet.bifold") {
                BillsScreen()
            }
            Tab("Plan", systemImage: "calendar") {
                ForecastScreen()
            }
            Tab("Accounts", systemImage: "building.columns") {
                AccountsScreen()
            }
        }
        .tint(Theme.brand)
        .task {
            guard !seeded else { return }
            SampleSeeder.upgradeOldSample(context)
            SampleSeeder.seedIfEmpty(context)
            seeded = true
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
