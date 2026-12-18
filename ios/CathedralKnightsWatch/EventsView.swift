import SwiftUI

/// Upcoming council and parish events, soonest first.
struct EventsPage: View {
    @EnvironmentObject private var model: WatchModel

    var body: some View {
        TimelineView(.everyMinute) { context in
            let events = Array(WidgetSchedule.upcoming(model.events, at: context.date).prefix(15))
            List {
                if events.isEmpty {
                    if model.isLoading {
                        ProgressView()
                    } else if model.isOffline {
                        StatusRow(text: "Can't reach the council right now", systemImage: "wifi.slash")
                    } else {
                        StatusRow(text: "Nothing on the calendar yet", systemImage: "calendar")
                    }
                }
                ForEach(events) { event in
                    NavigationLink(value: event) {
                        EventRow(event: event, date: context.date)
                    }
                }
            }
        }
        .navigationTitle("Events")
        .accessibilityIdentifier("events-page")
    }
}

struct EventRow: View {
    let event: WidgetEvent
    let date: Date

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(event.whenText(at: date))
                .font(.caption2.weight(.semibold))
                .foregroundStyle(Theme.gold)
            Text(event.title)
                .font(.headline)
                .lineLimit(2)
            if !event.location.isEmpty {
                Text(event.location)
                    .font(.caption2)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
            }
        }
        .accessibilityElement(children: .combine)
    }
}

/// When and where an event is.
struct EventDetailView: View {
    let event: WidgetEvent

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 8) {
                Label(event.source == .parish ? "Parish event" : "Council event", systemImage: event.category.symbol)
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(Theme.gold)
                Text(event.title)
                    .font(.headline)
                Text(event.start.eventString(allDay: event.allDay))
                    .font(.subheadline)
                if !event.allDay {
                    Text("Until \(event.end.timeString())")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                }
                if !event.location.isEmpty {
                    Label(event.location, systemImage: "mappin.and.ellipse")
                        .font(.footnote)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .navigationTitle("Event")
    }
}
