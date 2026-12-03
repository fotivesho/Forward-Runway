import SwiftData
import SwiftUI

@main
struct RunwayTomorrowApp: App {
    private let container: ModelContainer = {
        do {
            return try ModelContainer(for: Schema(AppSchema.models))
        } catch {
            fatalError("Couldn't open Runway's storage: \(error)")
        }
    }()

    var body: some Scene {
        WindowGroup {
            RootView()
        }
        .modelContainer(container)
    }
}

/// Seeds the sample household on first launch, then shows the forecast.
struct RootView: View {
    @Environment(\.modelContext) private var context
    @State private var seeded = false

    var body: some View {
        ForecastScreen()
            .tint(Theme.brand)
            .task {
                guard !seeded else { return }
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
        SampleSeeder.seedIfEmpty(container.mainContext)
        return container
    }()
}
