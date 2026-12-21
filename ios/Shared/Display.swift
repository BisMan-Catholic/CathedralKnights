import CryptoKit
import Foundation

/// The Apple TV display's loop (`/api/display`): slides the server builds from the council website's calendar
/// and news posts, so officers only post things there.
struct DisplayResponse: Codable, Sendable {
    let generatedAt: Date
    let timeZone: String
    let council: DisplayCouncil
    let slideSeconds: Double
    let refreshSeconds: Double
    let slides: [DisplaySlide]
    /// The name an officer gave this Apple TV when pairing it on the Slides tab.
    let tvName: String?

    private enum CodingKeys: String, CodingKey { case generatedAt, timeZone, council, slideSeconds, refreshSeconds, slides, tvName }

    init(generatedAt: Date, timeZone: String, council: DisplayCouncil, slideSeconds: Double, refreshSeconds: Double, slides: [DisplaySlide], tvName: String? = nil) {
        self.generatedAt = generatedAt
        self.timeZone = timeZone
        self.council = council
        self.slideSeconds = slideSeconds
        self.refreshSeconds = refreshSeconds
        self.slides = slides
        self.tvName = tvName
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        generatedAt = try c.decode(Date.self, forKey: .generatedAt)
        timeZone = try c.decode(String.self, forKey: .timeZone)
        council = try c.decode(DisplayCouncil.self, forKey: .council)
        slideSeconds = try c.decodeIfPresent(Double.self, forKey: .slideSeconds) ?? 12
        refreshSeconds = try c.decodeIfPresent(Double.self, forKey: .refreshSeconds) ?? 900
        // A slide type this build doesn't know (added to the server later) is skipped, not a failure.
        slides = try c.decode([LossySlide].self, forKey: .slides).compactMap(\.slide)
        tvName = try c.decodeIfPresent(String.self, forKey: .tvName)
    }
}

extension APIClient {
    /// The Apple TV display's slides, for a paired TV (the client's token is the TV's own).
    func display() async throws -> DisplayResponse { try await get("api/display") }

    /// Asks for a pairing request: the TV shows a code worked out from its secret until an officer types it on the
    /// dashboard's Slides tab, under TVs.
    func startPairing() async throws -> DisplayPairing { try await post("api/display/pair/start", [String: String]()) }

    /// Whether an officer has typed the TV's code yet. Once paired, the answer carries the TV's token, once.
    func pairingStatus(request: String) async throws -> DisplayPairingStatus {
        try await post("api/display/pair/status", ["request": request])
    }
}

/// A pairing request (`/api/display/pair/start`).
struct DisplayPairing: Decodable, Sendable {
    /// Sent back to ask whether the TV has been paired. Kept only in memory.
    let request: String
    /// Base32 seed for the codes (RFC 6238: SHA-1, six digits, 30 seconds).
    let secret: String
    /// When the request runs out, in seconds since 1970 by the server's clock.
    let expiresAt: Double
    /// The server's clock when it answered, so the codes match even if the TV's clock is off.
    let serverTime: Double
}

/// The answer to `/api/display/pair/status`: "waiting", "expired" or "paired" (with the token and the TV's name).
struct DisplayPairingStatus: Decodable, Sendable {
    let status: String
    let token: String?
    let name: String?
}

/// The six-digit code a TV shows to be paired, which changes every 30 seconds, as an authenticator app's does (RFC 6238
/// with SHA-1). The server works out the same code from the same secret.
enum PairingCode {
    static let step: TimeInterval = 30

    static func code(secret: String, at date: Date) -> String? {
        guard let key = base32Decode(secret), !key.isEmpty else { return nil }
        let counter = UInt64(max(0, floor(date.timeIntervalSince1970 / step)))
        let message = withUnsafeBytes(of: counter.bigEndian) { Data($0) }
        let mac = Array(HMAC<Insecure.SHA1>.authenticationCode(for: message, using: SymmetricKey(data: key)))
        let offset = Int(mac[mac.count - 1] & 0x0f)
        let number = (UInt32(mac[offset] & 0x7f) << 24) | (UInt32(mac[offset + 1]) << 16) | (UInt32(mac[offset + 2]) << 8) | UInt32(mac[offset + 3])
        return String(format: "%06u", number % 1_000_000)
    }

    /// Seconds until the code changes.
    static func secondsLeft(at date: Date) -> Int {
        let t = date.timeIntervalSince1970
        return max(1, Int(ceil(step - t.truncatingRemainder(dividingBy: step))))
    }

    /// "123 456", easier to read across a room.
    static func spaced(_ code: String) -> String { "\(code.prefix(3)) \(code.suffix(3))" }

    static func base32Decode(_ string: String) -> Data? {
        let alphabet = Array("ABCDEFGHIJKLMNOPQRSTUVWXYZ234567")
        var bits = 0
        var value: UInt32 = 0
        var out = Data()
        for ch in string.uppercased() where ch != "=" && !ch.isWhitespace {
            guard let index = alphabet.firstIndex(of: ch) else { return nil }
            value = (value << 5) | UInt32(index)
            bits += 5
            if bits >= 8 {
                out.append(UInt8((value >> UInt32(bits - 8)) & 0xff))
                bits -= 8
            }
        }
        return out
    }
}

