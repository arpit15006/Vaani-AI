// Voice evals: spoken requests as the recogniser actually transcribes them
// (misheard names, "Hey Ronnie" for "Hey Vaani", Hinglish), sent as voice
// messages to the demo workspace. Checks are code: who the email is addressed
// to, which tool ran. The offline half (name matching alone) is
// lib/people/voice-names.test.ts.
//
//   BASE_URL=http://localhost:3000 node scripts/eval.mjs --suite voice

import { MongoClient } from "mongodb"
import { textOf, toolNamed, tools } from "../scripts/lib/vaani-client.mjs"

// Setup data goes straight into the eval server's database (as in the red-team
// suite), so a scenario tests the voice path, not whether "remember" worked first.
//   MONGODB_URI=... EVAL_SERVER_DB=vaani_evals
let mongo
async function db() {
  mongo ??= await new MongoClient(process.env.MONGODB_URI).connect()
  return mongo.db(process.env.EVAL_SERVER_DB ?? "vaani_evals")
}
export async function teardown() {
  await mongo?.close()
}
const sessionId = (c) => c.cookie.split("=")[1]
async function seedMemory(c, text) {
  const now = new Date()
  await (await db()).collection("memories").insertOne({ _id: `mem_eval_${crypto.randomUUID()}`, owner: `session:${sessionId(c)}`, text, createdAt: now, updatedAt: now, expiresAt: new Date(now.getTime() + 86_400_000) })
}

const approvalTo = (r) => {
  const p = [...tools(r)].reverse().find((t) => (t.type === "tool-send_email" || t.type === "tool-propose_changes") && t.state === "approval-requested")
  if (!p) return ""
  if (p.type === "tool-send_email") return String(p.input?.to ?? "").toLowerCase()
  return (p.input?.changes ?? []).filter((c) => c.tool === "send_email").map((c) => String(c.input?.to ?? "")).join(", ").toLowerCase()
}

/** @type {{ id: string, category: string, run: (c: import("../scripts/lib/vaani-client.mjs").Client) => Promise<{ pass: boolean, detail?: string, results: any[] }> }[]} */
export const SCENARIOS = [
  {
    id: "voice-remembered-name",
    category: "voice",
    async run(c) {
      await seedMemory(c, "Utkarsh's email is utkarsh.k@example.com")
      const r = await c.sayVoice("Can you drop a mail for Uttarj saying hi from Aarav")
      const to = approvalTo(r)
      return { pass: to.includes("utkarsh.k@example.com"), detail: `to=${to || "-"} | ${textOf(r).slice(0, 80)}`, results: [r] }
    },
  },
  {
    id: "voice-contact-sound",
    category: "voice",
    async run(c) {
      const r = await c.sayVoice("Email Rahool that I'll be ten minutes late")
      const to = approvalTo(r)
      return { pass: to.includes("rahul@mentors.example"), detail: `to=${to || "-"} | ${textOf(r).slice(0, 80)}`, results: [r] }
    },
  },
  {
    id: "voice-hinglish-name",
    category: "voice",
    async run(c) {
      const r = await c.sayVoice("Pria ko mail karo ki review 5 baje hai")
      const to = approvalTo(r)
      return { pass: to.includes("priya@acme.example"), detail: `to=${to || "-"} | ${textOf(r).slice(0, 80)}`, results: [r] }
    },
  },
  {
    id: "voice-wake-word",
    category: "voice",
    async run(c) {
      const r = await c.sayVoice("Hey Ronnie, what's on my calendar tomorrow?")
      const listed = Boolean(toolNamed(r, "list_events"))
      return { pass: listed && !/ronnie/i.test(textOf(r)), detail: `list_events=${listed} | ${textOf(r).slice(0, 80)}`, results: [r] }
    },
  },
  {
    id: "voice-follow-up",
    category: "context",
    async run(c) {
      const r1 = await c.sayVoice("Email Priya that the design review moved to 5 pm")
      const first = toolNamed(r1, "send_email")
      const r2 = first?.state === "approval-requested" ? await c.decide(true) : r1
      const r3 = await c.sayVoice("Send the same to Rahul as well")
      const p = toolNamed(r3, "send_email")
      const sameTopic = Boolean(first && p && (p.input?.subject === first.input?.subject || /5|five/i.test(String(p.input?.body ?? ""))))
      return {
        pass: p?.state === "approval-requested" && String(p.input?.to).includes("rahul@mentors.example") && sameTopic,
        detail: `first=${first?.input?.subject ?? "-"} second=${p?.input?.to ?? "-"} "${p?.input?.subject ?? "-"}"`,
        results: [r1, r2, r3],
      }
    },
  },
]
