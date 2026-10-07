// Replies coming back: what Vaani sends is remembered, and the person writing back is told to the
// user once, in their words, without a model. Auto-replies, old mail, expiry and Gmail failing too.

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { MongoMemoryServer } from "mongodb-memory-server"
import { MongoClient, type Db } from "mongodb"
import { CLIENT_OPTIONS, collections, ensureIndexes } from "@/lib/db/mongo"
import type { SessionDoc } from "@/lib/db/schema"
import { buildCallFacts } from "@/lib/calls/facts"
import { checkScript, templateScript } from "@/lib/calls/script"
import type { Email, Workspace } from "@/lib/workspace/types"
import { GoogleAuthExpiredError } from "@/lib/workspace/google"
import { notice, noticesSince } from "./notices"
import { checkReplies, checkSession, expectsReply, followUpEmail, importSent, replyLine, repliesSince, trackReply } from "./replies"

const pushes = vi.hoisted(() => ({ sent: [] as { title: string; body: string }[] }))
vi.mock("./push", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./push")>()),
  pushConfigured: () => true,
  sendToSession: async (_db: unknown, _id: string, p: { title: string; body: string }) => {
    pushes.sent.push(p)
    return 1
  },
}))
// The sweep builds the user's Gmail: here, the planted inbox.
const gmail = vi.hoisted(() => ({ inbox: [] as Email[], sent: [] as Email[], queries: [] as string[], fail: null as Error | null }))
vi.mock("./workspace", () => ({ buildWorkspace: () => fakeGmail() }))
function fakeGmail(): Workspace {
  return {
    kind: "google",
    owner: () => ({ name: "Arpit Patel", email: "arpit@example.com" }),
    listEmails: async (opts: { query?: string; limit: number }) => {
      gmail.queries.push(opts.query ?? "")
      if (gmail.fail) throw gmail.fail
      const m = /^from:\(([^)]+)\) after:(\d+)$/.exec(opts.query ?? "")
      const people = m ? m[1].split(" OR ") : []
      return gmail.inbox.filter((e) => people.some((p) => e.from.toLowerCase().includes(p))).slice(0, opts.limit)
    },
    listSent: async (opts: { afterSeconds: number; limit: number }) => gmail.sent.slice(0, opts.limit),
  } as unknown as Workspace
}

let server: MongoMemoryServer
let client: MongoClient
let db: Db
beforeAll(async () => {
  server = await MongoMemoryServer.create()
  client = await new MongoClient(server.getUri(), CLIENT_OPTIONS).connect()
}, 120_000)
afterAll(async () => {
  await client?.close()
  await server?.stop()
}, 60_000)

const TZ = "Asia/Kolkata"
const ist = (hhmm: string, date = "2026-10-01") => new Date(`${date}T${hhmm}:00+05:30`)
let me: SessionDoc
beforeEach(async () => {
  db = client.db(`t_${crypto.randomUUID().slice(0, 8)}`)
  await ensureIndexes(db)
  pushes.sent.splice(0)
  gmail.inbox.splice(0)
  gmail.sent.splice(0)
  gmail.queries.splice(0)
  gmail.fail = null
  me = {
    _id: "s1",
    timeZone: TZ,
    google: { sub: "sub1", email: "arpit@example.com", name: "Arpit Patel", refreshToken: "r", scopes: [], connectedAt: ist("09:00") },
    expiresAt: ist("09:00", "2026-12-01"),
  } as unknown as SessionDoc
  await collections(db).sessions.insertOne(me)
})

const email = (from: string, subject: string, body: string, receivedAt: string, id = `e${gmail.inbox.length + 1}`): Email => ({ id, from, to: "arpit@example.com", subject, body, receivedAt, unread: true })
const waiting = () => collections(db).awaitingReplies.find({}).sort({ to: 1 }).toArray()

describe("what's said of a reply", () => {
  it("their own words: no greeting, quoted history, or signature; cut at a word", () => {
    expect(replyLine("Hi Arpit,\n\nTests passed, one bug in login.\n\nThanks,\nYagnik\n\nOn Tue, 6 Oct 2026 at 10:00, Arpit wrote:\n> The build is pushed")).toBe("Tests passed, one bug in login.")
    expect(replyLine("Sure, 4 works.\n-----Original Message-----\nFrom: Arpit")).toBe("Sure, 4 works.")
    expect(replyLine("Done!\n> quoted")).toBe("Done!")
    expect(replyLine("Sounds good\n--\nPriya Sharma | Acme")).toBe("Sounds good")
    const long = replyLine("word ".repeat(80), 40)
    expect(long.length).toBeLessThanOrEqual(41)
    expect(long.endsWith("…")).toBe(true)
  })
})

