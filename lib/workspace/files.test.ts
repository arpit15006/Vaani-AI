import { describe, expect, it } from "vitest"
import { selectToolsForText } from "@/lib/agent/router"
import { createTools } from "@/lib/agent/tools"
import { DemoWorkspace, seedDemoState } from "./demo"
import { GoogleWorkspace } from "./google"

/** Gmail and Drive, faked at the HTTP layer; every URL asked for is kept. */
function google(routes: (url: string) => unknown) {
  const asked: string[] = []
  const fetchImpl = (async (url: string) => {
    asked.push(decodeURIComponent(String(url).replace(/\+/g, " ")))
    return new Response(JSON.stringify(routes(String(url))), { status: 200, headers: { "content-type": "application/json" } })
  }) as unknown as typeof fetch
  return { ws: new GoogleWorkspace({ name: "Arpit", email: "arpit@example.com" }, "Asia/Kolkata", async () => "token", fetchImpl), asked }
}

describe("finding files", () => {
  it("email attachments: the files' names (nested parts too), the email, and a link; emails without files left out", async () => {
    const { ws, asked } = google((url) => {
      if (url.includes("messages?")) return { messages: [{ id: "m1" }, { id: "m2" }] }
      if (url.includes("/m1?")) return { id: "m1", internalDate: String(Date.parse("2026-10-01T10:00:00+05:30")), payload: { headers: [{ name: "Subject", value: "Contract draft" }, { name: "From", value: "Rahul <rahul@x.example>" }], parts: [{ filename: "" }, { filename: "", parts: [{ filename: "contract-v2.pdf" }] }] } }
      return { id: "m2", internalDate: "0", payload: { headers: [], parts: [{ filename: "" }] } }
    })
    expect(await ws.findAttachments("contract from:rahul@x.example", 6)).toEqual([
      { where: "email", names: ["contract-v2.pdf"], title: "Contract draft", from: "Rahul <rahul@x.example>", when: "2026-10-01T10:00", url: "https://mail.google.com/mail/u/0/#all/m1", emailId: "m1" },
    ])
    expect(asked[0]).toContain("q=has:attachment contract from:rahul@x.example")
  })

  it("Drive: by name or contents, a quote in the search can't break out of it", async () => {
    const { ws, asked } = google(() => ({ files: [{ id: "f1", name: "Q3 budget", modifiedTime: "2026-09-30T05:00:00Z", webViewLink: "https://docs.google.com/spreadsheets/d/f1", owners: [{ displayName: "Neha" }] }] }))
    expect(await ws.searchDrive("Rahul's budget", 6)).toEqual([{ where: "drive", names: ["Q3 budget"], title: "Q3 budget", from: "Neha", when: "2026-09-30T10:30", url: "https://docs.google.com/spreadsheets/d/f1" }])
    expect(asked[0]).toContain("(name contains 'Rahul\\'s budget' or fullText contains 'Rahul\\'s budget') and trashed = false")
  })

  it("the tool: the kind of file narrows the search; nothing found says Drive wasn't searched when it isn't allowed", async () => {
    const seen: string[] = []
    const tools = createTools(new DemoWorkspace(seedDemoState("Asia/Kolkata"), "Asia/Kolkata"), {
      files: async (q) => {
        seen.push(q)
        return { files: [], drive: false }
      },
    })
    const out = (await tools.find_files.execute!({ query: "invoice", type: "pdf" }, { toolCallId: "t", messages: [], context: {} } as never)) as { note?: string }
    expect(seen).toEqual(["invoice filename:pdf"])
    expect(out.note).toMatch(/Google Drive isn't connected/)
    const none = createTools(new DemoWorkspace(seedDemoState("Asia/Kolkata"), "Asia/Kolkata"), {})
    expect(await none.find_files.execute!({ query: "invoice", type: "any" }, { toolCallId: "t", messages: [], context: {} } as never)).toEqual({ unavailable: "Finding files needs a connected Google account." })
  })

  it("is routed", () => {
    for (const text of ["Find the PDF Rahul sent about the contract", "Where's my boarding pass?", "Search for the invoice from last month", "राहुल वाली फाइल ढूंढो"]) expect(selectToolsForText(text, ["list_emails", "find_files"]), text).toContain("find_files")
    expect(selectToolsForText("What's on my calendar?", ["list_emails", "find_files"])).not.toContain("find_files")
  })
})
