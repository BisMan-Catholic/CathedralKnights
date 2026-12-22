import SwiftUI

/// Officers' messages to the council, the pinned one first, then newest first. A blue dot marks the ones he hasn't read
/// on this device: opening a message reads it, and swiping (or the context menu) marks one read or unread. News from the
/// website has its own tab.
struct MessagesView: View {
    @Environment(AppModel.self) private var model
    @State private var safariURL: URL?
    @State private var expanded: Set<Int> = []

    var body: some View {
        TabStack {
            ScrollViewReader { proxy in
                List {
                    if model.messages.isEmpty {
                        ContentUnavailableView("No messages yet", systemImage: "bubble.left.and.bubble.right",
                                               description: Text("Announcements from the Grand Knight and officers show up here, with a notification."))
                    }
                    ForEach(model.messages) { message in
                        row(message)
                    }
                }
                .navigationTitle("Messages")
                .toolbar {
                    if model.unreadMessages > 0 {
                        ToolbarItem(placement: .primaryAction) {
                            Button("Mark All as Read") { model.markAllMessagesRead() }
                        }
                    }
                }
                .refreshable { await model.refreshAll() }
                .onAppear { focus(model.focusedMessageID, proxy: proxy) }
                .onChange(of: model.focusedMessageID) { _, id in focus(id, proxy: proxy) }
            }
            .safariSheet(item: $safariURL)
        }
    }

    /// A notification, widget or the Home tab opened this message: show it in full and count it as read.
    private func focus(_ id: Int?, proxy: ScrollViewProxy) {
        guard let id else { return }
        if let message = model.messages.first(where: { $0.id == id }) { model.opened(message) }
        expanded.insert(id)
        withAnimation { proxy.scrollTo(id, anchor: .top) }
        model.focusedMessageID = nil
    }

    private func row(_ m: CouncilMessage) -> some View {
        let read = model.isRead(m)
        return HStack(alignment: .firstTextBaseline, spacing: 8) {
            Circle()
                .fill(read ? Color.clear : Color.accentColor)
                .frame(width: 9, height: 9)
                .accessibilityLabel("Unread")
                .accessibilityHidden(read)
            VStack(alignment: .leading, spacing: 6) {
                HStack {
                    if m.isPinned {
                        Image(systemName: "pin.fill")
                            .font(.caption)
                            .foregroundStyle(.orange)
                            .accessibilityLabel("Pinned")
                    }
                    Text(m.title).font(.headline)
                    Spacer()
                    Text(m.postedAt, format: .relative(presentation: .named)).font(.caption).foregroundStyle(.secondary)
                }
                if let imageUrl = m.imageUrl { picture(imageUrl) }
                Text(m.body)
                    .font(.subheadline)
                    .lineLimit(expanded.contains(m.id) ? nil : 4)
                    .textSelection(.enabled)
                if let event = m.event {
                    Label {
                        Text("\(event.title), \(event.start, format: .dateTime.weekday(.wide).month().day().hour().minute())")
                    } icon: {
                        Image(systemName: "calendar")
                    }
                    .font(.caption)
                    .foregroundStyle(.secondary)
                }
                HStack {
                    if let author = m.author { Text("— \(author)").font(.caption).foregroundStyle(.secondary) }
                    Spacer()
                    if let link = m.link {
                        Button(Self.linkTitle(link)) {
                            model.opened(m)
                            safariURL = link
                        }
                        .font(.caption.bold())
                        .buttonStyle(.borderless)
                    }
                }
            }
        }
        .padding(.vertical, 4)
        .contentShape(Rectangle())
        .onTapGesture {
            expanded.formSymmetricDifference([m.id])
            model.opened(m)
        }
        .swipeActions(edge: .leading) {
            readButton(m, read: read).tint(.accentColor)
        }
        .contextMenu { readButton(m, read: read) }
        .id(m.id)
    }

    /// The message's picture, as wide as the text and at most 220 points tall.
    private func picture(_ url: URL) -> some View {
        AsyncImage(url: url) { phase in
            if let image = phase.image {
                image.resizable().scaledToFit()
            } else if phase.error != nil {
                EmptyView()
            } else {
                Color.secondary.opacity(0.12).frame(height: 120)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: 220)
        .clipShape(RoundedRectangle(cornerRadius: 10))
        .accessibilityHidden(true)
    }

    /// "Email" for a mailto: link, "Call" for a tel: link, "Open link" for a web page.
    static func linkTitle(_ link: URL) -> String {
        switch link.scheme?.lowercased() {
        case "mailto": "Email"
        case "tel": "Call"
        default: "Open link"
        }
    }

    private func readButton(_ m: CouncilMessage, read: Bool) -> some View {
        Button {
            if read { model.markUnread(m) } else { model.markRead(m) }
        } label: {
            if read {
                Label("Mark as Unread", systemImage: "envelope.badge")
            } else {
                Label("Mark as Read", systemImage: "envelope.open")
            }
        }
    }
}