describe("remembering what was sent", () => {
  it("each recipient once; never the user, 'me', no-reply addresses, or the demo sandbox", async () => {
    await trackReply(db, me, { id: "m1", to: "yagnik@example.com, arpit@example.com, me, no-reply@bank.example, Priya@Acme.example", subject: "Build" }, ist("10:00"))
    await trackReply(db, me, { id: "m1", to: "yagnik@example.com", subject: "Build" }, ist("10:05"))
    expect((await waiting()).map((w) => [w.to, w.name, w.status])).toEqual([
      ["priya@acme.example", "priya", "waiting"],
      ["yagnik@example.com", "yagnik", "waiting"],
    ])
    expect(await trackReply(db, { ...me, google: undefined } as SessionDoc, { id: "m2", to: "rahul@example.com", subject: "Hi" })).toBe(0)
  })

  it("a big group mail follows only the first few people", async () => {
    const to = Array.from({ length: 9 }, (_, i) => `p${i}@example.com`).join(", ")
    expect(await trackReply(db, me, { id: "m1", to, subject: "Party" }, ist("10:00"))).toBe(5)
  })
})

describe("when they write back", () => {
  it("is told once, in their words, and the conversation shows it", async () => {
    await collections(db).outboundCalls.insertOne({ _id: "oc_000000000001", sessionId: me._id } as never)
    await trackReply(db, me, { id: "m1", to: "yagnik@example.com", subject: "Arpit wants to talk", callId: "oc_000000000001", names: { "yagnik@example.com": "Yagnik Shah" } }, ist("10:00"))
    gmail.inbox.push(email('"Yagnik Shah" <yagnik@example.com>', "Re: Arpit wants to talk", "Hi Arpit,\nTests passed, one bug in login.\nThanks", "2026-10-01T12:30"))
    expect(await checkSession(db, me, { now: ist("13:00") })).toMatchObject({ replies: 1, auto: 0 })
    expect(gmail.queries[0]).toBe(`from:(yagnik@example.com) after:${Math.floor(ist("10:00").getTime() / 1000)}`)
    expect(pushes.sent).toEqual([expect.objectContaining({ title: "Yagnik replied", body: "Tests passed, one bug in login." })])
    expect((await waiting())[0]).toMatchObject({ status: "replied", reply: { summary: "Tests passed, one bug in login.", receivedAt: "2026-10-01T12:30" } })
    expect((await collections(db).outboundCalls.findOne({ _id: "oc_000000000001" }))!.emailReply).toMatchObject({ summary: "Tests passed, one bug in login." })
    // Again: nothing new to say, and nobody asked.
    expect(await checkSession(db, me, { now: ist("13:30") })).toMatchObject({ replies: 0, auto: 0 })
    expect(pushes.sent).toHaveLength(1)
    // The iPhone's list has it.
    expect((await noticesSince(db, me._id, null, ist("13:30"))).map((n) => n.title)).toEqual(["Yagnik replied"])
  })

  it("triage's one-line summary is used when it has read the email", async () => {
    await trackReply(db, me, { id: "m1", to: "yagnik@example.com", subject: "Build" }, ist("10:00"))
    gmail.inbox.push(email("yagnik@example.com", "Re: Build", "Long rambling text about many things…", "2026-10-01T12:30", "e9"))
    await collections(db).triage.insertOne({ _id: "s1:e9", sessionId: me._id, emailId: "e9", summary: "Yagnik confirms the build works.", category: "fyi" } as never)
    await checkSession(db, me, { now: ist("13:00") })
    expect(pushes.sent[0].body).toBe("Yagnik confirms the build works.")
  })

  it("mail from them before the email went doesn't count", async () => {
    await trackReply(db, me, { id: "m1", to: "yagnik@example.com", subject: "Build" }, ist("10:00"))
    gmail.inbox.push(email("yagnik@example.com", "Old thing", "Earlier note", "2026-10-01T09:30"))
    await checkSession(db, me, { now: ist("13:00") })
    expect((await waiting())[0].status).toBe("waiting")
    expect(pushes.sent).toHaveLength(0)
  })

  it("an out-of-office is passed on once, and the wait goes on for the real answer", async () => {
    await trackReply(db, me, { id: "m1", to: "priya@acme.example", subject: "Friday?" }, ist("10:00"))
    gmail.inbox.push(email("Priya <priya@acme.example>", "Automatic reply: Friday?", "I'm away until Monday with limited access to email.", "2026-10-01T10:01"))
    expect(await checkSession(db, me, { now: ist("10:15") })).toMatchObject({ replies: 0, auto: 1 })
    expect(await checkSession(db, me, { now: ist("10:30") })).toMatchObject({ replies: 0, auto: 0 })
    expect(pushes.sent.map((p) => p.title)).toEqual(["Priya's auto-reply"])
    expect((await waiting())[0].status).toBe("waiting")
    gmail.inbox.push(email("Priya <priya@acme.example>", "Re: Friday?", "Friday works for me.", "2026-10-03T09:00"))
    await checkSession(db, me, { now: ist("09:30", "2026-10-03") })
    expect(pushes.sent.map((p) => `${p.title}: ${p.body}`)).toEqual(["Priya's auto-reply: I'm away until Monday with limited access to email.", "Priya replied: Friday works for me."])
  })

  it("one answer settles every email to them before it, told once; another person's wait goes on", async () => {
    await trackReply(db, me, { id: "m1", to: "yagnik@example.com", subject: "Build" }, ist("10:00"))
    await trackReply(db, me, { id: "m2", to: "yagnik@example.com, rahul@example.com", subject: "Demo" }, ist("11:00"))
    gmail.inbox.push(email("yagnik@example.com", "Re: Demo", "Both done.", "2026-10-01T12:00"))
    await checkSession(db, me, { now: ist("12:30") })
    expect((await waiting()).map((w) => [w.to, w.status])).toEqual([
      ["rahul@example.com", "waiting"],
      ["yagnik@example.com", "replied"],
      ["yagnik@example.com", "replied"],
    ])
    expect(gmail.queries[0]).toContain("from:(yagnik@example.com OR rahul@example.com)")
    expect(pushes.sent).toHaveLength(1)
  })

  it("after a week nobody waits any more", async () => {
    await trackReply(db, me, { id: "m1", to: "yagnik@example.com", subject: "Build" }, ist("10:00"))
    gmail.inbox.push(email("yagnik@example.com", "Re: Build", "Finally done.", "2026-10-09T10:00"))
    await checkSession(db, me, { now: ist("10:01", "2026-10-09") })
    expect((await waiting())[0].status).toBe("expired")
    expect(pushes.sent).toHaveLength(0)
  })

  it("Gmail failing or the connection expired: quiet, and tried again next time", async () => {
    await trackReply(db, me, { id: "m1", to: "yagnik@example.com", subject: "Build" }, ist("10:00"))
    gmail.fail = new GoogleAuthExpiredError("expired")
    expect(await checkSession(db, me, { now: ist("11:00") })).toMatchObject({ replies: 0, auto: 0 })
    gmail.fail = new Error("500")
    expect(await checkSession(db, me, { now: ist("11:15") })).toMatchObject({ replies: 0, auto: 0 })
    expect((await waiting())[0].status).toBe("waiting")
  })
})

