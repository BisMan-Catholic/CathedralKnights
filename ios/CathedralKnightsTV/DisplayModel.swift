import ImageIO
import SwiftUI
import UIKit

/// A pairing code on the screen: worked out from the request's secret every second, by the server's clock.
struct PairingScreen: Equatable {
    let secret: String
    /// Seconds to add to the Apple TV's clock to get the server's.
    let clockOffset: TimeInterval
    /// When the code runs out, by the Apple TV's clock.
    let expiresAt: Date
}

/// Keeps the loop going: pairs the Apple TV first if it isn't paired, fetches the slides, keeps the last good set on
/// disk for when the internet drops, loads each slide's picture before it comes up, and moves to the next slide on a
/// timer.
@MainActor
@Observable
final class DisplayModel {
    private(set) var pages: [DisplayPage] = []
    private(set) var index = 0
    private(set) var images: [URL: UIImage] = [:]
    private(set) var council: DisplayCouncil?
    /// True when the last try to reach the server failed (the loop keeps showing the last slides it had).
    private(set) var loadFailed = false
    /// True once slides have arrived, even an empty set (every kind turned off on the dashboard's Slides tab).
    private(set) var loaded = false
    /// Play/Pause on the remote holds the current slide.
    var paused = false

    /// The TV's own token from pairing, kept in the keychain until an officer unpairs it on the dashboard.
    private(set) var token: String?
    /// The code to show while the TV isn't paired; nil while it asks for one.
    private(set) var pairing: PairingScreen?
    /// The code ran out without being typed; a press of the remote's Select button asks for a new one.
    private(set) var pairingExpired = false
    /// Asking for a code failed (no internet, or the server is busy); it tries again in a minute.
    private(set) var pairingFailed = false
    /// The name an officer just paired this TV as, shown until the first slides arrive.
    private(set) var pairedName: String?
    private var newCodeRequested = false

    private var slideSeconds: Double = 12
    private var refreshSeconds: Double = 900
    private var shownAt = Date()

    private static let tokenKey = "displayToken"

    init() {
        token = Keychain.data(for: Self.tokenKey).flatMap { String(data: $0, encoding: .utf8) }
        #if DEBUG
        // The Apple TV screenshot tests pass a paired TV's token, since they can't pair from the dashboard.
        if let given = ProcessInfo.processInfo.environment["CK_DISPLAY_TOKEN"], !given.isEmpty { token = given }
        #endif
    }

    var paired: Bool { token != nil }
    var current: DisplayPage? { pages.isEmpty ? nil : pages[index % pages.count] }
    private var api: APIClient { APIClient(token: token) }

    /// Pairs the TV if it isn't paired, loads the slides, then looks for new ones every few minutes (every minute
    /// while it has none). An officer unpairing it sends it back to pairing.
    func start() async {
        if paired, pages.isEmpty, let cached = Self.readCache() { apply(cached) }
        while !Task.isCancelled {
            guard paired else {
                await pair()
                continue
            }
            await refresh()
            guard paired else { continue }
            let wait = pages.isEmpty ? 60 : max(refreshSeconds, 60)
            try? await Task.sleep(for: .seconds(wait))
        }
    }

    /// Select on the remote, once a code has run out.
    func requestNewCode() {
        newCodeRequested = true
    }

    /// Asks for a pairing request, shows its code and asks every five seconds whether an officer has typed it. A code
    /// runs out after ten minutes; then the TV waits for Select, so a TV left unpaired doesn't keep asking.
    private func pair() async {
        pairing = nil
        pairingFailed = false
        let request: DisplayPairing
        do {
            request = try await api.startPairing()
        } catch {
            pairingFailed = true
            try? await Task.sleep(for: .seconds(60))
            return
        }
        let offset = request.serverTime - Date().timeIntervalSince1970
        let screen = PairingScreen(secret: request.secret, clockOffset: offset, expiresAt: Date(timeIntervalSince1970: request.expiresAt - offset))
        pairing = screen
        pairingExpired = false
        // Stops on the server's word that the code ran out, or shortly after it should have if the server can't be reached.
        while !Task.isCancelled && Date() < screen.expiresAt.addingTimeInterval(15) {
            try? await Task.sleep(for: .seconds(5))
            guard let status = try? await api.pairingStatus(request: request.request) else { continue }
            if status.status == "paired", let newToken = status.token {
                Keychain.set(Data(newToken.utf8), for: Self.tokenKey)
                token = newToken
                pairedName = status.name
                pairing = nil
                return
            }
            if status.status == "expired" { break }
        }
        pairing = nil
        pairingExpired = true
        newCodeRequested = false
        while !Task.isCancelled && !newCodeRequested {
            try? await Task.sleep(for: .milliseconds(500))
        }
        pairingExpired = false
    }

