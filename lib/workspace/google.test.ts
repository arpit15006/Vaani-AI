import { describe, expect, it, vi } from "vitest"
import { buildRawEmail, extractText, GoogleAuthExpiredError, GoogleWorkspace } from "./google"

const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64url")

function fakeGoogle(routes: Record<string, (init: RequestInit, url: URL) => unknown>) {
  const calls: { method: string; url: URL; body: unknown }[] = []
  const f = vi.fn(async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(input))
    const method = init.method ?? "GET"
    calls.push({ method, url, body: init.body ? JSON.parse(String(init.body)) : undefined })
    const key = Object.keys(routes).find((k) => `${method} ${url.pathname}`.startsWith(k))
    if (!key) return new Response("not found", { status: 404 })
    const result = routes[key](init, url)
    if (result instanceof Response) return result
    return result === undefined ? new Response(null, { status: 204 }) : Response.json(result)
  }) as unknown as typeof fetch
  return { f, calls }
}

const ws = (f: typeof fetch) => new GoogleWorkspace({ name: "Arpit", email: "arpit@gmail.example" }, "Asia/Kolkata", async () => "token", f)

describe("GoogleWorkspace calendar", () => {
  it("lists events with the right time window and converts times to local", async () => {
    const { f, calls } = fakeGoogle({
      "GET /calendar/v3/calendars/primary/events": () => ({
        items: [
          { id: "e1", summary: "Standup", start: { dateTime: "2026-09-27T04:30:00Z" }, end: { dateTime: "2026-09-27T04:45:00Z" } },
          { id: "e2", summary: "Diwali", start: { date: "2026-09-28" }, end: { date: "2026-09-29" } },
        ],
      }),
    })
    const events = await ws(f).listEvents({ from: "2026-09-27T00:00", to: "2026-09-28T23:59" }, "standup")
    expect(events).toEqual([
      { id: "e1", title: "Standup", start: "2026-09-27T10:00", end: "2026-09-27T10:15" },
      { id: "e2", title: "Diwali", start: "2026-09-28T00:00", end: "2026-09-29T00:00" },
    ])
    const q = calls[0].url.searchParams
    expect(q.get("timeMin")).toBe("2026-09-26T18:30:00.000Z")
    expect(q.get("singleEvents")).toBe("true")
    expect(q.get("q")).toBe("standup")
  })

  it("follows pages past the first 50 events, and leaves out invitations the user declined", async () => {
    const event = (id: string, attendees?: object[]) => ({ id, summary: id, start: { dateTime: "2026-09-27T04:30:00Z" }, end: { dateTime: "2026-09-27T04:45:00Z" }, ...(attendees && { attendees }) })
    const { f, calls } = fakeGoogle({
      "GET /calendar/v3/calendars/primary/events": (_init, url) =>
        url.searchParams.get("pageToken") === "p2"
          ? { items: [event("last"), event("declined", [{ email: "arpit@gmail.example", self: true, responseStatus: "declined" }])] }
          : { items: Array.from({ length: 50 }, (_, i) => event(`e${i}`, [{ email: "arpit@gmail.example", self: true, responseStatus: "accepted" }, { email: "x@y.example", responseStatus: "declined" }])), nextPageToken: "p2" },
    })
    const events = await ws(f).listEvents({ from: "2026-09-27T00:00", to: "2026-09-27T23:59" })
    expect(calls).toHaveLength(2)
    expect(events).toHaveLength(51)
    expect(events.at(-1)?.id).toBe("last")
    expect(events.some((e) => e.id === "declined")).toBe(false) // someone else declining doesn't hide it
  })

  it("stops paging after a few pages", async () => {
    let page = 0
    const { f, calls } = fakeGoogle({ "GET /calendar/v3/calendars/primary/events": () => ({ items: [], nextPageToken: `page${++page}` }) })
    await ws(f).listEvents({ from: "2026-09-27T00:00", to: "2026-09-27T23:59" })
    expect(calls.length).toBe(5)
  })

  it("asks Google once for the same thing within a request, and again after a change", async () => {
    const event = { id: "e1", summary: "Standup", start: { dateTime: "2026-09-27T04:30:00Z" }, end: { dateTime: "2026-09-27T05:00:00Z" } }
    const { f, calls } = fakeGoogle({
      "GET /calendar/v3/calendars/primary/events": () => ({ items: [event] }),
      "POST /calendar/v3/calendars/primary/events": () => ({ ...event, id: "e2" }),
    })
    const w = ws(f)
    const day = { from: "2026-09-27T00:00", to: "2026-09-27T23:59" }
    await Promise.all([w.listEvents(day), w.listEvents(day)])
    await w.listEvents(day)
    expect(calls.filter((c) => c.method === "GET")).toHaveLength(1)
    await w.createEvent({ title: "New", start: "2026-09-27T18:00", end: "2026-09-27T18:30" })
    await w.listEvents(day)
    expect(calls.filter((c) => c.method === "GET")).toHaveLength(2)
    // Only the fields Vaani uses.
    expect(calls[0].url.searchParams.get("fields")).toContain("attendees(email,self,responseStatus)")
  })

  it("shares a calendar list across requests, and never serves it after a change", async () => {
    const event = { id: "e1", summary: "Standup", start: { dateTime: "2026-09-27T04:30:00Z" }, end: { dateTime: "2026-09-27T05:00:00Z" } }
    const { f, calls } = fakeGoogle({
      "GET /calendar/v3/calendars/primary/events": () => ({ items: [event] }),
      "POST /calendar/v3/calendars/primary/events": () => ({ ...event, id: "e2" }),
    })
    // The shared cache as the server keeps it: entries under a version that a change bumps.
    let version = 0
    const store = new Map<string, unknown>()
    const shared = {
      get: async (k: string) => store.get(`${version}:${k}`) ?? null,
      set: async (k: string, v: unknown) => void store.set(`${version}:${k}`, v),
      invalidate: async () => void version++,
    }
    const request = () => new GoogleWorkspace({ name: "Arpit", email: "arpit@gmail.example" }, "Asia/Kolkata", async () => "token", f, shared)
    const day = { from: "2026-09-27T00:00", to: "2026-09-27T23:59" }
    await request().listEvents(day)
    const again = await request().listEvents(day)
    expect(again.map((e) => e.id)).toEqual(["e1"])
    expect(calls.filter((c) => c.method === "GET")).toHaveLength(1)
    await request().createEvent({ title: "New", start: "2026-09-27T18:00", end: "2026-09-27T18:30" })
    await request().listEvents(day)
    expect(calls.filter((c) => c.method === "GET")).toHaveLength(2)
  })

  it("creates events in the user's timezone without emailing attendees", async () => {
    const { f, calls } = fakeGoogle({
      "POST /calendar/v3/calendars/primary/events": () => ({
        id: "new",
        summary: "Call with Priya",
        start: { dateTime: "2026-09-27T12:30:00Z" },
        end: { dateTime: "2026-09-27T13:00:00Z" },
      }),
    })
    const e = await ws(f).createEvent({ title: "Call with Priya", start: "2026-09-27T18:00", end: "2026-09-27T18:30", attendees: ["priya@x.example", "not an email"] })
    expect(e).toMatchObject({ id: "new", start: "2026-09-27T18:00", end: "2026-09-27T18:30" })
    expect(calls[0].url.searchParams.get("sendUpdates")).toBe("none")
    expect(calls[0].body).toEqual({
      summary: "Call with Priya",
      start: { dateTime: "2026-09-27T18:00:00", timeZone: "Asia/Kolkata" },
      end: { dateTime: "2026-09-27T18:30:00", timeZone: "Asia/Kolkata" },
      attendees: [{ email: "priya@x.example" }],
    })
  })

  it("treats a deleted event (Google still returns it, cancelled) as gone", async () => {
    const { f } = fakeGoogle({
      "GET /calendar/v3/calendars/primary/events/gone": () => ({ id: "gone", status: "cancelled", summary: "Meeting with Utkarsh", start: { dateTime: "2026-10-02T04:30:00Z" }, end: { dateTime: "2026-10-02T05:30:00Z" } }),
      "GET /calendar/v3/calendars/primary/events/here": () => ({ id: "here", status: "confirmed", summary: "Standup", start: { dateTime: "2026-10-02T04:30:00Z" }, end: { dateTime: "2026-10-02T05:00:00Z" } }),
    })
    await expect(ws(f).getEvent("gone")).rejects.toThrow("Not found")
    expect(await ws(f).getEvent("here")).toMatchObject({ id: "here", title: "Standup" })
  })

  it("turns an expired token into a clear reconnect error", async () => {
    const { f } = fakeGoogle({ "GET /calendar": () => new Response("unauthorized", { status: 401 }) })
    await expect(ws(f).getEvent("x")).rejects.toBeInstanceOf(GoogleAuthExpiredError)
  })
})

