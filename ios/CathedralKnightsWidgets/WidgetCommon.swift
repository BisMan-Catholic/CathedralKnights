import SwiftUI
import WidgetKit

// What every widget shares, on iPhone, iPad, Mac and Apple Watch: the kinds, the provider that reads and
// refreshes the shared snapshot, sample content, and the backgrounds and event rows.

/// Widget kinds. They never change after a release, or members' widgets disappear.
enum WidgetKind {
    static let nextEvent = "NextEvent"
    static let nextMeeting = "NextMeeting"
    static let latestMessage = "LatestMessage"
    static let memberCard = "MemberCard"
    static let overview = "CouncilOverview"
}

struct CouncilEntry: TimelineEntry {
    let date: Date
    let snapshot: WidgetSnapshot
}

/// One provider for every widget: the shared snapshot, with events and messages refreshed from the server
/// when they're more than 15 minutes old, and entries at each event's start and end and at midnight.
struct CouncilProvider: TimelineProvider {
    func placeholder(in context: Context) -> CouncilEntry {
        CouncilEntry(date: .now, snapshot: .preview)
    }

    func getSnapshot(in context: Context, completion: @escaping (CouncilEntry) -> Void) {
        let stored = WidgetStore.load()
        // The widget gallery shows sample content until the app has shared something.
        let snapshot = context.isPreview && stored.events.isEmpty && stored.messages.isEmpty && stored.member == nil ? WidgetSnapshot.preview : stored
        completion(CouncilEntry(date: .now, snapshot: snapshot))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<CouncilEntry>) -> Void) {
        Task {
            let snapshot = await WidgetRefresher.refreshIfNeeded()
            let now = Date()
            let entries = WidgetSchedule.entryDates(for: snapshot.events, from: now).map { CouncilEntry(date: $0, snapshot: snapshot) }
            completion(Timeline(entries: entries, policy: .after(now.addingTimeInterval(3600))))
        }
    }
}

enum WidgetRefresher {
    /// Fetches events and messages (public, no sign-in) when the shared copy is stale. Keeps the old copy if offline.
    static func refreshIfNeeded() async -> WidgetSnapshot {
        var snapshot = WidgetStore.load()
        if let updated = snapshot.contentUpdated, Date().timeIntervalSince(updated) < 15 * 60 { return snapshot }
        let client = APIClient()
        async let e = try? client.events(days: WidgetSnapshot.eventDays)
        async let m = try? client.messages()
        let (events, messages) = await (e, m)
        guard events != nil || messages != nil else { return snapshot }
        let now = Date()
        // Re-read just before writing, in case the app saved meanwhile (a sign-in, say).
        WidgetStore.update { latest in
            if let events { latest.setEvents(events.events.map(WidgetEvent.init), at: now) }
            if let messages { latest.setPublicMessages(messages.map(WidgetMessage.init), at: now) }
            latest.contentUpdated = now
            snapshot = latest
        }
        return snapshot
    }
}

extension WidgetSnapshot {
    /// Sample content for the widget gallery and placeholders. No real member details.
    static var preview: WidgetSnapshot {
        let cal = WidgetSchedule.calendar
        let today = cal.startOfDay(for: .now)
        func at(_ days: Int, _ hour: Int, _ minute: Int = 0) -> Date {
            cal.date(byAdding: DateComponents(day: days, hour: hour, minute: minute), to: today) ?? today
        }
        var s = WidgetSnapshot(councilNumber: "6540")
        s.events = [
            WidgetEvent(id: "p1", title: "Rosary for Life", start: at(1, 18, 30), end: at(1, 19, 15), allDay: false, category: .prayer),
            WidgetEvent(id: "p2", title: "Council Meeting", start: at(2, 19), end: at(2, 20, 30), allDay: false, category: .meeting),
            WidgetEvent(id: "p3", title: "Pancake Breakfast", start: at(4, 8), end: at(4, 11), allDay: false, category: .social),
            WidgetEvent(id: "p4", title: "Sunday Mass", start: at(5, 10), end: at(5, 11), allDay: false, category: .mass, source: .parish),
        ]
        s.messages = [
            WidgetMessage(id: 1, title: "Volunteers needed",
                          body: "We need a few more brothers to help set up for Saturday's breakfast. Reply to the Grand Knight if you can come.",
                          author: "Grand Knight", postedAt: at(0, 9)),
        ]
        s.member = WidgetMember(name: "John Doe", memberNumber: "1234567", degree: 3, councilNumber: "6540",
                                duesPaidThrough: cal.component(.year, from: .now), duesCurrent: true, recurringDues: true)
        return s
    }
}

