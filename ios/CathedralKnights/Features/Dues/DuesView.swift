import SwiftUI

/// Dues: when the member's dues are paid through, and whether he pays them automatically.
/// Recurring members get a link to manage the payment on the council website; everyone else gets Pay Dues Online.
struct DuesView: View {
    @Environment(AppModel.self) private var model
    @State private var safariURL: URL?

    var body: some View {
        NavigationStack {
            List {
                if let member = model.member, model.isSignedIn {
                    memberSections(member)
                } else {
                    signedOutSections
                }
            }
            .navigationTitle("Dues")
            .refreshable { await model.refreshMember() }
            .sheet(item: $safariURL) { SafariView(url: $0).ignoresSafeArea() }
        }
    }

    private var payURL: URL? { model.config?.links.dues }

    /// Older servers don't send managePayments; fall back to the same page on the council website.
    private var manageURL: URL? {
        model.config?.links.managePayments ?? model.config?.council.website.appending(path: "payments")
    }

    // MARK: Signed in

    @ViewBuilder private func memberSections(_ member: MemberProfile) -> some View {
        let paidThrough = String(member.duesPaidThrough)
        Section {
            HStack(spacing: 12) {
                Image(systemName: member.duesCurrent ? "checkmark.seal.fill" : "exclamationmark.triangle.fill")
                    .font(.title)
                    .foregroundStyle(member.duesCurrent ? .green : Theme.red)
                VStack(alignment: .leading, spacing: 2) {
                    Text("Paid through December 31, \(paidThrough)").font(.headline)
                    Text(member.duesCurrent ? "In good standing" : "Dues not current")
                        .font(.subheadline).foregroundStyle(.secondary)
                }
            }
            .padding(.vertical, 4)
            .accessibilityElement(children: .combine)
        }

        if member.paysRecurringDues {
            Section {
                Label("You pay your dues automatically", systemImage: "arrow.triangle.2.circlepath")
                if member.duesCurrent {
                    LabeledContent("Next payment", value: "January 1, \(String(member.duesPaidThrough + 1))")
                }
                if let manageURL {
                    Button("Manage Recurring Payment") { safariURL = manageURL }
                }
            } header: {
                Text("Recurring payment")
            } footer: {
                Text("After the first payment, recurring dues come out on January 1 each year. Manage opens the council website, where you sign in to change or cancel your payment.")
            }
            if !member.duesCurrent {
                unpaidSection(member)
            }
        } else if member.duesCurrent {
            Section {
                Text("You're all set for \(paidThrough). Pay online when it's time to renew.")
                if let payURL {
                    Button("Pay Dues Online") { safariURL = payURL }
                }
            } header: {
                Text("Pay your dues")
            } footer: {
                Text("The Financial Secretary records each payment, and your card updates itself.")
            }
        } else {
            unpaidSection(member)
        }
    }

    private func unpaidSection(_ member: MemberProfile) -> some View {
        Section {
            Text(model.duesMessage ?? "Our records show your dues paid through \(String(member.duesPaidThrough)).")
            if let payURL {
                Button("Pay Dues Online") { safariURL = payURL }
            }
        } header: {
            Text("Pay your dues")
        } footer: {
            Text("The Financial Secretary records each payment, and your card updates itself.")
        }
    }

    // MARK: Signed out

    @ViewBuilder private var signedOutSections: some View {
        Section {
            VStack(alignment: .leading, spacing: 8) {
                Image(systemName: "creditcard.fill").font(.largeTitle).foregroundStyle(Theme.navy)
                Text("See your dues").font(.title3.bold())
                Text("Sign in with your member number and last name to see when your dues are paid through and whether you pay them automatically.")
                    .font(.subheadline).foregroundStyle(.secondary)
            }
            .padding(.vertical, 6)
            Button("Sign In") { model.selectedTab = .card }
        }
        if let payURL {
            Section {
                Button("Pay Dues Online") { safariURL = payURL }
            }
        }
    }
}
