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
        case .dues: DuesView()
        case .mcgivney: McGivneyView()
        case .resources: ResourcesView()
        case .join: JoinView()
        case .officers: OfficersView()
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
        default: break
        }
    }
}
