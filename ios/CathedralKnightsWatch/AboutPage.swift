import SwiftUI

/// The last page: the version and build installed on the Watch, which can differ from the iPhone's while an update
/// is still on its way to the Watch.
struct AboutPage: View {
    @EnvironmentObject private var model: WatchModel

    var body: some View {
        ScrollView {
            VStack(spacing: 10) {
                Image("EmblemCouncil")
                    .resizable()
                    .scaledToFit()
                    .frame(width: 44, height: 44)
                    .accessibilityHidden(true)
                Text("Cathedral Knights")
                    .font(.headline)
                Text(AppVersion.line)
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .accessibilityIdentifier("aboutVersion")

                VStack(spacing: 6) {
                    row("Version", AppVersion.version)
                    row("Build", AppVersion.build)
                    row("Card", model.member == nil ? "Not on Watch" : "On Watch")
                    row("System", AppVersion.system)
                }
                .padding(.top, 4)

                Text("Knights of Columbus Council 6540")
                    .font(.caption2)
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
                    .padding(.top, 4)
            }
            .frame(maxWidth: .infinity)
        }
        .navigationTitle("About")
        .accessibilityIdentifier("about-page")
    }

    private func row(_ label: String, _ value: String) -> some View {
        HStack {
            Text(label).foregroundStyle(.secondary)
            Spacer()
            Text(value).multilineTextAlignment(.trailing)
        }
        .font(.footnote)
        .accessibilityElement(children: .combine)
    }
}
