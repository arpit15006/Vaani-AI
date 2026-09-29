import SwiftUI

/// On the home screen: the last call, whether today's briefing is on the phone,
/// and the way into the history.
struct HistoryCard: View {
    @Environment(AppState.self) private var app
    @State private var showing = false
    private var store: BriefingStore { .shared }

    var body: some View {
        Button {
            showing = true
        } label: {
            Card {
                VStack(alignment: .leading, spacing: 14) {
                    HStack {
                        Eyebrow(text: "Calls")
                        Spacer()
                        if store.hasToday {
                            Label("Today's briefing is on your iPhone", systemImage: "arrow.down.circle.fill")
                                .font(Theme.sans(11, .semibold))
                                .foregroundStyle(Theme.answer)
                                .labelStyle(.titleAndIcon)
                        }
                    }
                    if let last = store.calls.first(where: { $0.heardAt != nil }) {
                        HStack(spacing: 14) {
                            DayBadge(date: last.date)
                            VStack(alignment: .leading, spacing: 3) {
                                Text(last.headline).font(Theme.sans(16, .semibold)).foregroundStyle(Theme.text).lineLimit(1)
                                Text(last.subtitle).font(Theme.sans(13)).foregroundStyle(Theme.secondary).lineLimit(1)
                            }
                            Spacer()
                            Image(systemName: "chevron.right").foregroundStyle(Theme.tertiary)
                        }
                    } else {
                        HStack {
                            Text("Your calls appear here, with everything she said.")
                                .font(Theme.sans(15))
                                .foregroundStyle(Theme.secondary)
                            Spacer()
                            Image(systemName: "chevron.right").foregroundStyle(Theme.tertiary)
                        }
                    }
                }
            }
        }
        .pressable()
        .sheet(isPresented: $showing) {
            HistoryView()
                .presentationDetents([.large])
                .presentationBackground(.ultraThinMaterial)
                .presentationCornerRadius(32)
        }
    }
}

/// Every call kept on the phone, newest first. Swipe to delete one, or clear them all.
struct HistoryView: View {
    @Environment(AppState.self) private var app
    @Environment(\.dismiss) private var dismiss
    @State private var confirmClear = false
    private var store: BriefingStore { .shared }

    var body: some View {
        NavigationStack {
            List {
                if store.calls.isEmpty {
                    ContentUnavailableView("No calls yet", systemImage: "phone", description: Text("After a call, what she said is kept here, on your iPhone."))
                        .listRowBackground(Color.clear)
                } else {
                    ForEach(groups, id: \.title) { group in
                        Section(group.title) {
                            ForEach(group.calls) { call in
                                NavigationLink(value: call.id) { HistoryRow(call: call) }
                                    .listRowBackground(Color.white.opacity(0.04))
                                    .swipeActions {
                                        Button("Delete", systemImage: "trash", role: .destructive) { withAnimation { store.delete(call.id) } }
                                    }
                            }
                        }
                    }
                    Section {
                        HStack {
                            Label("Saved on this iPhone", systemImage: "internaldrive")
                            Spacer()
                            Text("\(store.calls.count) · \(ByteCountFormatter.string(fromByteCount: store.bytes, countStyle: .file))")
                                .foregroundStyle(Theme.secondary)
                                .monospacedDigit()
                        }
                        .font(Theme.sans(15))
                        .listRowBackground(Color.white.opacity(0.04))
                        Button("Delete all saved briefings", role: .destructive) { confirmClear = true }
                            .font(Theme.sans(15, .medium))
                            .listRowBackground(Color.white.opacity(0.04))
                    } footer: {
                        Text("Briefings are downloaded before each call so it starts instantly, even offline. Downloads you never played go after three days, and history after two months. Deleting only affects this iPhone.")
                            .font(Theme.sans(12))
                    }
                }
            }
            .scrollContentBackground(.hidden)
            .navigationTitle("Calls")
            .navigationBarTitleDisplayMode(.inline)
            .navigationDestination(for: String.self) { id in
                if let call = store.calls.first(where: { $0.id == id }) {
                    CallDetailView(call: call) {
                        dismiss()
                        Task {
                            try? await Task.sleep(for: .milliseconds(400))
                            app.replay(call)
                        }
                    }
                }
            }
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
            .confirmationDialog("Delete all saved briefings?", isPresented: $confirmClear, titleVisibility: .visible) {
                Button("Delete \(store.calls.count) briefings", role: .destructive) { withAnimation { store.deleteAll() } }
            } message: {
                Text("This frees \(ByteCountFormatter.string(fromByteCount: store.bytes, countStyle: .file)). Your next call downloads a fresh one.")
            }
        }
        .onAppear { store.reload() }
    }

    private var groups: [(title: String, calls: [SavedCall])] {
        let cal = Calendar.current
        var out: [(title: String, calls: [SavedCall])] = []
        for call in store.calls {
            let title = cal.isDateInToday(call.date) ? "Today" : cal.isDateInYesterday(call.date) ? "Yesterday" : call.date.formatted(.dateTime.month(.wide).year())
            if out.last?.title == title { out[out.count - 1].calls.append(call) } else { out.append((title, [call])) }
        }
        return out
    }
}

