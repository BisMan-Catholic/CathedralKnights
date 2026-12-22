import SwiftUI

struct HomeView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.openURL) private var openURL
    @State private var safariURL: URL?

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    CouncilBanner(title: greeting, subtitle: "Knights of Columbus · Council \(model.config?.council.number ?? "6540")")

                    if let meeting = model.joinableMeeting, let url = meeting.meetingUrl {
                        TapToJoinMeetingCard(event: meeting) { openURL(url) }
                    }

                    if let member = model.member, !member.duesCurrent || model.duesMessage != nil {
                        DuesReminderCard(member: member, message: model.duesMessage) {
                            if let url = model.config?.links.dues { safariURL = url }
                        }
                    }

                    if let next = model.nextEvent {
                        section("Next up") {
                            NavigationLink(value: next) { EventRow(event: next, showDate: true) }
                                .buttonStyle(.plain)
                        }
                    }

                    if let message = model.messages.first {
                        section("From the Council") {
                            Button { model.focusedMessageID = message.id; model.selectedTab = .messages } label: {
                                VStack(alignment: .leading, spacing: 4) {
                                    Text(message.title).font(.headline)
                                    Text(message.body).font(.subheadline).foregroundStyle(.secondary).lineLimit(3)
                                }
                                .frame(maxWidth: .infinity, alignment: .leading)
                            }
                            .buttonStyle(.plain)
                        }
                    }

                    section("Quick links") { quickLinks }

                    if let error = model.lastError {
                        Label(error, systemImage: "wifi.slash").font(.footnote).foregroundStyle(.secondary)
                    }
                }
                .padding()
            }
            .refreshable { await model.refreshAll() }
            .navigationDestination(for: CalendarEvent.self) { EventDetailView(event: $0) }
            .safariSheet(item: $safariURL)
            .hiddenNavigationBar()
        }
    }

    private var greeting: String {
        if let m = model.member { return "Vivat Jesus, \(m.firstName)!" }
        return "Cathedral Knights"
    }

    @ViewBuilder
    private func section<Content: View>(_ title: String, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(title).font(.title3.bold())
            content()
                .padding(14)
                .background(.background.secondary, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        }
    }

    private struct QuickLink: Identifiable {
        let title: String
        let symbol: String
        let action: () -> Void
        var id: String { title }
    }

    /// Arranging tabs is for iPad's tab bar here. On iPhone it's under More, and on the Mac the sections are dragged
    /// in the sidebar.
    private var arrangeTabs: [QuickLink] {
        #if os(iOS)
        UIDevice.current.userInterfaceIdiom == .pad
            ? [.init(title: "Arrange Tabs", symbol: "square.grid.2x2.fill") { model.showTabEditor = true }]
            : []
        #else
        []
        #endif
    }

    private var quickLinks: some View {
        let links = model.config?.links
        let items: [QuickLink] = [
            .init(title: "My Card", symbol: "person.text.rectangle.fill") { model.selectedTab = .card },
            .init(title: "Pay Dues", symbol: "creditcard.fill") { if let u = links?.dues { safariURL = u } },
            .init(title: "Subscribe to Calendar", symbol: "calendar.badge.plus") { if let u = links?.calendarSubscribe { openURL(u) } },
            .init(title: "Volunteer", symbol: "hand.raised.fill") { if let u = links?.volunteer { safariURL = u } },
            .init(title: "Prayer Requests", symbol: "hands.sparkles.fill") { if let u = links?.prayerRequests { safariURL = u } },
            .init(title: "Men's Groups", symbol: "figure.2") { if let u = links?.groups { safariURL = u } },
            .init(title: "Donate", symbol: "heart.fill") { if let u = links?.donate { safariURL = u } },
            .init(title: "Contact Us", symbol: "envelope.fill") { if let u = links?.contact { safariURL = u } },
        ] + arrangeTabs + [
            .init(title: "Privacy Policy", symbol: "hand.raised.square.fill") {
                safariURL = links?.privacy ?? APIClient.configuredBaseURL.appending(path: "privacy")
            },
        ]
        return LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], spacing: 10) {
            ForEach(items) { item in
                Button(action: item.action) {
                    Label(item.title, systemImage: item.symbol)
                        .font(.subheadline.weight(.semibold))
                        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                        .padding(.horizontal, 10)
                        .background(Theme.navy.opacity(0.08), in: RoundedRectangle(cornerRadius: 10))
                }
                .buttonStyle(.plain)
            }
        }
    }
}

/// Big, obvious button shown while a meeting with an online link is about to start or in progress.
struct TapToJoinMeetingCard: View {
    let event: CalendarEvent
    let join: () -> Void

    var body: some View {
        Button(action: join) {
            HStack(spacing: 14) {
                Image(systemName: "video.fill").font(.title2)
                VStack(alignment: .leading, spacing: 2) {
                    Text("Tap to Join").font(.title3.bold())
                    Text("\(event.title) · \(event.isHappening() ? "happening now" : "starts \(event.start.timeString())")")
                        .font(.subheadline)
                        .opacity(0.85)
                }
                Spacer()
                Image(systemName: "chevron.right")
            }
            .foregroundStyle(.white)
            .padding()
            .background(Theme.red, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        }
        .buttonStyle(.plain)
        .accessibilityHint("Opens the online meeting")
    }
}

struct DuesReminderCard: View {
    let member: MemberProfile
    let message: String?
    let pay: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Label("Dues reminder", systemImage: "exclamationmark.circle.fill").font(.headline).foregroundStyle(Theme.red)
            Text(message ?? "Your card shows dues paid through \(String(member.duesPaidThrough)).").font(.subheadline)
            Button("Pay Dues Online", action: pay).buttonStyle(.borderedProminent).tint(Theme.navy)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(14)
        .background(Theme.red.opacity(0.08), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
    }
}
