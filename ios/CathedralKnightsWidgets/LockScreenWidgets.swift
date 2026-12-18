import SwiftUI
import WidgetKit

// The iPhone and iPad Lock Screen widgets, which are also the Apple Watch complications. The Mac has
// no Lock Screen widgets.
#if os(iOS) || os(watchOS)

/// The next event as a block or one line, on the Lock Screen and the watch face.
struct NextEventAccessoryView: View {
    @Environment(\.widgetFamily) private var family
    let entry: CouncilEntry

    private var upcoming: [WidgetEvent] { WidgetSchedule.upcoming(entry.snapshot.events, at: entry.date) }

    var body: some View {
        switch family {
        case .accessoryInline: inline
        default: rectangular
        }
    }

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

/// Lock Screen circle, and an Apple Watch complication: days until the next council meeting.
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
