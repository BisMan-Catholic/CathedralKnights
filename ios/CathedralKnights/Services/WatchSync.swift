#if os(iOS)
import Foundation
import WatchConnectivity

/// Sends the signed-in member's card details (name, member number, degree, council and dues) to the
/// Apple Watch app, or that nobody is signed in, so the Watch shows the card without signing in itself.
/// The sign-in session stays on the iPhone.
final class WatchSync: NSObject, WCSessionDelegate, @unchecked Sendable {
    static let shared = WatchSync()

    private let lock = NSLock()
    /// What the app last published: nil until it has, then the member or `.some(nil)` after signing out.
    private var latest: WidgetMember??

    /// Called once at launch. iPads and iPhones without a paired watch skip the rest.
    func activate() {
        guard WCSession.isSupported() else { return }
        WCSession.default.delegate = self
        WCSession.default.activate()
    }

    func send(member: WidgetMember?) {
        lock.lock()
        latest = .some(member)
        lock.unlock()
        sendLatest()
    }

    /// The application context keeps only the newest value, and the Watch gets it the next time it runs.
    private func sendLatest() {
        guard WCSession.isSupported() else { return }
        let session = WCSession.default
        guard session.activationState == .activated, session.isPaired, session.isWatchAppInstalled else { return }
        lock.lock()
        let known = latest
        lock.unlock()
        // Before this launch has published anything, send what the widgets last got.
        let member = known ?? WidgetStore.load().member
        try? session.updateApplicationContext(WatchContext.context(for: member))
    }

    // MARK: WCSessionDelegate

    func session(_ session: WCSession, activationDidCompleteWith activationState: WCSessionActivationState, error: Error?) {
        sendLatest()
    }

    /// The Watch app was just installed, or another watch was paired.
    func sessionWatchStateDidChange(_ session: WCSession) {
        sendLatest()
    }

    func sessionDidBecomeInactive(_ session: WCSession) {}

    /// After switching to another watch, start again with the new one.
    func sessionDidDeactivate(_ session: WCSession) {
        session.activate()
    }
}
#endif
