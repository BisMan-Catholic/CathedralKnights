import SwiftUI
import WidgetKit

/// Apple Watch complications. They use the iPhone's Lock Screen widget code and read what the Watch app
/// shares through its own App Group, fetching the public calendar themselves when it's stale.
@main
struct CathedralKnightsWatchWidgets: WidgetBundle {
    var body: some Widget {
        WatchNextEventWidget()
        NextMeetingWidget()
    }
}

/// The next event, as a block or one line on the watch face.
struct WatchNextEventWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: WidgetKind.nextEvent, provider: CouncilProvider()) { entry in
            WatchNextEventView(entry: entry)
        }
        .configurationDisplayName("Next Event")
        .description("The next council or parish event.")
        .supportedFamilies([.accessoryRectangular, .accessoryInline])
    }
}

struct WatchNextEventView: View {
    @Environment(\.widgetFamily) private var family
    let entry: CouncilEntry

    var body: some View {
        NextEventAccessoryView(entry: entry)
            .widgetURL(AppLink.calendar.url)
            .councilBackground(family)
    }
}
