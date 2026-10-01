// Twilio, used directly when the account has no number ElevenLabs can import
// (a trial): we ask Twilio to dial the person, and the call script hands the
// answered call to the phone agent over SIP. Server-side only.

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto"

const API = "https://api.twilio.com/2010-04-01"

export interface TwilioConfig {
  sid: string
  token: string
  from: string
}

export function twilioConfig(): TwilioConfig | null {
  const sid = process.env.TWILIO_ACCOUNT_SID
  const token = process.env.TWILIO_AUTH_TOKEN
  const from = process.env.TWILIO_FROM_NUMBER
  return sid && token && from ? { sid, token, from } : null
}

export class TwilioError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: number,
  ) {
    super(message)
  }
}

async function call<T>(c: TwilioConfig, path: string, form?: Record<string, string>): Promise<T> {
  const res = await fetch(`${API}/Accounts/${c.sid}${path}`, {
    method: form ? "POST" : "GET",
    headers: { authorization: `Basic ${Buffer.from(`${c.sid}:${c.token}`).toString("base64")}`, ...(form && { "content-type": "application/x-www-form-urlencoded" }) },
    ...(form && { body: new URLSearchParams(form).toString() }),
    signal: AbortSignal.timeout(20_000),
  })
  const body = (await res.json().catch(() => null)) as (T & { message?: string; code?: number }) | null
  if (!res.ok) throw new TwilioError((body?.message ?? `Twilio returned ${res.status}`).slice(0, 300), res.status, body?.code)
  return body as T
}

export type TwilioCallStatus = "queued" | "ringing" | "in-progress" | "completed" | "busy" | "no-answer" | "failed" | "canceled"

/**
 * Dials `to` from the account's number; Twilio fetches the call script from `url`
 * when they answer. Trial accounts allow few parameters, so the optional ones
 * are retried without.
 */
export async function dial(c: TwilioConfig, p: { to: string; url: string; statusUrl?: string; ringSeconds?: number }): Promise<{ sid: string; status: TwilioCallStatus }> {
  // A trial account accepts nothing beyond these three (Twilio POSTs to the URL by default).
  const base = { From: c.from, To: p.to, Url: p.url }
  const extras = { ...(p.statusUrl && { StatusCallback: p.statusUrl, StatusCallbackMethod: "POST" }), ...(p.ringSeconds && { Timeout: String(p.ringSeconds) }) }
  try {
    return await call(c, "/Calls.json", { ...base, ...extras })
  } catch (err) {
    if (!(err instanceof TwilioError && err.status === 400 && Object.keys(extras).length)) throw err
    return call(c, "/Calls.json", base)
  }
}

// ---- A SIP domain of our own, for the agent to dial into (trial accounts may have one) ----

export interface SipDomain {
  sid: string
  domain: string
  credentialListSid: string
  username: string
}

/** Twilio wants 12+ characters with upper, lower and digits. */
export function sipPassword(): string {
  const bytes = randomBytes(18).toString("base64url").replace(/[-_]/g, "x")
  return `Vn${bytes.slice(0, 10)}9${bytes.slice(10, 20)}`
}

/**
 * Finds or makes the "vaani-….sip.twilio.com" domain, with digest credentials
 * the agent dials in with (the password is rotated every setup). Calls into it
 * fetch their script from `voiceUrl`.
 */
