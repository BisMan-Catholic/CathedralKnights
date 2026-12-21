import SwiftUI

/// The member's card details, sent from the iPhone after signing in on its Card tab.
struct CardPage: View {
    @EnvironmentObject private var model: WatchModel

    var body: some View {
        ScrollView {
            if let member = model.member {
                MemberCardView(member: member)
            } else {
                signedOut
            }
        }
        .navigationTitle("Card")
        .accessibilityIdentifier("card-page")
    }

    private var signedOut: some View {
        VStack(spacing: 8) {
            Image(systemName: "person.text.rectangle.fill")
                .font(.title2)
                .foregroundStyle(Theme.gold)
            Text("Your card")
                .font(.headline)
            Text("Sign in on the Card tab of Cathedral Knights on your iPhone, and your card shows up here.")
                .font(.footnote)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
        }
        .frame(maxWidth: .infinity)
    }
}

struct MemberCardView: View {
    let member: WidgetMember

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                Image("EmblemCouncil")
                    .resizable()
                    .scaledToFit()
                    .frame(width: 34, height: 34)
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 0) {
                    Text("Council \(member.councilNumber)".uppercased())
                        .font(.caption2.weight(.bold))
                        .foregroundStyle(Theme.gold)
                    if !member.degreeTitle.isEmpty {
                        Text("\(member.degreeTitle) Degree")
                            .font(.caption2)
                            .foregroundStyle(.secondary)
                    }
                }
            }

            Text(member.name)
                .font(.headline)
                .lineLimit(2)
                .minimumScaleFactor(0.8)

            // A member who's behind gets no card until he pays or taps "I just paid my dues" on his iPhone.
            if member.duesCurrent {
                VStack(alignment: .leading, spacing: 0) {
                    Text("MEMBER NUMBER")
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                    Text(member.memberNumber)
                        .font(.title3.weight(.semibold).monospacedDigit())
                }
                .accessibilityElement(children: .combine)
            }

            Label(member.duesCurrent ? "In good standing" : "Dues paid through \(String(member.duesPaidThrough))",
                  systemImage: member.duesCurrent ? "checkmark.seal.fill" : "exclamationmark.triangle.fill")
                .font(.footnote.weight(.semibold))
                .foregroundStyle(member.duesCurrent ? Color.green : Theme.red)
            if member.duesCurrent {
                Text("Dues paid through \(String(member.duesPaidThrough))")
                    .font(.caption2)
                    .foregroundStyle(.secondary)
            }

            Text(member.duesCurrent
                 ? "A card you add to Apple Wallet on your iPhone is in Wallet on your watch too."
                 : "Your card is on hold until your dues are paid. Open Cathedral Knights on your iPhone to pay, or to tap I just paid my dues.")
                .font(.caption2)
                .foregroundStyle(.secondary)
                .padding(.top, 4)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}