// MARK: Shared pieces

extension WidgetFamily {
    /// The tall extra-large size (4 × 6), new in iOS 27 and macOS 27. Older systems don't offer it.
    static var portraitSizes: [WidgetFamily] {
        #if os(iOS)
        if #available(iOS 27.0, *) { return [.systemExtraLargePortrait] }
        #elseif os(macOS)
        if #available(macOS 27.0, *) { return [.systemExtraLargePortrait] }
        #endif
        return []
    }

    var isExtraLargePortrait: Bool {
        #if os(iOS)
        if #available(iOS 27.0, *) { return self == .systemExtraLargePortrait }
        #elseif os(macOS)
        if #available(macOS 27.0, *) { return self == .systemExtraLargePortrait }
        #endif
        return false
    }

    /// The wide extra-large size (8 × 4) on the Mac desktop. The iPhone and Apple Watch don't have it.
    static var macWideSizes: [WidgetFamily] {
        #if os(macOS)
        return [.systemExtraLarge]
        #else
        return []
        #endif
    }

    /// The tall extra-large size on the Mac only, for widgets that offer it there but not on iPhone.
    static var macPortraitSizes: [WidgetFamily] {
        #if os(macOS)
        return portraitSizes
        #else
        return []
        #endif
    }

    var isMacWide: Bool {
        #if os(macOS)
        return self == .systemExtraLarge
        #else
        return false
        #endif
    }
}

extension View {
    /// Navy background on the Home Screen; the system's own on the Lock Screen and the Apple Watch.
    func councilBackground(_ family: WidgetFamily, _ color: Color = Theme.navy) -> some View {
        containerBackground(for: .widget) {
            switch family {
            #if os(iOS) || os(watchOS)
            case .accessoryCircular: AccessoryWidgetBackground()
            case .accessoryRectangular, .accessoryInline: Color.clear
            #endif
            default: color
            }
        }
    }
}

/// "WED / 16" badge in front of an event row.
struct DateBadge: View {
    let event: WidgetEvent
    var onNavy = true

    var body: some View {
        VStack(spacing: 0) {
            Text(event.weekdayBadge)
                .font(.caption2.weight(.bold))
                .foregroundStyle(onNavy ? Theme.gold : Theme.red)
            Text(event.dayBadge)
                .font(.title3.weight(.bold))
                .foregroundStyle(onNavy ? Color.white : Color.primary)
        }
        .frame(width: 38)
        .accessibilityHidden(true)
    }
}

struct WidgetEventRow: View {
    let event: WidgetEvent
    let date: Date
    var onNavy = true

    var body: some View {
        HStack(spacing: 10) {
            DateBadge(event: event, onNavy: onNavy)
            VStack(alignment: .leading, spacing: 1) {
                Text(event.title)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(onNavy ? Color.white : Color.primary)
                    .lineLimit(1)
                Text(event.isHappening(at: date) ? "Now · until \(event.end.timeString())" : event.timeText)
                    .font(.caption)
                    .foregroundStyle(onNavy ? Color.white.opacity(0.75) : Color.secondary)
                    .lineLimit(1)
            }
            Spacer(minLength: 0)
        }
        .accessibilityElement(children: .combine)
        .accessibilityLabel("\(event.title), \(event.whenText(at: date))")
    }
}
