#if os(macOS)
import AppKit
import SwiftUI
import UserNotifications

/// The Mac app: the same screens as on iPhone and iPad, in one window with a sidebar, and its own
/// widgets for the desktop and Notification Center.
@main
struct CathedralKnightsMacApp: App {
    @NSApplicationDelegateAdaptor(MacAppDelegate.self) private var delegate
    @State private var model = AppModel()
    @Environment(\.scenePhase) private var scenePhase

    private static let screenshots = ProcessInfo.processInfo.arguments.contains("-screenshots")

    var body: some Scene {
        let model = model
        Window("Cathedral Knights", id: "main") {
            MacRootView()
                .environment(model)
                .frame(minWidth: 760, minHeight: 520)
                .task {
                    MacAppDelegate.model = model
                    // Screenshot mode (UI tests): skip the permission prompt so it doesn't cover the window.
                    if !Self.screenshots { await requestNotifications() }
                    await model.refreshAll()
                }
                // Widget taps and cathedralknights.app links open the section they're about.
                .onOpenURL { model.handleIncoming($0) }
                .onContinueUserActivity(NSUserActivityTypeBrowsingWeb) { activity in
                    if let url = activity.webpageURL { model.handleIncoming(url) }
                }
        }
        // Larger for the App Store screenshots, so the window fills more of the Mac App Store's 2880 by 1800 frame.
        .defaultSize(width: Self.screenshots ? 1440 : 1100, height: Self.screenshots ? 900 : 760)
        .onChange(of: scenePhase) { _, phase in
            if phase == .active { Task { await model.refreshAll() } }
        }
        .commands {
            CommandGroup(after: .toolbar) {
                Button("Refresh") { Task { await model.refreshAll() } }
                    .keyboardShortcut("r", modifiers: .command)
            }
        }
    }

    private func requestNotifications() async {
        let center = UNUserNotificationCenter.current()
        let granted = (try? await center.requestAuthorization(options: [.alert, .sound, .badge])) ?? false
        if granted { NSApplication.shared.registerForRemoteNotifications() }
    }
}

/// A sidebar with every section the member sees (Officers only for officers), and the section on the right.
struct MacRootView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        NavigationSplitView {
            List(selection: Binding<AppTab?>(get: { model.selectedTab }, set: { if let tab = $0 { model.selectedTab = tab } })) {
                ForEach(model.visibleTabs) { tab in
                    Label(tab.title, systemImage: tab.symbol)
                        .badge(tab == .messages ? model.unreadMessages : 0)
                        .tag(tab)
                }
            }
            .navigationSplitViewColumnWidth(min: 180, ideal: 210)
        } detail: {
            TabContent(tab: model.selectedTab)
                // A fresh screen for each section, so one section's navigation doesn't carry into another.
                .id(model.selectedTab)
        }
    }
}

/// Notifications on the Mac: the device token for council messages, banners while the app is open, and taps.
final class MacAppDelegate: NSObject, NSApplicationDelegate, UNUserNotificationCenterDelegate {
    /// Set by the App so notification taps can open the right section.
    @MainActor static var model: AppModel?

    func applicationDidFinishLaunching(_ notification: Notification) {
        UNUserNotificationCenter.current().delegate = self
        ReminderScheduler.registerCategories()
    }

    /// Closing the window quits, as for most single-window Mac apps. The widgets keep updating on their own.
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }

    func application(_ application: NSApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        let hex = deviceToken.map { String(format: "%02x", $0) }.joined()
        Task { @MainActor in
            PushRegistration.shared.deviceToken = hex
            if let model = MacAppDelegate.model { await PushRegistration.shared.sendTokenIfNeeded(api: model.api) }
        }
    }

    func application(_ application: NSApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        print("APNs registration failed: \(error)")
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification) async -> UNNotificationPresentationOptions {
        [.banner, .sound, .list]
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse) async {
        let info = response.notification.request.content.userInfo
        let meeting = (info["meetingUrl"] as? String).flatMap(URL.init(string:))
        let messageID = (info["messageId"] as? Int) ?? (info["messageId"] as? NSNumber)?.intValue
        let action = response.actionIdentifier
        let isEvent = info["eventId"] != nil
        await MainActor.run {
            guard let model = MacAppDelegate.model else { return }
            if let meeting, action == "JOIN" || (isEvent && model.events.first(where: { $0.meetingUrl == meeting })?.isJoinable() == true) {
                Platform.open(meeting)
            } else if let messageID {
                model.focusedMessageID = messageID
                model.selectedTab = .messages
                Task { await model.refreshAll() }
            } else if isEvent {
                model.selectedTab = .calendar
            }
        }
    }
}
#endif
