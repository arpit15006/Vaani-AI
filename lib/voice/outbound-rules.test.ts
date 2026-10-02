import { describe, expect, it } from "vitest"
import { callbackFor, confirmMessage, plainError, endFor, parseProposedTime, purposeLine, scriptFor, settle, spokenClock, spokenWhen, startProblem, tidySummary } from "./outbound-rules"
import { defaultCountryCode, formatPhone, maskPhone, normalizePhone, samePhone } from "./phone"
import { signElevenBody, verifyElevenSignature } from "./webhook"
import { agentDefinition, FIRST_MESSAGE, FIRST_MESSAGE_HI, PROMPT, toolDefinitions, variablesFor } from "./agent-def"

describe("phone numbers", () => {
  it("normalises Indian numbers written every way", () => {
    expect(normalizePhone("+91 98765-43210")).toBe("+919876543210")
    expect(normalizePhone("098765 43210", "+91")).toBe("+919876543210")
    expect(normalizePhone("9876543210", "+91")).toBe("+919876543210")
    expect(normalizePhone("91 98765 43210", "+91")).toBe("+919876543210")
    expect(normalizePhone("0091 98765 43210")).toBe("+919876543210")
    expect(normalizePhone("tel:+14155552671")).toBe("+14155552671")
  })
  it("refuses what can't be dialled", () => {
    expect(normalizePhone("")).toBeNull()
    expect(normalizePhone("98765", "+91")).toBeNull()
    expect(normalizePhone("9876543210")).toBeNull() // no country to assume
    expect(normalizePhone("+0123456789")).toBeNull()
    expect(normalizePhone("+1234567890123456")).toBeNull()
  })
  it("formats and masks", () => {
    expect(formatPhone("+919876543210")).toBe("+91 98765 43210")
    expect(formatPhone("+14155552671")).toBe("+1 415 555 2671")
    expect(maskPhone("+919876543210").endsWith("43210")).toBe(true)
    expect(maskPhone("+919876543210")).not.toContain("98765")
    expect(samePhone("+91 98765 43210", "+919876543210")).toBe(true)
  })
  it("assumes the country from the time zone", () => {
    expect(defaultCountryCode("Asia/Kolkata")).toBe("+91")
    expect(defaultCountryCode("America/New_York")).toBe("+1")
    expect(defaultCountryCode("Europe/Madrid")).toBe("")
  })
})

describe("spoken times", () => {
  it("says the clock like a person", () => {
    expect(spokenClock("16:00")).toBe("4 pm")
    expect(spokenClock("09:30")).toBe("9:30 am")
    expect(spokenClock("00:15")).toBe("12:15 am")
    expect(spokenClock("12:00")).toBe("12 pm")
  })
  it("is relative when near, dated when far", () => {
    expect(spokenWhen("2026-10-01T16:00", "2026-10-01")).toBe("today at 4 pm")
    expect(spokenWhen("2026-10-02T16:00", "2026-10-01")).toBe("tomorrow at 4 pm")
    expect(spokenWhen("2026-10-03T16:00", "2026-10-01")).toBe("Saturday at 4 pm")
    expect(spokenWhen("2026-10-09T16:00", "2026-10-01")).toBe("Friday 9 October at 4 pm")
    expect(spokenWhen("2026-09-30T10:00", "2026-10-01")).toBe("Wednesday 30 September at 10 am")
  })
})