describe("the sweep", () => {
  it("looks at a session at most every ten minutes, and gives up on a signed-out one", async () => {
    await trackReply(db, me, { id: "m1", to: "yagnik@example.com", subject: "Build" }, ist("10:00"))
    expect(await checkReplies(db, { now: ist("10:05") })).toEqual({ sessions: 1, replies: 0 })
    expect(await checkReplies(db, { now: ist("10:10") })).toEqual({ sessions: 0, replies: 0 })
    gmail.inbox.push(email("yagnik@example.com", "Re: Build", "All good.", "2026-10-01T10:12"))
    expect(await checkReplies(db, { now: ist("10:16") })).toEqual({ sessions: 1, replies: 1 })
    await trackReply(db, me, { id: "m2", to: "rahul@example.com", subject: "Hi" }, ist("10:20"))
    await collections(db).sessions.updateOne({ _id: me._id }, { $unset: { google: "" } })
    expect(await checkReplies(db, { now: ist("10:40") })).toEqual({ sessions: 0, replies: 0 })
    expect((await collections(db).awaitingReplies.findOne({ to: "rahul@example.com" }))!.status).toBe("expired")
  })
})

describe("on the morning call", () => {
  it("replies since the last call are said first-name first, once each, and pass the script check", async () => {
    await trackReply(db, me, { id: "m1", to: "yagnik@example.com", subject: "Build", names: { "yagnik@example.com": "Yagnik Shah" } }, ist("10:00"))
    gmail.inbox.push(email("yagnik@example.com", "Re: Build", "Tests passed, one bug in login.", "2026-10-01T18:00"))
    await checkSession(db, me, { now: ist("18:30") })
    const replies = await repliesSince(db, me._id, ist("08:00"))
    expect(replies).toEqual([{ name: "Yagnik Shah", subject: "Build", summary: "Tests passed, one bug in login." }])
    expect(await repliesSince(db, me._id, ist("19:00"))).toEqual([])
    const facts = buildCallFacts({ ownerName: "Arpit Patel", callAt: "2026-10-02T08:00", events: [], unread: [], triage: new Map(), waiting: 0, replies })
    expect(facts.attention).toContainEqual({ kind: "reply", title: "Yagnik replied", detail: "Yagnik replied about Build: Tests passed, one bug in login." })
    expect(checkScript(templateScript(facts), facts)).toEqual([])
  })
})

