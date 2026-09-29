import Foundation

/// Sample data for previews and simulator screenshots (launched with -demo).
nonisolated extension Briefing {
    static let sample = Briefing(
        id: "sample",
        date: "2026-09-30",
        callAt: "2026-09-30T06:00",
        by: "model",
        owner: .init(name: "Arpit Patel"),
        update: nil,
        sections: [
            .init(id: "hello", title: "Good morning", text: "Good morning, Arpit. It's Wednesday the thirtieth, and here's your briefing."),
            .init(id: "attention", title: "Needs attention", text: "First, what needs your attention. Priya sent the updated Figma link, and you'll want it before your design review at 4 PM. One email looks like phishing, so don't act on it."),
            .init(id: "today", title: "Your day", text: "You have two meetings today. The daily standup at 10 AM, and the design review with Priya at 4 PM. You're free from 10:15 AM to 4 PM, a good block for deep work."),
            .init(id: "inbox", title: "Inbox", text: "You have three unread emails. Rahul wants your latest resume before tomorrow's one on one, and I've drafted a reply for your OK."),
            .init(id: "weather", title: "Weather", text: "In Bengaluru, light rain today, 20 to 28 degrees, with an 80 percent chance of rain, so take an umbrella."),
            .init(id: "close", title: "Wrap-up", text: "That's your briefing. Open Vaani if you'd like me to reply to anyone. Have a great day, Arpit."),
        ],
        attention: [
            .init(kind: "meeting_email", title: "Priya, before your 4 PM meeting", detail: "The updated Figma link for today's design review."),
            .init(kind: "phishing", title: "Possible phishing", detail: "One email looks like phishing, so don't act on it."),
        ],
        stats: .init(events: 2, unread: 3, urgent: 0, waiting: 1)
    )
}
