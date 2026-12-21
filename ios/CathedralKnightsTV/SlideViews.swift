import SwiftUI
import UIKit

/// One slide, drawn for the TV's 1920 × 1080 screen in the council's navy and gold.
struct SlideView: View {
    let slide: DisplaySlide
    let images: [URL: UIImage]
    let councilNumber: String

    var body: some View {
        if let layout = slide.layout {
            LayoutSlide(layout: layout, slide: slide, images: images)
        } else {
            BuiltInSlide(slide: slide, images: images, councilNumber: councilNumber)
        }
    }
}

/// A slide drawn the way this app drew it before the Slides tab's layouts, for a server that sends none.
private struct BuiltInSlide: View {
    let slide: DisplaySlide
    let images: [URL: UIImage]
    let councilNumber: String

    var body: some View {
        switch slide {
        case let .meeting(s): MeetingSlide(slide: s, logo: s.imageUrl.flatMap { images[$0] })
        case let .award(s): AwardSlide(slide: s, image: s.imageUrl.flatMap { images[$0] }, councilNumber: councilNumber)
        case let .weeklyGroups(s): WeeklyGroupsSlide(slide: s, images: images, councilNumber: councilNumber)
        case let .monthlyGroups(s): MonthlyGroupsSlide(slide: s, images: images, councilNumber: councilNumber)
        case let .event(s): EventSlide(slide: s, image: s.imageUrl.flatMap { images[$0] })
        case let .join(s): JoinSlide(slide: s, qrImage: s.qrImageUrl.flatMap { images[$0] }, logo: s.logoUrl.flatMap { images[$0] })
        case .custom: Theme.navy.ignoresSafeArea()
        }
    }
}

// MARK: Pieces shared by the slides

/// Navy fading to gold toward the top right, like the council's slides.
private struct NavyGoldBackground: View {
    var body: some View {
        LinearGradient(
            stops: [
                .init(color: Theme.navy, location: 0),
                .init(color: Theme.navy, location: 0.5),
                .init(color: Theme.gold.opacity(0.9), location: 1),
            ],
            startPoint: .bottomLeading,
            endPoint: .topTrailing
        )
        .ignoresSafeArea()
    }
}

private extension Font {
    /// The slides' serif type.
    static func slide(_ size: CGFloat, weight: Font.Weight = .regular) -> Font {
        .system(size: size, weight: weight, design: .serif)
    }
}

/// The screen's margins, the same on every slide.
private enum Margins {
    static let horizontal: CGFloat = 120
    static let vertical: CGFloat = 70
    /// The width left between the side margins on the TV's 1920-point-wide screen.
    static let width: CGFloat = 1920 - 2 * horizontal
}

private struct SlideScaleKey: EnvironmentKey {
    static let defaultValue: CGFloat = 1
}

private extension EnvironmentValues {
    /// How much smaller a slide's type and pictures are drawn so all of it fits on the screen (1 is full size).
    var slideScale: CGFloat {
        get { self[SlideScaleKey.self] }
        set { self[SlideScaleKey.self] = newValue }
    }
}

/// The slides' serif type, made smaller with the rest of the slide when it has to fit.
private struct SlideFont: ViewModifier {
    @Environment(\.slideScale) var scale
    let size: CGFloat
    var weight: Font.Weight = .regular
    var italic = false

    func body(content: Content) -> some View {
        let font = Font.system(size: size * scale, weight: weight, design: .serif)
        content.font(italic ? font.italic() : font)
    }
}

private extension View {
    func slideFont(_ size: CGFloat, weight: Font.Weight = .regular, italic: Bool = false) -> some View {
        modifier(SlideFont(size: size, weight: weight, italic: italic))
    }
}

/// Fits a slide inside the screen's margins: the full size when it all shows, else smaller steps until it does.
/// Long award posts and busy weeks get smaller type and pictures instead of running off the screen.
private struct FitOnSlide<Content: View>: View {
    @ViewBuilder var content: Content

