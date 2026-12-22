import Foundation

// What the app shares with its Home Screen and Lock Screen widgets. The app writes a snapshot to the
// App Group container whenever it refreshes or the member signs in or out; the widgets read it, and also
// refresh events and messages themselves from the council server so they stay current between app launches.

/// An event as the widgets need it.
struct WidgetEvent: Codable, Hashable, Identifiable, Sendable {
    let id: String
    let title: String
    let start: Date
    let end: Date
    let allDay: Bool
    let location: String
    let category: EventCategory
    let source: EventSource

    init(id: String, title: String, start: Date, end: Date, allDay: Bool, location: String = "",
         category: EventCategory, source: EventSource = .council) {
        self.id = id
        self.title = title
        self.start = start
        self.end = end
        self.allDay = allDay
        self.location = location
        self.category = category
        self.source = source
    }

    init(_ event: CalendarEvent) {
        self.init(id: event.id, title: event.title, start: event.start, end: event.end, allDay: event.allDay,
                  location: event.location, category: event.category, source: event.source)
    }

    /// A council meeting, for the Lock Screen countdown.
    var isCouncilMeeting: Bool { category == .meeting && source == .council }

    func isHappening(at date: Date) -> Bool { !allDay && start <= date && date < end }
}

/// The newest officers' messages.
struct WidgetMessage: Codable, Hashable, Identifiable, Sendable {
    let id: Int
    let title: String
    let body: String
    let author: String?
    let postedAt: Date
    /// When officers set it to stop showing. Missing from snapshots saved before 1.6.
    let expiresAt: Date?
    /// Kept at the top until it expires. Missing from snapshots saved before 1.6.
    let pinned: Bool?
    /// Meant for some members only, so only the signed-in app gets it from the server. Missing before 1.6.
    let limited: Bool?

    init(id: Int, title: String, body: String, author: String? = nil, postedAt: Date, expiresAt: Date? = nil, pinned: Bool? = nil, limited: Bool? = nil) {
        self.id = id
        self.title = title
        self.body = body
        self.author = author
        self.postedAt = postedAt
        self.expiresAt = expiresAt
        self.pinned = pinned
        self.limited = limited
    }

    init(_ message: CouncilMessage) {
        self.init(id: message.id, title: message.title, body: message.body, author: message.author, postedAt: message.postedAt,
                  expiresAt: message.expiresAt, pinned: message.pinned, limited: message.limited)
    }

    func isLive(at date: Date = .now) -> Bool { expiresAt.map { $0 > date } ?? true }
}

/// What the member card and dues widgets show. Only the signed-in member's own card details; never the sign-in token.
struct WidgetMember: Codable, Hashable, Sendable {
    let name: String
    let memberNumber: String
    let degree: Int
    let councilNumber: String
    let duesPaidThrough: Int
    let duesCurrent: Bool
    let recurringDues: Bool

    init(name: String, memberNumber: String, degree: Int, councilNumber: String,
         duesPaidThrough: Int, duesCurrent: Bool, recurringDues: Bool) {
        self.name = name
        self.memberNumber = memberNumber
        self.degree = degree
        self.councilNumber = councilNumber
        self.duesPaidThrough = duesPaidThrough
        self.duesCurrent = duesCurrent
        self.recurringDues = recurringDues
    }

    init(_ member: MemberProfile) {
        self.init(name: member.name, memberNumber: member.memberNumber, degree: member.degree,
                  councilNumber: member.councilNumber, duesPaidThrough: member.duesPaidThrough,
                  duesCurrent: member.duesCurrent, recurringDues: member.paysRecurringDues)
    }

    var degreeTitle: String { ["", "First", "Second", "Third", "Fourth"][safe: degree] ?? "" }

    /// Recurring payers' dues come out January 1 each year, so the next one is the year after they're paid through.
    var nextRecurringPayment: Int? { recurringDues && duesCurrent ? duesPaidThrough + 1 : nil }
}

struct WidgetSnapshot: Codable, Sendable {
    var councilNumber: String?
    var events: [WidgetEvent] = []
    var messages: [WidgetMessage] = []
    var member: WidgetMember?
    /// When events and messages were last fetched, by the app or a widget.
    var contentUpdated: Date?

