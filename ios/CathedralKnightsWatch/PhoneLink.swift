import Foundation
import WatchConnectivity

/// Receives the member's card details from the iPhone app when they sign in or out there. The iPhone
/// never sends its sign-in session, so the Watch can't sign in to the council's server.
final class PhoneLink: NSObject, WCSessionDelegate, @unchecked Sendable {
    private let onMember: @MainActor @Sendable (WidgetMember?) -> Void

    init(onMember: @escaping @MainActor @Sendable (WidgetMember?) -> Void) {
        self.onMember = onMember
        super.init()
    }

    func activate() {
        guard WCSession.isSupported() else { return }
        WCSession.default.delegate = self
        WCSession.default.activate()
    }

    func session(_ session: WCSession, activationDidCompleteWith activationState: WCSessionActivationState, error: Error?) {
        guard activationState == .activated else { return }
        // The newest details the iPhone sent while the Watch app wasn't running.
        handle(session.receivedApplicationContext)
    }

    func session(_ session: WCSession, didReceiveApplicationContext applicationContext: [String: Any]) {
        handle(applicationContext)
    }

    private func handle(_ context: [String: Any]) {
        guard let member = WatchContext.member(in: context) else { return }
        let onMember = self.onMember
        Task { @MainActor in onMember(member) }
    }
}