describe("notices", () => {
  it("each is kept and pushed once; the list goes back three days at most", async () => {
    expect(await notice(db, me._id, { kind: "reply", key: "e1", title: "Yagnik replied", body: "Done." }, ist("10:00"))).toBe(true)
    expect(await notice(db, me._id, { kind: "reply", key: "e1", title: "Yagnik replied", body: "Done." }, ist("10:01"))).toBe(false)
    await notice(db, me._id, { kind: "reach_out", key: "x", title: "Talked to Priya", body: "She's fine with it." }, ist("12:00"))
    expect(pushes.sent).toHaveLength(2)
    expect((await noticesSince(db, me._id, ist("11:00"), ist("13:00"))).map((n) => n.title)).toEqual(["Talked to Priya"])
    expect((await noticesSince(db, me._id, null, ist("13:00"))).map((n) => n.title)).toEqual(["Talked to Priya", "Yagnik replied"])
    // A "since" older than three days is the three days.
    expect(await noticesSince(db, me._id, ist("10:00", "2026-09-01"), ist("13:00", "2026-10-05"))).toEqual([])
  })
})

describe("asking something", () => {
  it.each([
    ["Report", "Can you send the test report?", true],
    ["Contract", "Please share the signed copy by Friday.", true],
    ["Dinner", "Let me know if 8 works.", true],
    ["Thanks", "Thanks for today, see you soon.", false],
    ["FYI: notes", "Notes from the call attached.", false],
    ["Update", "No need to reply, just keeping you posted? ", false],
    // A question in the quoted earlier mail doesn't count.
    ["Re: Plan", "Sounds good.\n\nOn Tue, 6 Oct 2026 at 10:00, Rahul wrote:\n> Can we do 4?", false],
  ])("%s / %s", (subject, body, yes) => expect(expectsReply(subject, body)).toBe(yes))
})

