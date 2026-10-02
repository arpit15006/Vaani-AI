import ActivityKit
import AppIntents
import SwiftUI
import WidgetKit

/// The call on the lock screen and in the Dynamic Island: the chapter, the
/// sentence she's saying, progress, and pause / next / end, without unlocking.
struct CallLiveActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: CallActivityAttributes.self) { context in
            // The Lock Screen follows the system appearance: every colour here is a light/dark asset.
            LockScreenCall(context: context)
                .boldTextAware()
                .activityBackgroundTint(Theme.ink.opacity(0.92))
                .activitySystemActionForegroundColor(Theme.text)
        } dynamicIsland: { context in
            DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    HStack(spacing: 8) {
                        Voice(listening: context.state.listening, paused: context.state.paused || context.state.ended)
                        Text("Vaani").font(Theme.display(14)).foregroundStyle(Theme.text)
                    }
                    .padding(.leading, 4)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    if !context.state.ended {
                        Text(timerInterval: context.attributes.startedAt...Date.distantFuture, countsDown: false)
                            .font(Theme.sans(14, .medium))
                            .monospacedDigit()
                            .foregroundStyle(Theme.secondary)
                            .frame(width: 52, alignment: .trailing)
                            .padding(.trailing, 4)
                    }
                }
                DynamicIslandExpandedRegion(.bottom) {
                    VStack(alignment: .leading, spacing: 8) {
                        Text(context.state.chapter.uppercased())
                            .font(Theme.sans(11, .semibold))
                            .tracking(1.2)
                            .foregroundStyle(context.state.listening ? Theme.answer : Theme.live)
                        Text(context.state.caption.isEmpty ? " " : context.state.caption)
                            .font(Theme.sans(15, .medium))
                            .foregroundStyle(Theme.text)
                            .lineLimit(2)
                            .contentTransition(.opacity)
                        if !context.state.ended {
                            Progress(value: context.state.progress)
                            Controls(paused: context.state.paused)
                        }
                    }
                    .padding(.horizontal, 4)
                }
            } compactLeading: {
                Voice(listening: context.state.listening, paused: context.state.paused || context.state.ended)
            } compactTrailing: {
                if context.state.ended {
                    Image(systemName: context.state.snoozedTo == nil ? "checkmark" : "alarm.fill").foregroundStyle(Theme.live)
                } else {
                    Text(timerInterval: context.attributes.startedAt...Date.distantFuture, countsDown: false)
                        .font(Theme.sans(13, .medium))
                        .monospacedDigit()
                        .foregroundStyle(Theme.live)
                        .frame(width: 40)
                }
            } minimal: {
                Voice(listening: context.state.listening, paused: context.state.paused || context.state.ended)
            }
            .keylineTint(Theme.live)
            .widgetURL(URL(string: "vaani://call"))
        }
    }
}

private struct LockScreenCall: View {
    let context: ActivityViewContext<CallActivityAttributes>

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 10) {
                VaaniMark(size: 26)
                VStack(alignment: .leading, spacing: 1) {
                    Text("Vaani").font(Theme.display(15)).foregroundStyle(Theme.text)
                    Text(context.state.ended ? (context.state.snoozedTo.map { "Calling back at \($0)" } ?? "Call ended") : context.attributes.message)
                        .font(Theme.sans(12))
                        .foregroundStyle(Theme.secondary)
                }
                Spacer()
                if !context.state.ended {
                    HStack(spacing: 6) {
                        Voice(listening: context.state.listening, paused: context.state.paused)
                        Text(timerInterval: context.attributes.startedAt...Date.distantFuture, countsDown: false)
                            .font(Theme.sans(13, .medium))
                            .monospacedDigit()
                            .foregroundStyle(Theme.secondary)
                            .frame(width: 44, alignment: .trailing)
                    }
                }
            }
            if !context.state.ended {
                VStack(alignment: .leading, spacing: 4) {
                    Text(context.state.chapter.uppercased())
                        .font(Theme.sans(11, .semibold))
                        .tracking(1.2)
                        .foregroundStyle(context.state.listening ? Theme.answer : Theme.live)
                    Text(context.state.caption.isEmpty ? " " : context.state.caption)
                        .font(Theme.sans(15, .medium))
                        .foregroundStyle(Theme.text)
                        .lineLimit(2)
                        .contentTransition(.opacity)
                }
                Progress(value: context.state.progress)
                Controls(paused: context.state.paused)
            }
        }
        // The Lock Screen's standard margin, aligned with notifications.
        .padding(14)
    }
}

/// The voice glyph: bars that move while she talks, green while she listens.
private struct Voice: View {
    let listening: Bool
    let paused: Bool

    var body: some View {
        Image(systemName: listening ? "waveform.badge.mic" : "waveform")
            .scaledSystemFont(14, .semibold)
            .foregroundStyle(listening ? Theme.answer : Theme.live)
            .symbolEffect(.variableColor.iterative, isActive: !paused)
    }
}

private struct Progress: View {
    let value: Double

    var body: some View {
        GeometryReader { g in
            ZStack(alignment: .leading) {
                Capsule().fill(Theme.fill)
                Capsule().fill(Theme.live).frame(width: max(4, g.size.width * min(1, max(0, value))))
            }
        }
        .frame(height: 4)
    }
}

private struct Controls: View {
    let paused: Bool

    var body: some View {
        HStack(spacing: 10) {
            Button(intent: ToggleCallPauseIntent()) {
                Image(systemName: paused ? "play.fill" : "pause.fill").frame(maxWidth: .infinity, minHeight: 34)
            }
            .tint(Theme.text)
            Button(intent: SkipChapterIntent()) {
                Image(systemName: "forward.end.fill").frame(maxWidth: .infinity, minHeight: 34)
            }
            .tint(Theme.text)
            Button(intent: EndCallIntent()) {
                Image(systemName: "phone.down.fill").frame(maxWidth: .infinity, minHeight: 34)
            }
            .tint(Theme.hangUp)
        }
        .scaledSystemFont(14, .semibold)
        .buttonStyle(.bordered)
        .buttonBorderShape(.capsule)
    }
}

// The Lock Screen presentation, and the Dynamic Island. Switch the canvas's Color Scheme variant to check
// a light and a dark Lock Screen.
#Preview("Lock Screen", as: .content, using: CallActivityAttributes(message: "Your morning briefing", startedAt: .now)) {
    CallLiveActivity()
} contentStates: {
    CallActivityAttributes.ContentState(chapter: "Your day", caption: "Three meetings today, the first at ten with Priya.", progress: 0.35, listening: false, paused: false)
    CallActivityAttributes.ContentState(chapter: "Your turn", caption: "Is this a good time?", progress: 0.1, listening: true, paused: false)
}

#Preview("Dynamic Island", as: .dynamicIsland(.expanded), using: CallActivityAttributes(message: "Your morning briefing", startedAt: .now)) {
    CallLiveActivity()
} contentStates: {
    CallActivityAttributes.ContentState(chapter: "Your day", caption: "Three meetings today, the first at ten with Priya.", progress: 0.35, listening: false, paused: false)
}
