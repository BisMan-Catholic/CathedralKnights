import Foundation
#if os(iOS) || os(tvOS)
import UIKit
#elseif os(watchOS)
import WatchKit
#endif

/// The installed version and build, for the About tab (and the Apple TV's start screens), so anyone can tell which
/// build is on a device. CI sets the build number to the workflow run number.
enum AppVersion {
    static var version: String {
        Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "?"
    }

    static var build: String {
        Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "?"
    }

    /// "Version 1.6.0 (1234)"
    static var line: String { "Version \(version) (\(build))" }

    /// "iOS 18.2", "macOS 15.2", "watchOS 11.2" or "tvOS 18.2".
    @MainActor static var system: String {
        #if os(iOS) || os(tvOS)
        return "\(UIDevice.current.systemName) \(UIDevice.current.systemVersion)"
        #elseif os(watchOS)
        return "watchOS \(WKInterfaceDevice.current().systemVersion)"
        #else
        let v = ProcessInfo.processInfo.operatingSystemVersion
        return "macOS \(v.majorVersion).\(v.minorVersion)" + (v.patchVersion > 0 ? ".\(v.patchVersion)" : "")
        #endif
    }
}
