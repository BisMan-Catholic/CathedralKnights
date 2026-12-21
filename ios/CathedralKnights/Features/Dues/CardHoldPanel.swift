import SwiftUI

/// Shown in place of the membership card while a member's dues are behind: why the card is held, what he owes,
/// Pay Dues Online and "I just paid my dues".
struct CardHoldPanel: View {
    @Environment(AppModel.self) private var model
    let member: MemberProfile
    let pay: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Label("Your card is on hold", systemImage: "creditcard.trianglebadge.exclamationmark")
                .font(.headline)
                .foregroundStyle(Theme.red)
            Text(model.duesMessage ?? "Our records show your dues paid through \(String(member.duesPaidThrough)). Your card will be ready once your dues are paid.")
                .font(.subheadline)
            if let balance = member.owedBalance {
                LabeledContent("Balance due", value: balance.formatted(.currency(code: "USD")))
                    .font(.subheadline.weight(.semibold))
            }
            Button("Pay Dues Online", action: pay)
                .buttonStyle(.borderedProminent)
                .tint(Theme.navy)
            ClaimDuesPaidButton(member: member)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(14)
        .background(Theme.red.opacity(0.08), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
    }
}

/// "I just paid my dues": makes the card good for the council's grace period while the Financial Secretary records the
/// payment. Offered once for each year he owes, and only when the council sets a grace period.
struct ClaimDuesPaidButton: View {
    @Environment(AppModel.self) private var model
    let member: MemberProfile
    @State private var confirming = false
    @State private var busy = false
    @State private var error: String?

    private var days: String {
        let n = member.graceDays ?? 0
        return n == 1 ? "1 day" : "\(n) days"
    }

    var body: some View {
        if member.canSayDuesPaid {
            VStack(alignment: .leading, spacing: 6) {
                Button {
                    confirming = true
                } label: {
                    HStack(spacing: 6) {
                        if busy { ProgressView() }
                        Text("I just paid my dues")
                    }
                }
                .buttonStyle(.bordered)
                .disabled(busy)
                Text("Already paid? Your card works for \(days) while the Financial Secretary records your payment.")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                if let error {
                    Text(error).font(.footnote).foregroundStyle(Theme.red)
                }
            }
            .confirmationDialog("Did you just pay your dues?", isPresented: $confirming, titleVisibility: .visible) {
                Button("Yes, I Paid My Dues") { Task { await claim() } }
                Button("Cancel", role: .cancel) {}
            } message: {
                Text("Your card will work for \(days) while your payment is recorded. You can do this once for each year of dues.")
            }
        }
    }

    private func claim() async {
        busy = true
        error = nil
        defer { busy = false }
        do {
            try await model.claimDuesPaid()
        } catch {
            self.error = error.localizedDescription
            await model.refreshMember()
        }
    }
}
