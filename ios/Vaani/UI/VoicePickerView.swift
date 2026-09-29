import SwiftUI

/// Every English voice on the phone, best first, with a preview.
struct VoicePickerView: View {
    @Environment(\.dismiss) private var dismiss
    @AppStorage("vaani.voice") private var chosenID: String?
    @State private var chosen = VoiceCatalog.current?.id
    @State private var player = BriefingPlayer()
    private let voices = VoiceCatalog.english

    var body: some View {
        NavigationStack {
            List {
                ForEach([3, 2, 1], id: \.self) { quality in
                    let group = voices.filter { $0.quality == quality }
                    if !group.isEmpty {
                        Section(quality == 3 ? "Premium" : quality == 2 ? "Enhanced" : "Standard") {
                            ForEach(group) { v in
                                row(v)
                            }
                        }
                    }
                }
                Section {
                    Text("More natural Premium voices are free: Settings › Accessibility › Spoken Content › Voices › English. Download one, then pick it here.")
                        .font(Theme.sans(13))
                        .foregroundStyle(Theme.secondary)
                }
            }
            .scrollContentBackground(.hidden)
            .navigationTitle("Voice")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        }
        .sensoryFeedback(.selection, trigger: chosen)
    }

    private func row(_ v: VoiceOption) -> some View {
        Button {
            chosen = v.id
            chosenID = v.id
            player.preview(v)
        } label: {
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text(v.name).font(Theme.sans(17, .medium)).foregroundStyle(Theme.text)
                    Text(v.region).font(Theme.sans(13)).foregroundStyle(Theme.secondary)
                }
                Spacer()
                if chosen == v.id {
                    Image(systemName: "checkmark.circle.fill")
                        .foregroundStyle(Theme.text)
                        .transition(.scale.combined(with: .opacity))
                } else {
                    Image(systemName: "play.circle")
                        .foregroundStyle(Theme.tertiary)
                }
            }
            .animation(.snappy, value: chosen)
        }
        .listRowBackground(Color.white.opacity(0.04))
    }
}
