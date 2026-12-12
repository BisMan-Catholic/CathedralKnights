import StoreKit
import SwiftUI

/// Tap to Join App Clip. Opens from an NFC tag, QR code or Safari banner pointing at
/// the join page, with no install needed. It points new men and transferring Knights to the website forms.
@main
struct CathedralKnightsClip: App {
    @State private var showFullApp = false

    var body: some Scene {
        WindowGroup {
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    CouncilBanner(title: "Join the Knights", subtitle: "Knights of Columbus · Council 6540")
                    VStack(alignment: .leading, spacing: 10) {
                        point("hands.sparkles.fill", "Grow in faith", "Men's groups, Knights Masses and retreats at the Cathedral.")
                        point("heart.fill", "Serve the parish", "Breakfasts, blood drives, beds for kids, and Women's Care Center support.")
                        point("person.3.fill", "Brotherhood", "Catholic men 18+ standing together for their families and parish.")
                    }
                    JoinLinksView()
                        .padding()
                        .background(.background.secondary, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                }
                .padding()
            }
            .task {
                // Offer the full app once the member has had a moment to read.
                try? await Task.sleep(for: .seconds(3))
                showFullApp = true
            }
            .appStoreOverlay(isPresented: $showFullApp) {
                SKOverlay.AppClipConfiguration(position: .bottom)
            }
        }
    }

    private func point(_ symbol: String, _ title: String, _ text: String) -> some View {
        HStack(alignment: .top, spacing: 12) {
            Image(systemName: symbol).font(.title3).foregroundStyle(Theme.navy).frame(width: 28)
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.headline)
                Text(text).font(.subheadline).foregroundStyle(.secondary)
            }
        }
    }
}