    /// How much the widgets keep: about two months of events (enough for the next monthly meeting) and the newest messages.
    static let eventDays = 60
    static let maxEvents = 60
    static let maxMessages = 3

    mutating func setEvents(_ events: [WidgetEvent], at date: Date) {
        let horizon = date.addingTimeInterval(TimeInterval(Self.eventDays) * 86_400)
        self.events = Array(events.filter { $0.end > date && $0.start < horizon }
            .sorted { $0.start < $1.start }
            .prefix(Self.maxEvents))
    }

    /// The messages to show, the pinned one first, then newest first.
    mutating func setMessages(_ messages: [WidgetMessage], at date: Date = .now) {
        self.messages = Array(messages.filter { $0.isLive(at: date) }
            .sorted { ($0.pinned == true ? 1 : 0, $0.postedAt) > ($1.pinned == true ? 1 : 0, $1.postedAt) }
            .prefix(Self.maxMessages))
    }

    /// Messages a widget fetched without a session. Those meant for some members never come that way, so the copies
    /// the signed-in app saved stay until they expire or the app saves the list again, and go once he signs out.
    mutating func setPublicMessages(_ fetched: [WidgetMessage], at date: Date = .now) {
        let ids = Set(fetched.map(\.id))
        let kept = member == nil ? [] : messages.filter { $0.limited == true && !ids.contains($0.id) }
        setMessages(fetched + kept, at: date)
    }

    /// The saved messages still showing at a widget entry's time: one can expire before the next refresh.
    func messages(at date: Date) -> [WidgetMessage] { messages.filter { $0.isLive(at: date) } }

    var council: String { councilNumber ?? member?.councilNumber ?? "6540" }
}

/// Reads and writes the snapshot in the App Group container. Without the App Group (an unsigned build),
/// nothing is shared and the widgets show what they fetch themselves.
enum WidgetStore {
    static var appGroupID: String? {
        #if os(macOS)
        // The Mac screenshot tests run the app signed ad hoc, without the App Group, and macOS then asks
        // whether the app may read another app's data, holding the app on that prompt with no window.
        if ProcessInfo.processInfo.arguments.contains("-screenshots") { return nil }
        #endif
        let id = Bundle.main.object(forInfoDictionaryKey: "CKAppGroupID") as? String
        return id?.isEmpty == false ? id : nil
    }

    static var fileURL: URL? {
        guard let appGroupID,
              let dir = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroupID) else { return nil }
        return dir.appending(path: "widget-snapshot.json")
    }

    static func load() -> WidgetSnapshot {
        guard let url = fileURL, let data = try? Data(contentsOf: url),
              let snapshot = try? APIClient.decoder.decode(WidgetSnapshot.self, from: data) else { return WidgetSnapshot() }
        return snapshot
    }

    static func save(_ snapshot: WidgetSnapshot) {
        guard let url = fileURL, let data = try? APIClient.encoder.encode(snapshot) else { return }
        // Readable once the phone has been unlocked after a restart, so widgets work on the Lock Screen.
        try? data.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }

    /// Loads, changes and saves the snapshot.
    static func update(_ change: (inout WidgetSnapshot) -> Void) {
        var snapshot = load()
        change(&snapshot)
        save(snapshot)
    }
}

/// Which events the widgets show, and when their timelines need a new entry. All days are the council's days (Central).
enum WidgetSchedule {
    static var calendar: Calendar {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = .council
        return cal
    }

    /// Events that haven't ended, soonest first. Multi-day events that started before today (like a drive)
    /// are left out so they don't hold the "next event" spot for weeks.
    static func upcoming(_ events: [WidgetEvent], at date: Date) -> [WidgetEvent] {
        let today = calendar.startOfDay(for: date)
        return events.filter { $0.end > date && $0.start >= today }.sorted { $0.start < $1.start }
    }

    /// Upcoming events from today through the next six days.
    static func week(_ events: [WidgetEvent], at date: Date) -> [WidgetEvent] {
        let cal = calendar
        guard let weekEnd = cal.date(byAdding: .day, value: 7, to: cal.startOfDay(for: date)) else { return [] }
        return upcoming(events, at: date).filter { $0.start < weekEnd }
    }

