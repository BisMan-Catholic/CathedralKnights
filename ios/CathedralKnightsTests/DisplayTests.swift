import XCTest
@testable import CathedralKnights

/// The Apple TV display's slides, decoded from what the server sends (Shared/Display.swift).
final class DisplayTests: XCTestCase {
    private let json = """
    {"generatedAt":"2026-12-19T03:00:00.000Z","timeZone":"America/Chicago",
     "council":{"name":"Council","number":"0000","website":"https://example.test"},
     "slideSeconds":12,"refreshSeconds":900,"slides":[
      {"type":"meeting","id":"meeting-1","heading":"Next Council Meeting","date":"Thursday, January 21, 2027","time":"7:00 PM","location":"","start":"2027-01-22T01:00:00.000Z"},
      {"type":"award","id":"award-knightOfMonth-2027-01","kind":"knightOfMonth","heading":"Knight of the Month","period":"January 2027",
       "name":"Sample Person","displayName":"Knight Sample Person","imageUrl":"https://example.test/pictures/2026/12/sample%20person.jpeg",
       "text":"Brother Knight Sample Person has been chosen as the January 2027 Knight of the Month!",
       "note":"A Mass will be offered on behalf of our Brother Knight.","link":"https://example.test/news/knight"},
      {"type":"award","id":"award-knightOfYear-2026","kind":"knightOfYear","heading":"2026 Knight of the Year","period":"",
       "name":null,"displayName":null,"imageUrl":null,"note":null,"link":"https://example.test/news/koty"},
      {"type":"weeklyGroups","id":"weekly-groups","heading":"Weekly Cathedral Men's Groups","subheading":"All men are invited!","days":[
       {"weekday":"Monday","items":[{"title":"The Forge","time":"7:00 PM","location":"","imageUrl":"https://example.test/pictures/forge.jpeg"}]},
       {"weekday":"Tuesday","items":[{"title":"Mary's Men","time":"8:00 PM","location":""}]},
       {"weekday":"Wednesday","items":[{"title":"Reasonable Faith","time":"6:00 PM","location":""}]},
       {"weekday":"Thursday","items":[{"title":"The Breach","time":"6:30 AM","location":""}]}]},
      {"type":"somethingNew","id":"later","whatever":true},
      {"type":"join","id":"join","heading":"Calling all Cathedral Men!","body":"Become a member today.","url":"https://app.example.test/join","qrImageUrl":"https://app.example.test/api/display/uploads/joinQr?v=1","logoUrl":"https://app.example.test/api/display/uploads/meetingLogo?v=1"},
      {"type":"custom","id":"custom-3","title":"Fish Fry","layout":{"background":{"style":"picture","imageUrl":"https://app.example.test/api/display/pictures/4?v=1"},"parts":[
       {"id":"t","type":"text","x":10,"y":10,"w":80,"h":20,"align":"center","valign":"top","lines":[{"text":"Fish fry Friday","size":4,"color":"gold"}]},
       {"id":"p","type":"image","x":10,"y":40,"w":30,"h":50,"imageUrl":"https://app.example.test/api/display/pictures/3?v=1","shield":false},
       {"id":"q","type":"qr","x":60,"y":40,"w":30,"h":50,"imageUrl":null,"url":"https://example.test/fish"},
       {"id":"later","type":"somethingNew","x":0,"y":0,"w":1,"h":1}]}}]}
    """

    private func response() throws -> DisplayResponse {
        try APIClient.decoder.decode(DisplayResponse.self, from: Data(json.utf8))
    }

