import SwiftUI
import WidgetKit

/// Large widget combining what's coming up, the newest council message and the member's dues. On the Mac's
/// wide extra-large size, the events take the left half and the message and dues the right.
struct CouncilOverviewWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: WidgetKind.overview, provider: CouncilProvider()) { entry in
            CouncilOverviewView(entry: entry)
        }
        .configurationDisplayName("Council at a Glance")
        .description("Upcoming events, the newest council message and your dues, together.")
        .supportedFamilies([.systemLarge] + WidgetFamily.portraitSizes + WidgetFamily.macWideSizes)
    }
}

struct CouncilOverviewView: View {
    @Environment(\.widgetFamily) private var family
    let entry: CouncilEntry

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                Image("EmblemCouncil").resizable().scaledToFit().frame(width: 22, height: 22).accessibilityHidden(true)
                Text("Council \(entry.snapshot.council)").font(.headline).foregroundStyle(.white)
                Spacer()
                Text("Knights of Columbus").font(.caption).foregroundStyle(.white.opacity(0.7))
            }
            if family.isMacWide {
                HStack(alignment: .top, spacing: 8) {
                    events
                    VStack(spacing: 8) {
                        message
                        dues
                    }
                }
            } else {
                events
                message
                dues
            }
            Spacer(minLength: 0)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .widgetURL(AppLink.calendar.url)
        .councilBackground(family)
    }

    private var events: some View {
        // The tall and wide extra-large sizes have room for twice as many events.
        let roomy = family.isExtraLargePortrait || family.isMacWide
        let upcoming = Array(WidgetSchedule.upcoming(entry.snapshot.events, at: entry.date).prefix(roomy ? 7 : 3))
        return Link(destination: AppLink.calendar.url) {
            panel("COMING UP", symbol: "calendar", fillsHeight: family.isMacWide) {
                if upcoming.isEmpty {
                    Text("Nothing on the calendar yet").font(.subheadline).foregroundStyle(.white.opacity(0.85))
                } else {
                    ForEach(upcoming) { event in
                        HStack(spacing: 8) {
                            Text(WidgetSchedule.dayLabel(for: event.start, relativeTo: entry.date))
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(Theme.gold)
                                .frame(width: 74, alignment: .leading)
                                .lineLimit(1)
                                .minimumScaleFactor(0.8)
                            Text(event.title).font(.subheadline.weight(.semibold)).foregroundStyle(.white).lineLimit(1)
                            Spacer(minLength: 4)
                            Text(event.isHappening(at: entry.date) ? "Now" : event.timeText)
                                .font(.caption)
                                .foregroundStyle(.white.opacity(0.75))
                                .lineLimit(1)
                        }
                        .accessibilityElement(children: .combine)
                    }
                }
            }
        }
    }

    private var message: some View {
        let newest = entry.snapshot.messages(at: entry.date).first
        return Link(destination: AppLink.messages(id: newest?.id).url) {
            panel("FROM THE COUNCIL", symbol: "bubble.left.and.bubble.right.fill", fillsHeight: family.isMacWide) {
                if let newest {
                    Text(newest.title).font(.subheadline.weight(.semibold)).foregroundStyle(.white).lineLimit(1)
                    Text(newest.body).font(.caption).foregroundStyle(.white.opacity(0.8)).lineLimit(family.isExtraLargePortrait || family.isMacWide ? 5 : 2)
                } else {
                    Text("No messages yet").font(.subheadline).foregroundStyle(.white.opacity(0.85))
                }
            }
        }
    }

    private var dues: some View {
        let member = entry.snapshot.member
        return Link(destination: (member == nil ? AppLink.card : AppLink.dues).url) {
            panel("DUES", symbol: "creditcard.fill") {
                if let member {
                    HStack(spacing: 8) {
                        Image(systemName: member.duesCurrent ? "checkmark.seal.fill" : "exclamationmark.triangle.fill")
                            .foregroundStyle(member.duesCurrent ? Color.green : Theme.red)
                        VStack(alignment: .leading, spacing: 1) {
                            Text("Paid through \(String(member.duesPaidThrough))")
                                .font(.subheadline.weight(.semibold))
                                .foregroundStyle(.white)
                            Text(duesDetail(member)).font(.caption).foregroundStyle(.white.opacity(0.8)).lineLimit(1)
                        }
                    }
                    .accessibilityElement(children: .combine)
                } else {
                    Text("Sign in on the Card tab to see your dues.").font(.subheadline).foregroundStyle(.white.opacity(0.85))
                }
            }
        }
    }

    private func duesDetail(_ member: WidgetMember) -> String {
        if let next = member.nextRecurringPayment { return "Paid automatically · next on January 1, \(String(next))" }
        if member.duesCurrent { return "In good standing" }
        return "Dues not current · tap to pay"
    }

    /// A titled box. In the wide size, the events and message boxes stretch so the two columns line up.
    private func panel<Content: View>(_ title: String, symbol: String, fillsHeight: Bool = false,
                                      @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Label(title, systemImage: symbol)
                .font(.caption2.weight(.bold))
                .foregroundStyle(Theme.gold)
            content()
        }
        .frame(maxWidth: .infinity, maxHeight: fillsHeight ? CGFloat.infinity : nil, alignment: .topLeading)
        .padding(8)
        .background(.white.opacity(0.08), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
    }
}
