import BackgroundTasks
import SwiftUI
import UserNotifications

@main
struct CathedralKnightsApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var delegate
    @State private var model = AppModel()
    @Environment(\.scenePhase) private var scenePhase

    nonisolated static var refreshTaskID: String { (Bundle.main.bundleIdentifier ?? "CathedralKnights") + ".refresh" }

    var body: some Scene {
        let model = model
        WindowGroup {
            RootView()
                .environment(model)
                .task {
                    AppDelegate.model = model
                    // Screenshot mode (UI tests): skip the permission prompt so it doesn't cover the screen.
                    if !ProcessInfo.processInfo.arguments.contains("-screenshots") { await requestNotifications() }
                    await model.refreshAll()
                }
                .onOpenURL(perform: handle)
                .onContinueUserActivity(NSUserActivityTypeBrowsingWeb) { activity in
                    if let url = activity.webpageURL { handle(url) }
                }
        }
        .onChange(of: scenePhase) { _, phase in
            if phase == .background { Self.scheduleBackgroundRefresh() }
            if phase == .active { Task { await model.refreshAll() } }
        }
        .backgroundTask(.appRefresh(Self.refreshTaskID)) {
            Self.scheduleBackgroundRefresh()
            await model.refreshEventsAndReminders()
        }
    }

    private func requestNotifications() async {
        let center = UNUserNotificationCenter.current()
        let granted = (try? await center.requestAuthorization(options: [.alert, .sound, .badge])) ?? false
        if granted { UIApplication.shared.registerForRemoteNotifications() }
    }

    /// Universal links from cathedralknights.app: /card, /dues, /join, /events, /messages,
    /// and the widgets' cathedralknights:// links.
    private func handle(_ url: URL) {
        if let link = AppLink(url: url) {
            switch link {
            case .calendar: model.selectedTab = .calendar
            case let .messages(id):
                if let id { model.focusedMessageID = id }
                model.selectedTab = .messages
            case .card: model.selectedTab = .card
            case .wallet: model.openCardInWallet()
            case .dues: model.selectedTab = .dues
            }
            return
        }
        switch url.pathComponents.dropFirst().first {
        case "card": model.selectedTab = .card
        case "dues": model.selectedTab = .dues
        case "join": model.selectedTab = .join
        case "events", "calendar": model.selectedTab = .calendar
        case "messages": model.selectedTab = .messages
        default: break
        }
    }

    nonisolated private static func scheduleBackgroundRefresh() {
        let req = BGAppRefreshTaskRequest(identifier: Self.refreshTaskID)
        req.earliestBeginDate = Date(timeIntervalSinceNow: 6 * 3600)
        try? BGTaskScheduler.shared.submit(req)
    }
}

struct RootView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        @Bindable var model = model
        TabView(selection: $model.selectedTab) {
            ForEach(model.visibleTabs) { tab in
                content(for: tab)
                    .tabItem { Label(tab.title, systemImage: tab.symbol) }
                    .badge(tab == .messages ? model.unreadMessages : 0)
                    .tag(tab)
            }
        }
        .sheet(isPresented: $model.showTabEditor) { TabOrderEditor() }
    }

    @ViewBuilder
    private func content(for tab: AppTab) -> some View {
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