    static func nextMeeting(_ events: [WidgetEvent], at date: Date) -> WidgetEvent? {
        upcoming(events, at: date).first(where: \.isCouncilMeeting)
    }

    /// Whole days from `date` to the day `event` starts: 0 today, 1 tomorrow.
    static func daysUntil(_ event: WidgetEvent, from date: Date) -> Int {
        let cal = calendar
        let days = cal.dateComponents([.day], from: cal.startOfDay(for: date), to: cal.startOfDay(for: event.start)).day ?? 0
        return max(0, days)
    }

    /// Timeline entry dates: now, every start and end in the next day (so "Now" and the next event roll over
    /// on time), and the next two midnights (so day counts and "Today" stay right).
    static func entryDates(for events: [WidgetEvent], from now: Date) -> [Date] {
        let cal = calendar
        let horizon = now.addingTimeInterval(24 * 3600)
        var dates: Set<Date> = [now]
        for event in events {
            for date in [event.start, event.end] where date > now && date <= horizon { dates.insert(date) }
        }
        var midnight = cal.startOfDay(for: now)
        for _ in 0..<2 {
            guard let next = cal.date(byAdding: .day, value: 1, to: midnight) else { break }
            dates.insert(next)
            midnight = next
        }
        return Array(dates.sorted().prefix(40))
    }

    /// "Today", "Tomorrow", a weekday this week, or "Wed, Dec 16".
    static func dayLabel(for day: Date, relativeTo date: Date) -> String {
        let cal = calendar
        let offset = cal.dateComponents([.day], from: cal.startOfDay(for: date), to: cal.startOfDay(for: day)).day ?? 0
        var style = Date.FormatStyle(date: .omitted, time: .omitted)
        style.timeZone = .council
        switch offset {
        case 0: return "Today"
        case 1: return "Tomorrow"
        case 2..<7: return day.formatted(style.weekday(.wide))
        default: return day.formatted(style.weekday(.abbreviated).month(.abbreviated).day())
        }
    }
}

extension WidgetEvent {
    /// "7:00 PM", or "All day".
    var timeText: String { allDay ? "All day" : start.timeString() }

    /// "Today · 7:00 PM", or "Now · until 8:00 PM" while it's on.
    func whenText(at date: Date) -> String {
        if isHappening(at: date) { return "Now · until \(end.timeString())" }
        return "\(WidgetSchedule.dayLabel(for: start, relativeTo: date)) · \(timeText)"
    }

    /// "WED" and "16", for the date badges.
    var weekdayBadge: String {
        var style = Date.FormatStyle(date: .omitted, time: .omitted)
        style.timeZone = .council
        return start.formatted(style.weekday(.abbreviated)).uppercased()
    }

    var dayBadge: String {
        var style = Date.FormatStyle(date: .omitted, time: .omitted)
        style.timeZone = .council
        return start.formatted(style.day())
    }
}

/// Links from the widgets into the app: cathedralknights://calendar, //messages?id=12, //card, //wallet, //dues.
enum AppLink: Hashable, Sendable {
    case calendar
    case messages(id: Int?)
    case card
    /// Opens the member's card in Apple Wallet, or the Card tab if it isn't in Wallet yet.
    case wallet
    case dues

    static let scheme = "cathedralknights"

    var url: URL {
        var c = URLComponents()
        c.scheme = Self.scheme
        switch self {
        case .calendar: c.host = "calendar"
        case let .messages(id):
            c.host = "messages"
            if let id { c.queryItems = [URLQueryItem(name: "id", value: String(id))] }
        case .card: c.host = "card"
        case .wallet: c.host = "wallet"
        case .dues: c.host = "dues"
        }
        return c.url!
    }

    init?(url: URL) {
        guard url.scheme == Self.scheme, let c = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return nil }
        switch c.host {
        case "calendar": self = .calendar
        case "messages": self = .messages(id: c.queryItems?.first { $0.name == "id" }?.value.flatMap(Int.init))
        case "card": self = .card
        case "wallet": self = .wallet
        case "dues": self = .dues
        default: return nil
        }
    }
}