    /// The TV was unpaired on the dashboard: forget its token and the slides it kept, and show a code again.
    private func forgetPairing() {
        Keychain.set(nil, for: Self.tokenKey)
        token = nil
        pages = []
        index = 0
        images = [:]
        council = nil
        loaded = false
        loadFailed = false
        pairedName = nil
        Self.removeCache()
    }

    /// Moves to the next slide once the current one has been up long enough.
    func rotate() async {
        while !Task.isCancelled {
            try? await Task.sleep(for: .seconds(1))
            guard !paused, pages.count > 1 else { continue }
            if Date().timeIntervalSince(shownAt) >= max(slideSeconds, 4) { advance(by: 1) }
        }
    }

    /// Left and right on the remote, and the timer.
    func advance(by step: Int) {
        guard !pages.isEmpty else { return }
        index = ((index + step) % pages.count + pages.count) % pages.count
        shownAt = Date()
    }

    func refresh() async {
        do {
            let response = try await api.display()
            apply(response)
            loadFailed = false
            Self.writeCache(response)
        } catch let error as APIError where error.isUnauthorized {
            forgetPairing()
        } catch {
            loadFailed = true
        }
    }

    private func apply(_ response: DisplayResponse) {
        loaded = true
        let newPages = DisplayPage.pages(from: response.slides)
        let currentID = current?.id
        pages = newPages
        if let currentID, let i = newPages.firstIndex(where: { $0.id == currentID }) {
            index = i
        } else if index >= newPages.count {
            index = 0
            shownAt = Date()
        }
        slideSeconds = response.slideSeconds
        refreshSeconds = response.refreshSeconds
        council = response.council
        Task { await loadImages(for: response.slides) }
    }

    /// Loads pictures ahead of their slides, sized down for the screen, and lets go of ones no slide uses any more.
    private func loadImages(for slides: [DisplaySlide]) async {
        let wanted = Set(slides.flatMap(\.imageURLs))
        images = images.filter { wanted.contains($0.key) }
        for url in wanted where images[url] == nil {
            guard let result = try? await URLSession.shared.data(from: url),
                  (result.1 as? HTTPURLResponse)?.statusCode == 200 else { continue }
            let data = result.0
            if let image = await Task.detached(operation: { Self.downsample(data) }).value {
                images[url] = image
            }
        }
    }

    /// Big photos from a phone would use a lot of the Apple TV's memory at full size.
    nonisolated static func downsample(_ data: Data, maxPixelSize: Int = 1600) -> UIImage? {
        guard let source = CGImageSourceCreateWithData(data as CFData, [kCGImageSourceShouldCache: false] as CFDictionary) else { return nil }
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceShouldCacheImmediately: true,
            kCGImageSourceThumbnailMaxPixelSize: maxPixelSize,
        ]
        guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { return nil }
        return UIImage(cgImage: image)
    }

    // MARK: The last slides, for when the internet is down

    private static var cacheURL: URL? {
        FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first?.appending(path: "display.json")
    }

    private static func readCache() -> DisplayResponse? {
        guard let url = cacheURL, let data = try? Data(contentsOf: url) else { return nil }
        return try? APIClient.decoder.decode(DisplayResponse.self, from: data)
    }

    private static func removeCache() {
        guard let url = cacheURL else { return }
        try? FileManager.default.removeItem(at: url)
    }

    private static func writeCache(_ response: DisplayResponse) {
        guard let url = cacheURL, let data = try? APIClient.encoder.encode(response) else { return }
        try? data.write(to: url, options: .atomic)
    }
}
