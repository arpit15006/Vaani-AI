import { describe, expect, it } from "vitest"
import type { VaaniUIMessage } from "@/lib/agent/types"
import { forStorage, KEPT_MESSAGES } from "./chats"

const user = (i: number): VaaniUIMessage => ({ id: `u${i}`, role: "user", parts: [{ type: "text", text: `question ${i}` }] })
const reply = (i: number, body = "short"): VaaniUIMessage =>
  ({
    id: `a${i}`,
    role: "assistant",
    metadata: { model: "m", trace: { steps: [], toolMs: {}, fallbacks: [] } },
    parts: [
      { type: "tool-read_email", toolCallId: `c${i}`, state: "output-available", input: { emailId: "e" }, output: { email: { id: "e", body }, actionId: `act${i}` } },
      { type: "text", text: `answer ${i}` },
    ],
  }) as unknown as VaaniUIMessage

describe("a chat as it's stored", () => {
  const long = "x".repeat(5_000)
  const chat = Array.from({ length: 30 }, (_, i) => [user(i), reply(i, long)]).flat()

  it("keeps the newest messages whole, and lightens the older ones", () => {
    const stored = forStorage(chat)
    const newest = stored.at(-1)!
    const oldest = stored[1]
    expect(newest.metadata?.trace).toBeDefined()
    expect(JSON.stringify(newest)).toContain(long)
    expect(oldest.metadata?.trace).toBeUndefined()
    const out = (oldest.parts[0] as { output: { email: { body: string }; actionId: string } }).output
    expect(out.email.body.length).toBeLessThan(700)
    // What undo and the reversal notes need stays.
    expect(out.actionId).toBe("act0")
    // The text of every message stays.
    expect(stored.map((m) => m.id)).toEqual(chat.map((m) => m.id))
  })

  it("keeps at most the newest KEPT_MESSAGES", () => {
    const many = Array.from({ length: KEPT_MESSAGES / 2 + 10 }, (_, i) => [user(i), reply(i)]).flat()
    const stored = forStorage(many)
    expect(stored).toHaveLength(KEPT_MESSAGES)
    expect(stored.at(-1)!.id).toBe(many.at(-1)!.id)
  })

  it("leaves a short chat exactly as it is", () => {
    const short = [user(1), reply(1)]
    expect(forStorage(short)).toEqual(short)
  })
})
