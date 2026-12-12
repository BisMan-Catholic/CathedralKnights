import SwiftUI

/// Join tab. Prospects use Tap to Join; members get a QR code / share link that opens the
/// App Clip on a friend's iPhone (the same link an NFC tag at the Cathedral points to).
struct JoinView: View {
    @Environment(AppModel.self) private var model

    private var joinURL: URL {
        model.config?.links.join ?? APIClient.configuredBaseURL.appending(path: "join")
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    if model.isSignedIn {
                        invite
                    }
                    CouncilBanner(title: "Join the Knights", subtitle: "Charity · Unity · Fraternity · Patriotism")
                    Text("Catholic men 18 and older are invited to join the Cathedral Knights at \(model.config?.council.parish ?? "the Cathedral of the Holy Spirit"). Serve your parish, grow in faith and stand with your brothers. Your family is protected and supported along the way.")
                        .font(.subheadline)
                    JoinLinksView(newMemberURL: model.config?.links.joinNew ?? JoinLinks.newMember,
                                  transferURL: model.config?.links.joinTransfer ?? JoinLinks.transfer)
                        .padding()
                        .background(.background.secondary, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                }
                .padding()
            }
            .navigationTitle("Join")
            .navigationBarTitleDisplayMode(.inline)
        }
    }

    private var invite: some View {
        VStack(spacing: 12) {
            Text("Invite a man to join").font(.title3.bold())
            Text("Have him scan this with his iPhone camera. Tap to Join opens instantly, with no app to download.")
                .font(.subheadline).foregroundStyle(.secondary).multilineTextAlignment(.center)
            QRCodeView(text: joinURL.appending(queryItems: [URLQueryItem(name: "src", value: "qr")]).absoluteString)
                .frame(width: 200, height: 200)
                .padding(12)
                .background(.white, in: RoundedRectangle(cornerRadius: 12))
            ShareLink(item: joinURL, subject: Text("Join the Cathedral Knights"),
                      message: Text("I'd love for you to join the Knights of Columbus at the Cathedral. Tap to join:")) {
                Label("Share invite link", systemImage: "square.and.arrow.up")
            }
            .buttonStyle(.bordered)
        }
        .frame(maxWidth: .infinity)
        .padding()
        .background(Theme.gold.opacity(0.15), in: RoundedRectangle(cornerRadius: 16, style: .continuous))
    }
}
