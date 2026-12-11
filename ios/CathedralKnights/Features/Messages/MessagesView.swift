import SwiftUI

struct MessagesView: View {
    @Environment(AppModel.self) private var model
    @State private var tab: Tab = .council
    @State private var safariURL: URL?
    @State private var expanded: Set<Int> = []

    enum Tab: String, CaseIterable { case council = "Council", news = "News" }

    var body: some View {
        NavigationStack {
            ScrollViewReader { proxy in
                List {
                    Picker("Show", selection: $tab) {
                        ForEach(Tab.allCases, id: \.self) { Text($0.rawValue) }
                    }
                    .pickerStyle(.segmented)
                    .listRowBackground(Color.clear)
                    .listRowInsets(EdgeInsets())

                    switch tab {
                    case .council: councilMessages
                    case .news: newsItems
                    }
                }
                .navigationTitle("Messages")
                .refreshable { await model.refreshAll() }
                .onAppear { model.markMessagesRead() }
                .onChange(of: model.messages) { _, _ in model.markMessagesRead() }
                .onChange(of: model.focusedMessageID) { _, id in
                    guard let id else { return }
                    tab = .council
                    expanded.insert(id)
                    withAnimation { proxy.scrollTo(id, anchor: .top) }
                    model.focusedMessageID = nil
                }
            }
            .sheet(item: $safariURL) { SafariView(url: $0).ignoresSafeArea() }
        }
    }

    @ViewBuilder private var councilMessages: some View {
        if model.messages.isEmpty {
            ContentUnavailableView("No messages yet", systemImage: "bubble.left.and.bubble.right",
                                   description: Text("Announcements from the Grand Knight and officers show up here, with a notification."))
        }
        ForEach(model.messages) { m in
            VStack(alignment: .leading, spacing: 6) {
                HStack {
                    Text(m.title).font(.headline)
                    Spacer()
                    Text(m.postedAt, format: .relative(presentation: .named)).font(.caption).foregroundStyle(.secondary)
                }
                Text(m.body)
                    .font(.subheadline)
                    .lineLimit(expanded.contains(m.id) ? nil : 4)
                    .textSelection(.enabled)
                HStack {
                    if let author = m.author { Text("— \(author)").font(.caption).foregroundStyle(.secondary) }
                    Spacer()
                    if let link = m.link {
                        Button("Open link") { safariURL = link }.font(.caption.bold()).buttonStyle(.borderless)
                    }
                }
            }
            .padding(.vertical, 4)
            .contentShape(Rectangle())
            .onTapGesture { expanded.formSymmetricDifference([m.id]) }
            .id(m.id)
        }
    }

    @ViewBuilder private var newsItems: some View {
        if model.news.isEmpty {
            ContentUnavailableView("No news", systemImage: "newspaper", description: Text("News from cathedralknights.church shows up here."))
        }
        ForEach(model.news) { item in
            Button { safariURL = item.link } label: {
                HStack(alignment: .top, spacing: 12) {
                    AsyncImage(url: item.imageUrl) { image in
                        image.resizable().scaledToFill()
                    } placeholder: {
                        Image(systemName: "newspaper").foregroundStyle(.secondary)
                    }
                    .frame(width: 72, height: 72)
                    .background(.quaternary)
                    .clipShape(RoundedRectangle(cornerRadius: 10))
                    VStack(alignment: .leading, spacing: 4) {
                        Text(item.title).font(.headline).foregroundStyle(.primary)
                        Text(item.summary).font(.subheadline).foregroundStyle(.secondary).lineLimit(2)
                        Text(item.published, format: .dateTime.month().day().year()).font(.caption).foregroundStyle(.secondary)
                    }
                }
            }
            .buttonStyle(.plain)
        }
    }
}
