import Foundation

/// Embedded sticker images that are not in the asset catalog.
enum BundledStickerImage {
    /// Original Knight of Wine logo (transparent PNG).
    static let knightOfWinePNG: Data? = load(parts: ["KnightOfWine_a", "KnightOfWine_b"])

    /// Knight of Wine logo retuned to the app's light navy / gold surfaces.
    static let knightOfWineLightPNG: Data? = load(parts: ["KnightOfWineLight_a", "KnightOfWineLight_b"])

    private static func load(parts: [String]) -> Data? {
        var b64 = ""
        for part in parts {
            guard let url = Bundle.main.url(forResource: part, withExtension: "b64"),
                  let chunk = try? String(contentsOf: url, encoding: .utf8) else { return nil }
            b64 += chunk.filter { !$0.isWhitespace }
        }
        return Data(base64Encoded: b64)
    }
}
