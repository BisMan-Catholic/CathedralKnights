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
        capture(page: "events", name: "01-Events", wait: 10)
        capture(page: "messages", name: "02-Messages", wait: 10)
        capture(page: "card", name: "03-Card", wait: 5)
    }

    @MainActor
    private func capture(page: String, name: String, wait: UInt32) {
        let app = XCUIApplication()
        app.launchArguments = ["-screenshots", "-page", page]
        app.launch()
        // Wait directly instead of querying the accessibility tree: watchOS simulators on CI
        // can fail with kAXErrorServerNotFound when taking element snapshots.
        sleep(wait)
        let attachment = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
        app.terminate()
    }
}
