import Foundation

// Mirrors the JSON from the Cathedral Knights server (server/src/routes/api.ts).

struct CouncilConfig: Decodable, Sendable {
    struct Council: Decodable, Sendable {
        let name: String
        let number: String
        let parish: String
        let address: String
        let website: URL
        let supremeKnight: String
        let timeZone: String
    }
    struct Links: Decodable, Sendable {
        let dues: URL
        /// Council website page where members manage a recurring dues payment. Missing from older servers.
        let managePayments: URL?
        let donate: URL
        let prayerRequests: URL
        let contact: URL
        let groups: URL
        let insurance: URL
        let volunteer: URL
        let join: URL
        let website: URL
        let calendarSubscribe: URL
        let privacy: URL?
        let joinNew: URL?
        let joinTransfer: URL?
        let support: URL?
        /// The council website's Catholic Resources page, shown in the Resources tab. Missing from older servers.
        let resources: URL?
    }
    let council: Council
    let links: Links
    let walletEnabled: Bool
    let currentDuesYear: Int
}

enum EventCategory: String, Codable, CaseIterable, Identifiable, Sendable {
    case meeting, mass, prayer, mensGroup, social, service, fundraiser, parish, other
    var id: String { rawValue }

    /// A category this build doesn't know yet becomes "Other Events" instead of failing the whole feed.
    init(from decoder: Decoder) throws {
        let raw = try decoder.singleValueContainer().decode(String.self)
        self = EventCategory(rawValue: raw) ?? .other
    }

    var title: String {
        switch self {
        case .meeting: "Council Meetings"
        case .mass: "Masses"
        case .prayer: "Prayer & Rosary"
        case .mensGroup: "Men's Groups"
        case .social: "Breakfasts & Socials"
        case .service: "Service Projects"
        case .fundraiser: "Fundraisers"
        case .parish: "Parish Events"
        case .other: "Other Events"
        }
    }

    var symbol: String {
        switch self {
        case .meeting: "person.3.fill"
        case .mass: "building.columns.fill"
        case .prayer: "hands.sparkles.fill"
        case .mensGroup: "figure.2"
        case .social: "fork.knife"
        case .service: "heart.fill"
        case .fundraiser: "ticket.fill"
        case .parish: "building.2.fill"
        case .other: "calendar"
        }
    }

    /// Categories that remind by default. Weekly men's groups are off so nobody gets 6 pings a week,
    /// and parish events are off so members choose whether they want the whole parish calendar.
    static let defaultReminders: Set<EventCategory> = [.meeting, .mass, .social, .service, .fundraiser]
}

struct CalendarEvent: Decodable, Identifiable, Hashable, Sendable {
    let id: String
    let uid: String
    let title: String
    let start: Date
    let end: Date
    let allDay: Bool
    let location: String
    let description: String
    let url: URL?
    let meetingUrl: URL?
    /// Parish events (from the Cathedral parish's calendar) always use the `.parish` category.
    let category: EventCategory
    let recurring: Bool
    let source: EventSource

    /// "Tap to Join" is offered from 15 minutes before a meeting until it ends.
    func isJoinable(at now: Date = .now) -> Bool {
        guard meetingUrl != nil, source == .council else { return false }
        return now >= start.addingTimeInterval(-15 * 60) && now <= end
    }

    func isHappening(at now: Date = .now) -> Bool { now >= start && now <= end }

    /// A multi-day event (like a drive) that started before today and hasn't ended yet.
    func isOngoing(at now: Date = .now) -> Bool {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = .council
        return start < cal.startOfDay(for: now) && end > now
    }

    /// The last day the event covers. All-day events end at midnight of the following day.
    var lastDay: Date { allDay ? end.addingTimeInterval(-1) : end }

    /// "Ongoing · through Thu, Dec 24" for running events, otherwise the usual date/time label.
    func whenLabel(showDate: Bool, at now: Date = .now) -> String {
        if isOngoing(at: now) {
            var style = Date.FormatStyle(date: .abbreviated, time: .omitted)
            style.timeZone = .council
            return "Ongoing · through \(lastDay.formatted(style.weekday(.abbreviated)))"
        }
        if showDate { return start.eventString(allDay: allDay) }
        return allDay ? "All day" : "\(start.timeString()) – \(end.timeString())"
    }
}

/// Which calendar an event came from.
enum EventSource: String, Codable, Hashable, Sendable {
    case council, parish
}

extension CalendarEvent {
    private enum CodingKeys: String, CodingKey {
        case id, uid, title, start, end, allDay, location, description, url, meetingUrl, category, recurring, source
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        uid = try c.decode(String.self, forKey: .uid)
        title = try c.decode(String.self, forKey: .title)
        start = try c.decode(Date.self, forKey: .start)
        end = try c.decode(Date.self, forKey: .end)
        allDay = try c.decode(Bool.self, forKey: .allDay)
        location = try c.decode(String.self, forKey: .location)
        description = try c.decode(String.self, forKey: .description)
        url = try c.decodeIfPresent(URL.self, forKey: .url)
        meetingUrl = try c.decodeIfPresent(URL.self, forKey: .meetingUrl)
        recurring = try c.decode(Bool.self, forKey: .recurring)
        // Servers before the parish calendar send no source; anything unknown counts as the council's.
        let rawSource = try c.decodeIfPresent(String.self, forKey: .source)
        source = rawSource.flatMap(EventSource.init(rawValue:)) ?? .council
        if source == .parish {
            category = .parish
        } else {
            category = try c.decode(EventCategory.self, forKey: .category)
        }
    }
}

