import CoreImage.CIFilterBuiltins
import EventKit
import SwiftUI
#if os(iOS)
import EventKitUI
import SafariServices
#endif

#if os(iOS)
/// In-app Safari for website pages (news stories, dues, donate…).
struct SafariView: UIViewControllerRepresentable {
    let url: URL
    func makeUIViewController(context: Context) -> SFSafariViewController {
        let vc = SFSafariViewController(url: url)
        vc.preferredControlTintColor = UIColor(named: "Navy")
        return vc
    }
    func updateUIViewController(_ vc: SFSafariViewController, context: Context) {}
}
#endif

extension URL: @retroactive Identifiable { public var id: String { absoluteString } }

extension CalendarEvent {
    /// The event as a calendar event, for Add to my calendar.
    func calendarItem(in store: EKEventStore) -> EKEvent {
        let ek = EKEvent(eventStore: store)
        ek.title = title
        ek.startDate = start
        ek.endDate = end
        ek.isAllDay = allDay
        ek.location = location.isEmpty ? nil : location
        ek.notes = [description, meetingUrl.map { "Join online: \($0.absoluteString)" }].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: "\n\n")
        ek.url = meetingUrl ?? url
        ek.timeZone = .council
        return ek
    }
}

#if os(iOS)
/// System "Add Event" sheet. On iOS 17+ this needs no calendar permission prompt.
struct AddToCalendarSheet: UIViewControllerRepresentable {
    let event: CalendarEvent
    var onDone: () -> Void

    func makeCoordinator() -> Coordinator { Coordinator(onDone: onDone) }

    func makeUIViewController(context: Context) -> EKEventEditViewController {
        let store = EKEventStore()
        let vc = EKEventEditViewController()
        vc.eventStore = store
        vc.event = event.calendarItem(in: store)
        vc.editViewDelegate = context.coordinator
        return vc
    }

    func updateUIViewController(_ vc: EKEventEditViewController, context: Context) {}

    final class Coordinator: NSObject, EKEventEditViewDelegate {
        let onDone: () -> Void
        init(onDone: @escaping () -> Void) { self.onDone = onDone }
        func eventEditViewController(_ controller: EKEventEditViewController, didCompleteWith action: EKEventEditViewAction) { onDone() }
    }
}
#else
/// The Mac has no Add Event sheet, so the event goes straight into the default calendar once the
/// member allows the app to add events (it can't read his calendars).
enum MacCalendar {
    static func add(_ event: CalendarEvent) async throws {
        let store = EKEventStore()
        guard try await store.requestWriteOnlyAccessToEvents() else { throw MacCalendarError.notAllowed }
        let item = event.calendarItem(in: store)
        item.calendar = store.defaultCalendarForNewEvents
        try store.save(item, span: .thisEvent)
    }
}

enum MacCalendarError: LocalizedError {
    case notAllowed
    var errorDescription: String? {
        "Cathedral Knights isn't allowed to add events. Turn it on in System Settings › Privacy & Security › Calendars."
    }
}
#endif

/// QR code rendered with Core Image (used to invite prospects to the Tap to Join App Clip).
struct QRCodeView: View {
    let text: String

    var body: some View {
        if let image = Self.render(text) {
            Image(platformImage: image)
                .interpolation(.none)
                .resizable()
                .scaledToFit()
                .accessibilityLabel("QR code for \(text)")
        }
    }

    static func render(_ text: String) -> Platform.Image? {
        let filter = CIFilter.qrCodeGenerator()
        filter.message = Data(text.utf8)
        filter.correctionLevel = "M"
        guard let output = filter.outputImage?.transformed(by: CGAffineTransform(scaleX: 10, y: 10)),
              let cg = CIContext().createCGImage(output, from: output.extent) else { return nil }
        #if os(iOS)
        return UIImage(cgImage: cg)
        #else
        return NSImage(cgImage: cg, size: NSSize(width: cg.width, height: cg.height))
        #endif
    }
}
