import SwiftUI
import UIKit

/// The whole screen: a pairing code until an officer pairs the TV, then the current slide, fading into the next.
/// Left and right on the remote move between slides, and Play/Pause holds the current one. The Apple TV doesn't go
/// to sleep while the display is open.
struct DisplayView: View {
    @State private var model = DisplayModel()

    var body: some View {
        Group {
            if model.paired {
                SlidesView(model: model)
            } else {
                PairingView(model: model)
            }
        }
        .onAppear { UIApplication.shared.isIdleTimerDisabled = true }
        .onDisappear { UIApplication.shared.isIdleTimerDisabled = false }
        .task { await model.start() }
        .task { await model.rotate() }
    }
}

/// The slides of a paired TV.
private struct SlidesView: View {
    var model: DisplayModel
    @FocusState private var focused: Bool

    var body: some View {
        ZStack {
            Theme.navy.ignoresSafeArea()
            if let page = model.current {
                SlideView(slide: page.slide, images: model.images, councilNumber: model.council?.number ?? "")
                    .id(page.id)
                    .transition(.opacity)
            } else {
                StartView(failed: model.loadFailed, empty: model.loaded, pairedName: model.pairedName)
                VersionFooter()
            }
            if model.paused {
                PausedBadge()
                VersionFooter()
            }
        }
        .animation(.easeInOut(duration: 0.8), value: model.current?.id)
        .focusable()
        .focusEffectDisabled()
        .focused($focused)
        .onMoveCommand { direction in
            switch direction {
            case .left: model.advance(by: -1)
            case .right: model.advance(by: 1)
            default: break
            }
        }
        .onPlayPauseCommand { model.paused.toggle() }
        .onAppear { focused = true }
    }
}

/// Before the TV is paired: a six-digit code that changes every 30 seconds, which an officer types on the dashboard's
/// Slides tab, under TVs.
private struct PairingView: View {
    var model: DisplayModel

    var body: some View {
        ZStack {
            Theme.navy.ignoresSafeArea()
            VStack(spacing: 36) {
                Emblem(size: 220)
                Text("Pair this Apple TV")
                    .font(.system(size: 64, design: .serif))
                    .foregroundStyle(Theme.gold)
                if let pairing = model.pairing {
                    PairingCodeView(pairing: pairing)
                    Text("A council officer pairs this TV by typing this code under Slides › TVs. It stays paired until an officer unpairs it.")
                        .font(.system(size: 30))
                        .foregroundStyle(.white.opacity(0.85))
                        .multilineTextAlignment(.center)
                        .frame(maxWidth: 1200)
                } else if model.pairingExpired {
                    Text("This code ran out.")
                        .font(.system(size: 34))
                        .foregroundStyle(.white.opacity(0.85))
                    Button("Show a New Code") { model.requestNewCode() }
                        .font(.system(size: 34, weight: .semibold))
                } else if model.pairingFailed {
                    Text("Can't reach the council's server right now. Trying again in a minute.")
                        .font(.system(size: 34))
                        .foregroundStyle(.white.opacity(0.85))
                } else {
                    ProgressView()
                }
            }
            .padding(80)
            VersionFooter()
        }
    }
}

/// The code itself, worked out every second by the server's clock, with how long until it changes.
private struct PairingCodeView: View {
    let pairing: PairingScreen

    var body: some View {
        TimelineView(.periodic(from: .now, by: 1)) { context in
            let now = context.date.addingTimeInterval(pairing.clockOffset)
            let code = PairingCode.code(secret: pairing.secret, at: now) ?? "------"
            let left = PairingCode.secondsLeft(at: now)
            VStack(spacing: 18) {
                Text(PairingCode.spaced(code))
                    .font(.system(size: 150, weight: .bold, design: .monospaced))
                    .foregroundStyle(.white)
                    .accessibilityLabel(code.map(String.init).joined(separator: " "))
                    .accessibilityIdentifier("pairingCode")
                ProgressView(value: Double(left), total: PairingCode.step)
                    .tint(Theme.gold)
                    .frame(width: 520)
                Text(left == 1 ? "New code in 1 second" : "New code in \(left) seconds")
                    .font(.system(size: 26))
                    .foregroundStyle(.white.opacity(0.7))
            }
        }
    }
}

/// Before the first slides arrive.
private struct StartView: View {
    var failed: Bool
    /// The server answered with no slides.
    var empty: Bool
    /// The name an officer just paired this TV as.
    var pairedName: String?

    var body: some View {
        VStack(spacing: 40) {
            Emblem(size: 320)
            Text("Cathedral Knights")
                .font(.system(size: 76, design: .serif))
                .foregroundStyle(Theme.gold)
            if failed {
                Text("Can't reach the council's server right now. Trying again in a minute.")
                    .font(.system(size: 34))
                    .foregroundStyle(.white.opacity(0.85))
            } else if empty {
                Text("No slides to show right now.")
                    .font(.system(size: 34))
                    .foregroundStyle(.white.opacity(0.85))
            } else {
                if let pairedName {
                    Text("Paired as \(pairedName)")
                        .font(.system(size: 34))
                        .foregroundStyle(.white.opacity(0.85))
                }
                ProgressView()
            }
        }
    }
}

/// The installed version and build, small at the bottom of the pairing and start screens, and over a slide only
/// while Play/Pause holds it, so an officer can tell which build the parish hall's Apple TV has.
private struct VersionFooter: View {
    var body: some View {
        VStack {
            Spacer()
            Text(AppVersion.line)
                .font(.system(size: 22))
                .foregroundStyle(.white.opacity(0.7))
                .padding(.horizontal, 20)
                .padding(.vertical, 8)
                .background(Theme.navy.opacity(0.6), in: Capsule())
                .accessibilityIdentifier("aboutVersion")
        }
        .padding(.bottom, 40)
    }
}

private struct PausedBadge: View {
    var body: some View {
        VStack {
            HStack {
                Spacer()
                Label("Paused", systemImage: "pause.fill")
                    .font(.system(size: 28, weight: .semibold))
                    .foregroundStyle(Theme.navy)
                    .padding(.horizontal, 28)
                    .padding(.vertical, 12)
                    .background(Theme.gold, in: Capsule())
            }
            Spacer()
        }
        .padding(48)
    }
}
