// Staying in touch: "keep in touch with Mom every two weeks". Once a day Vaani looks for any email to or
// from them, or a conversation through her, in that time; when there's been none, a nudge with a hello
// ready on WhatsApp (or by email). Only for the people the user names.

import { randomBytes } from "node:crypto"
import type { Db } from "mongodb"
import { collections } from "@/lib/db/mongo"
import type { SessionDoc, TouchDoc } from "@/lib/db/schema"
import { SESSION_TTL_MS } from "@/lib/db/sessions"
import { nowLocal } from "@/lib/time"
import { firstName } from "@/lib/voice/outbound-rules"
import { waLink } from "@/lib/voice/whatsapp"
import { notice } from "./notices"
import { buildWorkspace } from "./workspace"

const DAY_MS = 86_400_000
const MAX_PEOPLE = 20

export const helloFor = (name: string, userName: string) => `Hi ${firstName(name)}! Just thinking of you. How are you doing? ${firstName(userName)}`

export async function addTouch(db: Db, session: SessionDoc, p: { name: string; everyDays: number; email?: string; phone?: string }, now = new Date()): Promise<TouchDoc> {
  const col = collections(db).touch
  const name = p.name.trim().replace(/\s+/g, " ").slice(0, 80)
  if (!name) throw new Error("Who?")
  const everyDays = Math.min(90, Math.max(2, Math.round(p.everyDays)))
  const same = await col.findOne({ sessionId: session._id, name: { $regex: `^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } })
  if (same) {
    await col.updateOne({ _id: same._id }, { $set: { everyDays, ...(p.email && { email: p.email }), ...(p.phone && { phone: p.phone }) } })
    return { ...same, everyDays }
  }
  if ((await col.countDocuments({ sessionId: session._id })) >= MAX_PEOPLE) throw new Error("That's a lot of people already. Stop one first.")
  const doc: TouchDoc = { _id: `tc_${randomBytes(6).toString("hex")}`, sessionId: session._id, name, everyDays, ...(p.email && { email: p.email.toLowerCase() }), ...(p.phone && { phone: p.phone }), createdAt: now, expiresAt: new Date(now.getTime() + SESSION_TTL_MS) }
  await col.insertOne(doc)
  return doc
}

export const listTouch = (db: Db, sessionId: string) => collections(db).touch.find({ sessionId }).sort({ name: 1 }).toArray()
export const stopTouch = async (db: Db, sessionId: string, id: string) => (await collections(db).touch.deleteOne({ _id: id, sessionId })).deletedCount === 1

/** When they were last in touch that Vaani can see: an email either way, or a conversation through her. */
export async function lastContact(db: Db, session: SessionDoc, t: TouchDoc, sinceDays: number): Promise<Date | null> {
  const since = new Date(Date.now() - sinceDays * DAY_MS)
  const talked = await collections(db).outboundCalls.findOne({ sessionId: session._id, status: { $in: ["done", "voicemail"] }, createdAt: { $gt: since }, $or: [...(t.email ? [{ "contact.email": t.email }] : []), ...(t.phone ? [{ "contact.phone": t.phone }] : []), { "contact.name": { $regex: `^${t.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, $options: "i" } }] }, { sort: { createdAt: -1 } })
  if (talked) return talked.createdAt
  if (t.email && session.google) {
    const ws = buildWorkspace(session, session.timeZone)
    const q = `(from:${t.email} OR to:${t.email}) newer_than:${sinceDays}d`
    const mail = [...(await ws.listEmails({ query: q, limit: 1 }).catch(() => [])), ...((await ws.listSent?.({ afterSeconds: Math.floor(since.getTime() / 1000), limit: 20 }).catch(() => [])) ?? []).filter((e) => e.to.toLowerCase().includes(t.email!))]
    if (mail.length) return since
  }
  return null
}

/** Once a day, in waking hours: anyone not in touch for their stretch gets a nudge (then not again for that stretch). */
export async function runTouch(db: Db, opts: { now?: Date; deadline?: number } = {}): Promise<number> {
  const now = opts.now ?? new Date()
  let sent = 0
  for (const t of await collections(db).touch.find({ $or: [{ nudgedAt: { $exists: false } }, { nudgedAt: { $lt: new Date(now.getTime() - DAY_MS) } }] }).limit(100).toArray()) {
    if (opts.deadline && Date.now() > opts.deadline) break
    const s = await collections(db).sessions.findOne({ _id: t.sessionId, expiresAt: { $gt: now } })
    if (!s) continue
    const hour = Number(nowLocal(s.timeZone, now).slice(11, 13))
    if (hour < 10 || hour >= 20) continue
    // Too soon after setting it up, or after the last nudge.
    const from = Math.max(t.createdAt.getTime(), t.nudgedAt?.getTime() ?? 0)
    if (now.getTime() - from < t.everyDays * DAY_MS) continue
    await collections(db).touch.updateOne({ _id: t._id }, { $set: { nudgedAt: now } })
    if (await lastContact(db, s, t, t.everyDays)) continue
    const hello = helloFor(t.name, s.google?.name || "")
    const url = t.phone ? waLink(t.phone, hello) : "/chat"
    if (await notice(db, t.sessionId, { kind: "keep_in_touch", key: `${t._id}:${nowLocal(s.timeZone, now).slice(0, 10)}`, title: `Say hi to ${firstName(t.name)}?`, body: `You haven't been in touch for ${t.everyDays >= 14 && t.everyDays % 7 === 0 ? `${t.everyDays / 7} weeks` : `${t.everyDays} days`}.${t.phone ? " A WhatsApp hello is ready: tap to send." : ""}`, url }, now)) sent++
  }
  return sent
}

export const publicTouch = (t: TouchDoc, userName = "") => ({ id: t._id, name: t.name, everyDays: t.everyDays, ...(t.phone && { whatsappUrl: waLink(t.phone, helloFor(t.name, userName)) }), ...(t.email && { email: t.email }) })