describe("the script", () => {
  const draft = { userName: "Arpit Patel", contactName: "Priya Sharma", purpose: "remind" as const, message: "Arpit is running fifteen minutes late.", meeting: { title: "Design review", start: "2026-10-01T15:00", end: "2026-10-01T15:30" }, mayReschedule: true, options: [{ start: "2026-10-02T10:00", end: "2026-10-02T10:30" }] }
  it("opens as the assistant, says the message, and explains the reschedule rule", () => {
    const s = scriptFor(draft)
    expect(s.opening).toBe("Hi Priya, this is Vaani, Arpit's assistant. Is this a good moment?")
    expect(s.says).toBe("Arpit is running fifteen minutes late.")
    expect(s.ifAsked).toContain("then ask you")
    // It's read later than it's written: the day by name, never "tomorrow".
    expect(s.ifAsked).toContain("Friday 2 October at 10 am")
    expect(s.ifAsked).not.toMatch(/today|tomorrow/)
    expect(s.ifAsked).toContain("never agrees")
  })
  it("says the time the user asked for comes first", () => {
    const s = scriptFor({ ...draft, wanted: { start: "2026-10-03T12:00" } })
    expect(s.ifAsked.startsWith("She asks for Saturday 3 October at 12 pm first. ")).toBe(true)
    expect(scriptFor(draft).ifAsked).not.toContain("first")
  })
  it("never offers to move it when not allowed", () => {
    const s = scriptFor({ ...draft, mayReschedule: false, options: [] })
    expect(s.ifAsked).toContain("check with you and get back")
    expect(s.ifAsked).not.toContain("ring you")
  })
  it("describes the purpose", () => {
    expect(purposeLine("remind", draft.meeting, "2026-10-01")).toBe("remind them about the Design review today at 3 pm")
    expect(purposeLine("reschedule", draft.meeting, "2026-10-01")).toContain("move the Design review")
    expect(purposeLine("reschedule", draft.meeting, "2026-10-02", { start: "2026-10-03T12:00" })).toBe("ask whether they can move the Design review Thursday 1 October at 3 pm to tomorrow at 12 pm")
    expect(purposeLine("reschedule", undefined, "2026-10-02", { start: "2026-10-03T12:00" })).toBe("ask about moving a meeting to tomorrow at 12 pm")
    expect(purposeLine("message")).toBe("pass on a message")
    expect(purposeLine("ask")).toContain("question")
  })
})

describe("when she may call", () => {
  const ok = { localNow: "2026-10-01T10:00", monthSecs: 0, todayCount: 0, contactToday: 0 }
  it("calls in the day only", () => {
    expect(startProblem(ok)).toBeNull()
    expect(startProblem({ ...ok, localNow: "2026-10-01T21:00" })).toContain("too late")
    expect(startProblem({ ...ok, localNow: "2026-10-01T06:30" })).toContain("too late")
    expect(startProblem({ ...ok, localNow: "2026-10-01T08:00" })).toBeNull()
    expect(startProblem({ ...ok, localNow: "2026-10-01T20:59" })).toBeNull()
  })
  it("sends links at any hour", () => {
    expect(startProblem({ ...ok, localNow: "2026-10-01T23:30", anyHour: true })).toBeNull()
    expect(startProblem({ ...ok, localNow: "2026-10-01T03:00", anyHour: true })).toBeNull()
  })
  it("keeps a minute in reserve and never starts a call it can't finish", () => {
    expect(startProblem({ ...ok, monthSecs: 14 * 60 - 180 })).toBeNull()
    expect(startProblem({ ...ok, monthSecs: 14 * 60 - 179 })).toContain("used up")
    // A short confirmation call fits where a full one wouldn't.
    expect(startProblem({ ...ok, monthSecs: 14 * 60 - 100, reserveSecs: 60 })).toBeNull()
  })
  it("caps the day and the contact", () => {
    expect(startProblem({ ...ok, todayCount: 6 })).toContain("6 calls today")
    expect(startProblem({ ...ok, contactToday: 2 })).toContain("already called them")
  })
})

describe("what they proposed", () => {
  it("reads the times the agent writes", () => {
    expect(parseProposedTime("2026-10-03 16:00")).toBe("2026-10-03T16:00")
    expect(parseProposedTime("2026-10-03T9:05")).toBe("2026-10-03T09:05")
    expect(parseProposedTime("2026-10-03 4pm")).toBe("2026-10-03T16:00")
    expect(parseProposedTime("2026-10-03 12:30 PM")).toBe("2026-10-03T12:30")
    expect(parseProposedTime("2026-10-03 12 am")).toBe("2026-10-03T00:00")
  })
  it("ignores what isn't a time", () => {
    expect(parseProposedTime("")).toBeNull()
    expect(parseProposedTime("Thursday afternoon")).toBeNull()
    expect(parseProposedTime("2026-10-03 25:00")).toBeNull()
    expect(parseProposedTime(42)).toBeNull()
  })
  it("keeps the meeting's length", () => {
    expect(endFor("2026-10-03T16:00", { start: "2026-10-01T15:00", end: "2026-10-01T15:45" })).toBe("2026-10-03T16:45")
    expect(endFor("2026-10-03T16:00")).toBe("2026-10-03T16:30")
  })
})

