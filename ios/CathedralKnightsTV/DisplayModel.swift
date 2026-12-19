import ImageIO
import SwiftUI
import UIKit

/// Keeps the loop going: fetches the slides, keeps the last good set on disk for when the internet drops, loads
/// each slide's picture before it comes up, and moves to the next slide on a timer.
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

    private var slideSeconds: Double = 12
    private var refreshSeconds: Double = 900
    private var shownAt = Date()
    private let api = APIClient()

    var current: DisplayPage? { pages.isEmpty ? nil : pages[index % pages.count] }

    /// Loads the slides, then looks for new ones every few minutes (every minute while it has none).
    func start() async {
        if pages.isEmpty, let cached = Self.readCache() { apply(cached) }
        while !Task.isCancelled {
            await refresh()
            let wait = pages.isEmpty ? 60 : max(refreshSeconds, 60)
            try? await Task.sleep(for: .seconds(wait))
        }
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
        let wanted = Set(slides.compactMap(\.imageURL))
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

    private static func writeCache(_ response: DisplayResponse) {
        guard let url = cacheURL, let data = try? APIClient.encoder.encode(response) else { return }
        try? data.write(to: url, options: .atomic)
    }
}
