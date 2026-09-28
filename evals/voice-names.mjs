// Misheard names, as a browser recogniser (en-IN) actually writes them, and
// sentences that must be left alone. Scored offline by
// lib/people/voice-names.test.ts: no model, no network, reproducible.

export const ADDRESS_BOOK = [
  "Utkarsh Singh", "Priya Sharma", "Rahul Verma", "Ananya Iyer", "Aarav Mehta", "Siddharth Rao", "Kavya Nair", "Neha Gupta",
  "Vikram Joshi", "Shreya Kulkarni", "Ishaan Kapoor", "Tanvi Desai", "Karthik Reddy", "Zoya Khan", "Bhavesh Shah", "Deepika Menon",
]

/** [what the recogniser wrote, who was meant] */
export const MISHEARD = [
  ["Can you drop the mail for Uttarj", "Utkarsh"],
  ["Send to Udkars", "Utkarsh"],
  ["Call Rahool tomorrow", "Rahul"],
  ["Tell Pria the review moved", "Priya"],
  ["Ping Ananiya about dinner", "Ananya"],
  ["Invite Arav to the standup", "Aarav"],
  ["Send the deck to Siddarth", "Siddharth"],
  ["Email Kavia the notes", "Kavya"],
  ["Send it to Nehaa", "Neha"],
  ["Remind Vickram about the call", "Vikram"],
  ["Share it with Shriya", "Shreya"],
  ["Mail Ishan the invoice", "Ishaan"],
  ["Ask Tanvee if Friday works", "Tanvi"],
  ["Forward it to Kartik", "Karthik"],
  ["Ask Joya for the slides", "Zoya"],
  ["Tell Bavesh I'm running late", "Bhavesh"],
  ["Send Dipika the draft", "Deepika"],
  ["Mail Karthick the report", "Karthik"],
  ["Email Utkarshh", "Utkarsh"],
  ["Ask Sidharth to join", "Siddharth"],
]

/** Names already right: no "correction" should appear. */
export const EXACT = ["Email Priya the plan", "Call Rahul at five", "Send it to Utkarsh", "Ask Zoya and Neha"]

/** Ordinary words that must not turn into someone from the address book. */
export const LEAVE_ALONE = [
  "Use the restroom",
  "Send the Report to Finance",
  "Book lunch on Monday",
  "What's the Weather in Mumbai",
  "Remind me about Diwali",
  "Check my Amazon order",
  "Meet at Starbucks",
  "Play some Coldplay",
  "Call Mom tonight",
  "Email Google support",
  "Schedule the Review",
  "Hey Ronnie, what's on tomorrow",
  "See you Friday",
  "Plan the trip for August",
  "Book a table at Mainland China",
  "Call the Bank",
  "Order from Swiggy",
  "Pay the Airtel bill",
]
