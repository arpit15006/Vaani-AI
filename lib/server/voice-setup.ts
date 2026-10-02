// One-time setup at ElevenLabs, run again whenever the agent definition
// changes: secrets, the two tools, the agent, and the Twilio number. Ids are
// kept in the database, so nothing has to be pasted into env afterwards.

import { timingSafeEqual } from "node:crypto"
import type { Db } from "mongodb"
import { collections } from "@/lib/db/mongo"
import type { VoiceSetupDoc } from "@/lib/db/schema"
import { DEFAULT_VOICE } from "@/lib/tts/elevenlabs"
import { AGENT_VERSION, agentDefinition, toolDefinitions } from "@/lib/voice/agent-def"
import { assignAgent, createAgent, createOutboundTrunkNumber, createSecret, createSipTrunkNumber, createTool, getAgent, importTwilioNumber, listPhoneNumbers, listSecrets, listTools, updateAgent, updateOutboundTrunkNumber, updateTool } from "@/lib/voice/eleven-agents"
import { ensureSipDomain, scriptToken, sipPassword, twilioConfig } from "@/lib/voice/twilio"
import { normalizePhone } from "@/lib/voice/phone"
import { forgetSetupCache } from "./outbound"

export interface SetupInput {
  /** Where the tools call back: this deployment's public origin. */
  baseUrl: string
  twilio?: { sid: string; token: string; number: string }
  /** "groq" (default, no LLM cost at ElevenLabs) or an ElevenLabs model name. */
  llm?: string
  voiceId?: string
  force?: boolean
}

