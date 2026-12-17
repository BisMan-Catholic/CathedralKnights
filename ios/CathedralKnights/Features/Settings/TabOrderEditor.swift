import SwiftUI

#if os(iOS)

/// Lets a member drag the tabs into the order they want. On iPhone the first four sit in the tab
/// bar and the rest go under More; on iPad every tab shows in the order chosen here.
struct TabOrderEditor: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var order: [AppTab] = []

    /// The standard order of the tabs he can see (Officers only for officers).
    private var defaults: [AppTab] { AppTab.defaultOrder.filter { model.visibleTabs.contains($0) } }

    private var barCount: Int { UIDevice.current.userInterfaceIdiom == .pad ? order.count : 4 }

    var body: some View {
        NavigationStack {
            List {
                Section {
                    ForEach(Array(order.enumerated()), id: \.element) { index, tab in
                        Label(tab.title, systemImage: tab.symbol)
                            .foregroundStyle(index < barCount ? .primary : .secondary)
                    }
                    .onMove { order.move(fromOffsets: $0, toOffset: $1) }
                } footer: {
                    if barCount < order.count {
                        Text("Drag to reorder. The first four tabs show in the tab bar; the rest are under More.")
                    } else {
                        Text("Drag to reorder.")
                    }
                }

                Section {
                    Button("Reset to Default") { withAnimation { order = defaults } }
                        .disabled(order == defaults)
                }
            }
            .environment(\.editMode, .constant(.active))
            .navigationTitle("Arrange Tabs")
            .inlineNavigationTitle()
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") {
                        // Tabs he can't see keep their place at the end.
                        model.tabOrder = AppTab.normalized(order)
                        dismiss()
                    }
                    .fontWeight(.semibold)
                }
            }
            .onAppear { order = model.visibleTabs }
        }
    }
}
#endif
