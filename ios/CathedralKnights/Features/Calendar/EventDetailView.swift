import SwiftUI

struct EventDetailView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.openURL) private var openURL
    let event: CalendarEvent
    @State private var addToCalendar = false
    @State private var safariURL: URL?
    @State private var calendarNote: String?

    private var pinned: Bool { model.reminderPrefs.pinnedEventUIDs.contains(event.uid) }

    var body: some View {
        List {
            Section {
                VStack(alignment: .leading, spacing: 8) {
                    Label(event.category.title, systemImage: event.category.symbol)
                        .font(.caption.weight(.semibold)).foregroundStyle(Theme.red)
                    Text(event.title).font(.title2.bold())
                    Text(when).foregroundStyle(.secondary)
                    if event.recurring { Text("Repeats").font(.caption).foregroundStyle(.secondary) }
                }
                .padding(.vertical, 4)

                if let url = event.meetingUrl {
                    Button { openURL(url) } label: {
                        Label(event.isJoinable() ? "Tap to Join" : "Join online", systemImage: "video.fill")
                            .font(.headline)
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .listRowBackground(event.isJoinable() ? Theme.red : nil)
                    .foregroundStyle(event.isJoinable() ? .white : Theme.navy)
                }
            }

            if !event.location.isEmpty {
                Section("Where") {
                    Button { openMaps() } label: { Label(event.location, systemImage: "mappin.and.ellipse") }
                }
            }

            if !event.description.isEmpty {
                Section("Details") {
                    // Server turns HTML anchors into markdown links; also detect bare URLs.
                    Text(linkedDescription)
                        .textSelection(.enabled)
                        .tint(Theme.navy)
                }
            }

            Section {
                Toggle(isOn: Binding(get: { pinned || model.reminderPrefs.categories.contains(event.category) },
                                     set: { _ in model.togglePinned(event) })) {
                    Label("Remind me", systemImage: "bell")
                }
                .disabled(model.reminderPrefs.categories.contains(event.category) && !pinned)
                if model.reminderPrefs.categories.contains(event.category) && !pinned {
                    Text("You get reminders for all \(event.category.title.lowercased()). Change this in Calendar › Reminders.")
                        .font(.caption).foregroundStyle(.secondary)
                }
                Button { addToMyCalendar() } label: { Label("Add to my calendar", systemImage: "calendar.badge.plus") }
                if let calendarNote {
                    Text(calendarNote).font(.caption).foregroundStyle(.secondary)
                }
                ShareLink(item: event.meetingUrl ?? event.url ?? model.config?.council.website ?? URL(string: "https://cathedralknights.church")!,
                          subject: Text(event.title),
                          message: Text("\(event.title) — \(when)")) {
                    Label("Share", systemImage: "square.and.arrow.up")
                }
                if let url = event.url {
                    Button { safariURL = url } label: { Label(event.source == .parish ? "View on parish website" : "View on website", systemImage: "safari") }
                }
            }
        }
        .navigationTitle(event.title)
        .inlineNavigationTitle()
        #if os(iOS)
        .sheet(isPresented: $addToCalendar) { AddToCalendarSheet(event: event) { addToCalendar = false }.ignoresSafeArea() }
        #endif
        .safariSheet(item: $safariURL)
    }

    /// Description text with markdown / bare URLs turned into tappable links.
    private var linkedDescription: AttributedString {
        var options = AttributedString.MarkdownParsingOptions()
        options.interpretedSyntax = .inlineOnlyPreservingWhitespace
        if let linked = try? AttributedString(markdown: event.description, options: options) {
            return linked
        }
        var plain = AttributedString(event.description)
        plain.runs.forEach { _ in }
        // Fallback: detect bare http(s) URLs if markdown parsing fails.
        if let detector = try? NSDataDetector(types: NSTextCheckingResult.CheckingType.link.rawValue) {
            let ns = event.description as NSString
            let matches = detector.matches(in: event.description, range: NSRange(location: 0, length: ns.length))
            for match in matches.reversed() {
                guard let range = Range(match.range, in: event.description),
                      let url = match.url,
                      let attrRange = Range(range, in: plain) else { continue }
                plain[attrRange].link = url
            }
        }
        return plain
    }

    private var when: String {
        if event.allDay {
            let first = event.start.eventString(allDay: true), last = event.lastDay.eventString(allDay: true)
            return first == last ? first : "\(first) – \(last)"
        }
        return "\(event.start.eventString()) – \(event.end.timeString())"
    }

    private func addToMyCalendar() {
        #if os(iOS)
        addToCalendar = true
        #else
        Task {
            do {
                try await MacCalendar.add(event)
                calendarNote = "Added to your calendar."
            } catch {
                calendarNote = error.localizedDescription
            }
        }
        #endif
    }

    private func openMaps() {
        let q = "\(event.location), Bismarck, ND".addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? ""
        if let url = URL(string: "maps://?q=\(q)") { openURL(url) }
    }
}