    var body: some View {
        ViewThatFits(in: .vertical) {
            content.environment(\.slideScale, 1)
            content.environment(\.slideScale, 0.92)
            content.environment(\.slideScale, 0.84)
            content.environment(\.slideScale, 0.76)
            content.environment(\.slideScale, 0.68)
            content.environment(\.slideScale, 0.6)
            content.environment(\.slideScale, 0.52)
            content.environment(\.slideScale, 0.44)
            content.environment(\.slideScale, 0.36)
        }
        .padding(.horizontal, Margins.horizontal)
        .padding(.vertical, Margins.vertical)
    }
}

/// The council's shield (with its Council 6540 ribbon), `size` points tall.
struct Emblem: View {
    var size: CGFloat
    var body: some View {
        Image("Shield")
            .resizable()
            .scaledToFit()
            .frame(height: size)
            .accessibilityHidden(true)
    }
}

private struct SponsorFooter: View {
    @Environment(\.slideScale) var scale
    let councilNumber: String
    var body: some View {
        HStack(spacing: 28 * scale) {
            Text("Sponsored by:")
            Emblem(size: 110 * scale)
            Text(councilNumber.isEmpty ? "the Knights of Columbus" : "Council \(councilNumber)")
        }
        .slideFont(36)
        .foregroundStyle(Theme.gold)
    }
}

/// A rounded navy box with a soft gold glow, for each day's groups.
private struct GlowBox<Content: View>: View {
    @Environment(\.slideScale) var scale
    var width: CGFloat = 480
    var minHeight: CGFloat = 0
    var padding: CGFloat = 36
    @ViewBuilder var content: Content
    var body: some View {
        content
            .multilineTextAlignment(.center)
            .padding(padding * scale)
            .frame(width: width)
            .frame(minHeight: minHeight * scale, alignment: .top)
            .background(Theme.navy, in: RoundedRectangle(cornerRadius: 30, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 30, style: .continuous).strokeBorder(Theme.gold.opacity(0.55), lineWidth: 3))
            .shadow(color: Theme.gold.opacity(0.55), radius: 26)
    }
}

/// A logo, fit inside `maxHeight` points (made smaller with the slide), or nothing while it loads.
private struct Logo: View {
    @Environment(\.slideScale) var scale
    let image: UIImage?
    var maxWidth: CGFloat = .infinity
    var maxHeight: CGFloat
    var body: some View {
        if let image {
            Image(uiImage: image)
                .resizable()
                .scaledToFit()
                .frame(maxWidth: maxWidth == .infinity ? .infinity : maxWidth * scale, maxHeight: maxHeight * scale)
                .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                .accessibilityHidden(true)
        }
    }
}

/// A photo, or nothing while it loads.
private struct Photo: View {
    let image: UIImage?
    var maxWidth: CGFloat
    var maxHeight: CGFloat
    var body: some View {
        if let image {
            Image(uiImage: image)
                .resizable()
                .scaledToFit()
                .frame(maxWidth: maxWidth, maxHeight: maxHeight)
                .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                .shadow(color: .black.opacity(0.35), radius: 18, y: 8)
        }
    }
}

// MARK: Slides

private struct MeetingSlide: View {
    let slide: DisplaySlide.Meeting
    /// The uploaded logo or the meeting's picture on the website; the council's shield until it loads or without one.
    let logo: UIImage?

    var body: some View {
        ZStack {
            NavyGoldBackground()
            FitOnSlide { Content(slide: slide, logo: logo) }
        }
    }

    private struct Content: View {
        @Environment(\.slideScale) var scale
        let slide: DisplaySlide.Meeting
        let logo: UIImage?

