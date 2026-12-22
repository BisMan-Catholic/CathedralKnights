import SwiftUI
#if os(iOS)
import UIKit
#else
import AppKit
#endif

/// The few places where the iPhone and iPad app and the Mac app need different code, kept here so the
/// screens themselves can be shared.
enum Platform {
    #if os(iOS)
    typealias Image = UIImage
    #else
    typealias Image = NSImage
    #endif

    /// Opens a link in the app that handles it (Safari, Mail, Wallet, Maps…).
    @MainActor static func open(_ url: URL) {
        #if os(iOS)
        UIApplication.shared.open(url)
        #else
        NSWorkspace.shared.open(url)
        #endif
    }

    /// The page in Settings (System Settings on the Mac) where notifications for the app are turned on.
    static var notificationSettingsURL: URL? {
        #if os(iOS)
        URL(string: UIApplication.openNotificationSettingsURLString)
        #else
        URL(string: "x-apple.systempreferences:com.apple.Notifications-Settings.extension")
        #endif
    }

    static var isMac: Bool {
        #if os(macOS)
        true
        #else
        false
        #endif
    }
}

extension Image {
    init(platformImage: Platform.Image) {
        #if os(iOS)
        self.init(uiImage: platformImage)
        #else
        self.init(nsImage: platformImage)
        #endif
    }
}

extension ToolbarItemPlacement {
    /// Top left on iPhone and iPad; at the leading edge of the window's toolbar on the Mac.
    static var leadingBar: ToolbarItemPlacement {
        #if os(iOS)
        .topBarLeading
        #else
        .navigation
        #endif
    }

    /// Top right on iPhone and iPad; in the window's toolbar on the Mac.
    static var trailingBar: ToolbarItemPlacement {
        #if os(iOS)
        .topBarTrailing
        #else
        .primaryAction
        #endif
    }
}

extension View {
    /// A small title in the bar on iPhone and iPad. The Mac shows titles in the window's toolbar either way.
    func inlineNavigationTitle() -> some View {
        #if os(iOS)
        navigationBarTitleDisplayMode(.inline)
        #else
        self
        #endif
    }

    /// Hides the navigation bar on iPhone and iPad (Home draws its own banner). Nothing to hide on the Mac.
    func hiddenNavigationBar() -> some View {
        #if os(iOS)
        toolbar(.hidden, for: .navigationBar)
        #else
        self
        #endif
    }

    /// Grouped rows, like Settings, on iPhone and iPad; inset rows on the Mac.
    func groupedListStyle() -> some View {
        #if os(iOS)
        listStyle(.insetGrouped)
        #else
        listStyle(.inset)
        #endif
    }

    /// A number pad for member numbers on iPhone and iPad.
    func numberKeyboard() -> some View {
        #if os(iOS)
        keyboardType(.numberPad).textContentType(.oneTimeCode) // .oneTimeCode stops contact autofill suggestions
        #else
        self
        #endif
    }

    /// Capitalizes each word, for names, on iPhone and iPad.
    func wordCapitalization() -> some View {
        #if os(iOS)
        textInputAutocapitalization(.words).textContentType(.familyName)
        #else
        self
        #endif
    }

    /// Shows a website page: in Safari over the app on iPhone and iPad, and in the Mac's web browser,
    /// which is how Mac apps open web pages.
    func safariSheet(item: Binding<URL?>) -> some View {
        modifier(SafariSheet(url: item))
    }
}

private struct SafariSheet: ViewModifier {
    @Binding var url: URL?

    func body(content: Content) -> some View {
        #if os(iOS)
        // Web pages open in the in-app browser; a mailto: or tel: link (a council message can carry one) opens Mail or
        // Phone instead, which the in-app browser can't.
        content
            .sheet(item: Binding(get: { url.flatMap { $0.isWebPage ? $0 : nil } }, set: { url = $0 })) { SafariView(url: $0).ignoresSafeArea() }
            .onChange(of: url) { _, new in
                guard let new, !new.isWebPage else { return }
                UIApplication.shared.open(new)
                url = nil
            }
        #else
        content.onChange(of: url) { _, new in
            guard let new else { return }
            NSWorkspace.shared.open(new)
            url = nil
        }
        #endif
    }
}

extension URL {
    /// An http or https address, which the in-app browser can show.
    var isWebPage: Bool { ["http", "https"].contains(scheme?.lowercased() ?? "") }
}