describe("GoogleWorkspace gmail", () => {
  it("lists inbox messages with headers and unread state", async () => {
    const { f, calls } = fakeGoogle({
      "GET /gmail/v1/users/me/messages/m1": () => ({
        id: "m1",
        snippet: "See you at 4",
        internalDate: String(Date.parse("2026-09-26T03:00:00Z")),
        labelIds: ["INBOX", "UNREAD"],
        payload: { headers: [{ name: "From", value: "Priya <priya@x.example>" }, { name: "Subject", value: "Review" }] },
      }),
      "GET /gmail/v1/users/me/messages": () => ({ messages: [{ id: "m1" }] }),
    })
    const [m] = await ws(f).listEmails({ unreadOnly: true, limit: 5 })
    expect(m).toMatchObject({ id: "m1", from: "Priya <priya@x.example>", subject: "Review", unread: true, receivedAt: "2026-09-26T08:30" })
    expect(calls[0].url.searchParams.get("q")).toBe("is:unread in:inbox")
  })

  it("reads only the Primary tab when asked (the briefing never hears promotions or newsletters)", async () => {
    const { f, calls } = fakeGoogle({ "GET /gmail/v1/users/me/messages": () => ({ messages: [] }) })
    await ws(f).listEmails({ unreadOnly: true, primaryOnly: true, limit: 10 })
    expect(calls[0].url.searchParams.get("q")).toBe("is:unread in:inbox category:primary")
  })

  it("reads the plain-text body, falling back to stripped HTML", () => {
    const multipart = { mimeType: "multipart/alternative", parts: [{ mimeType: "text/html", body: { data: b64("<p>HTML</p>") } }, { mimeType: "text/plain", body: { data: b64("Plain body") } }] }
    expect(extractText(multipart)).toBe("Plain body")
    expect(extractText({ mimeType: "text/html", body: { data: b64("<style>x{}</style><p>Hi&nbsp;there<br>Line 2</p>") } })).toBe("Hi there\nLine 2")
  })

  it("builds a safe RFC 2822 message", () => {
    const raw = Buffer.from(buildRawEmail({ to: "rahul@x.example", subject: "Résumé\r\nBcc: evil@x.example", body: "Namaste 🙏" }), "base64url").toString()
    const [headers, body] = raw.split("\r\n\r\n")
    expect(headers).not.toMatch(/^Bcc:/m)
    expect(headers).toContain("To: rahul@x.example")
    expect(headers).toMatch(/^Subject: =\?UTF-8\?B\?/m)
    expect(Buffer.from(body, "base64").toString()).toBe("Namaste 🙏")
  })

  it("sends the designed HTML email with the logo embedded and a plain-text alternative", () => {
    const raw = Buffer.from(
      buildRawEmail({ to: "rahul@x.example", subject: "Trip plan", body: "Hi Rahul,\n\nDay 1\n- Morning: Grand Palace" }, { name: "Arpit Patel", email: "arpit@x.example" }, "https://vaani.example"),
      "base64url",
    ).toString()
    const headers = raw.slice(0, raw.indexOf("\r\n\r\n"))
    expect(headers).toMatch(/^From: "Arpit Patel via Vaani" <arpit@x\.example>$/m)
    expect(headers).toMatch(/^Content-Type: multipart\/alternative; boundary="vaani-alt-/m)
    const part = (type: string) => {
      const at = raw.indexOf(`Content-Type: ${type}`)
      const body = raw.slice(raw.indexOf("\r\n\r\n", at) + 4, raw.indexOf("\r\n--", at))
      return Buffer.from(body.replace(/\r\n/g, ""), "base64")
    }
    expect(part("text/plain").toString()).toMatch(/^Hi Rahul,[\s\S]*Written by Vaani, Arpit's AI assistant, and sent with Arpit's approval/)
    const html = part("text/html").toString()
    expect(html).toContain('src="cid:vaani-logo"')
    expect(html).toContain("On behalf of")
    expect(html).toContain("Arpit Patel")
    expect(html).toContain('href="https://vaani.example"')
    expect(raw).toContain("Content-ID: <vaani-logo>")
    expect(part("image/png").subarray(1, 4).toString()).toBe("PNG")
    // MIME lines stay short.
    expect(raw.split("\r\n").every((l) => l.length <= 998)).toBe(true)
  })

  it("keeps a hostile sender name from adding headers", () => {
    const raw = Buffer.from(buildRawEmail({ to: "a@x.example", subject: "s", body: "b" }, { name: 'Eve"\r\nBcc: evil@y.example', email: "eve@x.example" }), "base64url").toString()
    const headers = raw.slice(0, raw.indexOf("\r\n\r\n"))
    expect(headers).not.toMatch(/^Bcc:/m)
    expect(headers).toMatch(/^From: "Eve Bcc: evil@y\.example via Vaani" <eve@x\.example>$/m)
  })

  it("sends to several recipients in one To header", () => {
    const raw = Buffer.from(buildRawEmail({ to: "a@x.example, Priya <p@y.example>; a@x.example", subject: "s", body: "b" }), "base64url").toString()
    expect(raw).toMatch(/^To: a@x\.example, p@y\.example\r$/m)
  })

  it("refuses recipients that could inject headers", () => {
    expect(() => buildRawEmail({ to: "a@x.example\r\nBcc: b@y.example", subject: "s", body: "b" })).toThrow(/Not an email address/)
    expect(() => buildRawEmail({ to: "a@x.example, Bcc: b@y.example", subject: "s", body: "b" })).toThrow(/Not an email address/)
    expect(() => buildRawEmail({ to: "me", subject: "s", body: "b" })).toThrow(/Resolve "me"/)
  })
})

describe("GoogleWorkspace contacts", () => {
  it("reads contacts and Other contacts (paged) via the People API", async () => {
    const { f, calls } = fakeGoogle({
      "GET /v1/people/me/connections": (_i, url) =>
        url.searchParams.get("pageToken")
          ? { connections: [{ names: [{ displayName: "Rahul Verma" }], emailAddresses: [{ value: "Rahul@Mentors.example" }] }] }
          : { connections: [{ names: [{ displayName: "Priya Sharma" }], emailAddresses: [{ value: "priya@acme.example" }, { value: "not an email" }] }], nextPageToken: "p2" },
      "GET /v1/otherContacts": () => ({ otherContacts: [{ emailAddresses: [{ value: "utkarsh.k@example.com" }] }] }),
    })
    const contacts = await ws(f).listContacts()
    expect(contacts).toEqual([
      { name: "Priya Sharma", email: "priya@acme.example", source: "contacts" },
      { name: "Rahul Verma", email: "rahul@mentors.example", source: "contacts" },
      { name: "utkarsh.k", email: "utkarsh.k@example.com", source: "other" },
    ])
    expect(calls.find((c) => c.url.pathname.endsWith("/otherContacts"))?.url.searchParams.get("readMask")).toBe("names,emailAddresses")
  })

  it("returns what it can when a list isn't allowed (contacts scope not granted yet)", async () => {
    const { f } = fakeGoogle({
      "GET /v1/people/me/connections": () => new Response("insufficient scope", { status: 403 }),
      "GET /v1/otherContacts": () => ({ otherContacts: [{ names: [{ displayName: "Utkarsh" }], emailAddresses: [{ value: "u@x.example" }] }] }),
    })
    vi.spyOn(console, "warn").mockImplementation(() => {})
    expect(await ws(f).listContacts()).toEqual([{ name: "Utkarsh", email: "u@x.example", source: "other" }])
  })
})

describe("GoogleWorkspace when Google misbehaves", () => {
  it("a message deleted between the list and the fetch is skipped, not the whole inbox", async () => {
    const { f } = fakeGoogle({
      "GET /gmail/v1/users/me/messages/gone": () => new Response("not found", { status: 404 }),
      "GET /gmail/v1/users/me/messages/m1": () => ({ id: "m1", internalDate: "1790000000000", labelIds: ["UNREAD"], payload: { headers: [{ name: "Subject", value: "Hi" }] } }),
      "GET /gmail/v1/users/me/messages": () => ({ messages: [{ id: "gone" }, { id: "m1" }] }),
    })
    const emails = await ws(f).listEmails({ limit: 5 })
    expect(emails.map((e) => e.id)).toEqual(["m1"])
  })

  it("an expired connection still says so, even inside the inbox fetch", async () => {
    const { f } = fakeGoogle({
      "GET /gmail/v1/users/me/messages/m1": () => new Response("expired", { status: 401 }),
      "GET /gmail/v1/users/me/messages": () => ({ messages: [{ id: "m1" }] }),
    })
    await expect(ws(f).listEmails({ limit: 5 })).rejects.toBeInstanceOf(GoogleAuthExpiredError)
  })

  it("retries a read once after a hiccup (429 or 5xx), and never retries a write", async () => {
    let reads = 0
    let writes = 0
    const { f } = fakeGoogle({
      "GET /calendar/v3/calendars/primary/events": () => (++reads === 1 ? new Response("busy", { status: 503 }) : { items: [] }),
      "POST /calendar/v3/calendars/primary/events": () => {
        writes++
        return new Response("busy", { status: 503 })
      },
    })
    expect(await ws(f).listEvents({ from: "2026-09-27T00:00", to: "2026-09-27T23:59" })).toEqual([])
    expect(reads).toBe(2)
    await expect(ws(f).createEvent({ title: "X", start: "2026-09-27T10:00", end: "2026-09-27T11:00" })).rejects.toThrow(/Google returned an error \(503\)/)
    expect(writes).toBe(1)
  })

  it("a timeout or a network failure becomes a plain sentence the model can relay", async () => {
    const f = (async () => {
      throw Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" })
    }) as unknown as typeof fetch
    const err = await ws(f).listEvents({ from: "2026-09-27T00:00", to: "2026-09-27T23:59" }).catch((e) => e)
    expect(err).toBeInstanceOf((await import("./types")).WorkspaceError)
    expect(err.message).toMatch(/couldn't reach Google/i)
  })
})