        var body: some View {
            HStack(spacing: 80 * scale) {
                VStack(alignment: .leading, spacing: 44 * scale) {
                    Text(slide.heading)
                        .slideFont(100)
                    Text("Day:  \(slide.date)")
                    Text("Meeting Time:  \(slide.time)")
                    if !slide.location.isEmpty {
                        Text(slide.location)
                            .slideFont(48)
                            .opacity(0.9)
                    }
                }
                .slideFont(62)
                .foregroundStyle(Theme.gold)
                .frame(maxWidth: .infinity, alignment: .leading)
                if let logo {
                    Image(uiImage: logo)
                        .resizable()
                        .scaledToFit()
                        .frame(maxWidth: 620 * scale, maxHeight: 620 * scale)
                        .accessibilityHidden(true)
                } else {
                    Emblem(size: 460 * scale)
                }
            }
        }
    }
}

/// The winner's photo beside the post's words, like the Upcoming Event slide.
private struct AwardSlide: View {
    let slide: DisplaySlide.Award
    let image: UIImage?
    let councilNumber: String

    var body: some View {
        ZStack {
            Theme.navy.ignoresSafeArea()
            FitOnSlide { Content(slide: slide, image: image) }
        }
    }

    private struct Content: View {
        @Environment(\.slideScale) var scale
        let slide: DisplaySlide.Award
        let image: UIImage?

        var body: some View {
            HStack(spacing: 70 * scale) {
                if slide.imageUrl != nil {
                    Photo(image: image, maxWidth: 680 * scale, maxHeight: 900 * scale)
                } else {
                    Emblem(size: 520 * scale)
                }
                VStack(alignment: .leading, spacing: 24 * scale) {
                    VStack(alignment: .leading, spacing: 4 * scale) {
                        Text(slide.heading)
                            .slideFont(80)
                        if !slide.period.isEmpty {
                            Text(slide.period)
                                .slideFont(56)
                                .opacity(0.9)
                        }
                    }
                    .foregroundStyle(.white)
                    // The post's own words, all of them, or just the name when the post had no text.
                    if let text = slide.text, !text.isEmpty {
                        Text(text)
                            .slideFont(46)
                            .foregroundStyle(Theme.gold)
                    } else if let name = slide.displayName {
                        Text(name)
                            .slideFont(70)
                            .foregroundStyle(Theme.gold)
                    }
                    if let note = slide.note {
                        Text(note)
                            .slideFont(32)
                            .foregroundStyle(.white.opacity(0.9))
                    }
                }
                .multilineTextAlignment(.leading)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
    }
}

/// The week's groups in a row of boxes, one for each day, sharing `width` points.
private struct WeekBoxes: View {
    @Environment(\.slideScale) var scale
    let days: [DisplaySlide.WeeklyGroups.Day]
    let images: [URL: UIImage]
    let width: CGFloat

    private var boxWidth: CGFloat {
        let count = CGFloat(max(days.count, 1))
        return min(480, (width - (count - 1) * 24) / count)
    }

    var body: some View {
        HStack(alignment: .top, spacing: 24) {
            ForEach(days, id: \.weekday) { day in
                GlowBox(width: boxWidth, minHeight: 300, padding: 18) {
                    VStack(spacing: 14 * scale) {
                        Text(day.weekday)
                            .slideFont(40)
                            .lineLimit(1)
                            .minimumScaleFactor(0.6)
                        ForEach(Array(day.items.enumerated()), id: \.offset) { _, item in
                            VStack(spacing: 6 * scale) {
                                Logo(image: item.imageUrl.flatMap { images[$0] }, maxHeight: day.items.count > 1 ? 130 : 190)
                                Text(item.title).slideFont(28)
                                Text(item.time).slideFont(26, italic: true)
                            }
                        }
                    }
                    .foregroundStyle(Theme.gold)
                }
            }
        }
        .multilineTextAlignment(.center)
    }
}

/// The monthly gatherings in a row of boxes sharing `width` points.
private struct MonthBoxes: View {
    @Environment(\.slideScale) var scale
    let items: [DisplaySlide.MonthlyGroups.Item]
    let images: [URL: UIImage]
    let width: CGFloat

