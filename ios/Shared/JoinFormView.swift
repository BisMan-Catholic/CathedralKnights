import SwiftUI

/// The Tap to Join form, shared by the app's Join tab and the App Clip.
struct JoinFormView: View {
    var source: String
    var api = APIClient()
    var onSubmitted: (String) -> Void = { _ in }

    @State private var form = JoinSubmission()
    @State private var submitting = false
    @State private var error: String?
    @State private var thanks: String?
    @FocusState private var focus: Field?

    enum Field { case first, mi, last, email, phone, parish, comments }

    var body: some View {
        if let thanks {
            VStack(spacing: 16) {
                Image(systemName: "checkmark.seal.fill")
                    .font(.system(size: 56))
                    .foregroundStyle(Theme.gold)
                Text("Welcome!").font(.title.bold())
                Text(thanks).multilineTextAlignment(.center).foregroundStyle(.secondary)
            }
            .frame(maxWidth: .infinity)
            .padding(.vertical, 32)
        } else {
            VStack(alignment: .leading, spacing: 14) {
                HStack(spacing: 12) {
                    field("First name", text: $form.firstName, field: .first, content: .givenName)
                    field("M.I.", text: $form.middleInitial, field: .mi, content: .middleName)
                        .frame(width: 64)
                        .onChange(of: form.middleInitial) { _, v in if v.count > 1 { form.middleInitial = String(v.prefix(1)) } }
                }
                field("Last name", text: $form.lastName, field: .last, content: .familyName)
                field("Email", text: $form.email, field: .email, content: .emailAddress, keyboard: .emailAddress)
                field("Mobile phone", text: $form.phone, field: .phone, content: .telephoneNumber, keyboard: .phonePad)
                field("Parish (optional)", text: $form.parish, field: .parish, content: nil)
                Toggle("I'm already a Knight and want to transfer", isOn: $form.transferring)
                    .font(.subheadline)
                TextField("Anything you'd like us to know? (optional)", text: $form.comments, axis: .vertical)
                    .lineLimit(2...5)
                    .focused($focus, equals: .comments)
                    .textFieldStyle(.roundedBorder)

                if let error {
                    Label(error, systemImage: "exclamationmark.triangle.fill")
                        .font(.footnote)
                        .foregroundStyle(Theme.red)
                }

                Button {
                    Task { await submit() }
                } label: {
                    HStack {
                        if submitting { ProgressView().tint(.white) }
                        Text("Tap to Join").font(.headline)
                    }
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 6)
                }
                .buttonStyle(.borderedProminent)
                .tint(Theme.navy)
                .disabled(!form.isComplete || submitting)

                Text("A Brother Knight will contact you about next steps. We only use your details to follow up about joining.")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
        }
    }

    private func field(_ title: String, text: Binding<String>, field: Field, content: UITextContentType?, keyboard: UIKeyboardType = .default) -> some View {
        TextField(title, text: text)
            .textContentType(content)
            .keyboardType(keyboard)
            .textInputAutocapitalization(keyboard == .emailAddress ? .never : .words)
            .autocorrectionDisabled(keyboard != .default)
            .focused($focus, equals: field)
            .textFieldStyle(.roundedBorder)
    }

    private func submit() async {
        submitting = true
        error = nil
        defer { submitting = false }
        var submission = form
        submission.source = source
        do {
            let res = try await api.join(submission)
            thanks = res.message
            onSubmitted(res.message)
        } catch {
            self.error = error.localizedDescription
        }
    }
}
