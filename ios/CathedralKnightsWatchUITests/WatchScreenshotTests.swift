import XCTest

/// Captures the Apple Watch App Store screenshots against the live server, one launch per page, with a
/// sample card (no iPhone is paired with the simulator). Run by the Screenshots workflow's Watch step;
/// attachment names become file names ("watch-01-Events.jpg") and the order on the App Store.
final class WatchScreenshotTests: XCTestCase {
    override func setUp() {
        continueAfterFailure = true
    }

    @MainActor
    func testWatchScreenshots() {
        capture(page: "events", name: "01-Events", waitForRows: true)
        capture(page: "messages", name: "02-Messages", waitForRows: true)
        capture(page: "card", name: "03-Card", waitForRows: false)
    }

    @MainActor
    private func capture(page: String, name: String, waitForRows: Bool) {
        let app = XCUIApplication()
        app.launchArguments = ["-screenshots", "-page", page]
        app.launch()
        _ = app.descendants(matching: .any).matching(identifier: "\(page)-page").firstMatch.waitForExistence(timeout: 15)
        // Events and messages are rows that open their details, once the server has answered.
        if waitForRows { _ = app.buttons.firstMatch.waitForExistence(timeout: 15) }
        sleep(2) // let the page settle
        let attachment = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
        app.terminate()
    }
}
