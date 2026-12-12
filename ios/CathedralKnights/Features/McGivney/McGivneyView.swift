import SwiftUI

/// McGivney tab: Blessed Michael McGivney, founder of the Knights of Columbus.
/// Facts are from the Order's own pages (kofc.org "Our Founder" and the Father McGivney Guild's
/// "Life of Father McGivney"). The prayers themselves live on the Order's sites, linked below.
struct McGivneyView: View {
    @State private var safariURL: URL?

    private struct Fact: Identifiable {
        let label: String
        let value: String
        var id: String { label }
    }

    private struct GuildLink: Identifiable {
        let title: String
        let symbol: String
        let url: URL
        var id: String { title }
    }

    private let facts: [Fact] = [
        .init(label: "Born", value: "August 12, 1852, Waterbury, Connecticut"),
        .init(label: "Ordained", value: "December 22, 1877, Baltimore"),
        .init(label: "Founded the Knights", value: "1882, St. Mary's Church, New Haven"),
        .init(label: "Died", value: "August 14, 1890, Thomaston, Connecticut"),
        .init(label: "Beatified", value: "October 31, 2020, Cathedral of St. Joseph, Hartford"),
        .init(label: "Feast day", value: "August 13"),
    ]

    private let links: [GuildLink] = [
        .init(title: "Prayers and devotions", symbol: "hands.sparkles.fill",
              url: URL(string: "https://www.kofc.org/resources/faith-formation/faith-resources/father-mcgivney/toolkit/")!),
        .init(title: "Report an answered prayer", symbol: "envelope.fill",
              url: URL(string: "https://www.fathermcgivney.org/sainthood-cause/answered-prayers/")!),
        .init(title: "Join the Father McGivney Guild", symbol: "person.2.fill",
              url: URL(string: "https://www.fathermcgivney.org/join-the-guild/")!),
        .init(title: "Read about his life", symbol: "book.fill",
              url: URL(string: "https://www.fathermcgivney.org/his-life/")!),
    ]

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    CouncilBanner(title: "Blessed Michael McGivney", subtitle: "Founder of the Knights of Columbus")

                    Image("McGivneyGuild")
                        .resizable()
                        .scaledToFit()
                        .frame(maxWidth: 260)
                        .frame(maxWidth: .infinity)
                        .accessibilityLabel("Father Michael J. McGivney Guild emblem with his portrait")

                    Text("In 1882, Father Michael J. McGivney gathered the men of St. Mary's Parish in New Haven, Connecticut, to found the Knights of Columbus, so Catholic men could stand by one another in faith and care for the families of brothers who died. He later served as pastor of St. Thomas Parish in Thomaston.")
                        .font(.subheadline)

                    Text("He was beatified in 2020. One more miracle approved by the Church is needed for him to be declared a saint.")
                        .font(.subheadline)

                    section("His life") {
                        VStack(alignment: .leading, spacing: 10) {
                            ForEach(facts) { fact in
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(fact.label.uppercased())
                                        .font(.caption.weight(.semibold))
                                        .kerning(0.5)
                                        .foregroundStyle(Theme.red)
                                    Text(fact.value).font(.subheadline)
                                }
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .accessibilityElement(children: .combine)
                            }
                        }
                    }

                    section("Pray for his canonization") {
                        VStack(alignment: .leading, spacing: 10) {
                            Text("Ask for Blessed Michael's intercession, and let the Father McGivney Guild know when a prayer is answered.")
                                .font(.subheadline)
                                .foregroundStyle(.secondary)
                            ForEach(links) { link in
                                Button { safariURL = link.url } label: {
                                    Label(link.title, systemImage: link.symbol)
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
                .padding()
            }
            .sheet(item: $safariURL) { SafariView(url: $0).ignoresSafeArea() }
            .navigationTitle("Blessed Michael McGivney")
            .navigationBarTitleDisplayMode(.inline)
        }
    }

    @ViewBuilder
    private func section<Content: View>(_ title: String, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(title).font(.title3.bold())
            content()
                .padding(14)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(.background.secondary, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        }
    }
}

#Preview {
    McGivneyView()
}
