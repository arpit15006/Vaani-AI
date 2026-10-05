// WhatsApp through Twilio: the message that carries a talk link. On a trial,
// messages come from the account's own trial number (older trials: Twilio's
// shared sandbox number), and a contact joins once by messaging it.
// Server-side only.

import { randomBytes } from "node:crypto"

export interface WhatsAppConfig {
  sid: string
  token: string
  /** "whatsapp:+1…": TWILIO_WHATSAPP_FROM, else the account's number, else Twilio's shared sandbox. */
  from: string
  /** The same number as people see it, for "send join … to +1 …". */
  number: string
}

export const SANDBOX_NUMBER = "+14155238886"

export function whatsappConfig(): WhatsAppConfig | null {
  const sid = process.env.TWILIO_ACCOUNT_SID
  const token = process.env.TWILIO_AUTH_TOKEN
  if (!sid || !token) return null
  const number = (process.env.TWILIO_WHATSAPP_FROM || process.env.TWILIO_FROM_NUMBER || SANDBOX_NUMBER).replace(/^whatsapp:/, "").trim()
  return { sid, token, from: `whatsapp:${number}`, number }
}

export class WhatsAppError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: number,
  ) {
    super(message)
  }
}

/** Twilio's codes for "they haven't joined the sandbox" or "no open 24-hour window". */
export const NOT_REACHABLE_CODES = new Set([63015, 63016, 63003, 63024, 21211, 21408, 21610, 21614])

async function api<T>(c: WhatsAppConfig, path: string, form?: Record<string, string>): Promise<T> {
  const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${c.sid}${path}`, {
    method: form ? "POST" : "GET",
    headers: { authorization: `Basic ${Buffer.from(`${c.sid}:${c.token}`).toString("base64")}`, ...(form && { "content-type": "application/x-www-form-urlencoded" }) },
    ...(form && { body: new URLSearchParams(form).toString() }),
    signal: AbortSignal.timeout(15_000),
  })
  const body = (await res.json().catch(() => null)) as (T & { message?: string; code?: number }) | null
  if (!res.ok) throw new WhatsAppError((body?.message ?? `Twilio returned ${res.status}`).slice(0, 300), res.status, body?.code)
  return body as T
}

export async function sendWhatsApp(c: WhatsAppConfig, p: { to: string; body: string }): Promise<{ sid: string; status: string }> {
  return api(c, "/Messages.json", { From: c.from, To: `whatsapp:${p.to}`, Body: p.body })
}

export type MessageStatus = "queued" | "sending" | "sent" | "delivered" | "read" | "undelivered" | "failed" | "accepted" | "scheduled" | "canceled" | "receiving" | "received"

export const messageStatus = (c: WhatsAppConfig, sid: string) => api<{ sid: string; status: MessageStatus; error_code: number | null; error_message: string | null }>(c, `/Messages/${sid}.json`)

/** The link's secret part: 128 bits, URL-safe. */
export const talkToken = () => randomBytes(16).toString("base64url")
export const isTalkToken = (t: unknown): t is string => typeof t === "string" && /^[A-Za-z0-9_-]{22}$/.test(t)

/**
 * The WhatsApp message, in Vaani's voice: who she is, why she's writing, and
 * the one thing to do. WhatsApp's own formatting (*bold*, _italic_); the link
 * unfurls into the talk page's card.
 */
export function talkMessage(p: { userName: string; contactName: string; about: string; url: string; hours: number; joinUrl?: string }): string {
  const user = p.userName.trim().split(/\s+/)[0] || p.userName
  const contact = p.contactName.trim().split(/\s+/)[0] || p.contactName
  return [
    `*Vaani* · ${user}'s assistant`,
    "",
    `Hi ${contact}, ${user} asked me to get in touch about ${p.about}.`,
    "",
    "It takes a minute. Tap the link and talk to me in your browser, in English or Hindi, no app needed:",
    p.url,
    "",
    ...(p.joinUrl ? [`The meeting's Google Meet link: ${p.joinUrl}`, ""] : []),
    `_This link works for ${p.hours} hours. Vaani is an AI assistant; ${user} sees a summary of what we talk about._`,
  ].join("\n")
}

/** A short confirmation once the user decided ("it's moved"). */
export function confirmationMessage(p: { userName: string; contactName: string; text: string }): string {
  const user = p.userName.trim().split(/\s+/)[0] || p.userName
  return [`*Vaani* · ${user}'s assistant`, "", p.text].join("\n")
}

/** WhatsApp's own "click to chat": opens a chat with the number, the message filled in, for the user to send. */
export function waLink(phone: string, text: string): string {
  return `https://wa.me/${phone.replace(/\D/g, "")}?text=${encodeURIComponent(text)}`
}

/** The email that carries a talk link: same words as the WhatsApp message, with a button. */
export function talkEmail(p: { userName: string; contactName: string; about: string; url: string; hours: number; joinUrl?: string }): { subject: string; body: string } {
  const user = p.userName.trim().split(/\s+/)[0] || p.userName
  const contact = p.contactName.trim().split(/\s+/)[0] || p.contactName
  return {
    subject: `${user} asked me to get in touch`,
    body: [
      `Hi ${contact},`,
      `${user} asked me to get in touch about ${p.about}. It takes a minute: tap below and talk to me in your browser, in English or Hindi, no app needed.`,
      `[Talk to Vaani](${p.url})`,
      ...(p.joinUrl ? [`To join the meeting itself: [Google Meet](${p.joinUrl})`] : []),
      `The link works for ${p.hours} hours. I'm Vaani, ${user}'s AI assistant; ${user} gets a short summary of what we talk about.`,
    ].join("\n\n"),
  }
}