describe("settling a finished call", () => {
  const base = { meeting: { id: "e1", title: "Design review", start: "2026-10-01T15:00", end: "2026-10-01T15:30" } }
  const conv = (over: Record<string, unknown> = {}) => ({
    conversation_id: "c1",
    status: "done" as const,
    transcript: [
      { role: "agent" as const, message: "Hi, this is Vaani.", time_in_call_secs: 0 },
      { role: "user" as const, message: "Hi, yes. Can we do Friday at four?", time_in_call_secs: 4 },
      { role: "agent" as const, message: "Friday at four looks open.", time_in_call_secs: 9 },
    ],
    metadata: { call_duration_secs: 42 },
    analysis: { transcript_summary: "Priya asked to move the review to Friday 4 pm.", data_collection_results: { outcome: { value: "reschedule" }, proposed_time: { value: "2026-10-02 16:00" }, notes: { value: "" } } },
    ...over,
  })
  it("prefers what she reported from the line", () => {
    const s = settle({ ...base, reported: true, outcome: { kind: "agreed", notes: "Says thanks" } }, conv())
    expect(s.outcome).toEqual({ kind: "agreed", notes: "Says thanks" })
    expect(s.status).toBe("done")
    expect(s.durationSecs).toBe(42)
    expect(s.transcript).toHaveLength(3)
    expect(s.summary).toContain("Friday")
  })
  it("falls back to the analysis, with the meeting's length", () => {
    const s = settle(base, conv())
    expect(s.outcome).toEqual({ kind: "reschedule", proposedStart: "2026-10-02T16:00", proposedEnd: "2026-10-02T16:30" })
  })
  it("knows nobody answered", () => {
    const s = settle(base, conv({ transcript: [{ role: "agent", message: "Hi, this is Vaani.", time_in_call_secs: 0 }], metadata: { call_duration_secs: 12 }, analysis: undefined }))
    expect(s.status).toBe("no_answer")
    expect(s.outcome.kind).toBe("no_answer")
  })
  it("knows a voicemail took the message", () => {
    const s = settle(base, conv({ transcript: [{ role: "agent", message: "Hi.", time_in_call_secs: 0, tool_calls: [{ tool_name: "voicemail_detection" }] }], analysis: undefined }))
    expect(s.status).toBe("voicemail")
    expect(s.outcome.kind).toBe("message_left")
  })
  it("marks a failed line", () => {
    expect(settle(base, conv({ status: "failed", transcript: [] })).status).toBe("failed")
  })
  it("drops empty turns and keeps it short", () => {
    const s = settle(base, conv({ transcript: [{ role: "agent", message: "  ", time_in_call_secs: 0 }, { role: "user", message: "x".repeat(2000), time_in_call_secs: 3 }] }))
    expect(s.transcript).toHaveLength(1)
    expect(s.transcript[0].text).toHaveLength(600)
  })
})

describe("what she tells the user afterwards", () => {
  const call = { contact: { name: "Priya Sharma", phone: "+919876543210" }, purpose: "remind" as const, meeting: { id: "e1", title: "Design review", start: "2026-10-01T15:00", end: "2026-10-01T15:30" }, status: "done" as const, summary: undefined }
  it("asks the one question when a reschedule is waiting", () => {
    const r = callbackFor({ ...call, outcome: { kind: "reschedule", proposedStart: "2026-10-02T16:00", free: true } }, "2026-10-01")
    expect(r.say).toBe("I spoke to Priya. They'd like to move the Design review to tomorrow at 4 pm. You're free then.")
    expect(r.question).toBe("Shall I move it to tomorrow at 4 pm and let Priya know?")
  })
  it("mentions a clash", () => {
    expect(callbackFor({ ...call, outcome: { kind: "reschedule", proposedStart: "2026-10-02T16:00", free: false } }, "2026-10-01").say).toContain("clashes")
  })
  it("has nothing to ask without a time or a meeting", () => {
    expect(callbackFor({ ...call, outcome: { kind: "reschedule" } }, "2026-10-01").question).toBeUndefined()
    expect(callbackFor({ ...call, meeting: undefined, outcome: { kind: "reschedule", proposedStart: "2026-10-02T16:00" } }, "2026-10-01").question).toBeUndefined()
  })
  it("covers every other ending", () => {
    expect(callbackFor({ ...call, outcome: { kind: "agreed" } }, "2026-10-01").say).toContain("all set")
    expect(callbackFor({ ...call, outcome: { kind: "declined", notes: "She's travelling" } }, "2026-10-01").say).toContain("She's travelling.")
    expect(callbackFor({ ...call, status: "no_answer", outcome: { kind: "no_answer" } }, "2026-10-01").say).toContain("no answer")
    expect(callbackFor({ ...call, status: "voicemail", outcome: { kind: "message_left" } }, "2026-10-01").say).toContain("voicemail")
    expect(callbackFor({ ...call, status: "failed", outcome: { kind: "unknown" } }, "2026-10-01").say).toContain("didn't connect")
    expect(callbackFor({ ...call, outcome: { kind: "callback_later" } }, "2026-10-01").say).toContain("couldn't talk")
    expect(callbackFor({ ...call, outcome: { kind: "unknown" }, summary: "Short chat." }, "2026-10-01").say).toBe("I spoke to Priya. Short chat.")
  })
  it("writes the confirmation call", () => {
    expect(confirmMessage("Arpit Patel", "Priya Sharma", { title: "Design review" }, "2026-10-02T16:00", "2026-10-01")).toBe("Hi Priya, Vaani again, Arpit's assistant. Arpit is fine with tomorrow at 4 pm, so the Design review is moved; it's in the calendar. Thanks, bye.")
  })
})

