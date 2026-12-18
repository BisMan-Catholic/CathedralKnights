import SwiftUI
import UserNotifications

/// Holds the APNs device token until it can be sent (with the member session if signed in).
@MainActor
final class PushRegistration {
    static let shared = PushRegistration()
    var deviceToken: String?
    private var sentFor: String?

    func sendTokenIfNeeded(api: APIClient) async {
        guard let deviceToken else { return }
        let key = "\(deviceToken)|\(api.token ?? "")"
        guard key != sentFor else { return }
        #if DEBUG
        let sandbox = true
        #else
        let sandbox = false
        #endif
        if (try? await api.registerDevice(token: deviceToken, sandbox: sandbox)) != nil { sentFor = key }
    }
}

#if os(iOS)
final class AppDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    /// Set by the App so notification taps can navigate.
    @MainActor static var model: AppModel?

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        UNUserNotificationCenter.current().delegate = self
        ReminderScheduler.registerCategories()
        WatchSync.shared.activate()
        return true
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        let hex = deviceToken.map { String(format: "%02x", $0) }.joined()
        Task { @MainActor in
            PushRegistration.shared.deviceToken = hex
            if let model = AppDelegate.model { await PushRegistration.shared.sendTokenIfNeeded(api: model.api) }
        }
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        print("APNs registration failed: \(error)")
    }

    // Show banners while the app is open.
    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification) async -> UNNotificationPresentationOptions {
        [.banner, .sound, .list]
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse) async {
        let info = response.notification.request.content.userInfo
        let meeting = (info["meetingUrl"] as? String).flatMap(URL.init(string:))
        let messageID = (info["messageId"] as? Int) ?? (info["messageId"] as? NSNumber)?.intValue
        await MainActor.run {
            guard let model = AppDelegate.model else { return }
            if let meeting, response.actionIdentifier == "JOIN" || (info["eventId"] != nil && model.events.first(where: { $0.meetingUrl == meeting })?.isJoinable() == true) {
                Platform.open(meeting)
            } else if let messageID {
                model.focusedMessageID = messageID
                model.selectedTab = .messages
                Task { await model.refreshAll() }
            } else if info["eventId"] != nil {
                model.selectedTab = .calendar
            }
        }
    }
}
#endif
