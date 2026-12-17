import XCTest

/// Captures the Mac App Store screenshots against the live server, like the iPhone and iPad ones in
/// CathedralKnightsUITests. Run by the Screenshots workflow; each window capture is placed on the
/// App Store background and uploaded. Attachment names become file names (and the order on the App Store).
final class MacScreenshotTests: XCTestCase {
    /// The App Review test member in the council roster.
    private let memberNumber = "9999990"
    private let lastName = "Review"

    override func setUp() {
        continueAfterFailure = true
    }

    @MainActor
    func testMacScreenshots() {
        let app = XCUIApplication()
        // Screenshot mode, and a fresh window at the screenshot size rather than one restored from an earlier run.
        app.launchArguments = ["-screenshots", "-ApplePersistenceIgnoreState", "YES"]
        app.launch()
        app.activate()

        snap("01-Home", after: app.staticTexts["Next up"].firstMatch, in: app)

        open("Calendar", in: app)
        snap("02-Calendar", after: app.staticTexts["Calendar"].firstMatch, in: app)

        open("Card", in: app)
        let number = app.textFields["Member number"].firstMatch
        if number.waitForExistence(timeout: 8) {
            type(memberNumber, into: number)
            type(lastName, into: app.textFields["Last name"].firstMatch)
            app.buttons["Get My Card"].firstMatch.click()
        }
        snap("03-Card", after: app.staticTexts["DUES PAID TO"].firstMatch, in: app)

        open("Messages", in: app)
        snap("04-Messages", after: app.staticTexts["Messages"].firstMatch, in: app)

        open("McGivney", in: app)
        snap("05-McGivney", after: app.staticTexts["Blessed Michael McGivney"].firstMatch, in: app)

        open("Join", in: app)
        snap("06-Join", after: app.buttons["I'm new to the Knights"].firstMatch, in: app)

        // End the review member's session on the server for the next run.
        open("Card", in: app)
        let signOut = app.buttons["Sign Out"].firstMatch
        if signOut.waitForExistence(timeout: 3) {
            signOut.click()
            let confirm = app.sheets.buttons["Sign Out"].firstMatch
            if confirm.waitForExistence(timeout: 3) { confirm.click() }
            else {
                let dialog = app.dialogs.buttons["Sign Out"].firstMatch
                if dialog.waitForExistence(timeout: 2) { dialog.click() }
            }
        }
        app.terminate()
    }

    // MARK: - Helpers

    /// Clicks a section in the sidebar. SwiftUI's sidebar list is an outline on the Mac; fall back to any
    /// text with the section's name if it shows up another way.
    @MainActor
    private func open(_ name: String, in app: XCUIApplication) {
        for row in [app.outlines.staticTexts[name].firstMatch, app.tables.staticTexts[name].firstMatch, app.cells.staticTexts[name].firstMatch] {
            if row.waitForExistence(timeout: 2) {
                row.click()
                return
            }
        }
        let text = app.staticTexts[name].firstMatch
        if text.waitForExistence(timeout: 2) { text.click() }
    }

    @MainActor
    private func type(_ text: String, into field: XCUIElement) {
        guard field.waitForExistence(timeout: 5) else { return }
        field.click()
        field.typeText(text)
    }

    /// Captures the app's window alone (not the whole desktop) once the screen has loaded.
    @MainActor
    private func snap(_ name: String, after element: XCUIElement, in app: XCUIApplication) {
        _ = element.waitForExistence(timeout: 12)
        sleep(2) // let images and animations settle
        let window = app.windows.firstMatch
        let screenshot = window.exists ? window.screenshot() : XCUIScreen.main.screenshot()
        let attachment = XCTAttachment(screenshot: screenshot)
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}
