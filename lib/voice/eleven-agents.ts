// ElevenLabs Agents (the hosted phone agent): the handful of calls Vaani needs.
// Server-side only; the key never leaves the server.

const API = "https://api.elevenlabs.io"

export class AgentsError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
  }
}

export const agentsConfigured = () => Boolean(process.env.ELEVENLABS_API_KEY)

async function call<T>(path: string, init: RequestInit & { json?: unknown } = {}, timeoutMs = 20_000): Promise<T> {
  const key = process.env.ELEVENLABS_API_KEY
  if (!key) throw new AgentsError("ElevenLabs isn't set up.", 503)
  const { json, ...rest } = init
  const res = await fetch(`${API}${path}`, {
    ...rest,
    headers: { "xi-api-key": key, ...(json !== undefined && { "content-type": "application/json" }), ...rest.headers },
    ...(json !== undefined && { body: JSON.stringify(json) }),
    signal: AbortSignal.timeout(timeoutMs),
  })
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { detail?: unknown } | null
    const d = body?.detail
    const message = typeof d === "string" ? d : Array.isArray(d) ? d.map((x) => (x as { msg?: string }).msg ?? JSON.stringify(x)).join("; ") : ((d as { message?: string })?.message ?? `ElevenLabs returned ${res.status}`)
    throw new AgentsError(message.slice(0, 400), res.status)
  }
  return (res.status === 204 ? null : await res.json()) as T
}

// ---- Setup (run once) ----

export const createSecret = (name: string, value: string) => call<{ secret_id: string }>("/v1/convai/secrets", { method: "POST", json: { type: "new", name, value } })
export const listTools = () => call<{ tools: { id: string; tool_config: { name: string } }[] }>("/v1/convai/tools")
export const listSecrets = () => call<{ secrets: { secret_id: string; name: string }[] }>("/v1/convai/secrets")
export const createTool = (tool_config: unknown) => call<{ id: string }>("/v1/convai/tools", { method: "POST", json: { tool_config } })
export const updateTool = (id: string, tool_config: unknown) => call<{ id: string }>(`/v1/convai/tools/${id}`, { method: "PATCH", json: { tool_config } })
export const createAgent = (body: unknown) => call<{ agent_id: string }>("/v1/convai/agents/create", { method: "POST", json: body })
export const updateAgent = (id: string, body: unknown) => call<{ agent_id: string }>(`/v1/convai/agents/${id}`, { method: "PATCH", json: body })
export const getAgent = (id: string) => call<{ agent_id: string; name?: string }>(`/v1/convai/agents/${id}`)
export const listPhoneNumbers = () => call<{ phone_number_id: string; phone_number: string; label?: string; provider?: string; supports_inbound?: boolean; supports_outbound?: boolean; assigned_agent?: { agent_id: string } | null }[]>("/v1/convai/phone-numbers")
export const importTwilioNumber = (p: { phone_number: string; label: string; sid: string; token: string; agent_id?: string }) =>
  call<{ phone_number_id: string }>("/v1/convai/phone-numbers", { method: "POST", json: { provider: "twilio", ...p } })
/**
 * Who may send calls into the hand-over trunk: Twilio's SIP signalling ranges (all regions), never the
 * whole internet. SIP_ALLOWED_ADDRESSES (comma-separated CIDRs) overrides them.
 */
export const TWILIO_SIP_SIGNALLING = [
  "54.172.60.0/23", "34.203.250.0/23", // US East
  "54.244.51.0/24", // US West
  "54.171.127.192/26", "52.215.127.0/24", // Ireland
  "35.156.191.128/25", "3.122.181.0/24", // Frankfurt
  "54.65.63.192/26", "3.112.80.0/24", // Tokyo
  "54.169.127.128/26", "3.1.77.0/24", // Singapore
  "54.252.254.64/26", "3.104.90.0/24", // Sydney
  "177.71.206.192/26", "18.228.249.0/24", // São Paulo
]
export function sipAllowedAddresses(env: Record<string, string | undefined> = process.env): string[] {
  const own = (env.SIP_ALLOWED_ADDRESSES ?? "").split(",").map((s) => s.trim()).filter((s) => /^\d{1,3}(\.\d{1,3}){3}\/\d{1,2}$/.test(s))
  return own.length ? own : TWILIO_SIP_SIGNALLING
}

export const createSipTrunkNumber = (p: { phone_number: string; label: string; agent_id: string; allowed_numbers?: string[] }) =>
  call<{ phone_number_id: string }>("/v1/convai/phone-numbers", {
    method: "POST",
    json: { provider: "sip_trunk", phone_number: p.phone_number, label: p.label, agent_id: p.agent_id, inbound_trunk_config: { allowed_addresses: sipAllowedAddresses(), ...(p.allowed_numbers && { allowed_numbers: p.allowed_numbers }), media_encryption: "allowed" } },
  })

