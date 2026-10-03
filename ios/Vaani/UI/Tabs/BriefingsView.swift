import SwiftUI

/// Briefings: how she briefs you (length, sections, what she asks on the call) at
/// the top, and below, every morning call kept on the phone, newest first. Tap one
/// to read what she said, and play it again. Swipe to delete one, or clear them all.
struct BriefingsView: View {
    @Environment(AppState.self) private var app
    @State private var confirmClear = false
    private var store: BriefingStore { .shared }

    var body: some View {
        NavigationStack {
            ScrollViewReader { proxy in
            List {
                // How she briefs you: length, sections and what she asks (the same options as on the web).
                Section {} header: {
                    PageHeader(title: "How she briefs you", detail: "What she reads and asks on the morning call. Kept on this iPhone.")
                }
                BriefingOptionsSections()

                Section {
                    if store.calls.isEmpty {
                        ContentUnavailableView("No briefings yet", systemImage: "text.bubble", description: Text("After each morning call, what she said is kept here, on your iPhone.").foregroundStyle(Theme.listSecondary))
                            .font(Theme.sans(15))
                            .padding(.vertical, 8)
                            .listRowBackground(Theme.rowFill)
                    } else if store.hasToday {
                        Label("Today's briefing is on your iPhone", systemImage: "arrow.down.circle.fill")
                            .font(Theme.sans(14, .medium))
                            .foregroundStyle(Theme.answer)
                            .listRowBackground(Color.clear)
                            .listRowInsets(EdgeInsets(top: 0, leading: 4, bottom: 0, trailing: 4))
                    }
                } header: {
                    PageHeader(title: "Past briefings")
                        .padding(.top, 12)
                        .id("past")
                }

                if !store.calls.isEmpty {
                    ForEach(groups, id: \.title) { group in
                        Section(group.title) {
                            ForEach(group.calls) { call in
                                NavigationLink(value: call.id) { HistoryRow(call: call) }
                                    .accessibilityIdentifier("briefing-row")
                                    .listRowBackground(Theme.rowFill)
                            }
                            // Swipe to delete, or Edit and tap to delete.
                            .onDelete { offsets in
                                withAnimation { for i in offsets { store.delete(group.calls[i].id) } }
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
                        .accessibilityElement(children: .combine)
                        .listRowBackground(Theme.rowFill)
                        Button("Delete All Saved Briefings", role: .destructive) { confirmClear = true }
                            .font(Theme.sans(15, .medium))
                            .frame(minHeight: 44)
                            .listRowBackground(Theme.rowFill)
                    } footer: {
                        Text("Briefings are downloaded before each call so it starts instantly, even offline. Downloads you never played go after three days, and history after two months. Deleting only affects this iPhone.").foregroundStyle(Theme.listSecondary)
                            .font(Theme.sans(12))
                    }
                }
            }
            .scrollContentBackground(.hidden)
            .background(Backdrop())
            #if DEBUG
            // Screenshots: "-demo -tab briefings -scrollTo history".
            .task {
                guard UserDefaults.standard.string(forKey: "scrollTo") == "history", ProcessInfo.processInfo.arguments.contains("-demo") else { return }
                try? await Task.sleep(for: .seconds(0.5))
                proxy.scrollTo("past", anchor: .top)
            }
            #endif
            }
            .navigationTitle("Briefings")
            .toolbar { if !store.calls.isEmpty { EditButton() } }
            .navigationDestination(for: String.self) { id in
                if let call = store.calls.first(where: { $0.id == id }) {
                    CallDetailView(call: call) { app.replay(call) }
                } else {
                    ContentUnavailableView("This briefing is gone", systemImage: "text.bubble", description: Text("It was deleted from this iPhone.").foregroundStyle(Theme.listSecondary))
                }
            }
            .refreshable { store.reload() }
            .confirmationDialog("Delete all saved briefings?", isPresented: $confirmClear, titleVisibility: .visible) {
                Button("Delete \(store.calls.count) Briefings", role: .destructive) { withAnimation { store.deleteAll() } }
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

/// A heading over a part of the page, with an optional line under it.
private struct PageHeader: View {
    let title: String
    var detail: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title)
                .font(Theme.sans(20, .semibold))
                .tracking(-0.4)
                .foregroundStyle(Theme.text)
                .accessibilityAddTraits(.isHeader)
            if let detail {
                Text(detail)
                    .font(Theme.sans(13))
                    .foregroundStyle(Theme.secondary)
            }
        }
        .textCase(nil)
        .padding(.leading, 4)
        .padding(.bottom, 6)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

private struct HistoryRow: View {
    let call: SavedCall

    var body: some View {
        HStack(spacing: 14) {
            DayBadge(date: call.date)
            VStack(alignment: .leading, spacing: 3) {
                Text(call.headline).font(Theme.sans(15, .semibold)).foregroundStyle(Theme.text).rowLineLimit()
                Text(call.subtitle).font(Theme.sans(13)).foregroundStyle(Theme.secondary).rowLineLimit()
            }
        }
        .padding(.vertical, 4)
        .accessibilityElement(children: .combine)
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
                            Text(part.text).font(Theme.sans(16)).foregroundStyle(Theme.text).lineSpacing(3).textSelection(.enabled)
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
                            .cardBackground(cornerRadius: 18)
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
                    Label(call.heardAt == nil ? "Play It" : "Play It Again", systemImage: "play.fill")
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
        .navigationTitle(call.date.formatted(.dateTime.weekday(.abbreviated).day().month(.abbreviated)))
        .navigationBarTitleDisplayMode(.inline)
    }
}

/// "TUE / 29" in a small tile.
private struct DayBadge: View {
    let date: Date
    /// Grows with the text inside it.
    @ScaledMetric(relativeTo: .title3) private var side: CGFloat = 46

    var body: some View {
        VStack(spacing: 0) {
            Text(date.formatted(.dateTime.weekday(.abbreviated)).uppercased())
                .font(Theme.sans(11, .semibold))
                .foregroundStyle(Theme.secondary)
            Text(date.formatted(.dateTime.day()))
                .font(Theme.sans(20, .semibold))
                .foregroundStyle(Theme.text)
        }
        .frame(minWidth: side, minHeight: side)
        .background(RoundedRectangle(cornerRadius: 12).fill(Theme.raised))
    }
}

extension SavedCall {
    var headline: String {
        if briefing.id == "test" { return "Test call" }
        // A call-back about someone she reached: "About Priya".
        if briefing.callback != nil { return briefing.sections.first?.title ?? "Call-back" }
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