struct DisplayCouncil: Codable, Hashable, Sendable {
    let name: String
    let number: String
    let website: String
}

enum DisplaySlide: Codable, Hashable, Identifiable, Sendable {
    case meeting(Meeting)
    case award(Award)
    case weeklyGroups(WeeklyGroups)
    case monthlyGroups(MonthlyGroups)
    case event(Event)
    case join(Join)
    case custom(Custom)

    struct Meeting: Codable, Hashable, Sendable {
        let id: String
        let heading: String
        let date: String
        let time: String
        let location: String
        /// The logo uploaded on the Slides tab, or the meeting's picture on the website.
        let imageUrl: URL?
        /// The slide's layout from the Slides tab, filled in with its content.
        let layout: SlideLayout?
    }

    struct Award: Codable, Hashable, Sendable {
        let id: String
        let kind: String
        let heading: String
        /// "January 2027" for a month's award; empty for a year's, whose year is in the heading.
        let period: String
        let name: String?
        /// "Knight Robert Schmidt", or the name as posted for families and clergy.
        let displayName: String?
        let imageUrl: URL?
        /// The news post's own words ("Brother Knight … has been chosen as the January 2027 Knight of the Month!").
        let text: String?
        let note: String?
        /// The slide's layout from the Slides tab, filled in with its content.
        let layout: SlideLayout?
    }

    struct WeeklyGroups: Codable, Hashable, Sendable {
        let id: String
        let heading: String
        let subheading: String
        let days: [Day]
        /// The slide's layout from the Slides tab, filled in with its content.
        let layout: SlideLayout?

        struct Day: Codable, Hashable, Sendable {
            let weekday: String
            let items: [Item]
        }

        struct Item: Codable, Hashable, Sendable {
            let title: String
            let time: String
            let location: String
            /// The group's logo from its event page.
            let imageUrl: URL?
        }
    }

    struct MonthlyGroups: Codable, Hashable, Sendable {
        let id: String
        let heading: String
        let subheading: String
        let items: [Item]
        /// The slide's layout from the Slides tab, filled in with its content.
        let layout: SlideLayout?

        struct Item: Codable, Hashable, Sendable {
            let title: String
            /// "4th Sunday of the month".
            let when: String
            let time: String
            /// "Sunday, January 24, 2027".
            let next: String
            let location: String
            /// The gathering's logo from its event page.
            let imageUrl: URL?
        }
    }

    struct Event: Codable, Hashable, Sendable {
        let id: String
        let title: String
        let date: String
        let time: String
        let location: String
        let summary: String
        let imageUrl: URL?
        /// The slide's layout from the Slides tab, filled in with its content.
        let layout: SlideLayout?
    }

    struct Join: Codable, Hashable, Sendable {
        let id: String
        let heading: String
        let body: String
        let url: URL
        /// A QR code uploaded on the Slides tab. Without one, the TV makes a QR code for `url`.
        let qrImageUrl: URL?
        /// The Knights' meeting logo, the same one as on the meeting slide.
        let logoUrl: URL?
        /// The slide's layout from the Slides tab, filled in with its content.
        let layout: SlideLayout?
    }

    /// A slide officers made on the Slides tab: just its layout.
    struct Custom: Codable, Hashable, Sendable {
        let id: String
        let title: String
        let layout: SlideLayout?
    }

    var id: String {
        switch self {
        case let .meeting(s): s.id
        case let .award(s): s.id
        case let .weeklyGroups(s): s.id
        case let .monthlyGroups(s): s.id
        case let .event(s): s.id
        case let .join(s): s.id
        case let .custom(s): s.id
        }
    }

    /// The slide's layout from the Slides tab, when the server sent one.
    var layout: SlideLayout? {
        switch self {
        case let .meeting(s): s.layout
        case let .award(s): s.layout
        case let .weeklyGroups(s): s.layout
        case let .monthlyGroups(s): s.layout
        case let .event(s): s.layout
        case let .join(s): s.layout
        case let .custom(s): s.layout
        }
    }

    /// Pictures the slide shows, so the display can load them before the slide comes up.
    var imageURLs: [URL] {
        (layout?.imageURLs ?? []) + contentImageURLs
    }

    private var contentImageURLs: [URL] {
        switch self {
        case let .meeting(s): [s.imageUrl].compactMap { $0 }
        case let .award(s): [s.imageUrl].compactMap { $0 }
        case let .weeklyGroups(s): s.days.flatMap { $0.items.compactMap(\.imageUrl) }
        case let .monthlyGroups(s): s.items.compactMap(\.imageUrl)
        case let .event(s): [s.imageUrl].compactMap { $0 }
        case let .join(s): [s.qrImageUrl, s.logoUrl].compactMap { $0 }
        case .custom: []
        }
    }

    private enum TypeKey: String, CodingKey { case type }

