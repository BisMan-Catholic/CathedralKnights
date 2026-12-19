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
       "note":"A Mass will be offered on behalf of our Brother Knight.","link":"https://example.test/news/knight"},
      {"type":"award","id":"award-knightOfYear-2026","kind":"knightOfYear","heading":"2026 Knight of the Year","period":"",
       "name":null,"displayName":null,"imageUrl":null,"note":null,"link":"https://example.test/news/koty"},
      {"type":"weeklyGroups","id":"weekly-groups","heading":"Weekly Cathedral Men's Groups","subheading":"All men are invited!","days":[
       {"weekday":"Monday","items":[{"title":"The Forge","time":"7:00 PM","location":""}]},
       {"weekday":"Tuesday","items":[{"title":"Mary's Men","time":"8:00 PM","location":""}]},
       {"weekday":"Wednesday","items":[{"title":"Reasonable Faith","time":"6:00 PM","location":""}]},
       {"weekday":"Thursday","items":[{"title":"The Breach","time":"6:30 AM","location":""}]}]},
      {"type":"somethingNew","id":"later","whatever":true},
      {"type":"join","id":"join","heading":"Calling all Cathedral Men!","body":"Become a member today.","url":"https://app.example.test/join"}]}
    """

    private func response() throws -> DisplayResponse {
        try APIClient.decoder.decode(DisplayResponse.self, from: Data(json.utf8))
    }

    func testDecodesSlidesAndSkipsTypesItDoesNotKnow() throws {
        let r = try response()
        XCTAssertEqual(r.slides.map(\.id), ["meeting-1", "award-knightOfMonth-2027-01", "award-knightOfYear-2026", "weekly-groups", "join"])
        guard case let .award(knight) = r.slides[1] else { return XCTFail("not an award") }
        XCTAssertEqual(knight.displayName, "Knight Sample Person")
        XCTAssertEqual(r.slides[1].imageURL?.lastPathComponent, "sample person.jpeg")
        XCTAssertNil(r.slides[2].imageURL)
    }

    func testSplitsTheWeekIntoEvenPages() throws {
        let pages = DisplayPage.pages(from: try response().slides)
        XCTAssertEqual(pages.map(\.id), ["meeting-1", "award-knightOfMonth-2027-01", "award-knightOfYear-2026", "weekly-groups-0", "weekly-groups-1", "join"])
        guard case let .weeklyGroups(first) = pages[3].slide else { return XCTFail("not the week") }
        XCTAssertEqual(first.days.map(\.weekday), ["Monday", "Tuesday"])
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
}
