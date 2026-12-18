import Foundation

/// What the iPhone app sends the Apple Watch app through WatchConnectivity's application context: the
/// signed-in member's card details (the same ones the widgets get), or that nobody is signed in. Never
/// the sign-in session, so the Watch can show the card but can't sign in to the council's server.
enum WatchContext {
    static let memberKey = "member"
    static let signedOutKey = "signedOut"

    static func context(for member: WidgetMember?) -> [String: Any] {
        if let member, let data = try? APIClient.encoder.encode(member) { return [memberKey: data] }
        return [signedOutKey: true]
    }

    /// The member a received context holds: `.some(nil)` after signing out, `nil` when it says neither.
    static func member(in context: [String: Any]) -> WidgetMember?? {
        if let data = context[memberKey] as? Data,
           let member = try? APIClient.decoder.decode(WidgetMember.self, from: data) {
            return .some(member)
        }
        if context[signedOutKey] as? Bool == true { return .some(nil) }
        return nil
    }
}