    private var boxWidth: CGFloat {
        let count = CGFloat(max(items.count, 1))
        return min(480, (width - (count - 1) * 60) / count)
    }

    var body: some View {
        HStack(alignment: .top, spacing: 60) {
            ForEach(Array(items.enumerated()), id: \.offset) { _, item in
                GlowBox(width: boxWidth, minHeight: 300, padding: 28) {
                    VStack(spacing: 14 * scale) {
                        Logo(image: item.imageUrl.flatMap { images[$0] }, maxHeight: 210)
                        Text(item.when)
                            .slideFont(36)
                        Text(item.title)
                            .slideFont(40)
                            .foregroundStyle(.white)
                        Text(item.time)
                            .slideFont(34, italic: true)
                        Text("Next: \(item.next)")
                            .slideFont(28)
                            .foregroundStyle(.white.opacity(0.85))
                    }
                    .foregroundStyle(Theme.gold)
                }
            }
        }
        .multilineTextAlignment(.center)
    }
}

private struct WeeklyGroupsSlide: View {
    let slide: DisplaySlide.WeeklyGroups
    let images: [URL: UIImage]
    let councilNumber: String

    var body: some View {
        ZStack {
            NavyGoldBackground()
            FitOnSlide { Content(slide: slide, images: images, councilNumber: councilNumber) }
        }
    }

    private struct Content: View {
        @Environment(\.slideScale) var scale
        let slide: DisplaySlide.WeeklyGroups
        let images: [URL: UIImage]
        let councilNumber: String

        var body: some View {
            VStack(spacing: 0) {
                Text(slide.heading).slideFont(84)
                Text(slide.subheading).slideFont(48)
                Spacer(minLength: 30 * scale)
                WeekBoxes(days: slide.days, images: images, width: Margins.width)
                Spacer(minLength: 30 * scale)
                SponsorFooter(councilNumber: councilNumber)
            }
            .foregroundStyle(Theme.gold)
            .multilineTextAlignment(.center)
        }
    }
}

private struct MonthlyGroupsSlide: View {
    let slide: DisplaySlide.MonthlyGroups
    let images: [URL: UIImage]
    let councilNumber: String

    var body: some View {
        ZStack {
            NavyGoldBackground()
            FitOnSlide { Content(slide: slide, images: images, councilNumber: councilNumber) }
        }
    }

    private struct Content: View {
        @Environment(\.slideScale) var scale
        let slide: DisplaySlide.MonthlyGroups
        let images: [URL: UIImage]
        let councilNumber: String

        var body: some View {
            VStack(spacing: 0) {
                Text(slide.heading).slideFont(84)
                Text(slide.subheading).slideFont(48)
                Spacer(minLength: 30 * scale)
                MonthBoxes(items: slide.items, images: images, width: Margins.width)
                Spacer(minLength: 30 * scale)
                SponsorFooter(councilNumber: councilNumber)
            }
            .foregroundStyle(Theme.gold)
            .multilineTextAlignment(.center)
        }
    }
}

private struct EventSlide: View {
    let slide: DisplaySlide.Event
    let image: UIImage?

