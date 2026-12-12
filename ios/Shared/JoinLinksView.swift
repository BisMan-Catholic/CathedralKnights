import SwiftUI

/// Tap to Join, shared by the app's Join tab and the App Clip: two choices that open the
/// council website's own registration forms.
struct JoinLinksView: View {
    /// From /api/config when available; the App Clip uses the defaults.
    var newMemberURL: URL = JoinLinks.newMember
    var transferURL: URL = JoinLinks.transfer
    @Environment(\.openURL) private var openURL

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Button { openURL(newMemberURL) } label: {
                choice(title: "I'm new to the Knights", detail: "Register as a new Knight", symbol: "person.badge.plus")
            }
            .buttonStyle(.borderedProminent)
            .tint(Theme.navy)

            Button { openURL(transferURL) } label: {
                choice(title: "I'm transferring", detail: "Already a Knight? Move your membership to Council 6540", symbol: "arrow.left.arrow.right")
            }
            .buttonStyle(.bordered)
            .tint(Theme.navy)

            Text("Both open the registration form on cathedralknights.church. A Brother Knight will follow up with next steps.")
                .font(.caption)
                .foregroundStyle(.secondary)
        }
    }

    private func choice(title: String, detail: String, symbol: String) -> some View {
        HStack(spacing: 12) {
            Image(systemName: symbol).font(.title3).frame(width: 28)
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.headline)
                Text(detail).font(.caption).opacity(0.85).multilineTextAlignment(.leading)
            }
            Spacer(minLength: 0)
            Image(systemName: "arrow.up.right.square")
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.vertical, 8)
    }
}

enum JoinLinks {
    static let newMember = URL(string: "https://cathedralknights.church/new")!
    static let transfer = URL(string: "https://cathedralknights.church/transfer")!
}
