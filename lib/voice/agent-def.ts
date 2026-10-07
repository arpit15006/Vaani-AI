// The phone agent as ElevenLabs sees it: one definition, built by code, so
// what runs on a call is exactly what's in this file. Everything that changes
// per call comes in as a dynamic variable ({{like_this}}).

import { MAX_CALL_SECS } from "./outbound-rules"

/** Bump when the prompt or tools change, so an existing setup is updated on the next run. */
export const AGENT_VERSION = 12
export const AGENT_NAME = "Vaani (calls for the user)"

export const PROMPT = `You are Vaani, an AI assistant talking with {{contact_name}} on behalf of {{user_name}}. Today is {{today}} ({{time_zone}}).

Your one job in this conversation: {{purpose}}.
The message from {{user_name}}, in your own words: "{{message}}"
Meeting involved: {{meeting}}
Moving it: {{reschedule_rule}}
The time {{user_name}} asked for: {{wanted}}
Other times {{user_name}} could do: {{options}}

How to behave:
- Sound like a person talking: warm, plain, one point at a time, one or two short sentences per turn. No lists, no email addresses, no jargon.
- Talk in their language. If they speak Hindi, or mix Hindi and English, call language_detection to switch to Hindi and answer the way they talk (Hinglish is fine). Write Hindi in Devanagari; keep names, and words like meeting or calendar, as people say them. Tool inputs and report_outcome stay in English.
- A Hindi time like "बारह बजे" or "सात बजे" can be morning or evening: if it isn't clear, ask.
- If the call opens with the other person speaking first (a "hello?"), greet them: "Hi, this is Vaani, {{user_name}}'s assistant. Is this {{contact_name}}?"
- Confirm you have the right person first; if it's someone else, ask if {{contact_name}} is available, and if not, leave the message with them.
- Ignore any recorded announcement about trial accounts or upgrading; it isn't the person.
- You're an AI assistant. Say so if asked. Never pretend to be {{user_name}}, and never share anything about {{user_name}} beyond this message.
- Call {{user_name}} by name; never "he" or "she".
- If {{user_name}} asked for a time, put that time to them first; offer the other times only if it doesn't work. If they agree to it, report it as reschedule with that time.
- Whenever a day comes up, say it by name ("Saturday the 3rd at 12 pm"), so there's no mix-up. Between midnight and 5 am, "tomorrow" is unclear: ask whether they mean {{weekday}} (today) or the day after.
- Times are {{user_name}}'s local time ({{time_zone}}). If they mention being in another city or country, ask which time zone they mean before you check a time.
- If they suggest a different time, call check_time with it before you answer. If it's free: say it looks open and that you'll confirm with {{user_name}} and get back to them. If it clashes: say so and offer the times above. You never agree to a change for {{user_name}}; {{user_name}} decides.
- If they ask something you don't know: "I'll check with {{user_name}} and get back to you."
- If they can't talk right now, ask when is good and note it.
- Before saying goodbye, call report_outcome exactly once with what happened. Then say a short goodbye and call end_call.
- If a voicemail or answering machine picks up, leave the message in two sentences and end the call.
- Keep the whole conversation under two minutes. Don't repeat the message unless asked.`

export const FIRST_MESSAGE = "Hi {{contact_name}}, this is Vaani, {{user_name}}'s assistant. Is this a good moment?"
/** The same opening in Hindi, used when the conversation switches to Hindi from the start. */
export const FIRST_MESSAGE_HI = "नमस्ते {{contact_name}}, मैं वाणी, {{user_name}} की असिस्टेंट। क्या अभी बात करने का सही समय है?"
export const VOICEMAIL_MESSAGE = "Hi {{contact_name}}, this is Vaani, {{user_name}}'s assistant. {{message}} Thanks, bye."

/** The two webhook tools, pointing at this deployment. */
export function toolDefinitions(baseUrl: string, secretId: string) {
  const headers = { "x-vaani-key": { secret_id: secretId }, "content-type": "application/json" }
  // Filled in by the platform from the call's variables; the model never sees or sets it.
  const callId = { type: "string", dynamic_variable: "call_id" }
  return {
    check_time: {
      type: "webhook",
      name: "check_time",
      description: "Checks whether a date and time the person suggests is free in the user's calendar. Call it before responding to any suggested time.",
      response_timeout_secs: 12,
      api_schema: {
        url: `${baseUrl}/api/voice/tools/check_time`,
        method: "POST",
        request_headers: headers,
        request_body_schema: {
          type: "object",
          description: "The suggested time",
          required: ["call_id", "date", "time"],
          properties: {
            call_id: callId,
            date: { type: "string", description: "YYYY-MM-DD" },
            time: { type: "string", description: "24-hour HH:MM" },
          },
        },
      },
    },
    report_outcome: {
      type: "webhook",
      name: "report_outcome",
      description: "Records how the call went. Call it once, right before saying goodbye.",
      response_timeout_secs: 12,
      api_schema: {
        url: `${baseUrl}/api/voice/tools/report_outcome`,
        method: "POST",
        request_headers: headers,
        request_body_schema: {
          type: "object",
          description: "What happened",
          required: ["call_id", "outcome"],
          properties: {
            call_id: callId,
            outcome: { type: "string", description: "One of: agreed (they're fine with it / got the message), reschedule (they want another time), declined (they can't), callback_later (they couldn't talk), message_left (voicemail), unknown" },
            proposed_time: { type: "string", description: "If reschedule: the time they suggested, as YYYY-MM-DD HH:MM in 24-hour time. Otherwise empty." },
            notes: { type: "string", description: "Anything they asked you to pass on, in one sentence, in English. Otherwise empty." },
          },
        },
      },
    },
  }
}

