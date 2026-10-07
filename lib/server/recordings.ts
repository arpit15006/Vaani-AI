// Meeting recordings: the app or browser sends two-minute pieces as they're recorded; each is
// transcribed (Groq Whisper) when it arrives; at the end the transcript becomes notes (a summary and
// decisions, searchable with "what did we decide?") and the action items become promises.

import { randomBytes } from "node:crypto"
import type { LanguageModel } from "ai"
import type { Db } from "mongodb"
import { getModel, TRANSCRIPTION_MODEL_ID } from "@/lib/agent/model"
import { condensePart, meetingNotes, partsOf, PART_WORDS } from "@/lib/agent/meeting-notes"
import { collections } from "@/lib/db/mongo"
import type { RecordingDoc, SessionDoc } from "@/lib/db/schema"
import { dueFrom } from "@/lib/promises"
import { nowLocal } from "@/lib/time"
import { notice } from "./notices"
import { addNote } from "./notes"
import { addPromise } from "./promises"
import { buildWorkspace } from "./workspace"

/** Longest meeting: 90 minutes of two-minute pieces. */
export const MAX_PIECES = 45
export const MAX_PIECE_BYTES = 4_000_000
const KEEP_MS = 30 * 24 * 60 * 60_000

export class RecordingError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
  }
}

export async function startRecording(db: Db, session: SessionDoc, title: string | undefined, now = new Date()): Promise<RecordingDoc> {
  const local = nowLocal(session.timeZone, now)
  const doc: RecordingDoc = {
    _id: `rec_${randomBytes(6).toString("hex")}`,
    sessionId: session._id,
    title: (title?.trim().replace(/\s+/g, " ") || `Meeting, ${local.slice(0, 10)} ${local.slice(11, 16)}`).slice(0, 100),
    pieces: [],
    status: "recording",
    createdAt: now,
    expiresAt: new Date(now.getTime() + KEEP_MS),
  }
  await collections(db).recordings.insertOne(doc)
  return doc
}

/** Whisper for one recorded piece (any format the recorder makes: m4a, webm, wav). */
export type Transcribe = (audio: Uint8Array, filename: string, type: string) => Promise<string>

export function groqTranscribe(apiKey: string, fetchImpl: typeof fetch = fetch): Transcribe {
  return async (audio, filename, type) => {
    const form = new FormData()
    form.append("model", TRANSCRIPTION_MODEL_ID)
    form.append("file", new File([audio as BlobPart], filename, { type }))
    form.append("response_format", "json")
    form.append("temperature", "0")
    const res = await fetchImpl("https://api.groq.com/openai/v1/audio/transcriptions", { method: "POST", headers: { Authorization: `Bearer ${apiKey}` }, body: form, signal: AbortSignal.timeout(45_000) })
    if (!res.ok) throw new RecordingError(res.status === 429 ? "Transcription is busy right now; that piece will be tried again." : "That piece couldn't be transcribed.", res.status === 429 ? 429 : 502)
    return String(((await res.json()) as { text?: string }).text ?? "").trim()
  }
}

/** One piece: transcribed and kept in order. A piece sent twice (a retry) is kept once. */
export async function addPiece(db: Db, session: SessionDoc, id: string, piece: { n: number; audio: Uint8Array; filename: string; type: string }, transcribe: Transcribe): Promise<{ n: number; words: number }> {
  const col = collections(db).recordings
  const r = await col.findOne({ _id: id, sessionId: session._id })
  if (!r) throw new RecordingError("No such recording.", 404)
  if (r.status !== "recording") throw new RecordingError("That recording has ended.", 409)
  if (!Number.isInteger(piece.n) || piece.n < 0 || piece.n >= MAX_PIECES) throw new RecordingError("That's longer than 90 minutes; stop and start a new one.", 413)
  if (r.pieces.some((p) => p.n === piece.n)) return { n: piece.n, words: 0 }
  const text = piece.audio.byteLength < 2000 ? "" : await transcribe(piece.audio, piece.filename, piece.type)
  await col.updateOne({ _id: id, "pieces.n": { $ne: piece.n } }, { $push: { pieces: { n: piece.n, text: text.slice(0, 20_000) } } })
  return { n: piece.n, words: text ? text.split(/\s+/).length : 0 }
}

/**
 * Ends it and writes the notes: the transcript in order (long ones condensed part by part first), then
 * one pass for the summary, decisions and action items. Notes and promises are kept; the user is told.
 */
export async function finishRecording(db: Db, session: SessionDoc, id: string, opts: { model?: LanguageModel; now?: Date } = {}): Promise<RecordingDoc> {
  const now = opts.now ?? new Date()
  const col = collections(db).recordings
  const r = await col.findOneAndUpdate({ _id: id, sessionId: session._id, status: "recording" }, { $set: { status: "summarising" } }, { returnDocument: "after" })
  if (!r) {
    const current = await col.findOne({ _id: id, sessionId: session._id })
    if (!current) throw new RecordingError("No such recording.", 404)
    return current
  }
  const transcript = [...r.pieces].sort((a, b) => a.n - b.n).map((p) => p.text).filter(Boolean).join(" ").trim()
  if (transcript.split(/\s+/).length < 15) {
    await col.updateOne({ _id: id }, { $set: { status: "failed", error: "Not enough was said to make notes." } })
    return (await col.findOne({ _id: id }))!
  }
  try {
    const model = opts.model ?? getModel({ privateData: true, route: "light", background: true })
    const owner = session.google?.name || buildWorkspace(session).owner().name
    const words = transcript.split(/\s+/).length
    const text = words > PART_WORDS ? (await Promise.all(partsOf(transcript).map((p) => condensePart(model, p, owner)))).join("\n") : transcript
    const notes = await meetingNotes(model, text, { owner, title: r.title })
    const today = nowLocal(session.timeZone, now).slice(0, 10)
    await addNote(db, session, { about: r.title, text: [notes.summary, ...notes.decisions.map((d) => `Decided: ${d}`)].join(" "), source: "recording" }, now)
    for (const a of notes.actions) {
      await addPromise(db, session, { who: a.who, what: a.what, due: a.when ? dueFrom(a.when, today) : undefined, ...(a.person && { person: { name: a.person } }), source: "conversation", sourceRef: id }, now).catch(() => null)
    }
    await col.updateOne({ _id: id }, { $set: { status: "done", summary: notes.summary, decisions: notes.decisions, actions: notes.actions, words } })
    await notice(db, session._id, { kind: "recording", key: id, title: `Notes ready: ${r.title}`, body: notes.summary.slice(0, 200), url: "/chat" }, now)
  } catch (err) {
    console.error("[vaani] meeting notes failed:", err instanceof Error ? err.message : err)
    await col.updateOne({ _id: id }, { $set: { status: "failed", error: "The notes couldn't be written just now. Try again in a minute." } })
  }
  return (await col.findOne({ _id: id }))!
}

/** Try again after a failure (the transcript is kept). */
export async function retryNotes(db: Db, session: SessionDoc, id: string): Promise<boolean> {
  return (await collections(db).recordings.updateOne({ _id: id, sessionId: session._id, status: "failed" }, { $set: { status: "recording" }, $unset: { error: "" } })).modifiedCount === 1
}

export const publicRecording = (r: RecordingDoc) => ({
  id: r._id,
  title: r.title,
  status: r.status,
  pieces: r.pieces.length,
  summary: r.summary ?? null,
  decisions: r.decisions ?? [],
  actions: r.actions ?? [],
  error: r.error ?? null,
  createdAt: r.createdAt.toISOString(),
})
