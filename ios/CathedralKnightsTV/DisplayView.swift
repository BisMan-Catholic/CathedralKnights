import SwiftUI
import UIKit

/// The whole screen: the current slide, fading into the next. Left and right on the remote move between slides,
/// and Play/Pause holds the current one. The Apple TV doesn't go to sleep while the display is open.
struct DisplayView: View {
    @State private var model = DisplayModel()
    @FocusState private var focused: Bool

    var body: some View {
        ZStack {
            Theme.navy.ignoresSafeArea()
            if let page = model.current {
                SlideView(slide: page.slide, images: model.images, councilNumber: model.council?.number ?? "")
                    .id(page.id)
                    .transition(.opacity)
            } else {
                StartView(failed: model.loadFailed, empty: model.loaded)
            }
            if model.paused {
                PausedBadge()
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
        .onAppear {
            focused = true
            UIApplication.shared.isIdleTimerDisabled = true
        }
        .onDisappear { UIApplication.shared.isIdleTimerDisabled = false }
        .task { await model.start() }
        .task { await model.rotate() }
    }
}

/// Before the first slides arrive.
private struct StartView: View {
    var failed: Bool
    /// The server answered with no slides.
    var empty: Bool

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
                ProgressView()
            }
        }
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
