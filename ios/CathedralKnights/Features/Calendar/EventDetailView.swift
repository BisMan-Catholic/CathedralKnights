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
                    Text(linkedDescription)
                        .textSelection(.enabled)
                        .tint(Theme.navy)
                        .environment(\.openURL, OpenURLAction { url in
                            // Web pages stay in-app; mailto / tel hand off to Mail and Phone.
                            let scheme = url.scheme?.lowercased() ?? ""
                            if scheme == "http" || scheme == "https" {
                                safariURL = url
                                return .handled
                            }
                            return .systemAction
                        })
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

    private var linkedDescription: AttributedString {
        Self.linkify(event.description)
    }

    /// Expand `[label](url)` and bare http(s) / mailto: / tel: URLs into tappable links.
    static func linkify(_ text: String) -> AttributedString {
        // Markdown links first (any scheme), then bare http(s) / mailto / tel.
        let pattern = #"\[([^\]]+)\]\(\s*([a-z][a-z0-9+.-]*:[^)\s]+)\s*\)|(?:https?|mailto|tel):[^\s)]+"#
        guard let regex = try? NSRegularExpression(pattern: pattern, options: [.caseInsensitive]) else {
            return AttributedString(text)
        }
        let ns = text as NSString
        let full = NSRange(location: 0, length: ns.length)
        var result = AttributedString()
        var cursor = 0

        for match in regex.matches(in: text, range: full) {
            if match.range.location > cursor {
                result.append(AttributedString(ns.substring(with: NSRange(location: cursor, length: match.range.location - cursor))))
            }

            if match.numberOfRanges >= 3,
               match.range(at: 1).location != NSNotFound,
               match.range(at: 2).location != NSNotFound {
                let label = ns.substring(with: match.range(at: 1))
                let urlString = ns.substring(with: match.range(at: 2))
                result.append(linkRun(label, urlString: urlString))
            } else {
                let urlString = ns.substring(with: match.range)
                result.append(linkRun(urlString, urlString: urlString))
            }
            cursor = match.range.location + match.range.length
        }

        if cursor < ns.length {
            result.append(AttributedString(ns.substring(from: cursor)))
        }
        return result
    }

    private static func linkRun(_ label: String, urlString: String) -> AttributedString {
        var run = AttributedString(label)
        if let url = URL(string: urlString) {
            run.link = url
            run.foregroundColor = Theme.navy
            run.underlineStyle = .single
        }
        return run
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
