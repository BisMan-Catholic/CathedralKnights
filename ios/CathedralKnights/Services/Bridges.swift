import CoreImage.CIFilterBuiltins
import EventKit
import EventKitUI
import SafariServices
import SwiftUI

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

extension URL: @retroactive Identifiable { public var id: String { absoluteString } }

/// System "Add Event" sheet. On iOS 17+ this needs no calendar permission prompt.
struct AddToCalendarSheet: UIViewControllerRepresentable {
    let event: CalendarEvent
    var onDone: () -> Void

    func makeCoordinator() -> Coordinator { Coordinator(onDone: onDone) }

    func makeUIViewController(context: Context) -> EKEventEditViewController {
        let store = EKEventStore()
        let ek = EKEvent(eventStore: store)
        ek.title = event.title
        ek.startDate = event.start
        ek.endDate = event.end
        ek.isAllDay = event.allDay
        ek.location = event.location.isEmpty ? nil : event.location
        ek.notes = [event.description, event.meetingUrl.map { "Join online: \($0.absoluteString)" }].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: "\n\n")
        ek.url = event.meetingUrl ?? event.url
        ek.timeZone = .council
        let vc = EKEventEditViewController()
        vc.eventStore = store
        vc.event = ek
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

/// QR code rendered with Core Image (used to invite prospects to the Tap to Join App Clip).
struct QRCodeView: View {
    let text: String

    var body: some View {
        if let image = Self.render(text) {
            Image(uiImage: image)
                .interpolation(.none)
                .resizable()
                .scaledToFit()
                .accessibilityLabel("QR code for \(text)")
        }
    }

    static func render(_ text: String) -> UIImage? {
        let filter = CIFilter.qrCodeGenerator()
        filter.message = Data(text.utf8)
        filter.correctionLevel = "M"
        guard let output = filter.outputImage?.transformed(by: CGAffineTransform(scaleX: 10, y: 10)),
              let cg = CIContext().createCGImage(output, from: output.extent) else { return nil }
        return UIImage(cgImage: cg)
    }
}
