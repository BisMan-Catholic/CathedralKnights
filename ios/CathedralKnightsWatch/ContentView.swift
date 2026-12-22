import SwiftUI

/// The Watch app's pages, scrolled with the Digital Crown: events, messages, the card and About.
enum WatchPage: String, Hashable {
    case events, messages, card, about

    /// The page to open on, from "-page messages" (the screenshot tests), otherwise events.
    static var launchPage: WatchPage {
        let args = ProcessInfo.processInfo.arguments
        guard let i = args.firstIndex(of: "-page"), i + 1 < args.count else { return .events }
        return WatchPage(rawValue: args[i + 1]) ?? .events
    }
}

struct ContentView: View {
    @EnvironmentObject private var model: WatchModel
    @Environment(\.scenePhase) private var scenePhase
    @State private var page = WatchPage.launchPage

    var body: some View {
        NavigationStack {
            TabView(selection: $page) {
                EventsPage().tag(WatchPage.events)
                MessagesPage().tag(WatchPage.messages)
                CardPage().tag(WatchPage.card)
                AboutPage().tag(WatchPage.about)
            }
            .tabViewStyle(.verticalPage)
            .navigationDestination(for: WidgetEvent.self) { EventDetailView(event: $0) }
            .navigationDestination(for: WidgetMessage.self) { MessageDetailView(message: $0) }
        }
        .task { await model.refresh(force: true) }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active { Task { await model.refresh() } }
        }
        // Complications open the app with the same links as the iPhone widgets.
        .onOpenURL { url in
            guard let link = AppLink(url: url) else { return }
            switch link {
            case .calendar: page = .events
            case .messages: page = .messages
            case .card, .wallet, .dues: page = .card
            }
        }
    }
}

/// A line shown while a page has nothing to list yet.
struct StatusRow: View {
    let text: String
    var systemImage: String

    var body: some View {
        Label(text, systemImage: systemImage)
            .font(.footnote)
            .foregroundStyle(.secondary)
    }
}
