import { describe, expect, it } from "vitest"
import { describeProposal } from "@/lib/agent/describe"
import { selectToolsForText } from "@/lib/agent/router"
import { GoogleWorkspace } from "@/lib/workspace/google"
import type { BulkSender, OutgoingEmail, Workspace } from "@/lib/workspace/types"
import { safeUrl, unsubscribeFrom } from "./unsubscribe"

const sender = (u: Partial<BulkSender["unsubscribe"]>): BulkSender => ({ name: "Deals Daily", address: "news@deals.example", count: 12, unread: 11, lastSubject: "Big sale", unsubscribe: { oneClick: false, ...u } })

describe("unsubscribing", () => {
  it("only public https addresses are ever called", () => {
    expect(safeUrl("https://deals.example/u?id=1")?.hostname).toBe("deals.example")
    for (const bad of ["http://deals.example/u", "https://localhost/u", "https://127.0.0.1/u", "https://[::1]/u", "https://intranet/u", "https://x.internal/u", "https://user:pw@deals.example/u", "javascript:alert(1)"]) expect(safeUrl(bad), bad).toBeNull()
  })

  it("one click when offered, else an email, else the link for the user", async () => {
    const posts: { url: string; init: RequestInit }[] = []
    const fetchImpl = (async (url: URL, init: RequestInit) => (posts.push({ url: String(url), init }), new Response("", { status: 200 }))) as unknown as typeof fetch
    const sent: OutgoingEmail[] = []
    const ws = { sendEmail: async (e: OutgoingEmail) => (sent.push(e), { id: "s", ...e, sentAt: "" }) } as unknown as Workspace
    expect(await unsubscribeFrom(ws, sender({ url: "https://deals.example/u?id=1", oneClick: true }), fetchImpl)).toEqual({ sender: "Deals Daily", how: "one-click", ok: true })
    expect(posts[0].init).toMatchObject({ method: "POST", body: "List-Unsubscribe=One-Click", redirect: "manual" })
    expect(await unsubscribeFrom(ws, sender({ mailto: "mailto:leave@deals.example?subject=remove%20me" }), fetchImpl)).toEqual({ sender: "Deals Daily", how: "email", ok: true })
    expect(sent[0]).toMatchObject({ to: "leave@deals.example", subject: "remove me" })
    expect(await unsubscribeFrom(ws, sender({ url: "https://deals.example/prefs" }), fetchImpl)).toEqual({ sender: "Deals Daily", how: "link", ok: false, link: "https://deals.example/prefs" })
    expect(await unsubscribeFrom(ws, sender({ url: "https://10.0.0.1/u", oneClick: true }), fetchImpl)).toEqual({ sender: "Deals Daily", how: "none", ok: false })
    expect(posts).toHaveLength(1)
  })

  it("senders grouped by address from their headers, most mail first", async () => {
    const msgs: Record<string, object> = {
      a: { id: "a", labelIds: ["UNREAD"], payload: { headers: [{ name: "From", value: "Deals <news@deals.example>" }, { name: "Subject", value: "Sale" }, { name: "List-Unsubscribe", value: "<mailto:leave@deals.example>, <https://deals.example/u>" }, { name: "List-Unsubscribe-Post", value: "List-Unsubscribe=One-Click" }] } },
      b: { id: "b", labelIds: [], payload: { headers: [{ name: "From", value: "Deals <news@deals.example>" }, { name: "Subject", value: "Sale 2" }] } },
      c: { id: "c", labelIds: ["UNREAD"], payload: { headers: [{ name: "From", value: "Medium <noreply@medium.example>" }, { name: "Subject", value: "Daily digest" }] } },
    }
    const fetchImpl = (async (url: string) => {
      const u = String(url)
      const body = u.includes("messages?") ? { messages: [{ id: "a" }, { id: "b" }, { id: "c" }] } : msgs[/messages\/(\w)\?/.exec(u)![1]]
      return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } })
    }) as unknown as typeof fetch
    const g = new GoogleWorkspace({ name: "A", email: "a@x.example" }, "Asia/Kolkata", async () => "t", fetchImpl)
    const list = await g.listSenders(30, 50)
    expect(list.map((s) => [s.address, s.count, s.unread, s.unsubscribe])).toEqual([
      ["news@deals.example", 2, 1, { oneClick: true, mailto: "mailto:leave@deals.example", url: "https://deals.example/u" }],
      ["noreply@medium.example", 1, 1, { oneClick: false }],
    ])
  })

  it("the card names who, and it's routed", () => {
    expect(describeProposal("unsubscribe", { senders: ["news@deals.example", "digest@medium.example"] })).toBe("Unsubscribe from 2 senders: news@deals.example, digest@medium.example (by their own unsubscribe link or email)")
    for (const text of ["Unsubscribe me from newsletters I never open", "Clean up my inbox"]) expect(selectToolsForText(text, ["list_emails", "newsletters", "unsubscribe"]), text).toContain("newsletters")
  })
})