    func testDecodesSlidesAndSkipsTypesItDoesNotKnow() throws {
        let r = try response()
        XCTAssertEqual(r.slides.map(\.id), ["meeting-1", "award-knightOfMonth-2027-01", "award-knightOfYear-2026", "weekly-groups", "join", "custom-3"])
        guard case let .award(knight) = r.slides[1] else { return XCTFail("not an award") }
        XCTAssertEqual(knight.displayName, "Knight Sample Person")
        XCTAssertEqual(knight.text, "Brother Knight Sample Person has been chosen as the January 2027 Knight of the Month!")
        XCTAssertEqual(r.slides[1].imageURLs.map(\.lastPathComponent), ["sample person.jpeg"])
        XCTAssertEqual(r.slides[2].imageURLs, [])
        // Older slides without the newer fields still decode.
        guard case let .meeting(meeting) = r.slides[0] else { return XCTFail("not the meeting") }
        XCTAssertNil(meeting.imageUrl)
        XCTAssertEqual(r.slides[3].imageURLs.map(\.lastPathComponent), ["forge.jpeg"])
        XCTAssertEqual(r.slides[4].imageURLs.map(\.path), ["/api/display/uploads/joinQr", "/api/display/uploads/meetingLogo"])
        guard case let .custom(custom) = r.slides[5] else { return XCTFail("not the custom slide") }
        XCTAssertEqual(custom.title, "Fish Fry")
        XCTAssertEqual(custom.layout?.parts.map(\.type), ["text", "image", "qr", "somethingNew"])
        XCTAssertEqual(custom.layout?.parts.first?.lines?.first?.text, "Fish fry Friday")
        XCTAssertEqual(r.slides[5].imageURLs.map(\.path), ["/api/display/pictures/3", "/api/display/pictures/4"])
        // Slides without a layout (an older server) still decode, to be drawn the built-in way.
        XCTAssertNil(r.slides[0].layout)
    }

    func testKeepsTheWeekOnOnePageAndSplitsBoxesEvenly() throws {
        let pages = DisplayPage.pages(from: try response().slides)
        XCTAssertEqual(pages.map(\.id), ["meeting-1", "award-knightOfMonth-2027-01", "award-knightOfYear-2026", "weekly-groups", "join", "custom-3"])
        guard case let .weeklyGroups(week) = pages[3].slide else { return XCTFail("not the week") }
        XCTAssertEqual(week.days.map(\.weekday), ["Monday", "Tuesday", "Wednesday", "Thursday"])
        XCTAssertEqual(DisplayPage.chunks(Array(1...7)), [[1, 2, 3], [4, 5], [6, 7]])
        XCTAssertEqual(DisplayPage.chunks(Array(1...3)), [[1, 2, 3]])
        XCTAssertEqual(DisplayPage.chunks([Int]()), [])
    }

    func testKeepsTheLastSlidesOnDisk() throws {
        let r = try response()
        let again = try APIClient.decoder.decode(DisplayResponse.self, from: APIClient.encoder.encode(r))
        XCTAssertEqual(again.slides, r.slides)
        XCTAssertEqual(again.council, r.council)
    }

    /// The pairing code matches RFC 6238's SHA-1 test values (last six digits), so it matches the server's.
    func testWorksOutThePairingCodeLikeAnAuthenticatorApp() {
        let secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ" // "12345678901234567890"
        XCTAssertEqual(PairingCode.code(secret: secret, at: Date(timeIntervalSince1970: 59)), "287082")
        XCTAssertEqual(PairingCode.code(secret: secret, at: Date(timeIntervalSince1970: 1_111_111_109)), "081804")
        XCTAssertEqual(PairingCode.code(secret: secret, at: Date(timeIntervalSince1970: 2_000_000_000)), "279037")
        XCTAssertNil(PairingCode.code(secret: "not base32!", at: Date()))
        XCTAssertEqual(PairingCode.spaced("081804"), "081 804")
        XCTAssertEqual(PairingCode.secondsLeft(at: Date(timeIntervalSince1970: 60)), 30)
        XCTAssertEqual(PairingCode.secondsLeft(at: Date(timeIntervalSince1970: 89.5)), 1)
    }

    func testReadsThePairedTVsName() throws {
        let named = try APIClient.decoder.decode(DisplayResponse.self, from: Data(json.replacingOccurrences(of: "\"slideSeconds\":12,", with: "\"slideSeconds\":12,\"tvName\":\"Parish hall TV\",").utf8))
        XCTAssertEqual(named.tvName, "Parish hall TV")
        XCTAssertNil(try response().tvName)
    }
}
