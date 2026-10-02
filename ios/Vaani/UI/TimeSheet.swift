import SwiftUI

/// Pick the time and the days, and optionally a different time on some days.
struct TimeSheet: View {
    let initial: CallSettings
    var onSave: (CallSettings) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var date: Date = .now
    @State private var days: [Int] = []
    @State private var perDayOn = false
    @State private var perDay: [Int: Date] = [:]

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 18) {
                    Text(perDayOn ? "Usually call me at" : "Call me at")
                        .font(Theme.sans(22, .semibold))
                        .contentTransition(.opacity)
                    DatePicker("Time", selection: $date, displayedComponents: .hourAndMinute)
                        .datePickerStyle(.wheel)
                        .labelsHidden()
                        .frame(height: 180)
                    HStack(spacing: 8) {
                        ForEach(["Weekdays": [1, 2, 3, 4, 5], "Every day": Array(0...6), "Weekends": [0, 6]].sorted { $0.value.count > $1.value.count }, id: \.key) { name, preset in
                            Button(name) { withAnimation(.snappy) { days = preset } }
                                .font(Theme.sans(14, days == preset ? .semibold : .regular))
                                .foregroundStyle(days == preset ? Theme.ink : Theme.text)
                                .padding(.horizontal, 14)
                                .frame(minHeight: 44)
                                .background(Capsule().fill(days == preset ? Theme.text : Theme.raised))
                                .accessibilityAddTraits(days == preset ? .isSelected : [])
                        }
                    }

                    VStack(spacing: 0) {
                        Toggle(isOn: $perDayOn.animation(.smooth)) {
                            VStack(alignment: .leading, spacing: 2) {
                                Text("Different time on some days").font(Theme.sans(16, .semibold))
                                Text("Like 6 AM on weekdays and 8:30 on weekends.").font(Theme.sans(13)).foregroundStyle(Theme.secondary)
                            }
                        }
                        .tint(Theme.answer)
                        .padding(.vertical, 6)
                        if perDayOn {
                            ForEach(Array(0...6), id: \.self) { d in
                                let on = days.contains(d)
                                Divider().overlay(Theme.hairline)
                                HStack {
                                    Button {
                                        withAnimation(.snappy) {
                                            if on { if days.count > 1 { days.removeAll { $0 == d } } } else { days = (days + [d]).sorted() }
                                        }
                                    } label: {
                                        HStack(spacing: 10) {
                                            Image(systemName: on ? "checkmark.circle.fill" : "circle")
                                                .foregroundStyle(on ? Theme.answer : Theme.tertiary)
                                            Text(Calendar.current.weekdaySymbols[d])
                                                .font(Theme.sans(16, on ? .medium : .regular))
                                                .foregroundStyle(on ? Theme.text : Theme.tertiary)
                                        }
                                    }
                                    Spacer()
                                    if on {
                                        DatePicker(Calendar.current.weekdaySymbols[d], selection: Binding(get: { perDay[d] ?? date }, set: { perDay[d] = $0 }), displayedComponents: .hourAndMinute)
                                            .labelsHidden()
                                            .tint(perDay[d] != nil && Self.hhmm(perDay[d]!) != Self.hhmm(date) ? Theme.live : Theme.text)
                                    } else {
                                        Text("Off").font(Theme.sans(15)).foregroundStyle(Theme.tertiary)
                                    }
                                }
                                .frame(minHeight: 48)
                            }
                            .transition(.opacity.combined(with: .move(edge: .top)))
                        }
                    }
                    .padding(.horizontal, 16)
                    .padding(.vertical, 6)
                    .background(RoundedRectangle(cornerRadius: 22).fill(Theme.raised.opacity(0.6)))
                    .padding(.horizontal, 20)
                }
                .padding(.top, 8)
                .padding(.bottom, 20)
            }
            .scrollIndicators(.hidden)
            // The sheet's own material shows through.
            .containerBackground(.clear, for: .navigation)
            .navigationTitle("Call Time")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save", action: save)
                }
            }
        }
        .sensoryFeedback(.selection, trigger: date)
        .onAppear {
            date = Self.date(initial.time)
            days = initial.days
            perDay = Dictionary(uniqueKeysWithValues: (initial.perDay ?? [:]).compactMap { k, v in Int(k).map { ($0, Self.date(v)) } })
            perDayOn = initial.hasPerDay
        }
    }

    private func save() {
        var s = initial
        s.time = Self.hhmm(date)
        s.days = days.isEmpty ? initial.days : days
        var special: [String: String] = [:]
        if perDayOn {
            for (d, t) in perDay where s.days.contains(d) && Self.hhmm(t) != s.time { special[String(d)] = Self.hhmm(t) }
        }
        s.perDay = special
        s.enabled = true
        onSave(s)
        dismiss()
    }

    static func hhmm(_ date: Date) -> String {
        let c = Calendar.current.dateComponents([.hour, .minute], from: date)
        return String(format: "%02d:%02d", c.hour ?? 6, c.minute ?? 0)
    }

    static func date(_ hhmm: String) -> Date {
        Calendar.current.date(bySettingHour: Int(hhmm.prefix(2)) ?? 6, minute: Int(hhmm.suffix(2)) ?? 0, second: 0, of: .now) ?? .now
    }
}
