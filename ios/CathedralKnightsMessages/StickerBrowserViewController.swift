import Messages
import UIKit

/// Grid of Cathedral Knights stickers: council art from the asset catalog, Knight of Wine
/// logos (original and light), and generated symbol badges in navy, gold, and red.
final class StickerBrowserViewController: MSStickerBrowserViewController {
    private lazy var stickers: [MSSticker] = Self.buildStickers()

    private static let stickerDirectory: URL = {
        let dir = FileManager.default.temporaryDirectory
            .appendingPathComponent("CathedralKnightsStickers", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }()

    // MARK: - Catalog

    private struct ImageItem {
        let assetName: String
        let description: String
    }

    private struct SymbolItem {
        let symbol: String
        let description: String
        let background: UIColor
        let foreground: UIColor
    }

    /// Emblems already in the app's asset catalog.
    private static let imageItems: [ImageItem] = [
        ImageItem(assetName: "EmblemCouncil", description: "Knights of Columbus council emblem"),
        ImageItem(assetName: "EmblemAssembly", description: "Fourth Degree assembly emblem"),
        ImageItem(assetName: "McGivneyGuild", description: "Father McGivney Guild"),
    ]

    /// Symbol badges. Colors match the app (navy, gold, knight red).
    private static let symbolItems: [SymbolItem] = {
        let navy = UIColor(red: 0.043, green: 0.165, blue: 0.333, alpha: 1)   // #0B2A55
        let gold = UIColor(red: 0.886, green: 0.702, blue: 0.235, alpha: 1)   // #E2B33C
        let red = UIColor(red: 0.784, green: 0.259, blue: 0.204, alpha: 1)    // #C84234
        let white = UIColor.white

        return [
            SymbolItem(symbol: "cross.fill", description: "Cross", background: navy, foreground: gold),
            SymbolItem(symbol: "hands.sparkles.fill", description: "Prayer", background: navy, foreground: white),
            SymbolItem(symbol: "heart.fill", description: "Charity", background: red, foreground: white),
            SymbolItem(symbol: "book.closed.fill", description: "Scripture", background: navy, foreground: gold),
            SymbolItem(symbol: "flame.fill", description: "Holy Spirit", background: red, foreground: gold),
            SymbolItem(symbol: "calendar", description: "Meeting", background: navy, foreground: white),
            SymbolItem(symbol: "bell.fill", description: "Reminder", background: gold, foreground: navy),
            SymbolItem(symbol: "megaphone.fill", description: "Announcement", background: red, foreground: white),
            SymbolItem(symbol: "person.3.fill", description: "Brotherhood", background: navy, foreground: gold),
            SymbolItem(symbol: "hands.clap.fill", description: "Well done", background: gold, foreground: navy),
            SymbolItem(symbol: "shield.fill", description: "Unity", background: navy, foreground: gold),
            SymbolItem(symbol: "flag.fill", description: "Patriotism", background: red, foreground: white),
            SymbolItem(symbol: "star.fill", description: "Star", background: gold, foreground: navy),
            SymbolItem(symbol: "house.fill", description: "Parish", background: navy, foreground: white),
            SymbolItem(symbol: "cup.and.saucer.fill", description: "Fellowship", background: gold, foreground: navy),
            SymbolItem(symbol: "hand.raised.fill", description: "Volunteer", background: navy, foreground: gold),
            SymbolItem(symbol: "figure.2.and.child.holdinghands", description: "Family", background: red, foreground: white),
            SymbolItem(symbol: "heart.text.square.fill", description: "Rosary", background: navy, foreground: gold),
            SymbolItem(symbol: "wineglass.fill", description: "Knight of Wine", background: red, foreground: gold),
        ]
    }()

    // MARK: - Build

    private static func buildStickers() -> [MSSticker] {
        var result: [MSSticker] = []
        for item in imageItems {
            if let sticker = stickerFromAsset(item.assetName, description: item.description) {
                result.append(sticker)
            }
        }
        if let data = BundledStickerImage.knightOfWinePNG,
           let sticker = writeSticker(data: data, fileName: "KnightOfWine.png", description: "Knight of Wine") {
            result.append(sticker)
        }
        if let data = BundledStickerImage.knightOfWineLightPNG,
           let sticker = writeSticker(data: data, fileName: "KnightOfWineLight.png",
                                       description: "Knight of Wine (light)") {
            result.append(sticker)
        }
        for item in symbolItems {
            if let sticker = stickerFromSymbol(item) {
                result.append(sticker)
            }
        }
        return result
    }

    private static func stickerFromAsset(_ name: String, description: String) -> MSSticker? {
        guard let image = UIImage(named: name),
              let data = image.pngData() else { return nil }
        return writeSticker(data: data, fileName: "\(name).png", description: description)
    }

    private static func stickerFromSymbol(_ item: SymbolItem) -> MSSticker? {
        let size: CGFloat = 300
        let renderer = UIGraphicsImageRenderer(size: CGSize(width: size, height: size))
        let image = renderer.image { _ in
            let rect = CGRect(x: 0, y: 0, width: size, height: size)
            let path = UIBezierPath(roundedRect: rect, cornerRadius: size * 0.22)
            item.background.setFill()
            path.fill()

            let config = UIImage.SymbolConfiguration(pointSize: size * 0.42, weight: .semibold)
            guard let symbol = UIImage(systemName: item.symbol, withConfiguration: config)?
                .withTintColor(item.foreground, renderingMode: .alwaysOriginal) else { return }
            let symbolSize = symbol.size
            let origin = CGPoint(x: (size - symbolSize.width) / 2, y: (size - symbolSize.height) / 2)
            symbol.draw(at: origin)
        }
        guard let data = image.pngData() else { return nil }
        let safe = item.symbol.replacingOccurrences(of: ".", with: "_")
        return writeSticker(data: data, fileName: "symbol-\(safe).png", description: item.description)
    }

    private static func writeSticker(data: Data, fileName: String, description: String) -> MSSticker? {
        let url = stickerDirectory.appendingPathComponent(fileName)
        do {
            try data.write(to: url, options: .atomic)
            return try MSSticker(contentsOfFileURL: url, localizedDescription: description)
        } catch {
            return nil
        }
    }

    // MARK: - MSStickerBrowserViewDataSource

    override func numberOfStickers(in stickerBrowserView: MSStickerBrowserView) -> Int {
        stickers.count
    }

    override func stickerBrowserView(_ stickerBrowserView: MSStickerBrowserView, stickerAt index: Int) -> MSSticker {
        stickers[index]
    }
}
