#if os(iOS)
import SwiftUI

/// Screenshot mode only (`-imessage-screenshots`): shows the council's iMessage stickers inside a
/// Messages-style conversation for App Store iMessage screenshots on iPhone and iPad.
struct MessagesScreenshotView: View {
    private let navy = Color(red: 0.043, green: 0.165, blue: 0.333)
    private let gold = Color(red: 0.886, green: 0.702, blue: 0.235)
    private let red = Color(red: 0.784, green: 0.259, blue: 0.204)

    private struct Badge: Identifiable {
        let id: String
        let symbol: String
        let background: Color
        let foreground: Color
    }

    private var badges: [Badge] {
        [
            Badge(id: "cross", symbol: "cross.fill", background: navy, foreground: gold),
            Badge(id: "prayer", symbol: "hands.sparkles.fill", background: navy, foreground: .white),
            Badge(id: "charity", symbol: "heart.fill", background: red, foreground: .white),
            Badge(id: "scripture", symbol: "book.closed.fill", background: navy, foreground: gold),
            Badge(id: "spirit", symbol: "flame.fill", background: red, foreground: gold),
            Badge(id: "meeting", symbol: "calendar", background: navy, foreground: .white),
            Badge(id: "reminder", symbol: "bell.fill", background: gold, foreground: navy),
            Badge(id: "announcement", symbol: "megaphone.fill", background: red, foreground: .white),
            Badge(id: "brotherhood", symbol: "person.3.fill", background: navy, foreground: gold),
            Badge(id: "unity", symbol: "shield.fill", background: navy, foreground: gold),
            Badge(id: "patriotism", symbol: "flag.fill", background: red, foreground: .white),
            Badge(id: "fellowship", symbol: "cup.and.saucer.fill", background: gold, foreground: navy),
            Badge(id: "volunteer", symbol: "hand.raised.fill", background: navy, foreground: gold),
            Badge(id: "family", symbol: "figure.2.and.child.holdinghands", background: red, foreground: .white),
            Badge(id: "rosary", symbol: "heart.text.square.fill", background: navy, foreground: gold),
        ]
    }

    var body: some View {
        VStack(spacing: 0) {
            header
            ScrollView {
                transcript
                    .padding(.horizontal, 16)
                    .padding(.vertical, 12)
            }
            .defaultScrollAnchor(.bottom)
            inputBar
            stickerDrawer
                .frame(maxHeight: 360)
                .background(Color(.secondarySystemBackground))
        }
        .background(Color(.systemBackground))
    }

    private var header: some View {
        VStack(spacing: 4) {
            Image("EmblemCouncil")
                .resizable()
                .scaledToFit()
                .frame(width: 52, height: 52)
            HStack(spacing: 2) {
                Text("Council 6540")
                    .font(.caption.weight(.medium))
                Image(systemName: "chevron.right")
                    .font(.caption2)
                    .foregroundStyle(.secondary)
            }
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 8)
        .background(.bar)
    }

    private var transcript: some View {
        VStack(spacing: 12) {
            textBubble("Are we still on for the council meeting Thursday?", outgoing: false)
            textBubble("Yes! Rosary at 6:30, meeting at 7.", outgoing: true)
            HStack {
                Spacer()
                Image("EmblemCouncil")
                    .resizable()
                    .scaledToFit()
                    .frame(width: 112, height: 112)
                    .padding(6)
            }
            textBubble("See you there, brother!", outgoing: false)
            HStack {
                Spacer()
                Text("Delivered")
                    .font(.caption2)
                    .foregroundStyle(.secondary)
            }
        }
    }

    private var inputBar: some View {
        HStack(spacing: 10) {
            Image(systemName: "plus")
                .font(.title3)
                .frame(width: 34, height: 34)
                .background(Color(.systemGray5), in: Circle())
            Capsule()
                .stroke(Color(.systemGray4))
                .frame(height: 36)
                .overlay(alignment: .leading) {
                    Text("iMessage")
                        .foregroundStyle(.secondary)
                        .padding(.leading, 14)
                }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
    }

    private var stickerDrawer: some View {
        let columns = [GridItem(.adaptive(minimum: 84, maximum: 110), spacing: 14)]
        return VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text("Cathedral Knights Stickers")
                    .font(.headline)
                Spacer()
            }
            .padding(.horizontal, 16)
            .padding(.top, 12)

            ScrollView {
                LazyVGrid(columns: columns, spacing: 14) {
                    assetSticker("EmblemCouncil")
                    assetSticker("EmblemAssembly")
                    assetSticker("McGivneyGuild")
                    ForEach(badges) { badge in
                        RoundedRectangle(cornerRadius: 18, style: .continuous)
                            .fill(badge.background)
                            .aspectRatio(1, contentMode: .fit)
                            .overlay {
                                Image(systemName: badge.symbol)
                                    .font(.system(size: 32, weight: .semibold))
                                    .foregroundStyle(badge.foreground)
                            }
                    }
                }
                .padding(.horizontal, 16)
                .padding(.bottom, 16)
            }
        }
    }

    private func assetSticker(_ name: String) -> some View {
        Image(name)
            .resizable()
            .scaledToFit()
            .padding(6)
            .frame(maxWidth: .infinity)
            .aspectRatio(1, contentMode: .fit)
    }

    private func textBubble(_ text: String, outgoing: Bool) -> some View {
        HStack {
            if outgoing { Spacer(minLength: 60) }
            Text(text)
                .padding(.horizontal, 14)
                .padding(.vertical, 9)
                .background(outgoing ? Color.blue : Color(.systemGray5), in: RoundedRectangle(cornerRadius: 18))
                .foregroundStyle(outgoing ? .white : .primary)
            if !outgoing { Spacer(minLength: 60) }
        }
    }
}
#endif
