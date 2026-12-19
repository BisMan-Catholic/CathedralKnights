import SwiftUI
import WidgetKit

@main
struct CathedralKnightsWidgets: WidgetBundle {
    var body: some Widget {
        NextEventWidget()
        #if os(iOS)
        NextMeetingWidget() // Lock Screen only
        #endif
        LatestMessageWidget()
        MemberCardWidget()
        CouncilOverviewWidget()
    }
}
