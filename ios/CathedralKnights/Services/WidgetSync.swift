import Foundation
import WidgetKit

/// Shares what the widgets show (events, messages, the member's card and dues) through the App Group,
/// then asks WidgetKit to redraw them.
enum WidgetSync {
    static func publish(config: CouncilConfig?, events: [CalendarEvent]?, messages: [CouncilMessage]?) {
        guard config != nil || events != nil || messages != nil else { return }
        let now = Date()
        WidgetStore.update { snapshot in
            if let config { snapshot.councilNumber = config.council.number }
            if let events { snapshot.setEvents(events.map(WidgetEvent.init), at: now) }
            if let messages { snapshot.setMessages(messages.map(WidgetMessage.init)) }
            if events != nil, messages != nil { snapshot.contentUpdated = now }
        }
        WidgetCenter.shared.reloadAllTimelines()
    }

    /// The signed-in member's card details, or nil after signing out so the widgets and the Apple Watch
    /// app stop showing them.
    static func publish(member: MemberProfile?) {
        let shared = member.map(WidgetMember.init)
        #if os(iOS)
        WatchSync.shared.send(member: shared)
        #endif
        guard WidgetStore.load().member != shared else { return }
        WidgetStore.update { snapshot in
            snapshot.member = shared
            // Signing out takes away messages meant for some members.
            if shared == nil { snapshot.messages.removeAll { $0.limited == true } }
        }
        WidgetCenter.shared.reloadAllTimelines()
    }
}
