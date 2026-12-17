import SwiftUI
import UserNotifications

struct ReminderSettingsView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL
    @State private var authorized = true

    private let leadOptions = [0, 15, 30, 60, 120, 1440]

    var body: some View {
        @Bindable var model = model
        NavigationStack {
            Form {
                if !authorized {
                    Section {
                        Label("Notifications are off for Cathedral Knights.", systemImage: "bell.slash")
                        Button(Platform.isMac ? "Open System Settings" : "Open Settings") {
                            if let url = Platform.notificationSettingsURL { openURL(url) }
                        }
                    }
                }
                Section {
                    Toggle("Event reminders", isOn: $model.reminderPrefs.enabled)
                    Picker("Remind me", selection: $model.reminderPrefs.leadMinutes) {
                        ForEach(leadOptions, id: \.self) { Text(label(for: $0)).tag($0) }
                    }
                    .disabled(!model.reminderPrefs.enabled)
                    Toggle("Also the evening before", isOn: $model.reminderPrefs.dayBefore)
                        .disabled(!model.reminderPrefs.enabled)
                } footer: {
                    Text("Council messages from officers always arrive as notifications.")
                }
                Section("Remind me about") {
                    ForEach(EventCategory.allCases) { cat in
                        Toggle(isOn: Binding(
                            get: { model.reminderPrefs.categories.contains(cat) },
                            set: { on in
                                if on { model.reminderPrefs.categories.insert(cat) } else { model.reminderPrefs.categories.remove(cat) }
                            })) {
                            Label(cat.title, systemImage: cat.symbol)
                        }
                    }
                }
                .disabled(!model.reminderPrefs.enabled)
                if !model.reminderPrefs.pinnedEventUIDs.isEmpty {
                    Section {
                        Button("Clear \(model.reminderPrefs.pinnedEventUIDs.count) individual event reminder(s)", role: .destructive) {
                            model.reminderPrefs.pinnedEventUIDs.removeAll()
                        }
                    }
                }
            }
            .navigationTitle("Reminders")
            .inlineNavigationTitle()
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
            .task {
                let s = await UNUserNotificationCenter.current().notificationSettings()
                authorized = s.authorizationStatus == .authorized || s.authorizationStatus == .provisional
            }
        }
    }

    private func label(for minutes: Int) -> String {
        switch minutes {
        case 0: "At start time"
        case 1440: "1 day before"
        case let m where m >= 60: "\(m / 60) hour\(m >= 120 ? "s" : "") before"
        default: "\(minutes) minutes before"
        }
    }
}
