// "Things you can ask", by area: shown on an empty chat. `google` ones need a real account
// (the demo workspace has no contacts, bank alerts or attachments).

export interface AskGroup {
  id: string
  label: string
  asks: { text: string; google?: boolean }[]
}

export const ASK_GALLERY: AskGroup[] = [
  {
    id: "day",
    label: "Your day",
    asks: [
      { text: "Plan my week" },
      { text: "Find a time with Priya next week" },
      { text: "Clear my afternoon and move everything to tomorrow" },
      { text: "Protect two hours for deep work tomorrow" },
    ],
  },
  {
    id: "email",
    label: "Email",
    asks: [
      { text: "Summarise my unread emails" },
      { text: "Help me reply to Priya's email" },
      { text: "Unsubscribe me from newsletters I never open", google: true },
      { text: "What does the contract Rahul sent say about payment terms?", google: true },
      { text: "Find the invoice PDF from last month", google: true },
    ],
  },
  {
    id: "reminders",
    label: "Reminders and lists",
    asks: [
      { text: "Remind me to take my tablet at 9 PM every day" },
      { text: "Add milk and eggs to my shopping list" },
      { text: "Remind me to buy milk when I get home" },
      { text: "What bills are due this week?", google: true },
    ],
  },
  {
    id: "people",
    label: "People",
    asks: [
      { text: "Reach out to Priya about tomorrow's review" },
      { text: "Keep in touch with Mom every two weeks" },
      { text: "WhatsApp Rahul that I'm running late" },
      { text: "Whose birthday is this week?", google: true },
      { text: "What did I promise to do this week?" },
    ],
  },
  {
    id: "money",
    label: "Money and travel",
    asks: [
      { text: "How much did I spend this week?", google: true },
      { text: "Split dinner ₹2,400 with Priya and Rahul" },
      { text: "When's my next trip?", google: true },
      { text: "What's the PNR for my next train?", google: true },
    ],
  },
  {
    id: "notes",
    label: "Notes and memory",
    asks: [
      { text: "What did we decide in the design review?" },
      { text: "Add to my journal: finished the deck today" },
      { text: "What do you know about me?" },
      { text: "Remember that I prefer meetings after 11 AM" },
    ],
  },
]

/** The groups for this account: Google-only asks left out of the demo, and groups left empty dropped. */
export function galleryFor(google: boolean): AskGroup[] {
  return ASK_GALLERY.map((g) => ({ ...g, asks: g.asks.filter((a) => google || !a.google) })).filter((g) => g.asks.length > 0)
}
