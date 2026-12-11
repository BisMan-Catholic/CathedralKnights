import SwiftUI

enum Theme {
    static let navy = Color("Navy")
    static let gold = Color("Gold")
    static let red = Color("KnightRed")
    /// Card colors match the Knights of Columbus Wallet passes.
    static let councilCard = Color(red: 244 / 255, green: 244 / 255, blue: 246 / 255)
    static let assemblyCard = Color(red: 190 / 255, green: 192 / 255, blue: 216 / 255)
    static let cardLabel = Color(red: 200 / 255, green: 66 / 255, blue: 52 / 255)
}

/// Navy banner used at the top of Home, Join and the App Clip.
struct CouncilBanner: View {
    var title: String
    var subtitle: String

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(subtitle.uppercased())
                .font(.caption.weight(.semibold))
                .kerning(1)
                .foregroundStyle(Theme.gold)
            Text(title)
                .font(.largeTitle.bold())
                .foregroundStyle(.white)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(20)
        .background(Theme.navy, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
        .accessibilityElement(children: .combine)
    }
}

extension Date {
    /// "Wed, Dec 16 · 8:30 PM" in the council's time zone.
    func eventString(allDay: Bool = false, timeZone: TimeZone = .council) -> String {
        var style = Date.FormatStyle(date: .abbreviated, time: allDay ? .omitted : .shortened)
        style.timeZone = timeZone
        return formatted(style.weekday(.abbreviated))
    }

    func timeString(timeZone: TimeZone = .council) -> String {
        var style = Date.FormatStyle(date: .omitted, time: .shortened)
        style.timeZone = timeZone
        return formatted(style)
    }
}

extension TimeZone {
    static let council = TimeZone(identifier: "America/Chicago") ?? .current
}
