import SwiftUI

/// About tab: the installed version and build, helpful links and a little background, like the About screens in
/// the council's family apps. Shared by the iPhone, iPad and Mac apps.
struct AboutView: View {
    @Environment(AppModel.self) private var model

    private static let appStoreID = "6846265898"
    private static let repo = "https://github.com/BisMan-Catholic/CathedralKnights"

    private var privacyURL: URL {
        model.config?.links.privacy ?? APIClient.configuredBaseURL.appending(path: "privacy")
    }

    var body: some View {
        TabStack {
            Form {
                Section {
                    VStack(spacing: 8) {
                        Image("EmblemCouncil")
                            .resizable()
                            .scaledToFit()
                            .frame(width: 88, height: 88)
                            .accessibilityHidden(true)
                        Text("Cathedral Knights").font(.title2.bold())
                        Text(AppVersion.line)
                            .font(.subheadline).foregroundStyle(.secondary)
                            .textSelection(.enabled)
                            .accessibilityIdentifier("aboutVersion")
                        Text("The Knights of Columbus Council 6540 app.")
                            .font(.footnote).foregroundStyle(.secondary)
                            .multilineTextAlignment(.center)
                    }
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 8)
                }

                Section("This Device") {
                    LabeledContent("Version", value: AppVersion.version)
                    LabeledContent("Build", value: AppVersion.build)
                    LabeledContent("Member", value: model.isSignedIn ? "Signed in" : "Not signed in")
                    LabeledContent("Server", value: APIClient.configuredBaseURL.host() ?? APIClient.configuredBaseURL.absoluteString)
                    LabeledContent("System", value: AppVersion.system)
                }

                Section {
                    Link(destination: URL(string: "\(Self.repo)#getting-started")!) {
                        Label("How to Use Cathedral Knights", systemImage: "questionmark.circle")
                    }
                    Link(destination: URL(string: "\(Self.repo)/releases")!) {
                        Label("What's New", systemImage: "sparkles")
                    }
                    Link(destination: URL(string: "\(Self.repo)/issues/new?body=" + feedbackBody)!) {
                        Label("Report a Problem or Suggest an Idea", systemImage: "exclamationmark.bubble")
                    }
                    Link(destination: URL(string: "https://apps.apple.com/app/id\(Self.appStoreID)?action=write-review")!) {
                        Label("Rate Cathedral Knights", systemImage: "star")
                    }
                    ShareLink(item: URL(string: "https://apps.apple.com/app/id\(Self.appStoreID)")!,
                              message: Text("The Cathedral Knights app has our council's calendar, news and membership card. It's free:")) {
                        Label("Tell a Brother Knight", systemImage: "square.and.arrow.up")
                    }
                } header: {
                    Text("Help & Feedback")
                } footer: {
                    Text("Problem reports are public, so please leave out member numbers and other personal details.")
                }

                Section {
                    Link(destination: privacyURL) {
                        Label("Privacy Policy", systemImage: "hand.raised")
                    }
                    Link(destination: URL(string: Self.repo)!) {
                        Label("Source Code", systemImage: "chevron.left.forwardslash.chevron.right")
                    }
                } header: {
                    Text("Privacy")
                } footer: {
                    Text("Cathedral Knights has no ads, analytics or tracking. Your membership card and dues come from the council's own server, and event reminders stay on this device.")
                }

                Section {
                    Text("Cathedral Knights brings the council's calendar, officers' messages, news, membership cards and dues together for Brother Knights, their families and men thinking about joining.")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                } header: {
                    Text("About the App")
                } footer: {
                    Text("Made for Knights of Columbus Council 6540 · Free, with no in-app purchases")
                }
            }
            .formStyle(.grouped)
            .navigationTitle("About")
        }
    }

    /// Prefills a GitHub issue with the version, so reports say which build they're about.
    private var feedbackBody: String {
        let text = "\n\n---\nCathedral Knights \(AppVersion.version) (\(AppVersion.build)), \(AppVersion.system)"
        return text.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? ""
    }
}
