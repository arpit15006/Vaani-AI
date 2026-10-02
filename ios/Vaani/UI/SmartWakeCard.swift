import SwiftUI

/// Smart wake: the first meeting is too close to the call, so she offers to
/// call earlier that day only. The usual time stays for every other day.
struct SmartWakeCard: View {
    let plan: CallPlan
    @Environment(AppState.self) private var app
    @State private var working = false
    @State private var glow = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(spacing: 10) {
                Image(systemName: "sunrise.fill")
                    .scaledSystemFont(15, .semibold)
                    .foregroundStyle(Theme.attention)
                    .symbolEffect(.pulse, isActive: glow && !reduceMotion)
                    .accessibilityHidden(true)
                Text("SMART WAKE")
                    .font(Theme.sans(11, .semibold))
                    .tracking(1.4)
                    .foregroundStyle(Theme.attention)
                Spacer()
                Button {
                    withAnimation(.smooth) { app.dismissSuggestion(plan) }
                } label: {
                    Image(systemName: "xmark").scaledSystemFont(12, .bold).foregroundStyle(Theme.tertiary).frame(minWidth: 44, minHeight: 44).contentShape(Rectangle())
                }
                .padding(.vertical, -10)
                .padding(.trailing, -10)
                .accessibilityLabel("Not now")
            }
            Text(headline)
                .font(Theme.sans(18, .semibold))
                .foregroundStyle(Theme.text)
                .fixedSize(horizontal: false, vertical: true)
            Text(explanation)
                .font(Theme.sans(14))
                .foregroundStyle(Theme.secondary)
                .fixedSize(horizontal: false, vertical: true)
            AdaptiveStack(spacing: 8) {
                Button {
                    working = true
                    Task {
                        await app.acceptEarlier(plan)
                        working = false
                    }
                } label: {
                    HStack(spacing: 8) {
                        if working { ProgressView().tint(Theme.ink) }
                        Text("Call Me at \(spoken(plan.suggest ?? ""))")
                    }
                    .font(Theme.sans(15, .semibold))
                    .foregroundStyle(Theme.ink)
                    .frame(maxWidth: .infinity, minHeight: 46)
                }
                .buttonStyle(.glassProminent)
                .tint(Theme.text)
                .disabled(working)
                Button("Keep \(spoken(String(plan.callAt.suffix(5))))") {
                    withAnimation(.smooth) { app.dismissSuggestion(plan) }
                }
                .font(Theme.sans(15, .medium))
                .frame(minHeight: 46)
                .buttonStyle(.glass)
            }
        }
        .padding(20)
        .frame(maxWidth: .infinity, alignment: .leading)
        .cardBackground(cornerRadius: 28, tint: Theme.attention.opacity(0.07))
        .overlay(RoundedRectangle(cornerRadius: 28).strokeBorder(Theme.attention.opacity(0.25), lineWidth: 0.6))
        .onAppear { glow = true }
    }

    private var callDay: Date? {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "yyyy-MM-dd'T'HH:mm"
        return f.date(from: plan.callAt)
    }

    private var dayWord: String {
        guard let day = callDay else { return "that day" }
        if Calendar.current.isDateInToday(day) { return "today" }
        if Calendar.current.isDateInTomorrow(day) { return "tomorrow" }
        return "on \(day.formatted(.dateTime.weekday(.wide)))"
    }

    private var headline: String {
        guard let first = plan.first else { return "An early start \(dayWord)" }
        return "\(first.title) is at \(first.at) \(dayWord)"
    }

    /// Why she's asking: the meeting starts too soon after the call, or before it.
    private var explanation: String {
        let call = spoken(String(plan.callAt.suffix(5)))
        let earlier = spoken(plan.suggest ?? "")
        let callMinutes = (Int(plan.callAt.dropFirst(11).prefix(2)) ?? 0) * 60 + (Int(plan.callAt.suffix(2)) ?? 0)
        guard let first = plan.first else { return "Call you at \(earlier) instead, just \(dayWord)?" }
        let startMinutes = (Int(first.start.dropFirst(11).prefix(2)) ?? 0) * 60 + (Int(first.start.suffix(2)) ?? 0)
        let gap = startMinutes - callMinutes
        if gap <= 0 { return "That's before I'd call at \(call). Call you at \(earlier) instead, just \(dayWord), so you're briefed before it starts?" }
        return "I'd call at \(call), only \(gap == 1 ? "a minute" : "\(gap) minutes") before it. Call you at \(earlier) instead, just \(dayWord)?"
    }

    private func spoken(_ hhmm: String) -> String { CallTime.spoken(hhmm) }
}
