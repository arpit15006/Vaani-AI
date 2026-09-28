import { describe, expect, it } from "vitest"
import { currentTask } from "./task"
import type { VaaniUIMessage } from "./types"

const assistant = (...parts: object[]) => ({ id: `a_${Math.random()}`, role: "assistant", parts }) as unknown as VaaniUIMessage
const user = (text: string) => ({ id: `u_${text}`, role: "user", parts: [{ type: "text", text }] }) as unknown as VaaniUIMessage
const email = { to: "utkarsh.k@example.com", subject: "Thailand Trip Itinerary", body: "..." }

describe("currentTask", () => {
  it("names the latest email and event with their real status", () => {
    const task = currentTask([
      user("Email the itinerary to Utkarsh"),
      assistant({ type: "tool-send_email", state: "output-available", input: email, output: { scheduled: { actionId: "a1" }, deliveryFailed: "This email was NOT sent: bad address." } }),
      user("Also block Friday 3pm"),
      assistant({ type: "tool-create_event", state: "approval-requested", input: { title: "Packing", date: "2026-10-02", startTime: "15:00" }, approval: { id: "x" } }),
    ])
    expect(task).toBe(
      '[Current task] Email to utkarsh.k@example.com "Thailand Trip Itinerary": NOT sent (it failed). New event "Packing" 2026-10-02 15:00: waiting for the user\'s approval. "It", "that" or "send it" usually mean this.',
    )
  })

  it("reads plan steps, cancellations and rejections", () => {
    expect(currentTask([assistant({ type: "tool-send_email", state: "output-available", input: email, output: { userReversed: "cancelled" } })])).toContain("cancelled by the user")
    expect(currentTask([assistant({ type: "tool-send_email", state: "output-denied", input: email })])).toContain("rejected by the user")
    const plan = currentTask([assistant({ type: "tool-propose_changes", state: "approval-requested", input: { changes: [{ tool: "send_email", input: email }] }, approval: { id: "p" } })])
    expect(plan).toContain('Email to utkarsh.k@example.com "Thailand Trip Itinerary": waiting')
  })

  it("is empty when nothing is in progress", () => {
    expect(currentTask([user("hi"), assistant({ type: "text", text: "Hello!" })])).toBe("")
  })
})
