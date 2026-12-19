import SwiftUI
import UIKit

/// One slide, drawn for the TV's 1920 × 1080 screen in the council's navy and gold.
struct SlideView: View {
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
        case let .join(s): JoinSlide(slide: s, qrImage: s.qrImageUrl.flatMap { images[$0] })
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
    let councilNumber: String
    var body: some View {
        HStack(spacing: 28) {
            Text("Sponsored by:")
            Emblem(size: 110)
            Text(councilNumber.isEmpty ? "the Knights of Columbus" : "Council \(councilNumber)")
        }
        .font(.slide(36))
        .foregroundStyle(Theme.gold)
    }
}

/// A rounded navy box with a soft gold glow, for each day's groups.
private struct GlowBox<Content: View>: View {
    var width: CGFloat = 480
    var minHeight: CGFloat = 330
    var padding: CGFloat = 36
    @ViewBuilder var content: Content
    var body: some View {
        content
            .multilineTextAlignment(.center)
            .padding(padding)
            .frame(width: width)
            .frame(minHeight: minHeight, alignment: .top)
            .background(Theme.navy, in: RoundedRectangle(cornerRadius: 30, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 30, style: .continuous).strokeBorder(Theme.gold.opacity(0.55), lineWidth: 3))
            .shadow(color: Theme.gold.opacity(0.55), radius: 26)
    }
}

/// A group's logo, fit inside its box, or nothing while it loads.
private struct Logo: View {
    let image: UIImage?
    var maxHeight: CGFloat
    var body: some View {
        if let image {
            Image(uiImage: image)
                .resizable()
                .scaledToFit()
                .frame(maxHeight: maxHeight)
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
            HStack(spacing: 80) {
                VStack(alignment: .leading, spacing: 44) {
                    Text(slide.heading)
                        .font(.slide(100))
                    Text("Day:  \(slide.date)")
                    Text("Meeting Time:  \(slide.time)")
                    if !slide.location.isEmpty {
                        Text(slide.location)
                            .font(.slide(48))
                            .opacity(0.9)
                    }
                }
                .font(.slide(62))
                .foregroundStyle(Theme.gold)
                .lineLimit(2)
                .minimumScaleFactor(0.6)
                Spacer(minLength: 0)
                if let logo {
                    Image(uiImage: logo)
                        .resizable()
                        .scaledToFit()
                        .frame(maxWidth: 620, maxHeight: 620)
                        .accessibilityHidden(true)
                } else {
                    Emblem(size: 460)
                }
            }
            .padding(.horizontal, 140)
        }
    }
}

private struct AwardSlide: View {
    let slide: DisplaySlide.Award
    let image: UIImage?
    let councilNumber: String

    var body: some View {
        ZStack {
            Theme.navy.ignoresSafeArea()
            HStack(spacing: 60) {
                Emblem(size: 560)
                    .frame(width: 460)
                VStack(spacing: 22) {
                    VStack(spacing: 4) {
                        Text(slide.heading)
                        if !slide.period.isEmpty { Text(slide.period) }
                    }
                    .font(.slide(80))
                    .foregroundStyle(.white)
                    .lineLimit(1)
                    .minimumScaleFactor(0.6)
                    if slide.imageUrl != nil {
                        Photo(image: image, maxWidth: 1000, maxHeight: slide.period.isEmpty ? 620 : 540)
                            .frame(minHeight: image == nil ? 540 : nil)
                    }
                    // The post's own words, or just the name when the post had no text.
                    if let text = slide.text, !text.isEmpty {
                        Text(text)
                            .font(.slide(slide.imageUrl == nil ? 64 : 46))
                            .foregroundStyle(Theme.gold)
                            .multilineTextAlignment(.center)
                            .lineLimit(4)
                            .minimumScaleFactor(0.5)
                    } else if let name = slide.displayName {
                        Text(name)
                            .font(.slide(slide.imageUrl == nil ? 84 : 60))
                            .foregroundStyle(Theme.gold)
                            .multilineTextAlignment(.center)
                            .lineLimit(2)
                            .minimumScaleFactor(0.5)
                    }
                    if let note = slide.note {
                        Text(note)
                            .font(.slide(30))
                            .foregroundStyle(.white.opacity(0.9))
                    }
                }
                .frame(maxWidth: .infinity)
            }
            .padding(.horizontal, 60)
        }
    }
}

