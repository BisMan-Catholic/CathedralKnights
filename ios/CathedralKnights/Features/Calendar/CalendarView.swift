import SwiftUI

struct CalendarView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.openURL) private var openURL
    @State private var filter: EventCategory?
    @State private var showReminderSettings = false

    private struct DayGroup: Identifiable {
        let day: Date
        let events: [CalendarEvent]
        var id: Date { day }
    }

    private var grouped: [DayGroup] {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = .council
        let items = model.upcomingEvents.filter { filter == nil || $0.category == filter }
        // Ongoing multi-day events are listed under Today rather than the day they started.
        let today = cal.startOfDay(for: .now)
        let groups = Dictionary(grouping: items) { max(cal.startOfDay(for: $0.start), today) }
        return groups.keys.sorted().map { day in DayGroup(day: day, events: groups[day, default: []].sorted { $0.start < $1.start }) }
    }

    var body: some View {
        NavigationStack {
            List {
                if model.events.isEmpty {
                    ContentUnavailableView(model.isRefreshing ? "Loading events…" : "No upcoming events",
                                           systemImage: "calendar",
                                           description: Text(model.lastError ?? "Pull to refresh."))
                }
                ForEach(grouped) { group in
                    Section(dayTitle(group.day)) {
                        ForEach(group.events) { event in
                            NavigationLink(value: event) { EventRow(event: event, showDate: false) }
                        }
                    }
                }
            }
            .listStyle(.insetGrouped)
            .navigationTitle("Calendar")
            .navigationDestination(for: CalendarEvent.self) { EventDetailView(event: $0) }
            .refreshable { await model.refreshAll() }
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Menu {
                        Picker("Show", selection: $filter) {
                            Text("All events").tag(EventCategory?.none)
                            ForEach(EventCategory.allCases) { Label($0.title, systemImage: $0.symbol).tag(Optional($0)) }
                        }
                    } label: {
                        Label("Filter", systemImage: filter == nil ? "line.3.horizontal.decrease.circle" : "line.3.horizontal.decrease.circle.fill")
                    }
                }
                ToolbarItemGroup(placement: .topBarTrailing) {
                    Button { showReminderSettings = true } label: { Label("Reminders", systemImage: "bell.badge") }
                    if let sub = model.config?.links.calendarSubscribe {
                        Button { openURL(sub) } label: { Label("Subscribe", systemImage: "calendar.badge.plus") }
                    }
                }
            }
            .sheet(isPresented: $showReminderSettings) { ReminderSettingsView() }
        }
    }

    private func dayTitle(_ day: Date) -> String {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = .council
        if cal.isDateInToday(day) { return "Today" }
        if cal.isDateInTomorrow(day) { return "Tomorrow" }
        var style = Date.FormatStyle(date: .complete, time: .omitted)
        style.timeZone = .council
        return day.formatted(style)
    }
}

struct EventRow: View {
    @Environment(AppModel.self) private var model
    let event: CalendarEvent
    var showDate: Bool

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            Image(systemName: event.category.symbol)
                .font(.body)
                .foregroundStyle(Theme.navy)
                .frame(width: 28, height: 28)
                .background(Theme.gold.opacity(0.25), in: Circle())
            VStack(alignment: .leading, spacing: 3) {
                Text(event.title).font(.headline)
                Text(event.whenLabel(showDate: showDate))
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                if !event.location.isEmpty {
                    Text(event.location).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                }
            }
            Spacer(minLength: 0)
            VStack(alignment: .trailing, spacing: 4) {
                if event.isJoinable() {
                    Text("Tap to Join").font(.caption.bold()).padding(.horizontal, 8).padding(.vertical, 3)
                        .background(Theme.red, in: Capsule()).foregroundStyle(.white)
                } else if event.meetingUrl != nil {
                    Image(systemName: "video").foregroundStyle(.secondary).accessibilityLabel("Online option")
                }
                if model.reminderPrefs.wants(event) {
                    Image(systemName: "bell.fill").font(.caption).foregroundStyle(Theme.gold).accessibilityLabel("Reminder on")
                }
            }
        }
        .padding(.vertical, 2)
    }
}
