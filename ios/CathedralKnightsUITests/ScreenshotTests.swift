import XCTest

/// Captures App Store screenshots against the live server. Run by the TestFlight workflow; the
/// images are pulled out of the test results and uploaded to App Store Connect.
/// Attachment names become file names (and the order on the App Store).
final class ScreenshotTests: XCTestCase {
    /// The App Review test member in the council roster (CathedralKnights-Membership).
    private let memberNumber = "9999990"
    private let lastName = "Review"

    override func setUp() {
        continueAfterFailure = true
    }

    @MainActor
    func testAppScreenshots() {
        let app = XCUIApplication()
        app.launchArguments = ["-screenshots"]
        app.launch()

        snap("01-Home", after: app.staticTexts["Next up"])

        tapTab("Calendar", in: app)
        snap("02-Calendar", after: app.navigationBars["Calendar"])

        tapTab("Card", in: app)
        let number = app.textFields["Member number"].firstMatch
        if number.waitForExistence(timeout: 8) {
            number.tap()
            number.typeText(memberNumber)
            let last = app.textFields["Last name"].firstMatch
            last.tap()
            last.typeText(lastName)
            app.buttons["Get My Card"].firstMatch.tap()
        }
        snap("03-Card", after: app.staticTexts["DUES PAID TO"])

        tapTab("Messages", in: app)
        snap("04-Messages", after: app.navigationBars["Messages"])

        tapTab("McGivney", in: app)
        snap("05-McGivney", after: app.navigationBars.firstMatch)

        tapTab("Join", in: app)
        snap("06-Join", after: app.buttons["I'm new to the Knights"])

        // Leave the review member signed out for the next run.
        tapTab("Card", in: app)
        let signOut = app.buttons["Sign Out"].firstMatch
        if signOut.waitForExistence(timeout: 3) {
            signOut.tap()
            let confirm = app.sheets.buttons["Sign Out"].firstMatch
            if confirm.waitForExistence(timeout: 3) { confirm.tap() }
        }
        app.terminate()
    }

    // MARK: - Helpers

    /// Taps a tab, looking under "More" when the iPhone tab bar is full. On iPad the tabs sit in a
    /// bar at the top that may not be exposed as a tab bar, so fall back to any button with the name.
    @MainActor
    private func tapTab(_ name: String, in app: XCUIApplication) {
        let tab = app.tabBars.buttons[name].firstMatch
        if tab.waitForExistence(timeout: 3) {
            tab.tap()
            return
        }
        let more = app.tabBars.buttons["More"].firstMatch
        if more.exists {
            more.tap()
            let row = app.cells.staticTexts[name].firstMatch
            if row.waitForExistence(timeout: 3) { row.tap() } else { app.buttons[name].firstMatch.tap() }
            return
        }
        let button = app.buttons[name].firstMatch
        if button.waitForExistence(timeout: 3) { button.tap() }
    }

    @MainActor
    private func snap(_ name: String, after element: XCUIElement) {
        _ = element.waitForExistence(timeout: 10)
        sleep(2) // let images and animations settle
        let attachment = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}
