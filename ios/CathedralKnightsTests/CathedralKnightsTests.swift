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

    func testTabOrderFillsInMissingTabs() {
        // A saved order from an older version, with a duplicate, keeps the member's choices first.
        let order = AppTab.normalized([.card, .messages, .card])
        XCTAssertEqual(Array(order.prefix(2)), [.card, .messages])
        XCTAssertEqual(Set(order), Set(AppTab.defaultOrder))
        XCTAssertEqual(order.count, AppTab.defaultOrder.count)
    }

    func testNewsHasItsOwnTabAfterTheFirstFour() {
        // News comes after Card, so the iPhone tab bar's first four stay Home, Calendar, Messages and Card.
        XCTAssertEqual(Array(AppTab.defaultOrder.prefix(5)), [.home, .calendar, .messages, .card, .news])
        XCTAssertEqual(AppTab.news.title, "News")
    }

    func testMessagesCarryTheirExpiryAndDropOnceExpired() throws {
        let json = """
        {"messages":[
         {"id":2,"title":"Fish Fry","body":"Friday at 5","link":null,"author":"Grand Knight","postedAt":"2026-12-12T14:00:00.000Z","expiresAt":"2026-12-19T06:00:00.000Z"},
         {"id":1,"title":"Welcome","body":"Hello","link":null,"author":null,"postedAt":"2026-12-01T14:00:00.000Z"}]}
        """
        let messages = try APIClient.decoder.decode(MessagesResponse.self, from: Data(json.utf8)).messages
        XCTAssertEqual(messages[0].expiresAt, date("2026-12-19T06:00:00Z"))
        XCTAssertNil(messages[1].expiresAt)
        XCTAssertTrue(messages[0].isLive(at: date("2026-12-18T12:00:00Z")))
        XCTAssertFalse(messages[0].isLive(at: date("2026-12-19T06:00:00Z")))
        XCTAssertTrue(messages[1].isLive(at: date("2030-01-01T00:00:00Z")))

        var snapshot = WidgetSnapshot(councilNumber: "6540")
        snapshot.setMessages(messages.map(WidgetMessage.init), at: date("2026-12-18T12:00:00Z"))
        XCTAssertEqual(snapshot.messages.map(\.id), [2, 1])
        XCTAssertEqual(snapshot.messages(at: date("2026-12-20T12:00:00Z")).map(\.id), [1])
        let decoded = try APIClient.decoder.decode(WidgetSnapshot.self, from: APIClient.encoder.encode(snapshot))
        XCTAssertEqual(decoded.messages.first?.expiresAt, date("2026-12-19T06:00:00Z"))
    }

    func testPinnedMessagesComeFirstAndWidgetsKeepOnesForSomeMembers() throws {
        let json = """
        {"messages":[
         {"id":3,"title":"Sir Knights","body":"Meet early","link":null,"author":null,"postedAt":"2026-12-10T14:00:00.000Z","expiresAt":null,
          "pinned":true,"limited":true,"imageUrl":"https://example.test/api/display/pictures/4?v=1",
          "event":{"title":"Monthly Council Meeting","start":"2026-12-18T01:00:00.000Z"}},
         {"id":5,"title":"Everyone","body":"Hello","link":null,"author":null,"postedAt":"2026-12-12T14:00:00.000Z","expiresAt":null,"pinned":false,"limited":false,"imageUrl":null,"event":null}]}
        """
        let messages = try APIClient.decoder.decode(MessagesResponse.self, from: Data(json.utf8)).messages
        XCTAssertTrue(messages[0].isPinned)
        XCTAssertEqual(messages[0].imageUrl?.lastPathComponent, "4")
        XCTAssertEqual(messages[0].event, MessageEvent(title: "Monthly Council Meeting", start: date("2026-12-18T01:00:00Z")))
        XCTAssertFalse(messages[1].isPinned)

        let now = date("2026-12-12T15:00:00Z")
        var snapshot = WidgetSnapshot(councilNumber: "6540")
        snapshot.member = WidgetMember(name: "Sample Knight", memberNumber: "1000001", degree: 4, councilNumber: "6540", duesPaidThrough: 2026, duesCurrent: true, recurringDues: false)
        snapshot.setMessages(messages.map(WidgetMessage.init), at: now)
        XCTAssertEqual(snapshot.messages.map(\.id), [3, 5])
        // A widget's own fetch has no session, so the message for some members doesn't come, but its copy stays.
        snapshot.setPublicMessages([WidgetMessage(messages[1])], at: now)
        XCTAssertEqual(snapshot.messages.map(\.id), [3, 5])
        snapshot.member = nil
        snapshot.setPublicMessages([WidgetMessage(messages[1])], at: now)
        XCTAssertEqual(snapshot.messages.map(\.id), [5])
    }

    func testMessageLinksNameEmailAndPhone() {
        XCTAssertEqual(MessagesView.linkTitle(URL(string: "mailto:gk@example.test")!), "Email")
        XCTAssertEqual(MessagesView.linkTitle(URL(string: "tel:+17015550100")!), "Call")
        XCTAssertEqual(MessagesView.linkTitle(URL(string: "https://example.test/x")!), "Open link")
        XCTAssertFalse(URL(string: "mailto:gk@example.test")!.isWebPage)
        XCTAssertTrue(URL(string: "HTTPS://example.test")!.isWebPage)
    }

    func testAboutIsTheLastTabAndJoinsAnOlderSavedOrder() {
        XCTAssertEqual(AppTab.defaultOrder.last, .about)
        XCTAssertEqual(AppTab.about.title, "About")
        // A member who arranged his tabs before About existed gets it at the end, under More on iPhone.
        let order = AppTab.normalized([.card, .home, .calendar, .messages, .news, .dues, .mcgivney, .resources, .join, .officers])
        XCTAssertEqual(order.last, .about)
        XCTAssertTrue(AppTab.about.isShown(to: nil))
    }

    func testAboutShowsTheVersionAndBuild() {
        XCTAssertTrue(AppVersion.line.hasPrefix("Version "))
        XCTAssertTrue(AppVersion.line.contains("(\(AppVersion.build))"))
    }

    func testArrangeTabsIsNeverPartOfASavedOrder() {
        XCTAssertFalse(AppTab.defaultOrder.contains(.arrange))
        XCTAssertFalse(AppTab.normalized([.arrange, .card]).contains(.arrange))
    }

    func testResourcesTabKeepsCouncilLinksAndOpensOthersInSafari() {
        let home = URL(string: "https://cathedralknights.church/resources")!
        func action(_ link: String, mainFrame: Bool = true, tapped: Bool = true) -> ResourcesLinkPolicy.Action {
            ResourcesLinkPolicy.action(for: URL(string: link), home: home, isMainFrame: mainFrame, tapped: tapped)
        }
        // The page itself, and other pages of the council's site, stay in the tab.
        XCTAssertEqual(action(home.absoluteString, tapped: false), .load)
        XCTAssertEqual(action("https://cathedralknights.church/prayer-requests"), .load)
        XCTAssertEqual(action("https://www.cathedralknights.church/calendar"), .load)
        // Other sites open in Safari when tapped, but their players embedded in the page load in place.
        let reflection = URL(string: "https://www.wordonfire.org/reflections/")!
        XCTAssertEqual(action(reflection.absoluteString), .openInSafari(reflection))
        XCTAssertEqual(action("https://www.youtube.com/embed/videoseries", mainFrame: false, tapped: false), .load)
        XCTAssertEqual(action("about:blank", mainFrame: false, tapped: false), .load)
        // Mail and phone links go to their apps, and only when tapped.
        let mail = URL(string: "mailto:council@example.com")!
        XCTAssertEqual(action(mail.absoluteString), .openOutside(mail))
        XCTAssertEqual(action(mail.absoluteString, tapped: false), .ignore)
    }

    func testOngoingMultiDayEventLabel() throws {
        let drive = """
        {"generatedAt":"2026-12-11T18:00:00.000Z","timeZone":"America/Chicago","events":[
         {"id":"d@x","uid":"d@x","title":"Fill the Nativity","start":"2026-11-30T06:00:00.000Z","end":"2026-12-25T06:00:00.000Z",
          "allDay":true,"location":"","description":"","url":null,"meetingUrl":null,"category":"other","recurring":false}]}
        """
        let e = try APIClient.decoder.decode(EventsResponse.self, from: Data(drive.utf8)).events[0]
        let now = ISO8601DateFormatter().date(from: "2026-12-11T18:00:00Z")!
        XCTAssertTrue(e.isOngoing(at: now))
        let label = e.whenLabel(showDate: true, at: now)
        XCTAssertTrue(label.hasPrefix("Ongoing · through"), label)
        XCTAssertTrue(label.contains("24"), label)
        XCTAssertFalse(e.isOngoing(at: ISO8601DateFormatter().date(from: "2026-11-30T12:00:00Z")!))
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

    func testParishEventsAndUnknownCategories() throws {
        let json = """
        {"generatedAt":"2026-12-11T18:00:00.000Z","timeZone":"America/Chicago","events":[
         {"id":"p1@p@2026-12-13T23:30:00.000Z","uid":"p1@p","title":"Parish Movie Night","start":"2026-12-13T23:30:00.000Z",
          "end":"2026-12-14T02:00:00.000Z","allDay":false,"location":"","description":"","url":"https://parish.example.test/events",
          "meetingUrl":"https://meet.google.com/abc-defg-hij","category":"social","recurring":false,"source":"parish"},
         {"id":"9@x@2026-12-15T01:00:00.000Z","uid":"9@x","title":"Something New","start":"2026-12-15T01:00:00.000Z",
          "end":"2026-12-15T02:00:00.000Z","allDay":false,"location":"","description":"","url":null,"meetingUrl":null,
          "category":"somethingNew","recurring":false}]}
        """
        let e = try APIClient.decoder.decode(EventsResponse.self, from: Data(json.utf8)).events
        XCTAssertEqual(e[0].source, .parish)
        XCTAssertEqual(e[0].category, .parish)
        XCTAssertFalse(e[0].isJoinable(at: e[0].start)) // Tap to Join is for council meetings only
        XCTAssertEqual(e[1].source, .council)
        XCTAssertEqual(e[1].category, .other)
        // Parish events don't remind unless the member turns them on.
        let now = ISO8601DateFormatter().date(from: "2026-12-11T18:00:00Z")!
        XCTAssertFalse(ReminderScheduler.plan(events: e, prefs: ReminderPreferences(), now: now).contains { $0.event.source == .parish })
    }

    func testRecurringDuesIsOptional() throws {
        let base = """
        "memberNumber":"1000001","name":"John Q Sample","firstName":"John","lastName":"Sample","degree":3,
        "councilNumber":"6540","assemblyNumber":null,"duesPaidThrough":2026,"validUntil":"2027-01-01T05:59:59.000Z",
        "duesCurrent":true,"passes":["council"]
        """
        // Older servers and profiles cached before this field existed still decode.
        let old = try APIClient.decoder.decode(MemberProfile.self, from: Data("{\(base)}".utf8))
        XCTAssertFalse(old.paysRecurringDues)
        let recurring = try APIClient.decoder.decode(MemberProfile.self, from: Data("{\(base),\"recurringDues\":true}".utf8))
        XCTAssertTrue(recurring.paysRecurringDues)
        // The cached copy round-trips through the app's own encoder.
        let cached = try APIClient.decoder.decode(MemberProfile.self, from: APIClient.encoder.encode(recurring))
        XCTAssertTrue(cached.paysRecurringDues)
    }

    func testCardHeldWhileDuesAreBehind() throws {
        let behind = """
        {"memberNumber":"1000003","name":"Paul M OTesting","firstName":"Paul","lastName":"OTesting","degree":1,
        "councilNumber":"6540","assemblyNumber":null,"duesPaidThrough":2025,"validUntil":"2026-12-31T05:59:59.000Z",
        "duesCurrent":false,"passes":["council"],"duesBalance":42.5,"duesClaim":null,"canClaimDuesPaid":true,"graceDays":31}
        """
        let held = try APIClient.decoder.decode(MemberProfile.self, from: Data(behind.utf8))
        XCTAssertTrue(held.cardOnHold)
        XCTAssertTrue(held.canSayDuesPaid)
        XCTAssertFalse(held.paymentBeingRecorded)
        XCTAssertEqual(held.owedBalance, 42.5)

        // After "I just paid my dues" the card is good for the grace period, and the cached copy keeps the claim.
        let claimed = behind
            .replacingOccurrences(of: "\"duesCurrent\":false", with: "\"duesCurrent\":true")
            .replacingOccurrences(of: "\"duesClaim\":null", with: "\"duesClaim\":{\"claimedAt\":\"2026-12-11T18:00:00.000Z\",\"validUntil\":\"2027-01-12T05:59:59.000Z\"}")
            .replacingOccurrences(of: "\"canClaimDuesPaid\":true", with: "\"canClaimDuesPaid\":false")
        let recording = try APIClient.decoder.decode(MemberProfile.self, from: Data(claimed.utf8))
        XCTAssertFalse(recording.cardOnHold)
        XCTAssertTrue(recording.paymentBeingRecorded)
        XCTAssertFalse(recording.canSayDuesPaid)
        let cached = try APIClient.decoder.decode(MemberProfile.self, from: APIClient.encoder.encode(recording))
        XCTAssertEqual(cached.duesClaim, recording.duesClaim)

        // Older servers send none of it: nothing to offer.
        let old = try APIClient.decoder.decode(MemberProfile.self, from: Data(behind.replacingOccurrences(of: ",\"duesBalance\":42.5,\"duesClaim\":null,\"canClaimDuesPaid\":true,\"graceDays\":31", with: "").utf8))
        XCTAssertTrue(old.cardOnHold)
        XCTAssertFalse(old.canSayDuesPaid)
        XCTAssertNil(old.owedBalance)
    }

    func testOfficersTabOnlyForOfficers() throws {
        let base = """
        "memberNumber":"1000001","name":"John Q Sample","firstName":"John","lastName":"Sample","degree":3,
        "councilNumber":"6540","assemblyNumber":null,"duesPaidThrough":2026,"validUntil":"2027-01-01T05:59:59.000Z",
        "duesCurrent":true,"passes":["council"]
        """
        let member = try APIClient.decoder.decode(MemberProfile.self, from: Data("{\(base)}".utf8))
        let officer = try APIClient.decoder.decode(
            MemberProfile.self, from: Data("{\(base),\"officer\":true,\"officerTitle\":\"Grand Knight, Trustee\"}".utf8))
        // Older servers send no officer field: no Officers tab.
        XCTAssertFalse(member.isOfficer)
        XCTAssertFalse(AppTab.officers.isShown(to: member))
        XCTAssertFalse(AppTab.officers.isShown(to: nil))
        XCTAssertTrue(officer.isOfficer)
        XCTAssertTrue(AppTab.officers.isShown(to: officer))
        XCTAssertEqual(officer.officerTitle, "Grand Knight, Trustee")
        // Every other tab shows to everyone.
        XCTAssertTrue(AppTab.allCases.filter { $0 != .officers }.allSatisfy { $0.isShown(to: nil) })
    }

    func testAssemblyOfficesShowOnlyOnTheAssemblyCard() throws {
        let base = """
        "memberNumber":"1000002","name":"Peter Sample","firstName":"Peter","lastName":"Sample","degree":4,
        "councilNumber":"6540","assemblyNumber":"1234","duesPaidThrough":2026,"validUntil":"2027-01-01T05:59:59.000Z",
        "duesCurrent":true,"passes":["council","assembly"]
        """
        let old = try APIClient.decoder.decode(MemberProfile.self, from: Data("{\(base)}".utf8))
        XCTAssertEqual(old.cardLabel(for: .assembly), "MEMBER")
        let one = try APIClient.decoder.decode(
            MemberProfile.self, from: Data("{\(base),\"assemblyOfficerTitles\":[\"Faithful Navigator\"]}".utf8))
        XCTAssertEqual(one.cardLabel(for: .assembly), "FAITHFUL NAVIGATOR")
        XCTAssertEqual(one.cardLabel(for: .council), "MEMBER")
        let two = try APIClient.decoder.decode(
            MemberProfile.self,
            from: Data("{\(base),\"assemblyOfficerTitles\":[\"Faithful Navigator\",\"Faithful Scribe\"]}".utf8))
        // Too long for the line above his name, so only his highest office shows there.
        XCTAssertEqual(two.cardLabel(for: .assembly), "FAITHFUL NAVIGATOR")
    }

    func testOfficersTabKeepsDashboardPagesAndDownloadsFiles() throws {
        let home = URL(string: "https://cathedralknights.app/admin")!
        XCTAssertTrue(OfficersLinkPolicy.staysInTab(URL(string: "https://cathedralknights.app/admin/roster?q=smith"), home: home))
        XCTAssertTrue(OfficersLinkPolicy.staysInTab(URL(string: "about:blank"), home: home))
        XCTAssertFalse(OfficersLinkPolicy.staysInTab(URL(string: "http://cathedralknights.app/admin"), home: home))
        XCTAssertFalse(OfficersLinkPolicy.staysInTab(URL(string: "https://cathedralknights.church/calendar"), home: home))
        XCTAssertFalse(OfficersLinkPolicy.staysInTab(nil, home: home))

        let csvURL = URL(string: "https://cathedralknights.app/admin/roster.csv")!
        let csv = try XCTUnwrap(HTTPURLResponse(url: csvURL, statusCode: 200, httpVersion: nil,
                                                headerFields: ["Content-Disposition": "attachment; filename=\"roster.csv\""]))
        XCTAssertTrue(OfficersLinkPolicy.isDownload(csv, canShow: true))
        let page = try XCTUnwrap(HTTPURLResponse(url: home, statusCode: 200, httpVersion: nil, headerFields: ["Content-Type": "text/html"]))
        XCTAssertFalse(OfficersLinkPolicy.isDownload(page, canShow: true))
        XCTAssertTrue(OfficersLinkPolicy.isDownload(page, canShow: false))
    }

    // MARK: Widgets

    private func date(_ iso: String) -> Date { ISO8601DateFormatter().date(from: iso)! }

    private func event(_ id: String, _ start: String, _ end: String, allDay: Bool = false,
                       category: EventCategory = .social, source: EventSource = .council) -> WidgetEvent {
        WidgetEvent(id: id, title: id, start: date(start), end: date(end), allDay: allDay, category: category, source: source)
    }

    func testWidgetUpcomingSkipsOngoingDrivesAndPastEvents() {
        // Thursday Dec 17, 2026, 2 PM Central.
        let now = date("2026-12-17T20:00:00Z")
        let events = [
            event("drive", "2026-11-30T06:00:00Z", "2026-12-25T06:00:00Z", allDay: true),
            event("past", "2026-12-17T14:00:00Z", "2026-12-17T15:00:00Z"),
            event("now", "2026-12-17T19:30:00Z", "2026-12-17T21:00:00Z"),
            event("today", "2026-12-17T06:00:00Z", "2026-12-18T06:00:00Z", allDay: true),
            event("meeting", "2026-12-23T01:00:00Z", "2026-12-23T02:30:00Z", category: .meeting),
            event("parish", "2026-12-20T16:00:00Z", "2026-12-20T17:00:00Z", category: .meeting, source: .parish),
            event("later", "2026-12-30T15:00:00Z", "2026-12-30T16:00:00Z"),
        ]
        XCTAssertEqual(WidgetSchedule.upcoming(events, at: now).map(\.id), ["today", "now", "parish", "meeting", "later"])
        // The week runs through Wednesday the 23rd (Central).
        XCTAssertEqual(WidgetSchedule.week(events, at: now).map(\.id), ["today", "now", "parish", "meeting"])
        // Only the council's meetings count for the countdown. 7 PM Tue the 22nd Central is 5 days away.
        let meeting = WidgetSchedule.nextMeeting(events, at: now)
        XCTAssertEqual(meeting?.id, "meeting")
        XCTAssertEqual(meeting.map { WidgetSchedule.daysUntil($0, from: now) }, 5)
        XCTAssertTrue(events[2].isHappening(at: now))
        XCTAssertFalse(["Today", "Tomorrow"].contains(WidgetSchedule.dayLabel(for: events[4].start, relativeTo: now)))
        XCTAssertEqual(WidgetSchedule.dayLabel(for: date("2026-12-18T15:00:00Z"), relativeTo: now), "Tomorrow")
    }

    func testWidgetTimelineRollsOverAtEventsAndMidnight() {
        let now = date("2026-12-17T20:00:00Z")
        let events = [event("now", "2026-12-17T19:30:00Z", "2026-12-17T21:00:00Z"),
                      event("tonight", "2026-12-18T01:00:00Z", "2026-12-18T02:00:00Z")]
        let dates = WidgetSchedule.entryDates(for: events, from: now)
        XCTAssertEqual(dates.first, now)
        XCTAssertEqual(dates, dates.sorted())
        XCTAssertTrue(dates.contains(date("2026-12-17T21:00:00Z")))
        XCTAssertTrue(dates.contains(date("2026-12-18T01:00:00Z")))
        XCTAssertTrue(dates.contains(date("2026-12-18T06:00:00Z"))) // midnight Central
        XCTAssertFalse(dates.contains(date("2026-12-17T19:30:00Z"))) // already started
    }

    func testWidgetSnapshotRoundTripsAndTrims() throws {
        let now = date("2026-12-17T20:00:00Z")
        var snapshot = WidgetSnapshot(councilNumber: "6540")
        snapshot.setEvents([event("b", "2026-12-20T16:00:00Z", "2026-12-20T17:00:00Z"),
                            event("a", "2026-12-18T16:00:00Z", "2026-12-18T17:00:00Z"),
                            event("old", "2026-12-01T16:00:00Z", "2026-12-01T17:00:00Z"),
                            event("far", "2027-06-01T16:00:00Z", "2027-06-01T17:00:00Z")], at: now)
        XCTAssertEqual(snapshot.events.map(\.id), ["a", "b"])
        snapshot.setMessages((1...5).map { WidgetMessage(id: $0, title: "M\($0)", body: "", postedAt: now.addingTimeInterval(Double($0))) })
        XCTAssertEqual(snapshot.messages.map(\.id), [5, 4, 3])
        snapshot.member = WidgetMember(name: "John Q Sample", memberNumber: "1000001", degree: 3, councilNumber: "6540",
                                       duesPaidThrough: 2026, duesCurrent: true, recurringDues: true)
        XCTAssertEqual(snapshot.member?.degreeTitle, "Third")
        XCTAssertEqual(snapshot.member?.nextRecurringPayment, 2027)
        let decoded = try APIClient.decoder.decode(WidgetSnapshot.self, from: APIClient.encoder.encode(snapshot))
        XCTAssertEqual(decoded.events, snapshot.events)
        XCTAssertEqual(decoded.member, snapshot.member)
        XCTAssertEqual(decoded.messages.map(\.id), [5, 4, 3])
    }

    func testWidgetLinksRoundTrip() {
        for link: AppLink in [.calendar, .messages(id: 42), .messages(id: nil), .card, .wallet, .dues] {
            XCTAssertEqual(AppLink(url: link.url), link, link.url.absoluteString)
        }
        XCTAssertEqual(AppLink.messages(id: 42).url.absoluteString, "cathedralknights://messages?id=42")
        XCTAssertNil(AppLink(url: URL(string: "https://cathedralknights.app/card")!))
    }
}
