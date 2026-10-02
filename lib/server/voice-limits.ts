// Budgets for the phone agent's model endpoint. Every spoken turn is one model call on the
// same free quota as the app, and a talk link puts the agent in a stranger's browser, so the
// endpoint is capped as a whole: a short burst limit and a daily one.

import type { Db } from "mongodb"
import { hitLimit } from "@/lib/db/rate-limit"

export const VOICE_LLM_PER_MINUTE = Number(process.env.VOICE_LLM_PER_MINUTE) || 40
export const VOICE_LLM_PER_DAY = Number(process.env.VOICE_LLM_PER_DAY) || 600

/** True if one more agent turn fits in this minute's and today's budget. */
export async function voiceLlmAllowed(db: Db, now = Date.now(), limits: { perMinute: number; perDay: number } = { perMinute: VOICE_LLM_PER_MINUTE, perDay: VOICE_LLM_PER_DAY }): Promise<boolean> {
  if (!(await hitLimit(db, "voice-llm-minute", "all", limits.perMinute, 60_000, now)).ok) return false
  return (await hitLimit(db, "voice-llm-day", "all", limits.perDay, 24 * 60 * 60_000, now)).ok
}
