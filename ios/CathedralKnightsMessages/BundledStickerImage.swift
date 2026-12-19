import Foundation

/// Embedded sticker images (base64 resources in the Messages extension bundle).
enum BundledStickerImage {
    static var QuarterlyKnightsMass: Data? { load("QuarterlyKnightsMass") }
    static var TheFoxhole: Data? { load("TheFoxhole") }
    static var MarysMen: Data? { load("MarysMen") }
    static var TheBreach: Data? { load("TheBreach") }
    static var StJosephMass: Data? { load("StJosephMass") }
    static var ReasonableFaith: Data? { load("ReasonableFaith") }
    static var TheForge: Data? { load("TheForge") }
    static var PathToMagnanimity: Data? { load("PathToMagnanimity") }
    static var MensMovieNight: Data? { load("MensMovieNight") }
    static var AdventBreakfast: Data? { load("AdventBreakfast") }
    static var DadsInPrayer: Data? { load("DadsInPrayer") }
    static var KnightOfWine: Data? { load("KnightOfWine") }
    static var KnightOfWineLight: Data? { load("KnightOfWineLight") }
    static var CaramelRollsForLife: Data? { load("CaramelRollsForLife") }
    static var PalmSundayBreakfast: Data? { load("PalmSundayBreakfast") }

    private static func load(_ resource: String) -> Data? {
        // Prefer a single .b64 file when present.
        if let data = decode(resource) {
            return data
        }
        // Otherwise concatenate _a + _b + _c + _d parts (for large assets).
        var combined = ""
        for suffix in ["_a", "_b", "_c", "_d"] {
            if let part = readB64String(resource + suffix) {
                combined += part
            }
        }
        guard !combined.isEmpty else { return nil }
        return Data(base64Encoded: combined)
    }

    private static func decode(_ resource: String) -> Data? {
        guard let b64 = readB64String(resource) else { return nil }
        return Data(base64Encoded: b64)
    }

    private static func readB64String(_ resource: String) -> String? {
        guard let url = Bundle.main.url(forResource: resource, withExtension: "b64"),
              let raw = try? String(contentsOf: url, encoding: .utf8) else { return nil }
        return raw.filter { !$0.isWhitespace }
    }
}
