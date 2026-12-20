#if os(iOS)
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
            if ProcessInfo.processInfo.arguments.contains("-imessage-screenshots") {
                MessagesScreenshotView()
            } else {
                RootView()
                    .environment(model)
                    .task {
                        AppDelegate.model = model
                        // Screenshot mode (UI tests): skip the permission prompt so it doesn't cover the screen.
                        if !ProcessInfo.processInfo.arguments.contains("-screenshots") { await requestNotifications() }
                        await model.refreshAll()
                    }
                    .onOpenURL { model.handleIncoming($0) }
                    .onContinueUserActivity(NSUserActivityTypeBrowsingWeb) { activity in
                        if let url = activity.webpageURL { model.handleIncoming(url) }
                    }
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
                TabContent(tab: tab)
                    .environment(\.isUnderMore, model.isUnderMore(tab))
                    .tabItem { Label(tab.title, systemImage: tab.symbol) }
                    .badge(tab == .messages ? model.unreadMessages : 0)
                    .tag(tab)
            }
        }
        .sheet(isPresented: $model.showTabEditor) { TabOrderEditor() }
    }
}
#endif