struct EventsResponse: Decodable, Sendable {
    let generatedAt: Date
    let timeZone: String
    let events: [CalendarEvent]
}

struct NewsItem: Decodable, Identifiable, Hashable, Sendable {
    let id: String
    let title: String
    let link: URL
    let published: Date
    let imageUrl: URL?
    let summary: String
}

struct NewsResponse: Decodable, Sendable { let items: [NewsItem] }

struct CouncilMessage: Decodable, Identifiable, Hashable, Sendable {
    let id: Int
    let title: String
    let body: String
    let link: URL?
    let author: String?
    /// When it started showing (a scheduled message's active time).
    let postedAt: Date
    /// When officers set it to stop showing, if they did. Missing from servers before 1.6.
    var expiresAt: Date? = nil
    /// Kept at the top of Messages until it expires. Missing from older servers.
    var pinned: Bool? = nil
    /// Meant for some members only (officers, say), so it shows only while he's signed in. Missing from older servers.
    var limited: Bool? = nil
    /// A picture officers added from the council's library. Missing from older servers.
    var imageUrl: URL? = nil
    /// The calendar event it's about, when officers set a reminder for it. Missing from older servers.
    var event: MessageEvent? = nil

    var isPinned: Bool { pinned == true }

    /// The server only sends messages that are showing; this drops one that expires while the app keeps an older copy.
    func isLive(at date: Date = .now) -> Bool { expiresAt.map { $0 > date } ?? true }
}

struct MessageEvent: Decodable, Hashable, Sendable {
    let title: String
    let start: Date
}

struct MessagesResponse: Decodable, Sendable { let messages: [CouncilMessage] }

enum PassKind: String, Codable, Sendable { case council, assembly }

struct MemberProfile: Codable, Hashable, Sendable {
    let memberNumber: String
    let name: String
    let firstName: String
    let lastName: String
    let degree: Int
    let councilNumber: String
    let assemblyNumber: String?
    let duesPaidThrough: Int
    let validUntil: Date
    let duesCurrent: Bool
    let passes: [PassKind]
    /// Pays dues automatically. Missing from older servers and from profiles cached before this field existed.
    let recurringDues: Bool?
    /// A council officer, marked on the roster: the app shows him the Officers tab. Missing from older servers.
    let officer: Bool?
    /// His offices, like "Grand Knight, Trustee". Missing from older servers and for members who aren't officers.
    let officerTitle: String?
    /// His dues and assessments balance in dollars, when he owes one. Missing from older servers.
    let duesBalance: Double?
    /// His tap of "I just paid my dues", while the payment isn't recorded yet. Missing from older servers.
    let duesClaim: DuesClaim?
    /// Behind on dues and can tap "I just paid my dues" (once for each year he owes). Missing from older servers.
    let canClaimDuesPaid: Bool?
    /// The council's grace period in days: how long the card from "I just paid my dues" lasts. Missing from older servers.
    let graceDays: Int?
    /// His Fourth Degree assembly offices, like "Faithful Navigator", highest first. Only on the Assembly card.
    /// Missing from older servers.
    var assemblyOfficerTitles: [String]? = nil

    var paysRecurringDues: Bool { recurringDues ?? false }
    var isOfficer: Bool { officer ?? false }
    /// Behind on dues: the app holds his card back until he pays or taps "I just paid my dues".
    var cardOnHold: Bool { !duesCurrent }
    var canSayDuesPaid: Bool { canClaimDuesPaid ?? false }
    /// His card is good only for the grace period after "I just paid my dues", while the payment is recorded.
    var paymentBeingRecorded: Bool { duesCurrent && duesClaim != nil }
    var owedBalance: Double? { duesBalance.flatMap { $0 > 0 ? $0 : nil } }
    var isFourthDegree: Bool { degree == 4 && assemblyNumber != nil }
    var degreeTitle: String { ["", "First", "Second", "Third", "Fourth"][safe: degree] ?? "" }

    /// What the card shows above his name, like the Wallet card: MEMBER, or on the Assembly card his assembly offices
    /// (only his highest when they don't all fit on the line).
    func cardLabel(for kind: PassKind) -> String {
        guard kind == .assembly, let titles = assemblyOfficerTitles, let highest = titles.first else { return "MEMBER" }
        let all = titles.joined(separator: " · ")
        return (all.count <= 28 ? all : highest).uppercased()
    }
}

/// "I just paid my dues": when he tapped it and when the card it gave him runs out.
struct DuesClaim: Codable, Hashable, Sendable {
    let claimedAt: Date
    let validUntil: Date
}

struct VerifyResponse: Decodable, Sendable {
    let token: String
    let member: MemberProfile
    /// Why his card is held, when he's behind on dues.
    let duesMessage: String?
}

struct MeResponse: Decodable, Sendable {
    let member: MemberProfile
    let duesMessage: String?
}

struct JoinSubmission: Encodable, Sendable {
    var firstName = ""
    var middleInitial = ""
    var lastName = ""
    var email = ""
    var phone = ""
    var parish = ""
    var transferring = false
    var comments = ""
    var source = "app"

    var isComplete: Bool {
        !firstName.trimmingCharacters(in: .whitespaces).isEmpty
            && !lastName.trimmingCharacters(in: .whitespaces).isEmpty
            && email.contains("@") && email.contains(".")
            && phone.filter(\.isNumber).count >= 7
    }
}

struct JoinResponse: Decodable, Sendable { let id: Int; let message: String }

extension Array {
    subscript(safe index: Int) -> Element? { indices.contains(index) ? self[index] : nil }
}