describe("the webhook signature", () => {
  it("accepts its own signature and nothing else", () => {
    const body = JSON.stringify({ type: "post_call_transcription" })
    const now = Date.parse("2026-10-01T10:00:00Z")
    const header = signElevenBody(body, "s3cret", now)
    expect(verifyElevenSignature(body, header, "s3cret", now)).toBe(true)
    expect(verifyElevenSignature(body, header, "other", now)).toBe(false)
    expect(verifyElevenSignature(`${body} `, header, "s3cret", now)).toBe(false)
    expect(verifyElevenSignature(body, header, "s3cret", now + 31 * 60_000)).toBe(false)
    expect(verifyElevenSignature(body, null, "s3cret", now)).toBe(false)
    expect(verifyElevenSignature(body, "t=abc,v0=", "s3cret", now)).toBe(false)
  })
})

describe("the agent definition", () => {
  it("fills every variable the prompt reads", () => {
    const vars = variablesFor({ callId: "oc_1", userName: "Arpit", contactName: "Priya", purpose: "remind", message: "m", mayReschedule: false, options: [], today: "Thursday 2026-10-01, 10:00", weekday: "Thursday", timeZone: "Asia/Kolkata" })
    for (const text of [PROMPT, FIRST_MESSAGE]) for (const m of text.matchAll(/\{\{(\w+)\}\}/g)) expect(vars, m[1]).toHaveProperty(m[1])
    expect(vars.meeting).toBe("none")
    expect(vars.options).toContain("none")
    expect(vars.wanted).toBe("none")
    expect(variablesFor({ callId: "oc_1", userName: "Arpit", contactName: "Priya", purpose: "remind", message: "m", mayReschedule: true, options: [], wanted: "Saturday at 12 pm", today: "t", weekday: "Friday", timeZone: "Asia/Kolkata" }).wanted).toBe("Saturday at 12 pm")
  })
  it("opens the way the script says, and never calls the user he or she", () => {
    expect(FIRST_MESSAGE).toBe("Hi {{contact_name}}, this is Vaani, {{user_name}}'s assistant. Is this a good moment?")
    expect(PROMPT).toContain('never "he" or "she"')
    expect(PROMPT).toContain("{{wanted}}")
    expect(PROMPT).toMatch(/Between midnight and 5 am/)
    expect(PROMPT).toContain("ask which time zone they mean")
  })
  it("switches to Hindi when they speak it, with the same opening in Hindi", () => {
    const def = agentDefinition({ toolIds: [], voiceId: "v", llm: { kind: "eleven", model: "m" } })
    expect(def.conversation_config.agent.prompt.built_in_tools).toHaveProperty("language_detection.params.system_tool_type", "language_detection")
    expect(def.conversation_config.language_presets.hi.overrides.agent.first_message).toBe(FIRST_MESSAGE_HI)
    // The Hindi opening reads the same variables as the English one.
    expect([...FIRST_MESSAGE_HI.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1])).toEqual([...FIRST_MESSAGE.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]))
    expect(PROMPT).toContain("language_detection")
    expect(PROMPT).toContain("report_outcome stay in English")
  })
  it("keeps calls short and the voice cheap", () => {
    const def = agentDefinition({ toolIds: ["t1"], voiceId: "v", llm: { kind: "groq", model: "llama", secretId: "s", url: "https://v.example/api/voice/llm" } })
    expect(def.conversation_config.conversation.max_duration_seconds).toBe(180)
    expect(def.conversation_config.tts.model_id).toBe("eleven_flash_v2")
    expect(def.conversation_config.agent.prompt.llm).toBe("custom-llm")
    expect(def.platform_settings.privacy.record_voice).toBe(false)
    // Only signed URLs start a browser conversation, and a browser can't lift the length limit.
    expect(def.platform_settings.auth).toEqual({ enable_auth: true })
    // Only the voice and the opening line can come from a client; the length is explicitly locked
    // (an update at ElevenLabs keeps any field it doesn't mention).
    expect(def.platform_settings.overrides.conversation_config_override).toEqual({ tts: { voice_id: true }, agent: { first_message: true }, conversation: { max_duration_seconds: false, text_only: false } })
    const eleven = agentDefinition({ toolIds: ["t1"], voiceId: "v", llm: { kind: "eleven", model: "gemini-2.0-flash" } })
    expect(eleven.conversation_config.agent.prompt.llm).toBe("gemini-2.0-flash")
    expect(eleven.conversation_config.agent.prompt).not.toHaveProperty("custom_llm")
  })
  it("points the tools at this deployment with the shared key", () => {
    const tools = toolDefinitions("https://vaani.example", "sec_1")
    expect(tools.check_time.api_schema.url).toBe("https://vaani.example/api/voice/tools/check_time")
    expect(tools.report_outcome.api_schema.request_headers["x-vaani-key"]).toEqual({ secret_id: "sec_1" })
    expect(tools.report_outcome.api_schema.request_body_schema.properties.call_id.dynamic_variable).toBe("call_id")
  })
})

