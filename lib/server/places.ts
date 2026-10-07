// Reminders for a place: "remind me to buy milk when I reach home". The iPhone app keeps where each
// place is (on the phone only) and arms these as location notifications, which iOS shows on arrival
// (or departure) without any push service. The server keeps what to say, for which place.

import { randomBytes } from "node:crypto"
import type { Db } from "mongodb"
import { collections } from "@/lib/db/mongo"
import type { PlaceReminderDoc, SessionDoc } from "@/lib/db/schema"

/** Reminders a user may have waiting (iOS arms at most 20 places at once). */
export const MAX_PLACE_REMINDERS = 15
const KEEP_DAYS = 30

/** The same place however it's said: "my office", "Work", "daftar" → "office"; "ghar", "house" → "home". */
export function placeKey(name: string): string {
  const k = name.trim().toLowerCase().replace(/[^\p{L}\p{N} ]+/gu, "").replace(/^(my|the|mera|meri)\s+/, "").replace(/\s+/g, " ")
  const same: Record<string, string> = { ghar: "home", house: "home", "my home": "home", work: "office", workplace: "office", daftar: "office", dafter: "office", "the office": "office", gym: "gym", "घर": "home", "ऑफिस": "office", "दफ्तर": "office" }
  return same[k] ?? k
}

/** The names of the places saved on the phone (their positions never leave it). */
export async function setPlaces(db: Db, sessionId: string, names: string[]): Promise<string[]> {
  const clean = [...new Set(names.map((n) => n.trim().replace(/\s+/g, " ").slice(0, 40)).filter(Boolean))].slice(0, 20)
  await collections(db).sessions.updateOne({ _id: sessionId }, { $set: { places: clean } })
  return clean
}

export interface PlaceReminderResult {
  reminder: PlaceReminderDoc
  /** A paired iPhone that can remind (only the app can). */
  phone: boolean
  /** The place is saved on that phone. */
  known: boolean
  /** The phone's places, to suggest one when it isn't known. */
  places: string[]
}

export async function addPlaceReminder(db: Db, session: SessionDoc, p: { place: string; text: string; on?: "arrive" | "leave" }, now = new Date()): Promise<PlaceReminderResult> {
  const place = p.place.trim().replace(/\s+/g, " ").slice(0, 40)
  const text = p.text.trim().replace(/\s+/g, " ").slice(0, 160)
  if (!place || text.length < 2) throw new Error("Which place, and what should I remind you of?")
  const col = collections(db).placeReminders
  if ((await col.countDocuments({ sessionId: session._id, status: { $in: ["waiting", "armed"] } })) >= MAX_PLACE_REMINDERS) throw new Error("That's a lot of place reminders already. Cancel one first.")
  const reminder: PlaceReminderDoc = {
    _id: `pl_${randomBytes(6).toString("hex")}`,
    sessionId: session._id,
    place,
    key: placeKey(place),
    text,
    on: p.on === "leave" ? "leave" : "arrive",
    status: "waiting",
    createdAt: now,
    updatedAt: now,
    expiresAt: new Date(now.getTime() + KEEP_DAYS * 24 * 60 * 60_000),
  }
  await col.insertOne(reminder)
  const [fresh, phones] = await Promise.all([collections(db).sessions.findOne({ _id: session._id }, { projection: { places: 1 } }), collections(db).deviceTokens.countDocuments({ sessionId: session._id })])
  const places = fresh?.places ?? []
  return { reminder, phone: phones > 0, known: places.some((n) => placeKey(n) === reminder.key), places }
}

/** The ones still to remind of (newest first). */
export async function activePlaceReminders(db: Db, sessionId: string): Promise<PlaceReminderDoc[]> {
  return collections(db).placeReminders.find({ sessionId, status: { $in: ["waiting", "armed"] } }).sort({ createdAt: -1 }).limit(MAX_PLACE_REMINDERS).toArray()
}

/** Armed by the phone, shown (done), or cancelled. Only the user's own; a done or cancelled one stays so. */
export async function setPlaceReminder(db: Db, sessionId: string, id: string, status: "armed" | "done" | "cancelled", now = new Date()): Promise<PlaceReminderDoc | null> {
  return collections(db).placeReminders.findOneAndUpdate({ _id: id, sessionId, status: { $in: ["waiting", "armed"] } }, { $set: { status, updatedAt: now } }, { returnDocument: "after" })
}

export const publicPlaceReminder = (r: PlaceReminderDoc) => ({ id: r._id, place: r.place, key: r.key, text: r.text, on: r.on, status: r.status, createdAt: r.createdAt.toISOString() })
