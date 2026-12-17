import Messages
import UIKit

/// Grid of Cathedral Knights stickers. Images come from the shared asset catalog and are
/// written to temporary files so `MSSticker` can load them.
final class StickerBrowserViewController: MSStickerBrowserViewController {
    private struct Item {
        let assetName: String
        let description: String
    }

    private let items: [Item] = [
        Item(assetName: "EmblemCouncil", description: "Knights of Columbus council emblem"),
        Item(assetName: "EmblemAssembly", description: "Fourth Degree assembly emblem"),
        Item(assetName: "McGivneyGuild", description: "Father McGivney Guild"),
        Item(assetName: "AppIcon", description: "Cathedral Knights"),
    ]

    private lazy var stickers: [MSSticker] = items.compactMap { item in
        Self.makeSticker(assetName: item.assetName, description: item.description)
    }

    private static let stickerDirectory: URL = {
        let dir = FileManager.default.temporaryDirectory
            .appendingPathComponent("CathedralKnightsStickers", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }()

    private static func makeSticker(assetName: String, description: String) -> MSSticker? {
        guard let image = UIImage(named: assetName),
              let data = image.pngData() else { return nil }
        let url = stickerDirectory.appendingPathComponent("\(assetName).png")
        do {
            try data.write(to: url, options: .atomic)
            return try MSSticker(contentsOfFileURL: url, localizedDescription: description)
        } catch {
            return nil
        }
    }

    override func numberOfStickers(in stickerBrowserView: MSStickerBrowserView) -> Int {
        stickers.count
    }

    override func stickerBrowserView(_ stickerBrowserView: MSStickerBrowserView, stickerAt index: Int) -> MSSticker {
        stickers[index]
    }
}
