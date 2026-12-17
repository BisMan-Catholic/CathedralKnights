import Foundation

/// Embedded sticker images that are not in the asset catalog.
enum BundledStickerImage {
    /// Knight of Wine logo (transparent PNG), decoded from the extension resource `KnightOfWine.b64`.
    static let knightOfWinePNG: Data? = {
        guard let url = Bundle.main.url(forResource: "KnightOfWine", withExtension: "b64"),
              let b64 = try? String(contentsOf: url, encoding: .utf8)
                .filter({ !$0.isspace }),
              let data = Data(base64Encoded: b64) else { return nil }
        return data
    }()
}
