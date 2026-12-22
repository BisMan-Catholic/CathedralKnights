import SwiftUI

/// The past year of news posts from the council's website, by month, newest first. A post opens on the website.
struct NewsView: View {
    @Environment(AppModel.self) private var model
    @State private var safariURL: URL?

    /// The posts grouped by the month they were posted, newest month first.
    private var months: [(month: Date, items: [NewsItem])] {
        let calendar = Calendar.current
        let grouped = Dictionary(grouping: model.news) { calendar.dateInterval(of: .month, for: $0.published)?.start ?? $0.published }
        return grouped.keys.sorted(by: >).map { month in
            (month, grouped[month, default: []].sorted { $0.published > $1.published })
        }
    }

    var body: some View {
        TabStack {
            List {
                if model.news.isEmpty {
                    ContentUnavailableView("No news", systemImage: "newspaper", description: Text("News from cathedralknights.church shows up here."))
                }
                ForEach(months, id: \.month) { group in
                    Section {
                        ForEach(group.items) { item in row(item) }
                    } header: {
                        Text(group.month, format: .dateTime.month(.wide).year())
                    }
                }
            }
            .navigationTitle("News")
            .refreshable { await model.refreshAll() }
            .safariSheet(item: $safariURL)
        }
    }

    private func row(_ item: NewsItem) -> some View {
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
