import SwiftUI

/// Smart wake: the first meeting is too close to the call, so she offers to
/// call earlier that day only. The usual time stays for every other day.
struct SmartWakeCard: View {
    let plan: CallPlan
    @Environment(AppState.self) private var app
    @State private var working = false
    @State private var glow = false

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(spacing: 10) {
                Image(systemName: "sunrise.fill")
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(Theme.attention)
                    .symbolEffect(.pulse, isActive: glow)
                Text("SMART WAKE")
                    .font(Theme.sans(11, .semibold))
                    .tracking(1.4)
                    .foregroundStyle(Theme.attention)
                Spacer()
                Button {
                    withAnimation(.smooth) { app.dismissSuggestion(plan) }
                } label: {
                    Image(systemName: "xmark").font(.system(size: 12, weight: .bold)).foregroundStyle(Theme.tertiary).frame(width: 28, height: 28)
                }
                .accessibilityLabel("Not now")
            }
            Text(headline)
                .font(Theme.sans(18, .semibold))
                .foregroundStyle(Theme.text)
                .fixedSize(horizontal: false, vertical: true)
            Text("I'd call at \(spoken(String(plan.callAt.suffix(5)))), which leaves you \(gap) before it. Call you at \(spoken(plan.suggest ?? "")) instead, just \(dayWord)?")
                .font(Theme.sans(14))
                .foregroundStyle(Theme.secondary)
                .fixedSize(horizontal: false, vertical: true)
            HStack(spacing: 8) {
                Button {
                    working = true
                    Task {
                        await app.acceptEarlier(plan)
                        working = false
                    }
                } label: {
                    HStack(spacing: 8) {
                        if working { ProgressView().tint(Theme.ink) }
                        Text("Call me at \(spoken(plan.suggest ?? ""))")
                    }
                    .font(Theme.sans(15, .semibold))
                    .foregroundStyle(Theme.ink)
                    .frame(maxWidth: .infinity, minHeight: 46)
                }
                .buttonStyle(.glassProminent)
                .tint(Theme.text)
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
        .glassEffect(.regular.tint(Theme.attention.opacity(0.07)), in: .rect(cornerRadius: 28))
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

    /// Minutes between the call and the first meeting, in words.
    private var gap: String {
        let call = (Int(plan.callAt.dropFirst(11).prefix(2)) ?? 0) * 60 + (Int(plan.callAt.suffix(2)) ?? 0)
        guard let first = plan.first else { return "little time" }
        let start = (Int(first.start.dropFirst(11).prefix(2)) ?? 0) * 60 + (Int(first.start.suffix(2)) ?? 0)
        let m = start - call
        return m <= 0 ? "no time at all" : m == 1 ? "a minute" : "\(m) minutes"
    }

    private func spoken(_ hhmm: String) -> String { HomeView.spoken(hhmm) }
}
