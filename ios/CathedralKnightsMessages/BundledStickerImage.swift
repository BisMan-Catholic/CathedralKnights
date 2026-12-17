import Foundation

/// Embedded sticker images that are not in the asset catalog.
enum BundledStickerImage {
    /// Original Knight of Wine logo (transparent PNG).
    static let knightOfWinePNG: Data? = load(resource: "KnightOfWine")

    /// Knight of Wine logo retuned to the app's light navy / gold surfaces.
    static let knightOfWineLightPNG: Data? = load(resource: "KnightOfWineLight")

    private static func load(resource: String) -> Data? {
        guard let url = Bundle.main.url(forResource: resource, withExtension: "b64"),
              let b64 = try? String(contentsOf: url, encoding: .utf8)
                .filter({ !$0.isspace }),
              let data = Data(base64Encoded: b64) else { return nil }
        return data
    }
}