    var body: some View {
        ZStack {
            NavyGoldBackground()
            if image == nil {
                Emblem(size: 760).opacity(0.1)
            }
            HStack(spacing: 80) {
                if let image {
                    Photo(image: image, maxWidth: 820, maxHeight: 820)
                }
                VStack(alignment: image == nil ? .center : .leading, spacing: 26) {
                    Text("UPCOMING EVENT")
                        .font(.system(size: 30, weight: .semibold))
                        .kerning(4)
                        .foregroundStyle(Theme.gold.opacity(0.9))
                    Text(slide.title)
                        .font(.slide(84))
                        .foregroundStyle(Theme.gold)
                        .lineLimit(3)
                        .minimumScaleFactor(0.5)
                    Text(slide.time.isEmpty ? slide.date : "\(slide.date) · \(slide.time)")
                        .font(.slide(46))
                        .lineLimit(2)
                        .minimumScaleFactor(0.6)
                    if !slide.location.isEmpty {
                        Text(slide.location)
                            .font(.slide(38))
                            .opacity(0.9)
                    }
                    if !slide.summary.isEmpty {
                        Text(slide.summary)
                            .font(.slide(34))
                            .opacity(0.85)
                            .lineLimit(6)
                    }
                }
                .foregroundStyle(.white)
                .multilineTextAlignment(image == nil ? .center : .leading)
                .frame(maxWidth: image == nil ? 1400 : .infinity, alignment: image == nil ? .center : .leading)
            }
            .padding(.horizontal, 120)
        }
    }
}

/// The Knights' meeting logo and the join words beside a QR code big enough to scan from across the room.
private struct JoinSlide: View {
    let slide: DisplaySlide.Join
    /// The QR code uploaded on the Slides tab, once it has loaded.
    let qrImage: UIImage?
    /// The Knights' meeting logo, the same one as on the meeting slide, once it has loaded.
    let logo: UIImage?

    var body: some View {
        ZStack {
            Theme.navy.ignoresSafeArea()
            FitOnSlide { Content(slide: slide, qrImage: qrImage, logo: logo) }
        }
    }

    private struct Content: View {
        @Environment(\.slideScale) var scale
        let slide: DisplaySlide.Join
        let qrImage: UIImage?
        let logo: UIImage?

        var body: some View {
            HStack(spacing: 90 * scale) {
                VStack(alignment: .leading, spacing: 36 * scale) {
                    if let logo {
                        Image(uiImage: logo)
                            .resizable()
                            .scaledToFit()
                            .frame(maxWidth: 700 * scale, maxHeight: 300 * scale, alignment: .leading)
                            .accessibilityHidden(true)
                    } else if slide.logoUrl == nil {
                        Emblem(size: 260 * scale)
                    }
                    Text(slide.heading)
                        .slideFont(84)
                    Text(slide.body)
                        .slideFont(54)
                }
                .foregroundStyle(.white)
                .multilineTextAlignment(.leading)
                .frame(maxWidth: .infinity, alignment: .leading)
                VStack(spacing: 28 * scale) {
                    Group {
                        if let qrImage {
                            Image(uiImage: qrImage)
                                .interpolation(.none)
                                .resizable()
                                .scaledToFit()
                                .accessibilityLabel("QR code to join")
                        } else if slide.qrImageUrl == nil {
                            QRCodeView(url: slide.url)
                        } else {
                            Color.white
                        }
                    }
                    .frame(width: 560 * scale, height: 560 * scale)
                    .padding(24 * scale)
                    .background(.white, in: RoundedRectangle(cornerRadius: 16))
                    Text("Scan to join today!")
                        .slideFont(44)
                        .foregroundStyle(Theme.gold)
                }
            }
        }
    }
}

// MARK: Slides from the Slides tab's layouts

/// A slide drawn from its layout: each part in its box, placed by percentages of the screen, with its text and
/// boxes made smaller until they fit, the same way the dashboard's preview draws it.
private struct LayoutSlide: View {
    let layout: SlideLayout
    let slide: DisplaySlide
    let images: [URL: UIImage]

    var body: some View {
        GeometryReader { geo in
            let width = geo.size.width
            let height = geo.size.height
            ZStack(alignment: .topLeading) {
                background
                ForEach(layout.parts) { part in
                    LayoutPart(part: part, slide: slide, images: images, screenWidth: width)
                        .frame(width: max(1, part.w / 100 * width), height: max(1, part.h / 100 * height))
                        .clipped()
                        .position(x: (part.x + part.w / 2) / 100 * width, y: (part.y + part.h / 2) / 100 * height)
                }
            }
        }
        .ignoresSafeArea()
    }

