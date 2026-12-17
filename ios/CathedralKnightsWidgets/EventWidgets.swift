import SwiftUI
import WidgetKit

/// Next event: small shows the next one, medium the next three, large the week. On the Lock Screen,
/// the next event as a block or one line.
struct NextEventWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: WidgetKind.nextEvent, provider: CouncilProvider()) { entry in
            NextEventView(entry: entry)
        }
        .configurationDisplayName("Next Event")
        .description("Council and parish events coming up: the next one, the next three, or the whole week.")
        .supportedFamilies(Self.families)
    }

    /// Home Screen sizes everywhere, plus the Lock Screen on iPhone and iPad (the Mac has none).
    private static var families: [WidgetFamily] {
        var families: [WidgetFamily] = [.systemSmall, .systemMedium, .systemLarge]
        #if os(iOS)
        families += [.accessoryRectangular, .accessoryInline]
        #endif
        return families + WidgetFamily.portraitSizes
    }
}

struct NextEventView: View {
    @Environment(\.widgetFamily) private var family
    let entry: CouncilEntry

    private var upcoming: [WidgetEvent] { WidgetSchedule.upcoming(entry.snapshot.events, at: entry.date) }

    var body: some View {
        content
            .widgetURL(AppLink.calendar.url)
            .councilBackground(family)
    }

    @ViewBuilder private var content: some View {
        switch family {
        case .systemMedium: list(title: "Coming Up", events: Array(upcoming.prefix(3)), empty: "Nothing on the calendar yet")
        case .systemLarge: week(rows: 6)
        case _ where family.isExtraLargePortrait: week(rows: 11)
        #if os(iOS)
        case .accessoryRectangular: rectangular
        case .accessoryInline: inline
        #endif
        default: small
        }
    }

    // MARK: Home Screen

    @ViewBuilder private var small: some View {
        if let event = upcoming.first {
            VStack(alignment: .leading, spacing: 4) {
                Label(event.isHappening(at: entry.date) ? "NOW" : "NEXT UP", systemImage: event.category.symbol)
                    .font(.caption2.weight(.bold))
                    .foregroundStyle(Theme.gold)
                Spacer(minLength: 0)
                Text(event.title)
                    .font(.headline)
                    .foregroundStyle(.white)
                    .lineLimit(3)
                    .minimumScaleFactor(0.8)
                Text(event.isHappening(at: entry.date)
                     ? "Until \(event.end.timeString())"
                     : WidgetSchedule.dayLabel(for: event.start, relativeTo: entry.date))
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(.white.opacity(0.9))
                if !event.isHappening(at: entry.date) {
                    Text(event.timeText)
                        .font(.subheadline)
                        .foregroundStyle(.white.opacity(0.75))
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .accessibilityElement(children: .combine)
        } else {
            empty("Nothing on the calendar yet")
        }
    }

    private func week(rows: Int) -> some View {
        let events = WidgetSchedule.week(entry.snapshot.events, at: entry.date)
        let shown = Array(events.prefix(rows))
        return VStack(alignment: .leading, spacing: 0) {
            list(title: "This Week", events: shown, empty: "Nothing on the calendar this week")
            if events.count > shown.count {
                Text("+ \(events.count - shown.count) more")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(Theme.gold)
                    .padding(.leading, 48)
            }
        }
    }

    private func list(title: String, events: [WidgetEvent], empty message: String) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            header(title)
            if events.isEmpty {
                empty(message)
            } else {
                ForEach(events) { WidgetEventRow(event: $0, date: entry.date) }
            }
            Spacer(minLength: 0)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    private func header(_ title: String) -> some View {
        HStack {
            Text(title.uppercased()).font(.caption.weight(.bold)).foregroundStyle(Theme.gold)
            Spacer()
            Text("Council \(entry.snapshot.council)").font(.caption).foregroundStyle(.white.opacity(0.7))
        }
    }

    private func empty(_ message: String) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Image(systemName: "calendar").font(.title2).foregroundStyle(Theme.gold)
            Text(message).font(.subheadline).foregroundStyle(.white.opacity(0.85))
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    // MARK: Lock Screen

    @ViewBuilder private var rectangular: some View {
        if let event = upcoming.first {
            VStack(alignment: .leading, spacing: 1) {
                Label(event.isHappening(at: entry.date) ? "Now" : WidgetSchedule.dayLabel(for: event.start, relativeTo: entry.date),
                      systemImage: event.category.symbol)
                    .font(.caption.weight(.semibold))
                    .widgetAccentable()
                Text(event.title).font(.headline).lineLimit(1)
                Text(event.isHappening(at: entry.date) ? "Until \(event.end.timeString())" : event.timeText)
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .combine)
        } else {
            Label("No upcoming events", systemImage: "calendar").font(.caption)
        }
    }

    @ViewBuilder private var inline: some View {
        if let event = upcoming.first {
            Label(event.isHappening(at: entry.date)
                  ? "Now: \(event.title)"
                  : "\(inlineWhen(event)) \(event.title)",
                  systemImage: "calendar")
        } else {
            Label("No upcoming events", systemImage: "calendar")
        }
    }

    /// "7:00 PM", "Tue 7:00 PM" or "Dec 16", kept short for the one line above the clock.
    private func inlineWhen(_ event: WidgetEvent) -> String {
        var style = Date.FormatStyle(date: .omitted, time: .omitted)
        style.timeZone = .council
        let days = WidgetSchedule.daysUntil(event, from: entry.date)
        let time = event.start.formatted(style.hour(.defaultDigits(amPM: .abbreviated)).minute())
        switch days {
        case 0: return event.allDay ? "Today" : time
        case 1..<7: return event.allDay
            ? event.start.formatted(style.weekday(.abbreviated))
            : "\(event.start.formatted(style.weekday(.abbreviated))) \(time)"
        default: return event.start.formatted(style.month(.abbreviated).day())
        }
    }
}

#if os(iOS)
/// Lock Screen circle: days until the next council meeting.
struct NextMeetingWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: WidgetKind.nextMeeting, provider: CouncilProvider()) { entry in
            NextMeetingView(entry: entry)
        }
        .configurationDisplayName("Next Meeting")
        .description("Days until the next council meeting.")
        .supportedFamilies([.accessoryCircular])
    }
}

struct NextMeetingView: View {
    @Environment(\.widgetFamily) private var family
    let entry: CouncilEntry

    var body: some View {
        content
            .widgetURL(AppLink.calendar.url)
            .councilBackground(family)
    }

    @ViewBuilder private var content: some View {
        if let meeting = WidgetSchedule.nextMeeting(entry.snapshot.events, at: entry.date) {
            let days = WidgetSchedule.daysUntil(meeting, from: entry.date)
            VStack(spacing: -2) {
                if days == 0 {
                    Image(systemName: "person.3.fill").font(.caption)
                    Text(meeting.isHappening(at: entry.date) ? "NOW" : "TODAY")
                        .font(.system(size: 13, weight: .bold))
                        .minimumScaleFactor(0.6)
                } else {
                    Text("\(days)")
                        .font(.system(size: 24, weight: .bold, design: .rounded))
                        .minimumScaleFactor(0.6)
                        .widgetAccentable()
                    Text(days == 1 ? "DAY" : "DAYS").font(.system(size: 10, weight: .semibold))
                }
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(days == 0 ? "Council meeting today" : "Council meeting in \(days) \(days == 1 ? "day" : "days")")
        } else {
            Image(systemName: "person.3.fill")
                .font(.title3)
                .accessibilityLabel("No council meeting scheduled")
        }
    }
}
#endif
