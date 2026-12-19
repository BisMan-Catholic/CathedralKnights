import XCTest

/// Captures Apple TV App Store screenshots against the live server by stepping through the council display's
/// slides with the remote. Run by the Screenshots workflow's Apple TV step; attachment names become file names
/// ("tv-01-Slide.jpg") and the order on the App Store.
final class TVScreenshotTests: XCTestCase {
    private let slideCount = 5

    override func setUp() {
        continueAfterFailure = true
    }

    @MainActor
    func testTVScreenshots() {
        let app = XCUIApplication()
        app.launch()

        // Wait until StartView is gone (it shows the title while loading, or an error/empty message).
        let deadline = Date().addingTimeInterval(25)
        while Date() < deadline {
            if !app.activityIndicators.firstMatch.exists
                && !app.staticTexts["Can't reach the council's server right now. Trying again in a minute."].exists
                && !app.staticTexts["No slides to show right now."].exists {
                break
            }
            sleep(1)
        }
        sleep(2)

        for index in 1...slideCount {
            if index > 1 {
                XCUIRemote.shared.press(.right)
                sleep(2) // let the 0.8s opacity fade and images settle
            }
            let attachment = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
            attachment.name = String(format: "%02d-Slide", index)
            attachment.lifetime = .keepAlways
            add(attachment)
        }

        app.terminate()
    }
}