/** The trunk the agent dials out on: into our Twilio SIP domain, with the call id as a header. */
export interface OutboundTrunk {
  address: string
  username: string
  password: string
}
const outboundTrunkConfig = (t: OutboundTrunk) => ({ address: t.address, transport: "tls", media_encryption: "allowed", credentials: { username: t.username, password: t.password }, headers: {}, attributes_to_headers: { call_id: "X-Vaani-Call" } })
export const createOutboundTrunkNumber = (p: { phone_number: string; label: string; agent_id: string; trunk: OutboundTrunk }) =>
  call<{ phone_number_id: string }>("/v1/convai/phone-numbers", {
    method: "POST",
    json: { provider: "sip_trunk", phone_number: p.phone_number, label: p.label, agent_id: p.agent_id, outbound_trunk_config: outboundTrunkConfig(p.trunk) },
  })
export const updateOutboundTrunkNumber = (phoneNumberId: string, p: { agent_id: string; trunk: OutboundTrunk }) =>
  call<unknown>(`/v1/convai/phone-numbers/${phoneNumberId}`, { method: "PATCH", json: { agent_id: p.agent_id, outbound_trunk_config: outboundTrunkConfig(p.trunk) } })

/** The agent dials out over SIP (into our conference) with the call's variables, like a native outbound call. */
export function placeSipCall(p: { agentId: string; phoneNumberId: string; to: string; variables: Record<string, string | number | boolean>; override?: Record<string, unknown> }) {
  return call<{ success: boolean; message: string; conversation_id?: string | null; sip_call_id?: string | null }>(
    "/v1/convai/sip-trunk/outbound-call",
    {
      method: "POST",
      json: {
        agent_id: p.agentId,
        agent_phone_number_id: p.phoneNumberId,
        to_number: p.to,
        conversation_initiation_client_data: { dynamic_variables: p.variables, ...(p.override && { conversation_config_override: p.override }) },
      },
    },
    30_000,
  )
}
export const assignAgent = (phoneNumberId: string, agentId: string) => call<unknown>(`/v1/convai/phone-numbers/${phoneNumberId}`, { method: "PATCH", json: { agent_id: agentId } })

// ---- Calls ----

export interface OutboundResult {
  success: boolean
  message: string
  conversation_id?: string | null
  callSid?: string | null
}

export function placeCall(p: { agentId: string; phoneNumberId: string; to: string; variables: Record<string, string | number | boolean>; override?: Record<string, unknown> }) {
  return call<OutboundResult>(
    "/v1/convai/twilio/outbound-call",
    {
      method: "POST",
      json: {
        agent_id: p.agentId,
        agent_phone_number_id: p.phoneNumberId,
        to_number: p.to,
        conversation_initiation_client_data: { dynamic_variables: p.variables, ...(p.override && { conversation_config_override: p.override }) },
      },
    },
    30_000,
  )
}

/**
 * The call script that streams an answered Twilio call to the agent (no SIP, no number import):
 * ElevenLabs opens the conversation with these variables and returns the TwiML to hand Twilio.
 */
export async function registerTwilioCall(p: { agentId: string; from: string; to: string; variables: Record<string, string | number | boolean>; override?: Record<string, unknown> }): Promise<{ twiml: string; conversationId: string | null }> {
  const key = process.env.ELEVENLABS_API_KEY
  if (!key) throw new AgentsError("ElevenLabs isn't set up.", 503)
  const res = await fetch(`${API}/v1/convai/twilio/register-call`, {
    method: "POST",
    headers: { "xi-api-key": key, "content-type": "application/json" },
    body: JSON.stringify({
      agent_id: p.agentId,
      from_number: p.from,
      to_number: p.to,
      direction: "outbound",
      conversation_initiation_client_data: { dynamic_variables: p.variables, ...(p.override && Object.keys(p.override).length && { conversation_config_override: p.override }) },
    }),
    signal: AbortSignal.timeout(10_000),
  })
  const text = await res.text()
  if (!res.ok || !text.includes("<Response")) throw new AgentsError(`register-call: ${res.status} ${text.slice(0, 200)}`, res.status || 502)
  return { twiml: text, conversationId: text.match(/name="conversation_id" value="([^"]+)"/)?.[1] ?? null }
}

/** A one-time URL a browser opens to talk to the agent (valid for a few minutes). */
export const signedUrl = (agentId: string) => call<{ signed_url: string }>(`/v1/convai/conversation/get-signed-url?agent_id=${encodeURIComponent(agentId)}`, {}, 10_000)

export interface Conversation {
  conversation_id: string
  /** The agent it was with (only conversations with ours are followed). */
  agent_id?: string
  status: "initiated" | "in-progress" | "processing" | "done" | "failed"
  transcript?: { role: "agent" | "user"; message?: string | null; time_in_call_secs?: number; tool_calls?: { tool_name?: string }[] }[]
  metadata?: { call_duration_secs?: number; cost?: number; termination_reason?: string; phone_call?: { call_sid?: string } }
  analysis?: {
    transcript_summary?: string
    call_successful?: "success" | "failure" | "unknown"
    data_collection_results?: Record<string, { value?: unknown; rationale?: string }>
  }
}

export const getConversation = (id: string) => call<Conversation>(`/v1/convai/conversations/${id}`, {}, 15_000)
