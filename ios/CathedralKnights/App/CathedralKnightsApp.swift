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

    /// Universal links from app.cathedralknights.church: /card, /dues, /join, /events, /messages.
    private func handle(_ url: URL) {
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
            HomeView()
                .tabItem { Label("Home", systemImage: "house.fill") }
                .tag(AppTab.home)
            CalendarView()
                .tabItem { Label("Calendar", systemImage: "calendar") }
                .tag(AppTab.calendar)
            MessagesView()
                .tabItem { Label("Messages", systemImage: "bubble.left.and.bubble.right.fill") }
                .badge(model.unreadMessages)
                .tag(AppTab.messages)
            CardView()
                .tabItem { Label("Card", systemImage: "person.text.rectangle.fill") }
                .tag(AppTab.card)
            DuesView()
                .tabItem { Label("Dues", systemImage: "creditcard.fill") }
                .tag(AppTab.dues)
            McGivneyView()
                .tabItem { Label("McGivney", systemImage: "cross.fill") }
                .tag(AppTab.mcgivney)
            JoinView()
                .tabItem { Label("Join", systemImage: "hand.wave.fill") }
                .tag(AppTab.join)
        }
    }
}
