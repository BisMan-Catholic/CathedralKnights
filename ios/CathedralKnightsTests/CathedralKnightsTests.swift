import XCTest
@testable import CathedralKnights

final class CathedralKnightsTests: XCTestCase {
    private let json = """
    {"generatedAt":"2026-12-11T18:00:00.000Z","timeZone":"America/Chicago","events":[
     {"id":"2@x@2026-12-18T01:00:00.000Z","uid":"2@x","title":"Monthly Council Meeting","start":"2026-12-18T01:00:00.000Z",
      "end":"2026-12-18T02:00:00.000Z","allDay":false,"location":"","description":"Attend in person or online",
      "url":"https://cathedralknights.church/calendar","meetingUrl":"https://meet.google.com/abc-defg-hij","category":"meeting","recurring":true},
     {"id":"1@x@2026-12-17T02:30:00.000Z","uid":"1@x","title":"Dads in Prayer","start":"2026-12-17T02:30:00.000Z",
      "end":"2026-12-17T03:00:00.000Z","allDay":false,"location":"","description":"","url":null,"meetingUrl":null,
      "category":"mensGroup","recurring":true}]}
    """

    private func events() throws -> [CalendarEvent] {
        try APIClient.decoder.decode(EventsResponse.self, from: Data(json.utf8)).events
    }

    func testDecodesServerEvents() throws {
        let e = try events()
        XCTAssertEqual(e.count, 2)
        XCTAssertEqual(e[0].category, .meeting)
        XCTAssertEqual(e[0].meetingUrl?.host(), "meet.google.com")
    }

    func testTapToJoinWindow() throws {
        let meeting = try events()[0]
        XCTAssertFalse(meeting.isJoinable(at: meeting.start.addingTimeInterval(-16 * 60)))
        XCTAssertTrue(meeting.isJoinable(at: meeting.start.addingTimeInterval(-10 * 60)))
        XCTAssertTrue(meeting.isJoinable(at: meeting.end))
        XCTAssertFalse(meeting.isJoinable(at: meeting.end.addingTimeInterval(1)))
    }

    func testRemindersFollowCategoriesAndPins() throws {
        let e = try events()
        let now = ISO8601DateFormatter().date(from: "2026-12-11T18:00:00Z")!
        var prefs = ReminderPreferences()
        var plan = ReminderScheduler.plan(events: e, prefs: prefs, now: now)
        XCTAssertEqual(plan.map(\.title), ["Monthly Council Meeting"]) // men's groups are off by default
        XCTAssertEqual(plan[0].fireDate, e[0].start.addingTimeInterval(-3600))
        XCTAssertTrue(plan[0].body.contains("tap to join"))

        prefs.pinnedEventUIDs.insert("1@x")
        prefs.dayBefore = true
        plan = ReminderScheduler.plan(events: e, prefs: prefs, now: now)
        XCTAssertEqual(plan.count, 4)

        prefs.enabled = false
        XCTAssertTrue(ReminderScheduler.plan(events: e, prefs: prefs, now: now).isEmpty)
    }
}
