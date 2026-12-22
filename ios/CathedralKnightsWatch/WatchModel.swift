import Foundation
import WidgetKit

/// What the Watch app shows. Events and messages come from the council's server (public, no sign-in);
/// the card comes from the iPhone. Both are kept in the Watch's App Group for the complications.
@MainActor
final class WatchModel: ObservableObject {
    @Published private(set) var events: [WidgetEvent]
    @Published private(set) var messages: [WidgetMessage]
    @Published private(set) var member: WidgetMember?
    @Published private(set) var isLoading = false
    @Published private(set) var isOffline = false

    /// The App Store screenshots (UI tests) show a sample card, since no iPhone is paired with the simulator.
    static let isScreenshots = ProcessInfo.processInfo.arguments.contains("-screenshots")

    /// The Watch shows more messages than the widgets keep.
    private static let maxMessages = 10

    private let api = APIClient()
    private var lastRefresh: Date?
    private var phoneLink: PhoneLink?

    init() {
        let snapshot = WidgetStore.load()
        events = snapshot.events
        messages = snapshot.messages(at: .now)
        member = Self.isScreenshots ? .screenshotSample : snapshot.member
        let link = PhoneLink { [weak self] member in self?.setMember(member) }
        phoneLink = link
        link.activate()
    }

    /// Fetches events and messages, at most every five minutes unless `force`. Keeps what it has if offline.
    func refresh(force: Bool = false) async {
        if !force, let lastRefresh, Date().timeIntervalSince(lastRefresh) < 5 * 60 { return }
        guard !isLoading else { return }
        isLoading = true
        defer { isLoading = false }

        let api = self.api
        async let fetchedEvents = try? api.events(days: WidgetSnapshot.eventDays)
        async let fetchedMessages = try? api.messages()
        let (eventsResponse, councilMessages) = await (fetchedEvents, fetchedMessages)
        guard eventsResponse != nil || councilMessages != nil else {
            isOffline = true
            return
        }
        isOffline = false
        let now = Date()
        lastRefresh = now

        let newEvents = eventsResponse.map { $0.events.map(WidgetEvent.init) }
        let newMessages = councilMessages.map { $0.map(WidgetMessage.init) }
        WidgetStore.update { snapshot in
            if let newEvents { snapshot.setEvents(newEvents, at: now) }
            if let newMessages { snapshot.setMessages(newMessages, at: now) }
            if newEvents != nil, newMessages != nil { snapshot.contentUpdated = now }
        }
        if let newEvents {
            var trimmed = WidgetSnapshot()
            trimmed.setEvents(newEvents, at: now)
            events = trimmed.events
        }
        if let newMessages {
            // The watch never signs in, so messages meant for some members stay on the iPhone. The pinned one comes first.
            messages = Array(newMessages.filter { $0.isLive(at: now) }
                .sorted { ($0.pinned == true ? 1 : 0, $0.postedAt) > ($1.pinned == true ? 1 : 0, $1.postedAt) }
                .prefix(Self.maxMessages))
        }
        WidgetCenter.shared.reloadAllTimelines()
    }

    /// The card details the iPhone sent, or nil after the member signed out there.
    private func setMember(_ newMember: WidgetMember?) {
        guard !Self.isScreenshots, newMember != member else { return }
        member = newMember
        WidgetStore.update { $0.member = newMember }
        WidgetCenter.shared.reloadAllTimelines()
    }
}

extension WidgetMember {
    /// The App Review test member, for the App Store screenshots. Not a real member.
    static var screenshotSample: WidgetMember {
        let year = WidgetSchedule.calendar.component(.year, from: .now)
        return WidgetMember(name: "John Review", memberNumber: "9999990", degree: 3, councilNumber: "6540",
                            duesPaidThrough: year, duesCurrent: true, recurringDues: true)
    }
}
