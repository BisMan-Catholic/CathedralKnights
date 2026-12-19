import AppKit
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
        dismissCrashDialogs()
        showWindow(of: app)
        guard stillRunning(app, at: "launch") else { return }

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

    /// Set once the app has quit, so the remaining steps don't each fail on an app that isn't there.
    private var stopped = false

    /// Whether the app is still running. If it quit, fails once with what macOS recorded about it (the newest
    /// crash report's exception and the first frames), since the run's log is often all there is to go on.
    @MainActor
    private func stillRunning(_ app: XCUIApplication, at step: String) -> Bool {
        if stopped { return false }
        if app.state != .notRunning { return true }
        stopped = true
        XCTFail("\(step): Cathedral Knights isn't running. \(crashSummary()) Apps with windows: \(appsOnScreen())")
        return false
    }

    /// The other apps that are showing something, to spot a system prompt or dialog in the way.
    private func appsOnScreen() -> String {
        NSWorkspace.shared.runningApplications
            .filter { $0.activationPolicy != .prohibited }
            .compactMap { $0.bundleIdentifier ?? $0.localizedName }
            .joined(separator: ", ")
    }

    /// The start of the newest Cathedral Knights crash report from the last 15 minutes, if macOS wrote one.
    private func crashSummary() -> String {
        let folder = FileManager.default.homeDirectoryForCurrentUser.appending(path: "Library/Logs/DiagnosticReports")
        let files = (try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: [.contentModificationDateKey])) ?? []
        let recent = files
            .filter { $0.lastPathComponent.hasPrefix("Cathedral Knights") }
            .compactMap { url -> (URL, Date)? in
                guard let date = try? url.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate,
                      date > Date().addingTimeInterval(-15 * 60) else { return nil }
                return (url, date)
            }
            .max { $0.1 < $1.1 }
        guard let url = recent?.0, let text = try? String(contentsOf: url, encoding: .utf8) else {
            return "No crash report found (\(files.count) reports in the folder)."
        }
        // The report's second part is JSON; keep the parts that say why it stopped.
        let keys = ["\"exception\"", "\"termination\"", "\"asi\"", "\"triggered\""]
        var parts: [String] = []
        for key in keys {
            guard let range = text.range(of: key) else { continue }
            parts.append(String(text[range.lowerBound...].prefix(key.contains("triggered") ? 1500 : 400)))
        }
        let summary = (parts.isEmpty ? String(text.prefix(1500)) : parts.joined(separator: " | "))
            .replacingOccurrences(of: "\n", with: " ")
            .replacingOccurrences(of: "  ", with: " ")
        return "Crash report \(url.lastPathComponent): \(summary)"
    }

    /// Closes "… quit unexpectedly" dialogs left on the CI Mac by other apps, such as an iPhone simulator that
    /// crashed during the iPhone screenshots, so they don't cover the window.
    @MainActor
    private func dismissCrashDialogs() {
        for id in ["com.apple.problemreporter", "com.apple.UserNotificationCenter", "com.apple.CoreServicesUIAgent"] {
            // Ask AppKit first: XCUIApplication raises an exception that fails the test when the app
            // isn't on this Mac at all, and the problem reporter isn't on every macOS version.
            guard !NSRunningApplication.runningApplications(withBundleIdentifier: id).isEmpty else { continue }
            let reporter = XCUIApplication(bundleIdentifier: id)
            for _ in 0..<5 {
                let button = reporter.buttons.matching(NSPredicate(format: "label IN %@", ["Ignore", "OK", "Close"])).firstMatch
                guard button.waitForExistence(timeout: 1) else { break }
                button.click()
            }
        }
    }

    /// Brings the app forward and makes sure its window is open, reopening it from the Window menu if needed.
    @MainActor
    private func showWindow(of app: XCUIApplication) {
        app.activate()
        if app.windows.firstMatch.waitForExistence(timeout: 15) { return }
        let windowMenu = app.menuBars.menuBarItems["Window"].firstMatch
        if windowMenu.exists {
            windowMenu.click()
            let item = app.menuBars.menuItems["Cathedral Knights"].firstMatch
            if item.waitForExistence(timeout: 2) { item.click() } else { app.typeKey(.escape, modifierFlags: []) }
        }
        _ = app.windows.firstMatch.waitForExistence(timeout: 10)
    }

    /// Clicks a section in the sidebar. SwiftUI's sidebar list is an outline on the Mac; fall back to any
    /// text with the section's name if it shows up another way.
    @MainActor
    private func open(_ name: String, in app: XCUIApplication) {
        guard !stopped else { return }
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

    /// Captures the app's window alone once the screen has loaded. With no window there's nothing worth
    /// uploading, so the test fails and attaches what it could see instead of a picture of the desktop.
    @MainActor
    private func snap(_ name: String, after element: XCUIElement, in app: XCUIApplication) {
        guard !stopped, stillRunning(app, at: name) else { return }
        dismissCrashDialogs()
        app.activate()
        _ = element.waitForExistence(timeout: 12)
        sleep(2) // let images and animations settle
        let window = app.windows.firstMatch
        guard window.exists, window.frame.width > 100 else {
            XCTFail("\(name): the Cathedral Knights window isn't showing (app state \(app.state.rawValue)). Apps with windows: \(appsOnScreen())")
            let tree = XCTAttachment(string: app.debugDescription)
            tree.name = "\(name) accessibility tree.txt"
            tree.lifetime = .keepAlways
            add(tree)
            return
        }
        let attachment = XCTAttachment(screenshot: window.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}