describe("errors on screen", () => {
  it("keeps Vaani's sentences and hides provider codes", () => {
    expect(plainError("ContentSid Required")).toBe("It didn't go through.")
    expect(plainError("INVITE failed: sip status: 488")).toBe("It didn't go through.")
    expect(plainError("Invalid or disallowed parameters provided - trial accounts have limited parameter access, upgrade your account to unlock full functionality")).toBe("It didn't go through.")
    expect(plainError("Priya hasn't joined Vaani's WhatsApp yet.")).toBe("Priya hasn't joined Vaani's WhatsApp yet.")
    expect(plainError("The call was lost.")).toBe("The call was lost.")
    expect(plainError("")).toBeNull()
    expect(plainError(undefined)).toBeNull()
  })
})

describe("the summary, in Vaani's words", () => {
  // The provider's summary of a real talk-link conversation.
  const real = 'The agent, Arpit Patel\'s assistant, contacted Utkarsh to reschedule a 10 AM meeting. After offering several options, Utkarsh proposed "tomorrow at 12 p.m." The agent confirmed this time was open using a tool, stated they would check with Arpit, and reported the proposed reschedule before ending the call.'
  it("names Vaani, drops the tool talk, and calls a link a conversation", () => {
    expect(tidySummary(real, true)).toBe('Vaani, Arpit Patel\'s assistant, contacted Utkarsh to reschedule a 10 AM meeting. After offering several options, Utkarsh proposed "tomorrow at 12 p.m." Vaani confirmed this time was open, stated they would check with Arpit, and reported the proposed reschedule before ending the conversation.')
  })
  it("keeps a phone call a call", () => {
    expect(tidySummary("The agent called Priya and the call went well.", false)).toBe("Vaani called Priya and the call went well.")
    expect(tidySummary("The agent called Priya and the call went well.", true)).toBe("Vaani talked to Priya and the conversation went well.")
  })
  it("leaves words that only contain 'call' alone, and never doubles the name", () => {
    expect(tidySummary("The AI assistant, Vaani, recalled the callback number. Calls were fine.", true)).toBe("Vaani recalled the callback number. Calls were fine.")
    expect(tidySummary("The agent's tone was warm via the calendar tool.", true)).toBe("Vaani's tone was warm.")
  })
  it("has nothing to tidy when there's no summary", () => {
    expect(tidySummary(undefined, true)).toBeNull()
    expect(tidySummary("  ", true)).toBeNull()
  })
})