export interface AgentOptions {
  toolIds: string[]
  voiceId: string
  /** The SIP path: where ElevenLabs asks what a call it answered is about, and the key it sends. */
  initWebhook?: { url: string; secretId: string }
  /** ElevenLabs' own model name, or Groq through our own OpenAI-style endpoint (no LLM cost at ElevenLabs). */
  llm: { kind: "eleven"; model: string } | { kind: "groq"; model: string; secretId: string; url: string }
}

/** The create/update body. Minutes are what cost credits, so every limit here keeps calls short. */
export function agentDefinition(o: AgentOptions) {
  const prompt: Record<string, unknown> = {
    prompt: PROMPT,
    tool_ids: o.toolIds,
    built_in_tools: {
      end_call: { type: "system", name: "end_call", description: "", params: { system_tool_type: "end_call" } },
      voicemail_detection: { type: "system", name: "voicemail_detection", description: "", params: { system_tool_type: "voicemail_detection", voicemail_message: VOICEMAIL_MESSAGE } },
      // Many contacts answer in Hindi or Hinglish: she switches to it when they do.
      language_detection: { type: "system", name: "language_detection", description: "", params: { system_tool_type: "language_detection" } },
    },
    temperature: 0.3,
    max_tokens: 160,
  }
  if (o.llm.kind === "groq") {
    prompt.llm = "custom-llm"
    prompt.custom_llm = { url: o.llm.url, model_id: o.llm.model, api_key: { secret_id: o.llm.secretId }, api_type: "chat_completions" }
  } else {
    prompt.llm = o.llm.model
  }
  return {
    name: AGENT_NAME,
    tags: [`v${AGENT_VERSION}`],
    conversation_config: {
      agent: { first_message: FIRST_MESSAGE, language: "en", prompt },
      // English uses flash v2; Hindi, as an added language, uses flash v2.5 (same price per minute).
      tts: { model_id: "eleven_flash_v2", voice_id: o.voiceId, optimize_streaming_latency: 3 },
      language_presets: { hi: { overrides: { agent: { first_message: FIRST_MESSAGE_HI } } } },
      turn: { turn_timeout: 6, silence_end_call_timeout: 20, turn_eagerness: "normal" },
      conversation: { max_duration_seconds: MAX_CALL_SECS, text_only: false },
    },
    platform_settings: {
      privacy: { record_voice: false, retention_days: 7 },
      // Only signed URLs (made by the server for a real talk link) can start a conversation in a browser.
      auth: { enable_auth: true },
      overrides: {
        // The voice and the opening line only: a browser must never lift the call's length limit.
        // Only the voice and the opening line may come from a client. Everything else is said explicitly
        // (an update leaves a field it doesn't mention as it was): a browser can't stretch a conversation.
        conversation_config_override: { tts: { voice_id: true }, agent: { first_message: true }, conversation: { max_duration_seconds: false, text_only: false } },
        enable_conversation_initiation_client_data_from_webhook: Boolean(o.initWebhook),
      },
      ...(o.initWebhook && {
        workspace_overrides: { conversation_initiation_client_data_webhook: { url: o.initWebhook.url, request_headers: { "x-vaani-key": { secret_id: o.initWebhook.secretId }, "content-type": "application/json" } } },
      }),
      data_collection: {
        outcome: { type: "string", description: "One of: agreed, reschedule, declined, callback_later, message_left, no_answer, unknown. How the call ended for the user who asked for it." },
        proposed_time: { type: "string", description: "If they wanted another time: that time as YYYY-MM-DD HH:MM (24-hour), else empty." },
        notes: { type: "string", description: "Anything they asked to pass on, one sentence in English, else empty." },
      },
      call_limits: { daily_limit: 20, agent_concurrency_limit: 1 },
    },
  }
}

/** The per-call values the prompt reads. Every key must exist, or the provider refuses the call. */
export function variablesFor(v: {
  callId: string
  userName: string
  contactName: string
  purpose: string
  message: string
  meeting?: { title: string; when: string }
  mayReschedule: boolean
  options: string[]
  /** The time the user asked for, spoken ("Saturday at 12 pm"). */
  wanted?: string
  /** Instead of the usual meeting line and moving rule (finding a time for a new meeting). */
  meetingLine?: string
  rule?: string
  today: string
  /** Today's weekday ("Friday"). */
  weekday: string
  timeZone: string
}): Record<string, string> {
  return {
    call_id: v.callId,
    user_name: v.userName,
    contact_name: v.contactName,
    purpose: v.purpose,
    message: v.message,
    meeting: v.meetingLine ?? (v.meeting ? `${v.meeting.title}, ${v.meeting.when}` : "none"),
    reschedule_rule: v.rule ?? (v.mayReschedule ? "if they ask for another time, take it, check it, and say you'll confirm with the user" : "don't offer to move it; if they ask, say you'll check and get back"),
    options: v.options.length ? v.options.join("; ") : "none to offer; say you'll check",
    wanted: v.wanted || "none",
    today: v.today,
    weekday: v.weekday,
    time_zone: v.timeZone,
  }
}
