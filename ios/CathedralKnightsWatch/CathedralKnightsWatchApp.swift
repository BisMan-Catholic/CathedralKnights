import SwiftUI

/// Cathedral Knights on Apple Watch: upcoming events, officers' messages and the member's card.
@main
struct CathedralKnightsWatchApp: App {
    @StateObject private var model = WatchModel()

    var body: some Scene {
        WindowGroup {
            ContentView()
                .environmentObject(model)
        }
    }
}
