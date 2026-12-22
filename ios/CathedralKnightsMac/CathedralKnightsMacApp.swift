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

    /// For the App Store screenshots the window is larger, so it fills more of the Mac App Store's 2880 by 1800
    /// frame, but never larger than the screen: the CI Mac's screen can be as small as 1024 by 768, and a window
    /// bigger than the screen may not show where the screenshot tests can see it.
    private static var windowSize: CGSize {
        guard screenshots, let screen = NSScreen.main?.visibleFrame.size else { return CGSize(width: 1100, height: 760) }
        return CGSize(width: max(760, min(1440, screen.width - 40)), height: max(520, min(900, screen.height - 40)))
    }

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
        .defaultSize(Self.windowSize)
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

/// A sidebar with every section the member sees (Officers only for officers), in his order, and the section on the
/// right. Dragging a section in the sidebar moves it, like Arrange Tabs on iPhone and iPad, and the order is kept.
struct MacRootView: View {
    @Environment(AppModel.self) private var model

    /// The standard order of the sections he can see.
    private var defaults: [AppTab] { AppTab.defaultOrder.filter { model.visibleTabs.contains($0) } }

    var body: some View {
        NavigationSplitView {
            List(selection: Binding<AppTab?>(get: { model.selectedTab }, set: { if let tab = $0 { model.selectedTab = tab } })) {
                ForEach(model.visibleTabs) { tab in
                    Label(tab.title, systemImage: tab.symbol)
                        .badge(tab == .messages ? model.unreadMessages : 0)
                        .tag(tab)
                        .contextMenu {
                            Button("Reset Sidebar Order") { withAnimation { model.tabOrder = AppTab.defaultOrder } }
                                .disabled(model.visibleTabs == defaults)
                        }
                }
                .onMove { from, to in
                    var order = model.visibleTabs
                    order.move(fromOffsets: from, toOffset: to)
                    // Sections he can't see (Officers, when he isn't one) keep their place at the end.
                    model.tabOrder = AppTab.normalized(order)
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
    /// Not in screenshot mode, where the tests reopen the window from the Window menu if it isn't showing.
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        !ProcessInfo.processInfo.arguments.contains("-screenshots")
    }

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