private struct WeeklyGroupsSlide: View {
    let slide: DisplaySlide.WeeklyGroups
    let images: [URL: UIImage]
    let councilNumber: String

    /// Every day on one slide: the boxes share the screen's width.
    private var boxWidth: CGFloat {
        let count = CGFloat(max(slide.days.count, 1))
        return min(480, (1640 - (count - 1) * 28) / count)
    }

    var body: some View {
        ZStack {
            NavyGoldBackground()
            VStack(spacing: 0) {
                Text(slide.heading).font(.slide(84))
                Text(slide.subheading).font(.slide(48))
                Spacer(minLength: 24)
                HStack(alignment: .top, spacing: 28) {
                    ForEach(slide.days, id: \.weekday) { day in
                        GlowBox(width: boxWidth, minHeight: 420, padding: 18) {
                            VStack(spacing: 14) {
                                Text(day.weekday)
                                    .font(.slide(40))
                                    .lineLimit(1)
                                    .minimumScaleFactor(0.6)
                                ForEach(Array(day.items.enumerated()), id: \.offset) { _, item in
                                    VStack(spacing: 6) {
                                        Logo(image: item.imageUrl.flatMap { images[$0] }, maxHeight: day.items.count > 1 ? 130 : 200)
                                        Text(item.title).font(.slide(28))
                                        Text(item.time).font(.slide(26).italic())
                                    }
                                    .lineLimit(2)
                                    .minimumScaleFactor(0.6)
                                }
                            }
                            .foregroundStyle(Theme.gold)
                        }
                    }
                }
                Spacer(minLength: 24)
                SponsorFooter(councilNumber: councilNumber)
            }
            .foregroundStyle(Theme.gold)
            .padding(.vertical, 50)
            .padding(.horizontal, 80)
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
            VStack(spacing: 0) {
                Text(slide.heading).font(.slide(84))
                Text(slide.subheading).font(.slide(48))
                Spacer(minLength: 24)
                HStack(alignment: .top, spacing: 70) {
                    ForEach(Array(slide.items.enumerated()), id: \.offset) { _, item in
                        GlowBox(minHeight: 420, padding: 28) {
                            VStack(spacing: 14) {
                                Logo(image: item.imageUrl.flatMap { images[$0] }, maxHeight: 220)
                                Text(item.when)
                                    .font(.slide(36))
                                Text(item.title)
                                    .font(.slide(40))
                                    .foregroundStyle(.white)
                                    .lineLimit(3)
                                    .minimumScaleFactor(0.6)
                                Text(item.time)
                                    .font(.slide(34).italic())
                                Text("Next: \(item.next)")
                                    .font(.slide(28))
                                    .foregroundStyle(.white.opacity(0.85))
                                    .lineLimit(2)
                                    .minimumScaleFactor(0.7)
                            }
                            .foregroundStyle(Theme.gold)
                        }
                    }
                }
                Spacer(minLength: 24)
                SponsorFooter(councilNumber: councilNumber)
            }
            .foregroundStyle(Theme.gold)
            .padding(.vertical, 50)
            .padding(.horizontal, 100)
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

private struct JoinSlide: View {
    let slide: DisplaySlide.Join
    /// The QR code uploaded on the Slides tab, once it has loaded.
    let qrImage: UIImage?

    var body: some View {
        ZStack {
            Theme.navy.ignoresSafeArea()
            Emblem(size: 760).opacity(0.15)
            VStack(spacing: 44) {
                Text(slide.heading)
                    .font(.slide(84))
                Text(slide.body)
                    .font(.slide(56))
                    .multilineTextAlignment(.center)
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
                .frame(width: 280, height: 280)
                    .padding(18)
                    .background(.white, in: RoundedRectangle(cornerRadius: 12))
                Text("Scan to join today!")
                    .font(.slide(34))
            }
            .foregroundStyle(.white)
            .padding(.horizontal, 160)
        }
    }
}