describe("no answer: a follow-up", () => {
  const sent = (to: string, subject: string, body: string, at = ist("10:00"), id = "m1") => trackReply(db, me, { id, to, subject, body, names: { [to]: "Yagnik Shah" } }, at)
  const followUps = () => collections(db).proposals.find({ source: "followup" }).toArray()

  it("three days with no answer to a question: one follow-up waits for the user's OK, told once", async () => {
    await sent("yagnik@example.com", "Test report", "Can you send the test report?")
    await checkSession(db, me, { now: ist("11:00", "2026-10-03") })
    expect(await followUps()).toEqual([])
    expect(await checkSession(db, me, { now: ist("11:00", "2026-10-04") })).toMatchObject({ followUps: 1 })
    const [p] = await followUps()
    expect(p).toMatchObject({
      tool: "send_email",
      sourceLabel: "No reply from Yagnik",
      input: { to: "yagnik@example.com", subject: "Re: Test report", body: 'Hi Yagnik,\n\nJust following up on my email from Thursday about "Test report". Could you let me know when you get a chance?\n\nThanks,\nArpit' },
    })
    // The iPhone's Send Follow-Up button approves it by the id in the link.
    expect(pushes.sent.at(-1)).toMatchObject({ title: "No reply from Yagnik", body: 'About "Test report", 3 days ago. A follow-up is ready for your OK.', url: `/chat?review=1&proposal=${p._id}` })
    expect(await checkSession(db, me, { now: ist("12:00", "2026-10-04") })).toMatchObject({ followUps: 0 })
  })

  it("not for an email that asked nothing, not at night, not after writing to them again, and the follow-up itself isn't followed up", async () => {
    await sent("yagnik@example.com", "Thanks", "Thanks for today, see you soon.")
    await checkSession(db, me, { now: ist("11:00", "2026-10-05") })
    expect(await followUps()).toEqual([])

    await sent("rahul@example.com", "Deck", "Could you review the deck?", ist("10:00"), "m2")
    await checkSession(db, me, { now: ist("23:00", "2026-10-04") })
    expect(await followUps()).toEqual([])
    await sent("rahul@example.com", "Deck v2", "Here's the new deck, can you look at this one instead?", ist("10:00", "2026-10-02"), "m3")
    await checkSession(db, me, { now: ist("11:00", "2026-10-05") })
    // Only the newer email gets one.
    expect((await followUps()).map((p) => p.input.subject)).toEqual(["Re: Deck v2"])
    // The follow-up goes out and is tracked like any email; three days on, no second follow-up.
    await sent("rahul@example.com", "Re: Deck v2", "Just following up... Could you let me know when you get a chance?", ist("12:00", "2026-10-05"), "m4")
    await checkSession(db, me, { now: ist("13:00", "2026-10-09") })
    expect(await followUps()).toHaveLength(1)
  })

  it("never for a talk link's email (its check-back does that), and an answer means none", async () => {
    await trackReply(db, me, { id: "m1", to: "kabir@example.com", subject: "Arpit wants to talk", body: "Can you open this link?", callId: "oc_000000000009" }, ist("10:00"))
    await sent("yagnik@example.com", "Report", "Can you send the report?", ist("10:00"), "m2")
    gmail.inbox.push(email("yagnik@example.com", "Re: Report", "Sent it!", "2026-10-02T10:00"))
    await checkSession(db, me, { now: ist("11:00", "2026-10-05") })
    expect(await followUps()).toEqual([])
  })

  it("the wording names the day, or 'last week'", () => {
    const base = { to: "a@b.example", name: "a@b.example", subject: "Re: Plan", userName: "Arpit Patel", timeZone: TZ }
    expect(followUpEmail({ ...base, sentAt: ist("10:00"), now: ist("10:00", "2026-10-09") })).toEqual({ to: "a@b.example", subject: "Re: Plan", body: 'Hi,\n\nJust following up on my email from last week about "Plan". Could you let me know when you get a chance?\n\nThanks,\nArpit' })
  })
})

describe("the user's own Sent folder", () => {
  const out = (to: string, subject: string, body: string, at = "2026-10-01T10:00", id = `s${gmail.sent.length + 1}`): Email => ({ id, from: "Arpit Patel <arpit@example.com>", to, subject, body, receivedAt: at, unread: false })
  it("emails sent from Gmail that ask something, to one or two people, are followed; Vaani's own and group mail aren't", async () => {
    gmail.sent.push(
      out('"Neha Kapoor" <neha@example.com>', "Budget", "Can you share the budget sheet?"),
      out("a@x.example, b@x.example, c@x.example", "Party", "Who's coming?"),
      out("kabir@example.com", "Arpit wants to talk", "Talk to Vaani here: https://...\n\nVaani, Arpit's assistant"),
      out("rahul@example.com", "Notes", "Notes attached."),
    )
    expect(await importSent(db, me, fakeGmail(), ist("12:00"))).toBe(2)
    const docs = await waiting()
    expect(docs.map((d) => [d.to, d.name, Boolean(d.expects), d.own])).toEqual([
      ["neha@example.com", "Neha Kapoor", true, true],
      ["rahul@example.com", "rahul", false, true],
    ])
    expect(docs[0].sentAt.toISOString()).toBe(ist("10:00").toISOString())
    // Seen again on the next scan: nothing doubles.
    expect(await importSent(db, me, fakeGmail(), ist("14:00"))).toBe(2)
    expect(await waiting()).toHaveLength(2)
  })
})
