import { describe, expect, it } from "vitest"
import { compactEmailBody, estimateTokens, fitHistory, historyDigest } from "./budget"
import type { VaaniUIMessage } from "./types"

const linkedinBody = `Software Engineering Intern - Daita Labs - Bengaluru
View job: https://www.linkedin.com/comm/jobs/view/4469420678/?trackingId=abc123&refId=xyz%3D%3D&lipi=urn%3Ali%3Apage%3Aemail_job_alert_digest_01&midToken=AQE
${"Apply now https://www.linkedin.com/comm/jobs/view/123/?trk=eml-email_job_alert&refId=" + "x".repeat(300) + "\n\n\n".repeat(3)}`.repeat(8)

describe("compactEmailBody", () => {
  it("turns tracking URLs into domains and caps length", () => {
    const out = compactEmailBody(linkedinBody)
    expect(out).toContain("[link: linkedin.com]")
    expect(out).not.toContain("trackingId")
    expect(out.length).toBeLessThanOrEqual(1500 + "… [truncated]".length)
    expect(linkedinBody.length / out.length).toBeGreaterThan(3)
  })
})

const user = (id: string, text: string): VaaniUIMessage => ({ id, role: "user", parts: [{ type: "text", text }] })
const readTurn = (id: string, body: string) =>
  ({
    id,
    role: "assistant",
    parts: [
      { type: "tool-read_email", toolCallId: `c_${id}`, state: "output-available", input: { emailId: "m1" }, output: { email: { id: "m1", subject: "Job alert", body } } },
      { type: "text", text: "Here's the latest email." },
    ],
  }) as unknown as VaaniUIMessage

describe("fitHistory", () => {
  it("drops old email bodies from history but keeps ids so the model can re-read", () => {
    const history = [user("u1", "read my last mail"), readTurn("a1", "x".repeat(6000)), user("u2", "not this one, the previous one")]
    const fitted = fitHistory(history)
    expect(estimateTokens(fitted)).toBeLessThan(1000)
    const part = fitted[1].parts[0] as unknown as { output: { email: { id: string; body: string } } }
    expect(part.output.email.id).toBe("m1")
    expect(part.output.email.body).toMatch(/omitted/)
  })

  it("never touches the current turn (e.g. an approval continuation)", () => {
    const history = [user("u1", "read it"), readTurn("a1", "y".repeat(3000))]
    expect(fitHistory(history)).toEqual(history)
  })

  it("drops the oldest turns when history is still over budget, starting on a user message", () => {
    const long = Array.from({ length: 30 }, (_, i) => [user(`u${i}`, "z".repeat(800)), { id: `a${i}`, role: "assistant", parts: [{ type: "text", text: "ok" }] } as VaaniUIMessage]).flat()
    const fitted = fitHistory([...long, user("last", "hi")], 2000)
    expect(estimateTokens(fitted)).toBeLessThanOrEqual(2000)
    expect(fitted[0].role).toBe("user")
    expect(fitted.at(-1)?.id).toBe("last")
  })
})

describe("historyDigest", () => {
  const msg = (role: "user" | "assistant", text: string, tool?: { type: string; input: object }) =>
    ({
      id: `${role}_${text.length}`,
      role,
      parts: [...(tool ? [{ ...tool, toolCallId: "c", state: "output-available", output: {} }] : []), { type: "text", text }],
    }) as unknown as VaaniUIMessage

  it("keeps who asked what and what Vaani did, oldest first", () => {
    const digest = historyDigest([
      msg("user", "Plan a Thailand trip itinerary and email it to Utkarsh"),
      msg("assistant", "Sent it.", { type: "tool-send_email", input: { to: "utkarsh.k@example.com", subject: "Thailand Trip Itinerary" } }),
      msg("user", "Remember his email"),
      msg("assistant", "Done.", { type: "tool-remember", input: { fact: "Utkarsh's email is utkarsh.k@example.com" } }),
    ])
    expect(digest.split("\n")).toEqual([
      "User: Plan a Thailand trip itinerary and email it to Utkarsh",
      'Vaani: Sent it. [did: emailed utkarsh.k@example.com "Thailand Trip Itinerary"]',
      "User: Remember his email",
      `Vaani: Done. [did: remembered "Utkarsh's email is utkarsh.k@example.com"]`,
    ])
  })

  it("keeps the newest lines when it has to cut", () => {
    const many = Array.from({ length: 40 }, (_, i) => msg("user", `request number ${i} ${"x".repeat(80)}`))
    const digest = historyDigest(many, 500)
    expect(digest.length).toBeLessThanOrEqual(500)
    expect(digest).toContain("request number 39")
    expect(digest).not.toContain("request number 0 ")
  })
})