    @ViewBuilder private var background: some View {
        switch layout.background.style {
        case "gradient":
            NavyGoldBackground()
        case "picture":
            ZStack {
                Theme.navy
                if let url = layout.background.imageUrl.flatMap(URL.init(string:)), let image = images[url] {
                    Image(uiImage: image)
                        .resizable()
                        .scaledToFill()
                        .accessibilityHidden(true)
                }
            }
            .clipped()
            .ignoresSafeArea()
        default:
            Theme.navy.ignoresSafeArea()
        }
    }
}

/// Fits a part's content in its box: the full size when it fits, else smaller steps until it does.
private struct FitInBox<Content: View>: View {
    var alignment: Alignment = .center
    @ViewBuilder var content: Content

    var body: some View {
        ViewThatFits(in: .vertical) {
            content.environment(\.slideScale, 1)
            content.environment(\.slideScale, 0.9)
            content.environment(\.slideScale, 0.8)
            content.environment(\.slideScale, 0.7)
            content.environment(\.slideScale, 0.62)
            content.environment(\.slideScale, 0.54)
            content.environment(\.slideScale, 0.46)
            content.environment(\.slideScale, 0.38)
            content.environment(\.slideScale, 0.3)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: alignment)
    }
}

private struct LayoutPart: View {
    let part: SlideLayout.Part
    let slide: DisplaySlide
    let images: [URL: UIImage]
    let screenWidth: CGFloat

    var body: some View {
        switch part.type {
        case "text":
            FitInBox(alignment: alignment) {
                LayoutText(lines: part.lines ?? [], align: horizontal, screenWidth: screenWidth)
            }
        case "image":
            if let url = part.image, let image = images[url] {
                Image(uiImage: image)
                    .resizable()
                    .scaledToFit()
                    .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .accessibilityHidden(true)
            } else if part.shield == true {
                Image("Shield")
                    .resizable()
                    .scaledToFit()
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .accessibilityHidden(true)
            }
        case "qr":
            LayoutQRCode(part: part, images: images)
        case "groups":
            FitInBox(alignment: .top) {
                switch slide {
                case let .weeklyGroups(s): WeekBoxes(days: s.days, images: images, width: part.w / 100 * screenWidth)
                case let .monthlyGroups(s): MonthBoxes(items: s.items, images: images, width: part.w / 100 * screenWidth)
                default: EmptyView()
                }
            }
        case "widget":
            FitInBox(alignment: .top) {
                LayoutWidget(part: part, images: images, width: part.w / 100 * screenWidth)
            }
        default:
            EmptyView()
        }
    }

    private var horizontal: HorizontalAlignment {
        switch part.align {
        case "left": .leading
        case "right": .trailing
        default: .center
        }
    }

    private var alignment: Alignment {
        let h: HorizontalAlignment = horizontal
        switch part.valign {
        case "top": return Alignment(horizontal: h, vertical: .top)
        case "bottom": return Alignment(horizontal: h, vertical: .bottom)
        default: return Alignment(horizontal: h, vertical: .center)
        }
    }
}

/// A text part's lines, sized as a share of the screen's width and made smaller with the part when it has to fit.
private struct LayoutText: View {
    @Environment(\.slideScale) var scale
    let lines: [SlideLayout.Line]
    let align: HorizontalAlignment
    let screenWidth: CGFloat

    var body: some View {
        VStack(alignment: align, spacing: 0.6 / 100 * screenWidth * scale) {
            ForEach(Array(lines.enumerated()), id: \.offset) { _, line in
                Text(line.text)
                    .font(.system(size: max(8, line.size / 100 * screenWidth * scale), design: .serif))
                    .italic(line.italic == true)
                    .foregroundStyle(color(line.color))
            }
        }
        .multilineTextAlignment(align == .leading ? .leading : align == .trailing ? .trailing : .center)
        .frame(maxWidth: .infinity, alignment: Alignment(horizontal: align, vertical: .center))
    }

