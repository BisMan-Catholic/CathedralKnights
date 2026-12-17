import Foundation

/// Embedded sticker images (base64 resources in the Messages extension bundle).
enum BundledStickerImage {
    /// Quarterly Knights Mass
    static var QuarterlyKnightsMass: Data? { load("QuarterlyKnightsMass") }

    /// The Foxhole
    static var TheFoxhole: Data? { load("TheFoxhole") }

    /// Mary's Men
    static var MarysMen: Data? { load("MarysMen") }

    /// The Breach
    static var TheBreach: Data? { load("TheBreach") }

    /// 1st Wed. Votive Mass for St. Joseph
    static var StJosephMass: Data? { load("StJosephMass") }

    /// Reasonable Faith
    static var ReasonableFaith: Data? { load("ReasonableFaith") }

    /// The Forge
    static var TheForge: Data? { load("TheForge") }

    /// Path to Magnanimity
    static var PathToMagnanimity: Data? { load("PathToMagnanimity") }

    /// Men's Movie Night
    static var MensMovieNight: Data? { load("MensMovieNight") }

    /// 4th Sunday of Advent Breakfast
    static var AdventBreakfast: Data? { load("AdventBreakfast") }

    /// Dads in Prayer
    static var DadsInPrayer: Data? { load("DadsInPrayer") }

    /// Knight of Wine
    static var KnightOfWine: Data? { load("KnightOfWine") }

    /// Knight of Wine (light)
    static var KnightOfWineLight: Data? { load("KnightOfWineLight") }

    /// Caramel Rolls for Life
    static var CaramelRollsForLife: Data? { load("CaramelRollsForLife") }

    /// Palm Sunday Breakfast
    static var PalmSundayBreakfast: Data? { load("PalmSundayBreakfast") }

    private static func load(_ resource: String) -> Data? {
        // Prefer single .b64; fall back to concatenated _a + _b parts for large assets.
        if let data = decodeSingle(resource) {
            return data
        }
        guard let a = readB64String("\(resource)_a"),
              let b = readB64String("\(resource)_b") else { return nil }
        let combined = a + b
        return Data(base64Encoded: combined)
    }

    private static func decodeSingle(_ resource: String) -> Data? {
        guard let b64 = readB64String(resource) else { return nil }
        return Data(base64Encoded: b64)
    }

    private static func readB64String(_ resource: String) -> String? {
        guard let url = Bundle.main.url(forResource: resource, withExtension: "b64"),
              let raw = try? String(contentsOf: url, encoding: .utf8) else { return nil }
        return raw.filter { !$0.isWhitespace }
    }
}
