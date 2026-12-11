import Foundation
import UserNotifications

/// What the member wants reminders for. Stored in UserDefaults.
struct ReminderPreferences: Codable, Equatable {
    var enabled = true
    /// Minutes before the event; 0 = at start.
    var leadMinutes = 60
    /// Also remind at 6 PM the day before.
    var dayBefore = false
    var categories: Set<EventCategory> = EventCategory.defaultReminders
    /// Individual events the member tapped "Remind me" on, by uid (covers every occurrence).
    var pinnedEventUIDs: Set<String> = []

    private static let key = "reminderPreferences"

    static func load() -> ReminderPreferences {
        guard let data = UserDefaults.standard.data(forKey: key),
              let prefs = try? JSONDecoder().decode(ReminderPreferences.self, from: data) else { return .init() }
        return prefs
    }

    func save() {
        UserDefaults.standard.set(try? JSONEncoder().encode(self), forKey: Self.key)
    }

    func wants(_ event: CalendarEvent) -> Bool {
        enabled && (pinnedEventUIDs.contains(event.uid) || categories.contains(event.category))
    }
}

/// Plans local notifications for upcoming events. Pure planning is separated from scheduling for testing.
enum ReminderScheduler {
    static let identifierPrefix = "event-"
    static let categoryWithJoin = "EVENT_JOIN"
    static let categoryPlain = "EVENT"
    /// iOS keeps at most 64 pending local notifications per app; leave room for other uses.
    static let maxPending = 56

    struct Planned: Equatable {
        let id: String
        let fireDate: Date
        let title: String
        let body: String
        let event: CalendarEvent
    }

    static func plan(events: [CalendarEvent], prefs: ReminderPreferences, now: Date = .now, horizonDays: Int = 30) -> [Planned] {
        guard prefs.enabled else { return [] }
        let horizon = now.addingTimeInterval(Double(horizonDays) * 86_400)
        var out: [Planned] = []
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = .council

        for e in events where e.start > now && e.start < horizon && prefs.wants(e) {
            let time = e.allDay ? "today" : "at \(e.start.timeString())"
            let place = e.location.isEmpty ? "" : " · \(e.location)"
            let fire = e.allDay
                ? cal.date(bySettingHour: 7, minute: 0, second: 0, of: e.start) ?? e.start
                : e.start.addingTimeInterval(-Double(prefs.leadMinutes) * 60)
            if fire > now {
                let lead = "Starts \(time)"
                out.append(.init(id: "\(identifierPrefix)\(e.id)", fireDate: fire, title: e.title,
                                 body: e.meetingUrl != nil ? "\(lead) — tap to join online\(place)" : "\(lead)\(place)", event: e))
            }
            if prefs.dayBefore, let dayBefore = cal.date(byAdding: .day, value: -1, to: cal.startOfDay(for: e.start)),
               let evening = cal.date(bySettingHour: 18, minute: 0, second: 0, of: dayBefore), evening > now {
                out.append(.init(id: "\(identifierPrefix)\(e.id)-eve", fireDate: evening, title: "Tomorrow: \(e.title)",
                                 body: e.allDay ? "All day\(place)" : "\(e.start.timeString())\(place)", event: e))
            }
        }
        return Array(out.sorted { $0.fireDate < $1.fireDate }.prefix(maxPending))
    }

    /// Replaces all pending event reminders with a fresh plan.
    static func reschedule(events: [CalendarEvent], prefs: ReminderPreferences) async {
        let center = UNUserNotificationCenter.current()
        let pending = await center.pendingNotificationRequests().map(\.identifier).filter { $0.hasPrefix(identifierPrefix) }
        center.removePendingNotificationRequests(withIdentifiers: pending)
        let settings = await center.notificationSettings()
        guard settings.authorizationStatus == .authorized || settings.authorizationStatus == .provisional else { return }

        for p in plan(events: events, prefs: prefs) {
            let content = UNMutableNotificationContent()
            content.title = p.title
            content.body = p.body
            content.sound = .default
            content.threadIdentifier = "events"
            content.categoryIdentifier = p.event.meetingUrl != nil ? categoryWithJoin : categoryPlain
            var info: [String: String] = ["eventId": p.event.id]
            if let url = p.event.meetingUrl { info["meetingUrl"] = url.absoluteString }
            content.userInfo = info
            let comps = Calendar.current.dateComponents([.year, .month, .day, .hour, .minute], from: p.fireDate)
            let req = UNNotificationRequest(identifier: p.id, content: content,
                                            trigger: UNCalendarNotificationTrigger(dateMatching: comps, repeats: false))
            try? await center.add(req)
        }
    }

    static func registerCategories() {
        let join = UNNotificationAction(identifier: "JOIN", title: "Tap to Join", options: [.foreground])
        UNUserNotificationCenter.current().setNotificationCategories([
            UNNotificationCategory(identifier: categoryWithJoin, actions: [join], intentIdentifiers: []),
            UNNotificationCategory(identifier: categoryPlain, actions: [], intentIdentifiers: []),
        ])
    }
}
