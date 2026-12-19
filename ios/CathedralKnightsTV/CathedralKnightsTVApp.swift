import SwiftUI

/// Cathedral Knights on Apple TV: a digital display for the parish hall that loops the council's slides (the next
/// council meeting, Knight and Family of the Month and of the Year, the men's groups and upcoming events), built
/// by the council's server from what officers post on the website.
@main
struct CathedralKnightsTVApp: App {
    var body: some Scene {
        WindowGroup {
            DisplayView()
        }
    }
}
