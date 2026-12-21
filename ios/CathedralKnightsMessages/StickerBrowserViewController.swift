import Messages
import UIKit

/// Cathedral Knights stickers: council emblems, event and ministry logos, and symbol badges.
final class StickerBrowserViewController: MSStickerBrowserViewController {
    private lazy var stickers: [MSSticker] = Self.buildStickers()

    private static let stickerDirectory: URL = {
        let dir = FileManager.default.temporaryDirectory
            .appendingPathComponent("CathedralKnightsStickers", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }()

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

    private struct BundledItem {
        let data: Data?
        let fileName: String
        let description: String
    }

    private static let imageItems: [ImageItem] = [
        ImageItem(assetName: "EmblemCouncil", description: "Knights of Columbus council emblem"),
        ImageItem(assetName: "EmblemAssembly", description: "Fourth Degree assembly emblem"),
        ImageItem(assetName: "McGivneyGuild", description: "Father McGivney Guild"),
        ImageItem(assetName: "KeepChristInChristmas", description: "Keep Christ in Christmas"),
        ImageItem(assetName: "BedDrive", description: "Bed Drive"),
        ImageItem(assetName: "BloodDrive", description: "Blood Drive"),
        ImageItem(assetName: "CoatsForKids", description: "Coats for Kids"),
        ImageItem(assetName: "COR", description: "COR faith formation"),
        ImageItem(assetName: "EucharisticAdoration", description: "Eucharistic Adoration"),
        ImageItem(assetName: "KnightsRunning", description: "Knights Running"),
        ImageItem(assetName: "ParishMinistryFair", description: "Parish Ministry Fair"),
        ImageItem(assetName: "SpiritFestival", description: "Spirit Festival"),
        ImageItem(assetName: "Vocations", description: "Vocations"),
    ]

    private static var bundledItems: [BundledItem] {
        [
            BundledItem(data: BundledStickerImage.QuarterlyKnightsMass, fileName: "QuarterlyKnightsMass.png", description: "Quarterly Knights Mass"),
            BundledItem(data: BundledStickerImage.TheFoxhole, fileName: "TheFoxhole.png", description: "The Foxhole"),
            BundledItem(data: BundledStickerImage.MarysMen, fileName: "MarysMen.png", description: "Mary's Men"),
            BundledItem(data: BundledStickerImage.TheBreach, fileName: "TheBreach.png", description: "The Breach"),
            BundledItem(data: BundledStickerImage.StJosephMass, fileName: "StJosephMass.png", description: "1st Wed. Votive Mass for St. Joseph"),
            BundledItem(data: BundledStickerImage.ReasonableFaith, fileName: "ReasonableFaith.png", description: "Reasonable Faith"),
            BundledItem(data: BundledStickerImage.TheForge, fileName: "TheForge.png", description: "The Forge"),
            BundledItem(data: BundledStickerImage.PathToMagnanimity, fileName: "PathToMagnanimity.png", description: "Path to Magnanimity"),
            BundledItem(data: BundledStickerImage.MensMovieNight, fileName: "MensMovieNight.png", description: "Men's Movie Night"),
            BundledItem(data: BundledStickerImage.AdventBreakfast, fileName: "AdventBreakfast.png", description: "4th Sunday of Advent Breakfast"),
            BundledItem(data: BundledStickerImage.DadsInPrayer, fileName: "DadsInPrayer.png", description: "Dads in Prayer"),
            BundledItem(data: BundledStickerImage.KnightOfWine, fileName: "KnightOfWine.png", description: "Knight of Wine"),
            BundledItem(data: BundledStickerImage.KnightOfWineLight, fileName: "KnightOfWineLight.png", description: "Knight of Wine (light)"),
            BundledItem(data: BundledStickerImage.CaramelRollsForLife, fileName: "CaramelRollsForLife.png", description: "Caramel Rolls for Life"),
            BundledItem(data: BundledStickerImage.PalmSundayBreakfast, fileName: "PalmSundayBreakfast.png", description: "Palm Sunday Breakfast")
        ]
    }

    private static let symbolItems: [SymbolItem] = {
        let navy = UIColor(red: 0.043, green: 0.165, blue: 0.333, alpha: 1)
        let gold = UIColor(red: 0.886, green: 0.702, blue: 0.235, alpha: 1)
        let red = UIColor(red: 0.784, green: 0.259, blue: 0.204, alpha: 1)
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

    private static func buildStickers() -> [MSSticker] {
        var result: [MSSticker] = []
        for item in imageItems {
            if let sticker = stickerFromAsset(item.assetName, description: item.description) {
                result.append(sticker)
            }
        }
        for item in bundledItems {
            guard let data = item.data,
                  let sticker = writeSticker(data: data, fileName: item.fileName, description: item.description)
            else { continue }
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
            symbol.draw(at: CGPoint(x: (size - symbolSize.width) / 2, y: (size - symbolSize.height) / 2))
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

    override func numberOfStickers(in stickerBrowserView: MSStickerBrowserView) -> Int {
        stickers.count
    }

    override func stickerBrowserView(_ stickerBrowserView: MSStickerBrowserView, stickerAt index: Int) -> MSSticker {
        stickers[index]
    }
}