export async function ensureSipDomain(c: TwilioConfig, p: { voiceUrl: string; password: string }): Promise<SipDomain> {
  const domains = (await call<{ domains: { sid: string; domain_name: string }[] }>(c, "/SIP/Domains.json")).domains
  let domain = domains.find((d) => d.domain_name.startsWith("vaani-"))
  // Secure: the agent encrypts its audio (SRTP), which a domain refuses unless told to expect it.
  const settings = { VoiceUrl: p.voiceUrl, VoiceMethod: "POST", Secure: "true" }
  if (domain) await call(c, `/SIP/Domains/${domain.sid}.json`, settings)
  else domain = await call<{ sid: string; domain_name: string }>(c, "/SIP/Domains.json", { DomainName: `vaani-${randomBytes(3).toString("hex")}.sip.twilio.com`, FriendlyName: "Vaani", ...settings })

  const lists = (await call<{ credential_lists: { sid: string; friendly_name: string }[] }>(c, "/SIP/CredentialLists.json")).credential_lists
  const list = lists.find((l) => l.friendly_name === "Vaani") ?? (await call<{ sid: string }>(c, "/SIP/CredentialLists.json", { FriendlyName: "Vaani" }))
  const username = "vaani"
  const creds = (await call<{ credentials: { sid: string; username: string }[] }>(c, `/SIP/CredentialLists/${list.sid}/Credentials.json`)).credentials
  const cred = creds.find((x) => x.username === username)
  if (cred) await call(c, `/SIP/CredentialLists/${list.sid}/Credentials/${cred.sid}.json`, { Password: p.password })
  else await call(c, `/SIP/CredentialLists/${list.sid}/Credentials.json`, { Username: username, Password: p.password })

  const mappings = await call<{ contents?: { sid: string }[]; credential_list_mappings?: { sid: string }[] }>(c, `/SIP/Domains/${domain.sid}/Auth/Calls/CredentialListMappings.json`)
  const mapped = [...(mappings.contents ?? []), ...(mappings.credential_list_mappings ?? [])]
  if (!mapped.some((m) => m.sid === list.sid)) {
    // Attaching twice is refused; that just means it's attached.
    await call(c, `/SIP/Domains/${domain.sid}/Auth/Calls/CredentialListMappings.json`, { CredentialListSid: list.sid }).catch((err) => {
      if (!(err instanceof TwilioError && /already associated/i.test(err.message))) throw err
    })
  }
  return { sid: domain.sid, domain: domain.domain_name, credentialListSid: list.sid, username }
}

/** Both legs meet here: the person we dialled, then the agent dialling in. Silence while the second arrives, over when either leaves. */
export function conferenceTwiml(room: string, p: { greet?: boolean } = {}): string {
  const say = p.greet ? "<Say>One moment, connecting you.</Say>" : ""
  return `<?xml version="1.0" encoding="UTF-8"?><Response>${say}<Dial timeLimit="200"><Conference beep="false" waitUrl="" startConferenceOnEnter="true" endConferenceOnExit="true">${xml(room)}</Conference></Dial></Response>`
}

export const callStatus = (c: TwilioConfig, sid: string) => call<{ sid: string; status: TwilioCallStatus; duration?: string | null }>(c, `/Calls/${sid}.json`)

/** Twilio signs every request to us: base64(HMAC-SHA1(token, url + sorted form fields)). */
export function validTwilioSignature(token: string, url: string, form: Record<string, string>, signature: string | null): boolean {
  if (!signature) return false
  const data = url + Object.keys(form).sort().map((k) => k + form[k]).join("")
  const expected = createHmac("sha1", token).update(data).digest("base64")
  const a = Buffer.from(expected)
  const b = Buffer.from(signature)
  return a.length === b.length && timingSafeEqual(a, b)
}

/** A token for the call-script URL, so a request can prove it came from the URL we gave Twilio (trial accounts don't sign). */
export function scriptToken(callId: string, secret: string): string {
  return createHmac("sha256", secret).update(`twiml:${callId}`).digest("base64url").slice(0, 32)
}

export function validScriptToken(callId: string, secret: string | undefined, given: string | null): boolean {
  if (!secret || !given) return false
  const a = Buffer.from(scriptToken(callId, secret))
  const b = Buffer.from(given)
  return a.length === b.length && timingSafeEqual(a, b)
}

const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")

/** The call script: connect the answered call to the phone agent over SIP, carrying the call id as a header. */
export function sipHandoverTwiml(p: { sipNumber: string; callId: string; host?: string; actionUrl?: string }): string {
  const host = p.host ?? "sip.rtc.elevenlabs.io:5061;transport=tls"
  const uri = `sip:${p.sipNumber}@${host}?X-Vaani-Call=${encodeURIComponent(p.callId)}`
  const action = p.actionUrl ? ` action="${xml(p.actionUrl)}" method="POST"` : ""
  return `<?xml version="1.0" encoding="UTF-8"?><Response><Say>One moment, connecting you.</Say><Dial answerOnBridge="true" timeLimit="200"${action}><Sip>${xml(uri)}</Sip></Dial></Response>`
}

/** After the hand-over ends (or fails): nothing more to say, unless it never connected. */
export function afterDialTwiml(connected: boolean): string {
  return connected ? `<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>` : sorryTwiml()
}

/** When the hand-over can't happen: a short apology, so nobody sits in silence. */
export function sorryTwiml(): string {
  return `<?xml version="1.0" encoding="UTF-8"?><Response><Say>Sorry, this call can't be connected right now. Goodbye.</Say></Response>`
}
