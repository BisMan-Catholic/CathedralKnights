import SwiftUI
import WidgetKit

// MARK: Latest council message

struct LatestMessageWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: WidgetKind.latestMessage, provider: CouncilProvider()) { entry in
            LatestMessageView(entry: entry)
        }
        .configurationDisplayName("Council Message")
        .description("The newest message from the council's officers.")
        .supportedFamilies([.systemSmall, .systemMedium])
    }
}

struct LatestMessageView: View {
    @Environment(\.widgetFamily) private var family
    let entry: CouncilEntry

    private var message: WidgetMessage? { entry.snapshot.messages.first }

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack {
                Label("FROM THE COUNCIL", systemImage: "bubble.left.and.bubble.right.fill")
                    .font(.caption2.weight(.bold))
                    .foregroundStyle(Theme.gold)
                    .lineLimit(1)
                Spacer(minLength: 0)
                if family != .systemSmall, let message {
                    Text(postedText(message)).font(.caption2).foregroundStyle(.white.opacity(0.7))
                }
            }
            if let message {
                Text(message.title)
                    .font(.headline)
                    .foregroundStyle(.white)
                    .lineLimit(family == .systemSmall ? 2 : 1)
                Text(message.body)
                    .font(.subheadline)
                    .foregroundStyle(.white.opacity(0.85))
                    .lineLimit(family == .systemSmall ? 2 : 3)
                Spacer(minLength: 0)
                Text(family == .systemSmall ? postedText(message) : (message.author ?? "Council officers"))
                    .font(.caption2)
                    .foregroundStyle(.white.opacity(0.7))
                    .lineLimit(1)
            } else {
                Spacer(minLength: 0)
                Text("No messages yet").font(.subheadline).foregroundStyle(.white.opacity(0.85))
                Spacer(minLength: 0)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .widgetURL(AppLink.messages(id: message?.id).url)
        .councilBackground(family)
    }

    private func postedText(_ message: WidgetMessage) -> String {
        WidgetSchedule.dayLabel(for: message.postedAt, relativeTo: entry.date) == "Today"
            ? message.postedAt.timeString()
            : message.postedAt.formatted(.dateTime.month(.abbreviated).day())
    }
}

// MARK: Member card

struct MemberCardWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: WidgetKind.memberCard, provider: CouncilProvider()) { entry in
            MemberCardWidgetView(entry: entry)
        }
        .configurationDisplayName("Membership Card")
        .description("Your name, member number and degree. Tap to open your card in Apple Wallet.")
        .supportedFamilies([.systemSmall, .systemMedium])
    }
}

struct MemberCardWidgetView: View {
    @Environment(\.widgetFamily) private var family
    let entry: CouncilEntry

    var body: some View {
        Group {
            if let member = entry.snapshot.member {
                // A member who's behind gets no card until he pays or taps "I just paid my dues" in the app.
                if !member.duesCurrent { onHold(member) }
                else if family == .systemMedium { medium(member) } else { small(member) }
            } else {
                signedOut
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .widgetURL((showsCard ? AppLink.wallet : AppLink.card).url)
        .councilBackground(family, showsCard ? Theme.councilCard : Theme.navy)
    }

    private var showsCard: Bool { entry.snapshot.member?.duesCurrent == true }

    private func onHold(_ member: WidgetMember) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Image(systemName: "creditcard.trianglebadge.exclamationmark").font(.title2).foregroundStyle(Theme.gold)
            Spacer(minLength: 0)
            Text("Card on hold").font(.headline).foregroundStyle(.white)
            Text("Dues paid through \(String(member.duesPaidThrough)). Tap to pay, or to say you just paid.")
                .font(.caption)
                .foregroundStyle(.white.opacity(0.8))
        }
    }

    private func small(_ member: WidgetMember) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack(alignment: .top) {
                Text("Knights of\nColumbus").font(.caption2.weight(.semibold))
                Spacer(minLength: 0)
                emblem(34)
            }
            Spacer(minLength: 0)
            Text(member.name)
                .font(.headline)
                .lineLimit(2)
                .minimumScaleFactor(0.7)
            label("MEMBER NO")
            Text(member.memberNumber).font(.subheadline.monospacedDigit()).privacySensitive()
            Text("\(member.degreeTitle) Degree").font(.caption).foregroundStyle(.black.opacity(0.6))
        }
        .foregroundStyle(.black)
        .accessibilityElement(children: .combine)
    }

    private func medium(_ member: WidgetMember) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .top) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Knights of Columbus").font(.subheadline.weight(.semibold))
                    label("MEMBER")
                    Text(member.name).font(.title3).lineLimit(1).minimumScaleFactor(0.7)
                }
                Spacer(minLength: 0)
                emblem(48)
            }
            Spacer(minLength: 0)
            HStack(alignment: .bottom) {
                field("MEMBER NO", member.memberNumber, sensitive: true)
                Spacer()
                field("COUNCIL NO", member.councilNumber)
                Spacer()
                field("DEGREE", member.degreeTitle)
            }
        }
        .foregroundStyle(.black)
        .accessibilityElement(children: .combine)
    }

    private var signedOut: some View {
        VStack(alignment: .leading, spacing: 6) {
            Image(systemName: "person.text.rectangle.fill").font(.title2).foregroundStyle(Theme.gold)
            Spacer(minLength: 0)
            Text("Membership Card").font(.headline).foregroundStyle(.white)
            Text("Sign in on the Card tab to show your card here.")
                .font(.caption)
                .foregroundStyle(.white.opacity(0.8))
        }
    }

    private func emblem(_ size: CGFloat) -> some View {
        Image("EmblemCouncil")
            .resizable()
            .scaledToFit()
            .frame(width: size, height: size)
            .accessibilityHidden(true)
    }

    private func label(_ text: String) -> some View {
        Text(text).font(.system(.caption2, design: .monospaced).weight(.semibold)).foregroundStyle(Theme.cardLabel)
    }

    private func field(_ title: String, _ value: String, sensitive: Bool = false) -> some View {
        VStack(alignment: .leading, spacing: 1) {
            label(title)
            Text(value).font(.subheadline.monospacedDigit()).lineLimit(1).privacySensitive(sensitive)
        }
    }
}
