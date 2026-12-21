import SwiftUI

/// The newest messages from the Grand Knight and officers.
struct MessagesPage: View {
    @EnvironmentObject private var model: WatchModel

    var body: some View {
        List {
            if model.messages.isEmpty {
                if model.isLoading {
                    ProgressView()
                } else if model.isOffline {
                    StatusRow(text: "Can't reach the council right now", systemImage: "wifi.slash")
                } else {
                    StatusRow(text: "No messages yet", systemImage: "megaphone")
                }
            }
            ForEach(model.messages) { message in
                NavigationLink(value: message) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(message.title)
                            .font(.headline)
                            .lineLimit(2)
                        Text(message.postedAt, format: .relative(presentation: .named))
                            .font(.caption2)
                            .foregroundStyle(.secondary)
                    }
                    .accessibilityElement(children: .combine)
                }
            }
        }
        .navigationTitle("Messages")
        .accessibilityIdentifier("messages-page")
    }
}

struct MessageDetailView: View {
    let message: WidgetMessage

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 6) {
                Text(message.title)
                    .font(.headline)
                Text(message.postedAt, format: .relative(presentation: .named))
                    .font(.caption2)
                    .foregroundStyle(.secondary)
                Text(message.body)
                    .font(.footnote)
                if let author = message.author {
                    Text("— \(author)")
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .navigationTitle("Message")
    }
}