    private func color(_ name: String) -> Color {
        switch name {
        case "gold": Theme.gold
        case "navy": Theme.navy
        default: .white
        }
    }
}

/// A QR code part: a QR code picture from the Pictures tab, or one the TV makes for the part's link.
private struct LayoutQRCode: View {
    let part: SlideLayout.Part
    let images: [URL: UIImage]

    var body: some View {
        GeometryReader { geo in
            let side = min(geo.size.width, geo.size.height)
            Group {
                if let url = part.image, let image = images[url] {
                    Image(uiImage: image)
                        .interpolation(.none)
                        .resizable()
                        .scaledToFit()
                        .accessibilityLabel("QR code")
                } else if let link = part.url.flatMap(URL.init(string:)) {
                    QRCodeView(url: link)
                } else {
                    Color.white
                }
            }
            .padding(side * 0.04)
            .frame(width: side, height: side)
            .background(.white, in: RoundedRectangle(cornerRadius: side * 0.03))
            .frame(width: geo.size.width, height: geo.size.height, alignment: .top)
        }
    }
}

/// A widget part: the groups, events or news it lists, in boxes side by side or one under another, or the line it
/// shows when nothing matches. Sizes are points on the TV's 1920-point-wide screen, like the built-in slides.
private struct LayoutWidget: View {
    @Environment(\.slideScale) var scale
    let part: SlideLayout.Part
    let images: [URL: UIImage]
    let width: CGFloat

    private var items: [SlideLayout.WidgetItem] { part.items ?? [] }

    var body: some View {
        if items.isEmpty {
            Text(part.empty ?? "")
                .slideFont(46, italic: true)
                .foregroundStyle(Theme.gold)
                .multilineTextAlignment(.center)
                .frame(maxWidth: .infinity)
        } else if part.look == "list" {
            VStack(alignment: .leading, spacing: 24 * scale) {
                ForEach(Array(items.enumerated()), id: \.offset) { _, item in
                    HStack(spacing: 28 * scale) {
                        if let image = item.image.flatMap({ images[$0] }) {
                            Logo(image: image, maxWidth: 190, maxHeight: 150)
                        }
                        Words(item: item, alignment: .leading)
                    }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        } else {
            VStack(spacing: 40 * scale) {
                ForEach(Array(rows.enumerated()), id: \.offset) { _, row in
                    HStack(alignment: .top, spacing: 40) {
                        ForEach(Array(row.enumerated()), id: \.offset) { _, item in
                            GlowBox(width: boxWidth, padding: 24) {
                                VStack(spacing: 10 * scale) {
                                    Logo(image: item.image.flatMap { images[$0] }, maxHeight: items.count > 4 ? 130 : 190)
                                    Words(item: item, alignment: .center)
                                }
                            }
                        }
                    }
                }
            }
            .frame(maxWidth: .infinity)
        }
    }

    /// Up to four boxes in a row; more go in two rows (three at most past twelve, which the server never sends).
    private var columns: Int { items.count <= 4 ? items.count : min(6, (items.count + 1) / 2) }

    private var rows: [[SlideLayout.WidgetItem]] {
        stride(from: 0, to: items.count, by: max(columns, 1)).map { Array(items[$0 ..< min($0 + columns, items.count)]) }
    }

    private var boxWidth: CGFloat {
        let count = CGFloat(max(columns, 1))
        return min(columns <= 3 ? 500 : 384, (width - (count - 1) * 40) / count)
    }

    private struct Words: View {
        let item: SlideLayout.WidgetItem
        let alignment: HorizontalAlignment

        var body: some View {
            VStack(alignment: alignment, spacing: 6) {
                Text(item.title).slideFont(40).foregroundStyle(Theme.gold)
                if !item.detail.isEmpty {
                    Text(item.detail).slideFont(34, italic: true).foregroundStyle(.white)
                }
                if !item.place.isEmpty {
                    Text(item.place).slideFont(27).foregroundStyle(.white.opacity(0.85))
                }
            }
            .multilineTextAlignment(alignment == .leading ? .leading : .center)
        }
    }
}
