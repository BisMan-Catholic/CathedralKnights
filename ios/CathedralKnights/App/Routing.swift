import SwiftUI

/// The screen for each tab, shared by the iPhone and iPad tab bar and the Mac sidebar.
struct TabContent: View {
    let tab: AppTab

    var body: some View {
        switch tab {
        case .home: HomeView()
        case .calendar: CalendarView()
        case .messages: MessagesView()
        case .card: CardView()
        case .news: NewsView()
        case .dues: DuesView()
        case .mcgivney: McGivneyView()
        case .resources: ResourcesView()
        case .join: JoinView()
        case .officers: OfficersView()
        case .about: AboutView()
        case .arrange:
            #if os(iOS)
            TabOrderEditor(embedded: true)
            #else
            EmptyView()
            #endif
        }
    }
}

extension AppModel {
    /// Universal links from cathedralknights.app: /card, /dues, /join, /events, /messages,
    /// and the widgets' cathedralknights:// links.
    func handleIncoming(_ url: URL) {
        if let link = AppLink(url: url) {
            switch link {
            case .calendar: selectedTab = .calendar
            case let .messages(id):
                if let id { focusedMessageID = id }
                selectedTab = .messages
            case .card: selectedTab = .card
            case .wallet: openCardInWallet()
            case .dues: selectedTab = .dues
            }
            return
        }
        switch url.pathComponents.dropFirst().first {
        case "card": selectedTab = .card
        case "dues": selectedTab = .dues
        case "join": selectedTab = .join
        case "events", "calendar": selectedTab = .calendar
        case "messages": selectedTab = .messages
        case "news": selectedTab = .news
        default: break
        }
    }
}

/// A tab screen's navigation stack. When iPhone lists the tab under More, the More list already gives it a navigation
/// bar, and a stack of its own would show a second bar under it, so the screen goes in More's bar instead. Only for
/// screens that don't push other screens (Home and Calendar keep their own stacks).
struct TabStack<Content: View>: View {
    @Environment(\.isUnderMore) private var isUnderMore
    @ViewBuilder var content: Content

    var body: some View {
        if isUnderMore {
            content
        } else {
            NavigationStack { content }
        }
    }
}

extension EnvironmentValues {
    @Entry var isUnderMore = false
}
