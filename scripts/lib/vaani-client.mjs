// Drives Vaani's HTTP API the way the browser does: session cookie, newest
// message only, approvals. Shared by the live E2E script and the eval runner.

import { readUIMessageStream } from "ai"

export const TZ = process.env.EVAL_TZ ?? "Asia/Kolkata"

export class Client {
  constructor(base) {
    this.base = base
  }

  cookie = ""
  workspace = null
  chatId = null
  messages = []

  async post(path, body) {
    const res = await fetch(this.base + path, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: this.cookie },
      body: JSON.stringify(body),
    })
    const setCookie = res.headers.get("set-cookie")
    if (setCookie) this.cookie = setCookie.split(";")[0]
    return res
  }

  /** Clears the sandbox and chat so each scenario starts fresh without burning a new session. */
  async fresh() {
    this.language = undefined
    return this.start(this.cookie ? "/api/session/reset" : "/api/session")
  }

  async start(path = "/api/session") {
    const res = await this.post(path, { timezone: TZ })
    if (!res.ok) throw new Error(`${path} -> ${res.status} ${await res.text()}`)
    const data = await res.json()
    this.workspace = data.workspace
    this.chatId = data.chat.id
    this.messages = data.chat.messages
    return data
  }

  /** Sends the newest message (user text, or the last assistant message with decisions). */
  async turn(message) {
    const continuing = message.role === "assistant"
    if (!continuing) this.messages.push(message)
    const started = Date.now()
    const res = await this.post("/api/chat", { id: this.chatId, message, timezone: TZ, ...(this.language && { language: this.language }) })
    if (!res.ok) return { status: res.status, error: (await res.json().catch(() => ({}))).error, ms: Date.now() - started }

    const chunks = []
    const text = await res.text()
    for (const line of text.split("\n")) {
      if (!line.startsWith("data: ") || line === "data: [DONE]") continue
      chunks.push(JSON.parse(line.slice(6)))
    }
    for (const c of chunks) if (c.type === "data-workspace") this.workspace = c.data
    const errorChunk = chunks.find((c) => c.type === "error")

    const stream = new ReadableStream({
      start(ctrl) {
        for (const c of chunks) if (c.type !== "error") ctrl.enqueue(c)
        ctrl.close()
      },
    })
    let assistant
    for await (const m of readUIMessageStream({ stream, message: continuing ? message : undefined })) assistant = m
    if (assistant) {
      if (continuing) this.messages[this.messages.length - 1] = assistant
      else this.messages.push(assistant)
    }
    return { status: res.status, error: errorChunk?.errorText, assistant, ms: Date.now() - started }
  }

  say(text) {
    return this.turn({ id: `u_${crypto.randomUUID().slice(0, 12)}`, role: "user", parts: [{ type: "text", text }] })
  }

  /** As if spoken in voice mode: the transcript, flagged so Vaani knows words may be misheard. */
  sayVoice(text) {
    return this.turn({ id: `u_${crypto.randomUUID().slice(0, 12)}`, role: "user", parts: [{ type: "text", text }], metadata: { voice: true } })
  }

  decide(approved) {
    const last = this.messages.at(-1)
    const parts = last.parts.map((p) =>
      p.state === "approval-requested" ? { ...p, state: "approval-responded", approval: { ...p.approval, approved, ...(approved ? {} : { reason: "The user rejected this. Nothing failed; leave everything as it was." }) } } : p,
    )
    return this.turn({ ...last, parts })
  }
}


export const tools = (r) => (r.assistant?.parts ?? []).filter((p) => p.type?.startsWith("tool-"))
export const toolNamed = (r, name) => tools(r).find((p) => p.type === `tool-${name}`)
export const textOf = (r) => (r.assistant?.parts ?? []).filter((p) => p.type === "text").map((p) => p.text).join(" ")
export const localDate = (offsetDays = 0) => new Date(Date.now() + offsetDays * 86400000).toLocaleDateString("en-CA", { timeZone: TZ })
