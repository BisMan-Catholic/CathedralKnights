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
        guard let url = Bundle.main.url(forResource: resource, withExtension: "b64"),
              let b64 = try? String(contentsOf: url, encoding: .utf8)
                .filter({ !$0.isWhitespace }),
              let data = Data(base64Encoded: b64) else { return nil }
        return data
    }
}
