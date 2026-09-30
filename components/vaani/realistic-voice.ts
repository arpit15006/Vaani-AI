"use client"

// The realistic voice (ElevenLabs, through Vaani's server; the key never
// reaches the browser). Each sentence comes back as MP3 with word timings.

export interface RealisticVoice {
  id: string
  name: string
  style: string
  gender: string
  accent: string
  preview: string | null
}

export interface RealisticStatus {
  available: boolean
  forCalls?: boolean
  forChat?: boolean
  reason?: string | null
  voices: RealisticVoice[]
  defaultVoice: string
  credits?: { used: number; limit: number; resetsAt: string | null; tier: string }
  attribution: string
}

export interface RealisticClip {
  audio: ArrayBuffer
  words: { t: number; i: number; n: number }[]
  duration: number
}

/** Refused for a reason that won't change soon (no credits, not allowed): stop asking for this page. */
export class RealisticRefused extends Error {}

export async function realisticStatus(): Promise<RealisticStatus | null> {
  const res = await fetch("/api/tts", { cache: "no-store" }).catch(() => null)
  return res?.ok ? ((await res.json()) as RealisticStatus) : null
}

export async function realisticClip(text: string, purpose: "call" | "chat", voice?: string | null, signal?: AbortSignal): Promise<RealisticClip> {
  const res = await fetch("/api/tts", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text, purpose, ...(voice && { voice }) }),
    signal,
  })
  const body = (await res.json().catch(() => ({}))) as { audio?: string; words?: RealisticClip["words"]; duration?: number; error?: string }
  if (res.status === 409) throw new RealisticRefused(body.error ?? "The realistic voice isn't available right now.")
  if (!res.ok || !body.audio) throw new Error(body.error ?? "The realistic voice didn't answer.")
  const bytes = Uint8Array.from(atob(body.audio), (c) => c.charCodeAt(0))
  return { audio: bytes.buffer, words: body.words ?? [], duration: body.duration ?? 0 }
}

const PREF = "vaani_realistic_voice"

/** The chosen voice id when the realistic voice is on, else null. */
export function realisticPref(): string | null {
  try {
    return localStorage.getItem(PREF) || null
  } catch {
    return null
  }
}

export function setRealisticPref(voice: string | null) {
  try {
    if (voice) localStorage.setItem(PREF, voice)
    else localStorage.removeItem(PREF)
  } catch {}
}
