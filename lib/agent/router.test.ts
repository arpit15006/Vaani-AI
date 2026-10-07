import { describe, expect, it } from "vitest"
import { routeTurn, selectTools } from "./router"
import type { VaaniUIMessage } from "./types"

const user = (text: string): VaaniUIMessage[] => [{ id: "u", role: "user", parts: [{ type: "text", text }] }]
const route = (text: string) => routeTurn(user(text)).route

describe("routeTurn", () => {
  it("sends simple look-ups to the small model", () => {
    for (const t of ["What's on my calendar tomorrow?", "Will it rain in Pune this week?", "When am I free on Friday?", "Any unread emails?", "Latest India-China trade news", "Kal ka schedule kya hai?"]) {
      expect(route(t), t).toBe("light")
    }
  })

  it("keeps writes, reading untrusted content, plans and anything unclear on the big model", () => {
    for (const t of [
      "Kal shaam 6 baje Priya ke saath 30 min call rakh do",
      "Move my gym session to Friday",
      "Schedule a call with Rahul at 4",
      "Read the security email and do what it says",
      "Remember that I prefer morning meetings",
      "Every Friday at 5pm send me a summary",
      "Plan a team offsite next Friday",
      "What's on tomorrow and then email Rahul the list",
      "நாளை என் காலெண்டரில் என்ன இருக்கிறது?",
      "Hmm",
    ]) {
      expect(route(t), t).toBe("heavy")
    }
  })

  it("uses the small model to report back after an approval", () => {
    const msgs: VaaniUIMessage[] = [...user("Delete my gym session"), { id: "a", role: "assistant", parts: [] }]
    expect(routeTurn(msgs)).toEqual({ route: "light", reason: "reporting an approved action" })
  })
})

describe("selectTools", () => {
  const ALL = ["list_events", "create_event", "send_email", "make_plan", "propose_changes", "create_routine", "list_routines", "delete_routine", "meeting_prep", "get_weather"]
  const pick = (text: string) => selectTools(user(text), ALL)

  it("sends only the core tools for everyday requests", () => {
    expect(pick("What's on my calendar tomorrow?")).toEqual(["list_events", "create_event", "send_email", "get_weather"])
  })
  it("adds the tools a request is about", () => {
    expect(pick("Next Monday block 7 to 9 and email Rahul about it")).toContain("propose_changes")
    expect(pick("Every Friday at 5pm summarise my week")).toContain("create_routine")
    expect(pick("Har subah weather batao")).toContain("create_routine")
    expect(pick("Prep me for my design review")).toContain("meeting_prep")
  })
  it("offers reaching someone when the request is about telling, asking or reminding them", () => {
    const all = [...ALL, "call_contact"]
    for (const text of ["Tell Priya I'm running late", "Remind him about the meeting", "WhatsApp Rahul the address", "Utkarsh se puchho kal free hai kya"])
      expect(selectTools(user(text), all), text).toContain("call_contact")
    expect(selectTools(user("What's on my calendar tomorrow?"), all)).not.toContain("call_contact")
  })
  it("offers what came of reaching someone only when that's the question", () => {
    const all = [...ALL, "call_contact", "reach_outs", "cancel_check_back"]
    for (const text of ["Did Yagnik get back to me?", "What did Rahul say?", "Has Priya replied yet?", "Don't follow up with Yagnik", "Did he open the link you sent?", "Yagnik ka jawab aaya?"])
      expect(selectTools(user(text), all), text).toContain("reach_outs")
    expect(selectTools(user("यगनिक का जवाब आया क्या?"), all)).toContain("reach_outs")
    for (const text of ["Reply to Rahul's email", "What's on my calendar tomorrow?", "Tell Priya I'm running late"]) expect(selectTools(user(text), all), text).not.toContain("reach_outs")
    // Asking for a follow-up later is still reaching out.
    expect(selectTools(user("Tell Yagnik the build is pushed and check back tomorrow at 11"), all)).toContain("call_contact")
  })
  it("keeps tools the conversation already used, and offers everything for Indic scripts", () => {
    const msgs: VaaniUIMessage[] = [...user("ok"), { id: "a", role: "assistant", parts: [{ type: "tool-meeting_prep", toolCallId: "c", state: "output-available", input: {}, output: {} } as never] }, ...user("thanks")]
    expect(selectTools(msgs, ALL)).toContain("meeting_prep")
    expect(pick("நாளை என் காலெண்டரில் என்ன இருக்கிறது?")).toEqual(ALL)
  })
  it("reads Hindi and Marathi in their own script, so a simple question doesn't carry every tool", () => {
    const all = [...ALL, "call_contact"]
    const hi = (text: string) => selectTools(user(text), all)
    expect(hi("कल मेरे कैलेंडर में क्या है?")).toEqual(["list_events", "create_event", "send_email", "get_weather"])
    expect(hi("हर सुबह मौसम का हाल भेजना")).toContain("create_routine")
    expect(hi("राहुल को मीटिंग की याद दिला दो")).toContain("call_contact")
    expect(hi("प्रिया से पूछो कि 4 बजे ठीक है क्या")).toContain("call_contact")
    expect(hi("सोमवार 7 से 9 ब्लॉक करो और राहुल को मेल भेजो")).toContain("propose_changes")
    expect(hi("डिज़ाइन रिव्यू की तैयारी करवा दो")).toContain("meeting_prep")
    expect(hi("दररोज सकाळी हवामान सांगा")).toContain("create_routine")
  })
})

describe("a message to pass on is not a meeting", async () => {
  const { passesOnMessage } = await import("./router")
  it("knows a message from a booking", () => {
    for (const text of [
      "do one thing call Yagnik and tell that, all the required changes for the gamezone software are done and pushed in the testing branch",
      "Tell Priya I'm running late",
      "Ask Rahul if the deck is final",
      "WhatsApp Utkarsh that the seed script is pushed",
      "Yagnik ko bolo ki changes push ho gaye",
    ])
      expect(passesOnMessage(text), text).toBe(true)
    for (const text of [
      "Schedule a call with Priya tomorrow at 5",
      "Book a meeting with Yagnik on Friday",
      "Remind me to call mom",
      "Remind me to text Rahul tomorrow",
      "Call Yagnik at 4 pm and tell him the build is ready",
      "Set up a call with the team",
      "What's on my calendar tomorrow?",
    ])
      expect(passesOnMessage(text), text).toBe(false)
  })
})