    init(from decoder: Decoder) throws {
        let type = try decoder.container(keyedBy: TypeKey.self).decode(String.self, forKey: .type)
        switch type {
        case "meeting": self = .meeting(try Meeting(from: decoder))
        case "award": self = .award(try Award(from: decoder))
        case "weeklyGroups": self = .weeklyGroups(try WeeklyGroups(from: decoder))
        case "monthlyGroups": self = .monthlyGroups(try MonthlyGroups(from: decoder))
        case "event": self = .event(try Event(from: decoder))
        case "join": self = .join(try Join(from: decoder))
        case "custom": self = .custom(try Custom(from: decoder))
        default: throw DecodingError.dataCorrupted(.init(codingPath: decoder.codingPath, debugDescription: "Unknown slide type \(type)"))
        }
    }

    /// Written the way the server sends it, so the display can keep its last slides on disk.
    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: TypeKey.self)
        switch self {
        case let .meeting(s): try c.encode("meeting", forKey: .type); try s.encode(to: encoder)
        case let .award(s): try c.encode("award", forKey: .type); try s.encode(to: encoder)
        case let .weeklyGroups(s): try c.encode("weeklyGroups", forKey: .type); try s.encode(to: encoder)
        case let .monthlyGroups(s): try c.encode("monthlyGroups", forKey: .type); try s.encode(to: encoder)
        case let .event(s): try c.encode("event", forKey: .type); try s.encode(to: encoder)
        case let .join(s): try c.encode("join", forKey: .type); try s.encode(to: encoder)
        case let .custom(s): try c.encode("custom", forKey: .type); try s.encode(to: encoder)
        }
    }
}

/// Where a slide's parts go and what they show, from the Slides tab's editor: each part is placed by percentages of
/// the screen's width and height, and its text gets smaller until it fits.
struct SlideLayout: Codable, Hashable, Sendable {
    let background: Background
    let parts: [Part]

    struct Background: Codable, Hashable, Sendable {
        /// "navy", "gradient" or "picture".
        let style: String
        let imageUrl: String?
    }

    struct Part: Codable, Hashable, Sendable, Identifiable {
        let id: String
        /// "text", "image", "qr", "groups" or "widget"; a part of a type this build doesn't know is skipped.
        let type: String
        let x: Double
        let y: Double
        let w: Double
        let h: Double
        let align: String?
        let valign: String?
        let lines: [Line]?
        let imageUrl: String?
        /// Show the council's shield when there's no picture.
        let shield: Bool?
        /// The link a QR code opens, when the TV makes the QR code.
        let url: String?
        /// A widget's look: "cards" (boxes side by side) or "list".
        let look: String?
        /// A widget's entries, filled in from the website by the server.
        let items: [WidgetItem]?
        /// What a widget says when nothing matches.
        let empty: String?

        var image: URL? { imageUrl.flatMap(URL.init(string:)) }
    }

    /// One entry of a widget: a group, event or news post.
    struct WidgetItem: Codable, Hashable, Sendable {
        let title: String
        let detail: String
        let place: String
        let imageUrl: String?

        var image: URL? { imageUrl.flatMap(URL.init(string:)) }
    }

    struct Line: Codable, Hashable, Sendable {
        let text: String
        /// Percent of the screen's width.
        let size: Double
        /// "white", "gold" or "navy".
        let color: String
        let italic: Bool?
    }

    var imageURLs: [URL] {
        parts.compactMap(\.image) + parts.flatMap { ($0.items ?? []).compactMap(\.image) }
            + [background.imageUrl.flatMap(URL.init(string:))].compactMap { $0 }
    }
}

private struct LossySlide: Decodable {
    let slide: DisplaySlide?
    init(from decoder: Decoder) throws { slide = try? DisplaySlide(from: decoder) }
}

/// One screen of the loop. The week's groups share one page; monthly gatherings with more boxes than fit become several pages.
struct DisplayPage: Hashable, Identifiable, Sendable {
    let id: String
    let slide: DisplaySlide

    /// The most boxes side by side on a page.
    static let boxesPerPage = 3

    /// Splits the slides into pages, keeping pages even: 4 days are 2 and 2, 7 are 3, 2 and 2.
    static func pages(from slides: [DisplaySlide]) -> [DisplayPage] {
        slides.flatMap { slide -> [DisplayPage] in
            switch slide {
            case let .monthlyGroups(m):
                return chunks(m.items).enumerated().map { i, items in
                    DisplayPage(id: "\(m.id)-\(i)", slide: .monthlyGroups(.init(id: m.id, heading: m.heading, subheading: m.subheading, items: items, layout: m.layout)))
                }
            default:
                return [DisplayPage(id: slide.id, slide: slide)]
            }
        }
    }

    static func chunks<T>(_ items: [T]) -> [[T]] {
        guard items.count > boxesPerPage else { return items.isEmpty ? [] : [items] }
        let pageCount = (items.count + boxesPerPage - 1) / boxesPerPage
        let base = items.count / pageCount
        let extra = items.count % pageCount
        var out: [[T]] = []
        var start = 0
        for page in 0..<pageCount {
            let size = base + (page < extra ? 1 : 0)
            out.append(Array(items[start..<(start + size)]))
            start += size
        }
        return out
    }
}
