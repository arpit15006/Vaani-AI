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
            .init(id: "attention", title: "Needs attention", text: "First, what needs your attention. Priya sent the updated Figma link, and you'll want it before your design review at 4 PM. One email looks like phishing, so don't act on it.", quick: "Priya emailed about the onboarding screens, which is for the design review at 4 PM. Plus one more thing on your screen."),
            .init(id: "today", title: "Your day", text: "You have two meetings today. The daily standup at 10 AM, and the design review with Priya at 4 PM. You're free from 10:15 AM to 4 PM, a good block for deep work.", quick: "Two meetings today, the first at 10 AM, and you're done by 5 PM.", more: "Here's the full day. At 10 AM, Daily standup, until 10:15 AM, on Google Meet. At 4 PM, Design review with Priya, until 5 PM, on Google Meet."),
            .init(id: "inbox", title: "Inbox", text: "You have three unread emails. Rahul wants your latest resume before tomorrow's one on one, and I've drafted a reply for your OK.", quick: "Three unread emails, two waiting for a reply.", more: "In more detail. Priya Sharma, about Onboarding screens: moved them to a new Figma page and wants a look before the review. Rahul Verma, about Your resume: wants the latest one before your one on one tomorrow."),
            .init(id: "weather", title: "Weather", text: "In Bengaluru, light rain today, 20 to 28 degrees, with an 80 percent chance of rain, so take an umbrella.", quick: "Light rain, 20 to 28 degrees, so take an umbrella."),
            .init(id: "close", title: "Wrap-up", text: "That's your briefing. Have a great day, Arpit."),
        ],
        attention: [
            .init(kind: "meeting_email", title: "Priya, before your 4 PM meeting", detail: "The updated Figma link for today's design review."),
            .init(kind: "phishing", title: "Possible phishing", detail: "One email looks like phishing, so don't act on it."),
        ],
        stats: .init(events: 2, unread: 3, urgent: 0, waiting: 1),
        followUps: .init(
            emails: [
                .init(id: "eml_priya", from: "Priya Sharma", subject: "Onboarding screens", category: "needs_reply", url: "https://mail.google.com"),
                .init(id: "eml_rahul", from: "Rahul Verma", subject: "Your resume", category: "needs_reply"),
            ],
            events: [
                .init(id: "evt_standup", title: "Daily standup", at: "10 AM", start: "2026-09-30T10:00", joinUrl: "https://meet.google.com"),
                .init(id: "evt_design", title: "Design review with Priya", at: "4 PM", start: "2026-09-30T16:00", url: "https://calendar.google.com"),
            ]
        )
    )
}
