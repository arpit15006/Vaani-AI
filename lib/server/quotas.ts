// Shared daily budgets (model turns, transcription, web search) are split between the open demo and
// connected Google accounts, so anonymous demo traffic can never use up what a connected user relies on.

import type { Db } from "mongodb"
import { hitLimit, type LimitResult } from "@/lib/db/rate-limit"
import type { SessionDoc } from "@/lib/db/schema"

const DAY = 24 * 60 * 60_000

export type SharedQuota = "chat" | "stt" | "tavily"

const DEMO: Record<SharedQuota, number> = {
  chat: Number(process.env.DAILY_TURN_LIMIT) || 300,
  stt: Number(process.env.DAILY_STT_LIMIT) || 1500,
  tavily: Number(process.env.DAILY_TAVILY_LIMIT) || 30,
}
const CONNECTED: Record<SharedQuota, number> = {
  chat: Number(process.env.CONNECTED_DAILY_TURN_LIMIT) || 300,
  stt: Number(process.env.CONNECTED_DAILY_STT_LIMIT) || 300,
  tavily: Number(process.env.CONNECTED_DAILY_TAVILY_LIMIT) || 15,
}

/** Counts one use against the demo's or the connected accounts' share of today's budget. */
export function sharedQuota(db: Db, kind: SharedQuota, session: Pick<SessionDoc, "google">, now = Date.now()): Promise<LimitResult> {
  const bucket = { chat: "chat-global", stt: "stt-global", tavily: "tavily" }[kind]
  // The demo keeps its old key ("all"), so today's counts carry over.
  return session.google ? hitLimit(db, bucket, "connected", CONNECTED[kind], DAY, now) : hitLimit(db, bucket, "all", DEMO[kind], DAY, now)
}