private struct HistoryRow: View {
    let call: SavedCall

    var body: some View {
        HStack(spacing: 14) {
            DayBadge(date: call.date)
            VStack(alignment: .leading, spacing: 3) {
                Text(call.headline).font(Theme.sans(15, .semibold)).foregroundStyle(Theme.text).lineLimit(1)
                Text(call.subtitle).font(Theme.sans(13)).foregroundStyle(Theme.secondary).lineLimit(1)
            }
        }
        .padding(.vertical, 4)
    }
}

/// The call read back: what she said, what you asked, what was drafted.
struct CallDetailView: View {
    let call: SavedCall
    var play: () -> Void

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                VStack(alignment: .leading, spacing: 6) {
                    Text(call.date.formatted(.dateTime.weekday(.wide).day().month(.wide)))
                        .font(Theme.sans(28, .semibold))
                        .tracking(-0.6)
                    Text(call.subtitle).font(Theme.sans(14)).foregroundStyle(Theme.secondary)
                }

                if !call.briefing.attention.isEmpty {
                    VStack(alignment: .leading, spacing: 10) {
                        Eyebrow(text: "Needed attention")
                        AttentionStack(items: call.briefing.attention)
                    }
                }

                VStack(alignment: .leading, spacing: 16) {
                    Eyebrow(text: call.heardAt == nil ? "Ready to play" : "What she said")
                    ForEach(Array(call.transcript.enumerated()), id: \.offset) { _, part in
                        VStack(alignment: .leading, spacing: 4) {
                            Text(part.title).font(Theme.sans(13, .semibold)).foregroundStyle(Theme.live)
                            Text(part.text).font(Theme.sans(16)).foregroundStyle(Theme.text).lineSpacing(3)
                        }
                    }
                }

                if let exchanges = call.exchanges, !exchanges.isEmpty {
                    VStack(alignment: .leading, spacing: 12) {
                        Eyebrow(text: "You asked")
                        ForEach(Array(exchanges.enumerated()), id: \.offset) { _, e in
                            VStack(alignment: .leading, spacing: 6) {
                                Text("“\(e.said)”").font(Theme.sans(15, .medium)).foregroundStyle(Theme.text)
                                Text(e.reply).font(Theme.sans(14)).foregroundStyle(Theme.secondary)
                            }
                            .padding(14)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .glassEffect(.regular.tint(Theme.surface.opacity(0.5)), in: .rect(cornerRadius: 18))
                        }
                    }
                }

                if let drafts = call.drafts, !drafts.isEmpty {
                    VStack(alignment: .leading, spacing: 10) {
                        Eyebrow(text: "Drafted")
                        ForEach(drafts) { d in
                            Label(d.summary, systemImage: d.symbol).font(Theme.sans(14)).foregroundStyle(Theme.secondary)
                        }
                        Text("Drafts still waiting are in Requests, in Vaani on the web.").font(Theme.sans(12)).foregroundStyle(Theme.tertiary)
                    }
                }

                Button(action: play) {
                    Label(call.heardAt == nil ? "Play it" : "Play it again", systemImage: "play.fill")
                        .font(Theme.sans(16, .semibold))
                        .foregroundStyle(Theme.ink)
                        .frame(maxWidth: .infinity, minHeight: 52)
                }
                .buttonStyle(.glassProminent)
                .tint(Theme.text)
            }
            .padding(20)
        }
        .scrollIndicators(.hidden)
        .navigationBarTitleDisplayMode(.inline)
    }
}

/// "TUE / 29" in a small tile.
private struct DayBadge: View {
    let date: Date

    var body: some View {
        VStack(spacing: 0) {
            Text(date.formatted(.dateTime.weekday(.abbreviated)).uppercased())
                .font(Theme.sans(10, .semibold))
                .foregroundStyle(Theme.hangUp)
            Text(date.formatted(.dateTime.day()))
                .font(Theme.sans(20, .semibold))
                .foregroundStyle(Theme.text)
        }
        .frame(width: 46, height: 46)
        .background(RoundedRectangle(cornerRadius: 12).fill(Theme.raised))
    }
}

extension SavedCall {
    var headline: String {
        if briefing.id == "test" { return "Test call" }
        if let top = briefing.attention.first { return top.title }
        return "Nothing urgent"
    }

    var subtitle: String {
        var parts = [date.formatted(date: .omitted, time: .shortened)]
        if heardAt == nil {
            parts.append("Downloaded, not played")
        } else {
            if let snoozedTo { parts.append("Snoozed to \(snoozedTo)") }
            if let length, snoozedTo == nil { parts.append(length.name) }
            if let duration { parts.append(Duration.seconds(duration).formatted(.time(pattern: .minuteSecond))) }
            if let drafts, !drafts.isEmpty { parts.append(drafts.count == 1 ? "1 draft" : "\(drafts.count) drafts") }
        }
        return parts.joined(separator: " · ")
    }
}