export async function runVoiceSetup(db: Db, input: SetupInput): Promise<{ setup: VoiceSetupDoc; steps: string[] }> {
  const steps: string[] = []
  const col = collections(db).voiceSetup
  const baseUrl = input.baseUrl.replace(/\/$/, "")
  if (!/^https:\/\/[^/]+$/.test(baseUrl)) throw new Error("baseUrl must be an https origin")
  const toolSecret = process.env.VOICE_TOOL_SECRET
  if (!toolSecret || toolSecret.length < 32) throw new Error("VOICE_TOOL_SECRET must be set, at least 32 characters")
  const groqKey = process.env.GROQ_API_KEY
  const existing = await col.findOne({ _id: "eleven" })
  const secretIds = { ...(existing?.secretIds ?? {}) }
  const toolIds = { ...(existing?.toolIds ?? {}) }

  // Secrets: the tool key the agent sends back to us, and the Groq key for the custom LLM.
  // An earlier run that failed half-way left them at ElevenLabs: found again by name.
  const stored = (await listSecrets().catch(() => ({ secrets: [] }))).secrets
  const byName = (prefix: string) => stored.filter((x) => x.name.startsWith(prefix)).sort((a, b) => b.name.localeCompare(a.name))[0]?.secret_id
  if (!secretIds.toolKey) {
    secretIds.toolKey = byName("vaani-tool-key-") ?? (await createSecret(`vaani-tool-key-${Date.now()}`, toolSecret)).secret_id
    steps.push("stored the tool key")
  }
  const llm = input.llm ?? "groq"
  if (llm === "groq" && !groqKey) throw new Error("GROQ_API_KEY is not set")
  const made = (await listTools().catch(() => ({ tools: [] }))).tools
  for (const t of made) if (!toolIds[t.tool_config.name] && (t.tool_config.name === "check_time" || t.tool_config.name === "report_outcome")) toolIds[t.tool_config.name] = t.id

  // Tools: created once, updated when the definition or the base URL changes.
  const changed = input.force || !existing || existing.version !== AGENT_VERSION || existing.baseUrl !== baseUrl
  for (const [name, def] of Object.entries(toolDefinitions(baseUrl, secretIds.toolKey))) {
    if (toolIds[name] && !changed) continue
    if (toolIds[name]) {
      await updateTool(toolIds[name], def)
      steps.push(`updated tool ${name}`)
    } else {
      toolIds[name] = (await createTool(def)).id
      steps.push(`created tool ${name}`)
    }
  }

  // The agent.
  const def = agentDefinition({
    toolIds: Object.values(toolIds),
    voiceId: input.voiceId ?? DEFAULT_VOICE,
    initWebhook: { url: `${baseUrl}/api/voice/init`, secretId: secretIds.toolKey },
    // Groq, through our own endpoint (the tool key is the bearer), so the request is trimmed and failures are recorded.
    llm: llm === "groq" ? { kind: "groq", model: process.env.VOICE_AGENT_MODEL || "openai/gpt-oss-120b", secretId: secretIds.toolKey, url: `${baseUrl}/api/voice/llm` } : { kind: "eleven", model: llm },
  })
  let agentId = existing?.agentId
  if (agentId) {
    const still = await getAgent(agentId).catch(() => null)
    if (!still) agentId = undefined
  }
  if (agentId) {
    if (changed) {
      await updateAgent(agentId, def)
      steps.push("updated the agent")
    }
  } else {
    agentId = (await createAgent(def)).agent_id
    steps.push("created the agent")
  }

  // The phone line: imported from Twilio once, then just pointed at the agent.
  let phoneNumberId = existing?.phoneNumberId
  let phoneNumber = existing?.phoneNumber
  const numbers = await listPhoneNumbers().catch(() => [])
  // An earlier run may have taken a trunk for a number; forget it.
  if (phoneNumberId && numbers.some((n) => n.phone_number_id === phoneNumberId && n.provider !== "twilio")) {
    phoneNumberId = undefined
    phoneNumber = undefined
  }
  if (input.twilio) {
    const number = normalizePhone(input.twilio.number, "+1")
    if (!number) throw new Error("twilio.number must be E.164, like +14155550100")
    const already = numbers.find((n) => n.phone_number === number)
    if (already) {
      phoneNumberId = already.phone_number_id
      steps.push("phone number was already imported")
    } else {
      phoneNumberId = (await importTwilioNumber({ phone_number: number, label: "Vaani", sid: input.twilio.sid, token: input.twilio.token, agent_id: agentId })).phone_number_id
      steps.push("imported the Twilio number")
    }
    phoneNumber = number
  } else if (!phoneNumberId) {
    // Only an imported Twilio number counts here; the SIP trunks are the agent's own, for the conference path.
    const usable = numbers.find((n) => n.provider === "twilio" && n.supports_outbound !== false)
    if (usable) {
      phoneNumberId = usable.phone_number_id
      phoneNumber = usable.phone_number
      steps.push(`using the imported number ${phoneNumber}`)
    }
  }
  // No importable number (a Twilio trial): we dial the person with Twilio into a conference, and the agent
  // dials into that conference over SIP, through a SIP domain of ours at Twilio.
  let conf = existing?.conf
  const tw = twilioConfig()
  if (!phoneNumberId && tw) {
    const password = sipPassword()
    const domain = await ensureSipDomain(tw, { voiceUrl: `${baseUrl}/api/voice/sip?k=${scriptToken("sip-domain", toolSecret)}`, password })
    const trunk = { address: domain.domain, username: domain.username, password }
    // A fictional, stable number for the trunk record: it's only the SIP user part the agent dials.
    const number = conf?.number ?? `+1555010${String(Math.floor(1000 + Math.random() * 9000))}`
    const have = numbers.find((n) => n.phone_number === number)
    if (have) {
      await updateOutboundTrunkNumber(have.phone_number_id, { agent_id: agentId, trunk })
      conf = { domain: domain.domain, phoneNumberId: have.phone_number_id, number }
      steps.push(`updated the agent's trunk into ${domain.domain}`)
    } else {
      conf = { domain: domain.domain, phoneNumberId: (await createOutboundTrunkNumber({ phone_number: number, label: "Vaani (dials into Twilio)", agent_id: agentId, trunk })).phone_number_id, number }
      steps.push(`created the agent's trunk into ${domain.domain}`)
    }
  }
  let sip = existing?.sip
  if (!phoneNumberId && tw && !conf) {
    const sipNumber = normalizePhone(tw.from, "+1")
    if (!sipNumber) throw new Error("TWILIO_FROM_NUMBER must be E.164")
    const have = numbers.find((n) => n.phone_number === sipNumber)
    if (have) {
      if (have.assigned_agent?.agent_id !== agentId) await assignAgent(have.phone_number_id, agentId).catch((err) => steps.push(`couldn't assign the agent to the SIP number: ${err instanceof Error ? err.message : err}`))
      sip = { phoneNumberId: have.phone_number_id, number: sipNumber }
      steps.push(`SIP hand-over on ${sipNumber} (already there)`)
    } else {
      try {
        sip = { phoneNumberId: (await createSipTrunkNumber({ phone_number: sipNumber, label: "Vaani (Twilio hand-over)", agent_id: agentId, allowed_numbers: [sipNumber] })).phone_number_id, number: sipNumber }
        steps.push(`created the SIP hand-over record for ${sipNumber}`)
      } catch (err) {
        // A shared trial number is often registered by someone else. The label only has to match what
        // our call script dials, so any SIP record of this workspace does.
        const spare = numbers.find((n) => n.provider === "sip_trunk" && n.supports_inbound !== false)
        if (!spare || !/already exists/i.test(err instanceof Error ? err.message : "")) throw err
        await assignAgent(spare.phone_number_id, agentId)
        sip = { phoneNumberId: spare.phone_number_id, number: spare.phone_number }
        steps.push(`${sipNumber} is taken at ElevenLabs; using the workspace's SIP record ${spare.phone_number} for the hand-over`)
      }
    }
  }
  if (phoneNumberId) {
    const n = numbers.find((x) => x.phone_number_id === phoneNumberId)
    if (!n || n.assigned_agent?.agent_id !== agentId) {
      await assignAgent(phoneNumberId, agentId).catch((err) => steps.push(`couldn't assign the agent to the number: ${err instanceof Error ? err.message : err}`))
      steps.push("assigned the agent to the number")
    }
  } else if (!sip && !conf) steps.push("no phone line yet: pass twilio {sid, token, number}, or set TWILIO_* for the conference path")

  const setup: VoiceSetupDoc = { _id: "eleven", agentId, phoneNumberId, phoneNumber, ...(sip && { sip }), ...(conf && { conf }), toolIds, secretIds, baseUrl, version: AGENT_VERSION, updatedAt: new Date() }
  await col.replaceOne({ _id: "eleven" }, setup, { upsert: true })
  forgetSetupCache()
  return { setup, steps }
}

/**
 * The origin the phone agent's tools and webhooks point at: the app's own public URL, never one
 * taken from the request body (that would send the agent's calls, and their secret key, elsewhere).
 * The request's origin is used only when it is the production host. Null: refuse to set up.
 */
export function setupBaseUrl(requestOrigin: string, env: Record<string, string | undefined> = process.env): string | null {
  const origin = (u: string | undefined) => {
    try {
      return u ? new URL(u).origin : null
    } catch {
      return null
    }
  }
  const configured = origin(env.NEXT_PUBLIC_APP_URL)
  if (configured) return configured.startsWith("https://") ? configured : null
  const production = env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${env.VERCEL_PROJECT_PRODUCTION_URL}` : null
  return production && origin(requestOrigin) === origin(production) ? origin(production) : null
}

/** The operator's key for the setup route: its own secret (never the cron one), long enough to be one. */
export function setupAuthorized(header: string | null, env: Record<string, string | undefined> = process.env): boolean {
  const secret = env.SETUP_SECRET
  if (!secret || secret.length < 32 || !header) return false
  const a = Buffer.from(header)
  const b = Buffer.from(`Bearer ${secret}`)
  return a.length === b.length && timingSafeEqual(a, b)
}
