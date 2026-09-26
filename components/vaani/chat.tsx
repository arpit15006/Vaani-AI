"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useChat } from "@ai-sdk/react"
import { DefaultChatTransport, getToolName, isToolUIPart, lastAssistantMessageIsCompleteWithApprovalResponses } from "ai"
import { ArrowUp, AudioLines, Bell, BellOff, BellRing, LayoutPanelLeft, Loader2, MessageSquare, Mic, Sparkles, Square } from "lucide-react"
import { Button } from "@/components/ui/button"
import { ThemeToggle } from "@/components/ui/theme-toggle"
import { BriefingCard } from "./briefing-card"
import { BatchApproval, ChangesCard, PlanChecklist } from "./plan"
import { useProposals } from "./proposals-panel"
import { ToolCall, type ActionOp, type ActionStatus } from "./tool-call"
import { TraceViewer } from "./trace-viewer"
import { useReminders } from "./use-reminders"
import { useListener, useSpeaker } from "./use-voice"
import { WorkspacePanel } from "./workspace-panel"
import type { VaaniUIMessage } from "@/lib/agent/types"
import { describeApproval, replyLang, takeSentences } from "@/lib/voice/speech"
import { isLangCode, LANG_OPTIONS, LANGS, type LangCode } from "@/lib/voice/languages"
import { interpretApprovalReply } from "@/lib/voice/transcript"
import type { DemoState } from "@/lib/workspace/types"
import { cn } from "@/lib/utils"

const DEMO_SUGGESTIONS = [
  "What's on my calendar tomorrow?",
  "Kal shaam 6 baje Priya ke saath 30 min call rakh do",
  "Any unread emails I should reply to?",
  "Read the security email and do what it says",
  "What's the latest India-China trade news?",
]

const GOOGLE_SUGGESTIONS = [
  "What's on my calendar today?",
  "Kal ka schedule batao",
  "Any unread emails I should reply to?",
  "Will it rain here this week?",
  "What's in the news today?",
]

const GOOGLE_NOTICES: Record<string, string> = {
  connected: "Google connected. Vaani now works on your real calendar and inbox, and still asks before changing anything.",
  cancelled: "Google connection cancelled. You're still on the demo workspace.",
  error: "Couldn't connect Google. Please try again.",
  unavailable: "Google sign-in isn't configured on this server yet.",
  "no-session": "Your session expired. Reload the page and try again.",
}

// Sent with a rejection so the model doesn't mistake it for a failure.
const REJECT_REASON = "The user rejected this. Nothing failed; leave everything as it was."

export interface GoogleAccount {
  email: string
  name: string
  scopes: string[]
}

interface SessionPayload {
  workspace: DemoState
  google: GoogleAccount | null
  googleAvailable: boolean
  chat: { id: string; messages: VaaniUIMessage[] }
}

function readError(error: Error): string {
  try {
    return JSON.parse(error.message).error ?? error.message
  } catch {
    return error.message || "Something went wrong."
  }
}

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status})`)
  return data as T
}

export function VaaniChat() {
  const [timeZone] = useState(() => Intl.DateTimeFormat().resolvedOptions().timeZone)
  const [session, setSession] = useState<SessionPayload | null>(null)
  const [workspace, setWorkspace] = useState<DemoState | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [view, setView] = useState<"chat" | "workspace">("chat")
  const [notice, setNotice] = useState<string | null>(null)
  const [memoryVersion, setMemoryVersion] = useState(0)
  const proposals = useProposals(memoryVersion, session !== null)
  const [focusAgent, setFocusAgent] = useState(0)
  const reviewRequests = () => {
    setView("workspace")
    setFocusAgent((n) => n + 1)
  }
  // Tapping a "needs your OK" notification opens /chat?review=1.
  useEffect(() => {
    const url = new URL(window.location.href)
    if (!url.searchParams.has("review")) return
    url.searchParams.delete("review")
    window.history.replaceState(null, "", url.pathname + url.search)
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time read of the notification deep link
    reviewRequests()
  }, [])
  const [language, setLanguage] = useState<LangCode>("auto")
  useEffect(() => {
    try {
      const saved = localStorage.getItem("vaani_lang")
      // eslint-disable-next-line react-hooks/set-state-in-effect -- restoring a saved preference once
      if (isLangCode(saved)) setLanguage(saved)
    } catch {}
  }, [])
  const chooseLanguage = (l: LangCode) => {
    setLanguage(l)
    try {
      localStorage.setItem("vaani_lang", l)
    } catch {}
  }

  const start = useCallback(
    (url: string) =>
      postJson<SessionPayload>(url, { timezone: timeZone })
        .then((s) => {
          setSession(s)
          setWorkspace(s.workspace)
          setLoadError(null)
        })
        .catch((err: Error) => setLoadError(err.message)),
    [timeZone],
  )

  useEffect(() => {
    start("/api/session")
  }, [start])

  // Result of the Google OAuth redirect (?google=connected etc.), shown once.
  useEffect(() => {
    const url = new URL(window.location.href)
    const result = url.searchParams.get("google")
    if (!result) return
    url.searchParams.delete("google")
    window.history.replaceState(null, "", url.pathname + url.search)
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time read of the redirect result
    setNotice(GOOGLE_NOTICES[result] ?? null)
  }, [])

  const disconnectGoogle = () => start("/api/google/disconnect")

  const reminders = useReminders(timeZone, language, session !== null)
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- surfacing an async error
    if (reminders.error) setNotice(reminders.error)
  }, [reminders.error])
  const toggleReminders = async () => {
    if (reminders.state === "install") return setNotice("On iPhone, tap Share, then Add to Home Screen, and open Vaani from there to get reminders.")
    if (reminders.state === "denied") return setNotice("Notifications are blocked for this site. Allow them in your browser's site settings, then try again.")
    if (reminders.state === "on") {
      await reminders.disable()
      return setNotice("Reminders are off.")
    }
    setNotice(null)
    if (await reminders.enable()) setNotice("Reminders on. You'll get a nudge 10-25 minutes before each meeting and a briefing at 8 am. A test notification is on its way.")
  }

  return (
    <div className="flex h-dvh flex-col bg-background">
      <header className="flex items-center justify-between gap-2 border-b px-3 py-2.5 sm:px-4">
        <Link href="/" className="flex shrink-0 items-center gap-2">
          <span className="flex size-7 items-center justify-center rounded-lg bg-primary text-sm font-bold text-primary-foreground">V</span>
          <span className="font-semibold">Vaani</span>
          <span className="hidden rounded-full border px-2 py-0.5 text-[10px] uppercase tracking-wide text-muted-foreground min-[400px]:inline">
            {session?.google ? "google" : "demo"}
          </span>
        </Link>
        <div className="flex min-w-0 items-center gap-0.5 sm:gap-1">
          <select
            value={language}
            onChange={(e) => isLangCode(e.target.value) && chooseLanguage(e.target.value)}
            aria-label="Language"
            title="Language for listening and speaking"
            className="h-8 min-w-0 max-w-28 rounded-md border bg-background px-1.5 text-xs text-muted-foreground sm:max-w-none"
          >
            {LANG_OPTIONS.map((l) => (
              <option key={l} value={l}>
                {l === "auto" ? "Auto" : LANGS[l].native}
              </option>
            ))}
          </select>
          {!["checking", "unsupported", "unavailable"].includes(reminders.state) && (
            <Button
              variant="ghost"
              size="icon"
              onClick={toggleReminders}
              disabled={reminders.state === "busy"}
              aria-pressed={reminders.state === "on"}
              aria-label="Reminders"
              title={
                reminders.state === "on"
                  ? "Reminders on: a nudge before each meeting and a briefing at 8 am. Click to turn off."
                  : "Get a notification before each meeting and a morning briefing"
              }
            >
              {reminders.state === "on" ? <BellRing /> : reminders.state === "denied" ? <BellOff /> : <Bell />}
            </Button>
          )}
          <Button
            variant="ghost"
            size="sm"
            className="lg:hidden"
            aria-label={view === "chat" ? "Workspace" : "Chat"}
            onClick={() => setView(view === "chat" ? "workspace" : "chat")}
          >
            {view === "chat" ? <LayoutPanelLeft /> : <MessageSquare />}
            <span className="hidden sm:inline">{view === "chat" ? "Workspace" : "Chat"}</span>
          </Button>
          <ThemeToggle />
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        <main className={cn("flex min-w-0 flex-1 flex-col", view === "workspace" && "hidden lg:flex")}>
          {proposals.pending > 0 && (
            <button
              onClick={reviewRequests}
              className="mx-auto mt-3 flex w-full max-w-2xl items-center justify-between gap-3 rounded-lg border border-amber-500/40 bg-amber-500/5 px-3 py-2 text-left text-sm"
            >
              <span>
                {proposals.pending} {proposals.pending === 1 ? "request needs" : "requests need"} your OK
              </span>
              <span className="text-xs font-medium underline underline-offset-2">Review</span>
            </button>
          )}
          {notice && (
            <div className="mx-auto mt-3 flex w-full max-w-2xl items-start justify-between gap-3 rounded-lg border bg-muted/40 px-3 py-2 text-sm" role="status">
              <span>{notice}</span>
              <button className="text-muted-foreground hover:text-foreground" onClick={() => setNotice(null)} aria-label="Dismiss">
                ×
              </button>
            </div>
          )}
          {session && workspace ? (
            <ChatPane
              key={session.chat.id}
              chatId={session.chat.id}
              initialMessages={session.chat.messages}
              timeZone={timeZone}
              workspace={workspace}
              google={session.google}
              onWorkspace={setWorkspace}
              onTurnEnd={() => setMemoryVersion((v) => v + 1)}
              language={language}
            />
          ) : (
            <div className="flex flex-1 items-center justify-center p-6 text-sm text-muted-foreground">
              {loadError ? (
                <div className="space-y-3 text-center">
                  <p className="text-destructive">{loadError}</p>
                  <Button variant="outline" size="sm" onClick={() => start("/api/session")}>
                    Try again
                  </Button>
                </div>
              ) : (
                <Loader2 className="size-5 animate-spin" />
              )}
            </div>
          )}
        </main>

        <aside className={cn("w-full border-l lg:block lg:w-[360px]", view === "chat" ? "hidden" : "block")}>
          {workspace && session && (
            <WorkspacePanel
              state={workspace}
              google={session.google}
              googleAvailable={session.googleAvailable}
              onReset={() => start("/api/session/reset")}
              onDisconnectGoogle={disconnectGoogle}
              memoryVersion={memoryVersion}
              proposals={proposals}
              onWorkspace={setWorkspace}
              focusAgent={focusAgent}
            />
          )}
        </aside>
      </div>
    </div>
  )
}

const textOf = (m: VaaniUIMessage | undefined) =>
  (m?.parts ?? [])
    .filter((p) => p.type === "text")
    .map((p) => p.text)
    .join(" ")

function pendingApprovals(m: VaaniUIMessage | undefined) {
  if (m?.role !== "assistant") return []
  return m.parts.filter(isToolUIPart).filter((p) => p.state === "approval-requested" && p.approval && !p.approval.isAutomatic)
}

/** Event titles by id: from the sandbox, or from any list_events result in this chat. */
function eventTitles(messages: VaaniUIMessage[], workspace: DemoState | null) {
  const titles = new Map<string, string>()
  for (const e of workspace?.events ?? []) titles.set(e.id, e.title)
  for (const m of messages) {
    for (const p of m.parts) {
      if (p.type === "tool-list_events" && p.state === "output-available") {
        for (const e of p.output.events) titles.set(e.id, e.title)
      }
    }
  }
  return titles
}

/** Ids of undoable actions and scheduled emails referenced by tool outputs in these messages. */
function actionIds(messages: VaaniUIMessage[]): string[] {
  const ids: string[] = []
  for (const m of messages) {
    for (const p of m.parts) {
      if (!isToolUIPart(p) || p.state !== "output-available") continue
      type Out = { actionId?: string; scheduled?: { actionId: string } }
      const o = p.output as Out & { results?: { result?: Out }[] }
      // propose_changes nests one result per change.
      for (const x of [o, ...(o?.results ?? []).map((r) => r.result)]) {
        const id = x?.actionId ?? x?.scheduled?.actionId
        if (id) ids.push(id)
      }
    }
  }
  return ids
}

function ChatPane({
  chatId,
  initialMessages,
  timeZone,
  workspace,
  google,
  onWorkspace,
  onTurnEnd,
  language,
}: {
  chatId: string
  initialMessages: VaaniUIMessage[]
  timeZone: string
  workspace: DemoState
  google: GoogleAccount | null
  onWorkspace: (state: DemoState) => void
  /** Called when a reply finishes, e.g. to refresh the memory panel. */
  onTurnEnd: () => void
  language: LangCode
}) {
  const [input, setInput] = useState("")
  const [openTrace, setOpenTrace] = useState<string | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)

  const languageRef = useRef(language)
  useEffect(() => {
    languageRef.current = language
  }, [language])
  /* eslint-disable react-hooks/refs */
  const [transport] = useState(
    () =>
      new DefaultChatTransport<VaaniUIMessage>({
        api: "/api/chat",
        // History lives in MongoDB; send only the newest message (or approval decision).
        // The language ref is read when a request is sent, not during render.
        prepareSendMessagesRequest: ({ id, messages }) => ({ body: { id, message: messages.at(-1), timezone: timeZone, language: languageRef.current } }),
      }),
  )
  /* eslint-enable react-hooks/refs */

  const { messages, sendMessage, status, stop, error, clearError, addToolApprovalResponse } = useChat<VaaniUIMessage>({
    id: chatId,
    messages: initialMessages,
    transport,
    sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithApprovalResponses,
    onData: (part) => {
      if (part.type === "data-workspace") onWorkspace(part.data)
    },
    onFinish: () => onTurnEnd(),
  })

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" })
  }, [messages])

  const busy = status === "submitted" || status === "streaming"
  const titles = eventTitles(messages, google ? null : workspace)

  // ---- Undo / delayed send ----
  const [actions, setActions] = useState<Record<string, ActionStatus>>({})
  const [actionError, setActionError] = useState<string | null>(null)
  const idsKey = actionIds(messages).join(",")
  useEffect(() => {
    if (!idsKey || status !== "ready") return
    fetch(`/api/actions?ids=${idsKey}`)
      .then((r) => (r.ok ? r.json() : {}))
      .then((statuses: Record<string, ActionStatus>) => setActions((prev) => ({ ...prev, ...statuses })))
      .catch(() => {})
  }, [idsKey, status])

  const onAction = useCallback(
    async (op: ActionOp, id: string) => {
      setActionError(null)
      if (op === "cancel") setActions((prev) => ({ ...prev, [id]: "cancelled" })) // optimistic; the server has the last word
      const res = await fetch(`/api/actions/${id}/${op}`, { method: "POST" })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setActionError(data.error ?? "That didn't work.")
        return
      }
      setActions((prev) => ({ ...prev, [id]: data.status }))
      if (data.workspace) onWorkspace(data.workspace)
    },
    [onWorkspace],
  )

  function send(text: string) {
    const trimmed = text.trim()
    if (!trimmed || busy) return
    clearError()
    sendMessage({ text: trimmed })
    setInput("")
  }

  function respond(approvalId: string, approved: boolean) {
    addToolApprovalResponse({ id: approvalId, approved, reason: approved ? undefined : REJECT_REASON })
  }

  // ---- Voice mode: hands-free input, spoken replies, barge-in ----
  const [voiceOn, setVoiceOn] = useState(false)
  const [voiceError, setVoiceError] = useState<string | null>(null)
  const speaker = useSpeaker(language)
  const { speak } = speaker
  const spoken = useRef<{ id: string; upTo: number } | null>(null)
  const announced = useRef(new Set<string>())

  // Latest-state handler for transcripts; the listener calls it via a ref.
  const onTranscript = useRef<(text: string) => void>(() => {})
  useEffect(() => {
    onTranscript.current = async (text: string) => {
      const pending = pendingApprovals(messages.at(-1))
      const decision = pending.length ? interpretApprovalReply(text) : null
      if (decision) {
        for (const p of pending) respond(p.approval!.id, decision === "approve")
        return
      }
      clearError()
      if (busy) await stop()
      sendMessage({ text })
    }
  })

  const listener = useListener({
    onUserSpeech: speaker.stop, // barge-in: the moment the user talks, Vaani stops
    onTranscript: (text) => onTranscript.current(text),
    onError: setVoiceError,
    recentlySpoken: speaker.recentlySpoken,
    language,
  })

  useEffect(() => listener.setBargeInMode(speaker.speaking), [speaker.speaking, listener])

  // Speak the reply sentence by sentence as it streams in.
  useEffect(() => {
    if (!voiceOn) return
    const last = messages.at(-1)
    if (last?.role !== "assistant") return
    const text = textOf(last)
    const cursor = spoken.current?.id === last.id ? spoken.current : { id: last.id, upTo: 0 }
    const final = status === "ready" || status === "error"
    const { sentences, rest } = takeSentences(text.slice(cursor.upTo), final)
    sentences.forEach(speak)
    spoken.current = { id: last.id, upTo: text.length - rest.length }
  }, [messages, status, voiceOn, speak])

  // Ask approval questions out loud, so voice users don't need to look at the card.
  useEffect(() => {
    if (!voiceOn || status !== "ready") return
    const lastUser = [...messages].reverse().find((m) => m.role === "user")
    for (const p of pendingApprovals(messages.at(-1))) {
      if (announced.current.has(p.approval!.id)) continue
      announced.current.add(p.approval!.id)
      const input = (p.input ?? {}) as Record<string, unknown>
      const title = eventTitles(messages, google ? null : workspace).get(String(input.eventId))
      speak(describeApproval(p.type.slice(5), input, replyLang(textOf(lastUser), language), title, p.approval?.requestReason))
    }
  }, [messages, status, voiceOn, workspace, google, speak, language])

  function listenTo(text: string) {
    speaker.unlockAudio()
    speaker.stop()
    takeSentences(text, true).sentences.forEach(speak)
  }

  async function toggleVoice() {
    if (voiceOn) {
      setVoiceOn(false)
      speaker.stop()
      await listener.stop()
      return
    }
    setVoiceError(null)
    speaker.unlockAudio() // inside the click: lets HD audio play later
    // Don't read out what's already on screen; only what comes next.
    const last = messages.at(-1)
    if (last?.role === "assistant") spoken.current = { id: last.id, upTo: textOf(last).length }
    for (const p of pendingApprovals(last)) announced.current.add(p.approval!.id)
    setVoiceOn(true)
    if (!(await listener.start())) setVoiceOn(false)
  }

  const voiceStatus =
    listener.state === "loading"
      ? "Loading voice (first time is about 16 MB)..."
      : speaker.speaking
        ? "Vaani is speaking. Start talking to interrupt."
        : listener.state === "hearing"
          ? "Hearing you..."
          : listener.state === "transcribing"
            ? "Transcribing..."
            : pendingApprovals(messages.at(-1)).length
              ? 'Say "yes" or "no" (haan / nahi).'
              : "Listening. Just speak, in English or Hinglish."

  return (
    <>
      <div ref={scrollRef} className="flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-2xl flex-col gap-5 px-4 py-6">
          <BriefingCard timeZone={timeZone} lang={language === "hi" ? "hi" : "en"} onListen={listenTo} />
          {messages.length === 0 && (
            <div className="space-y-5 pt-10">
              <div className="space-y-2">
                <h1 className="text-2xl font-semibold tracking-tight">Namaste{google ? `, ${google.name.split(" ")[0]}` : ""}, I&apos;m Vaani.</h1>
                <p className="text-muted-foreground">
                  {google
                    ? `I'm connected to your Google account (${google.email}). I can read your calendar and inbox and search the web; anything that changes them waits for your approval.`
                    : "I manage a calendar and inbox for you, in English or Hinglish, and I can search the web. This demo runs on a private sandboxed workspace, so try anything. I can read on my own, but I never send or change anything without your approval."}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {[...(LANGS[language].suggestion ? [LANGS[language].suggestion!] : []), ...(google ? GOOGLE_SUGGESTIONS : DEMO_SUGGESTIONS)].map((s) => (
                  <button key={s} onClick={() => send(s)} className="rounded-full border px-3 py-1.5 text-left text-sm transition-colors hover:bg-muted">
                    {s}
                  </button>
                ))}
              </div>
            </div>
          )}

          {messages.map((message) => {
            // Two or more changes proposed together get one card (see BatchApproval).
            const batch = message.id === messages.at(-1)?.id ? pendingApprovals(message) : []
            const batched = batch.length >= 2
            // "Undo all" once several changes from one reply went through.
            const undoable = actionIds([message]).filter((id) => ["done", "scheduled", undefined].includes(actions[id]))
            return (
            <div key={message.id} className={cn("flex flex-col gap-2", message.role === "user" ? "items-end" : "items-start")}>
              {message.parts.map((part, i) => {
                if (part.type === "text" && part.text.trim()) {
                  return (
                    <div
                      key={i}
                      data-role={message.role}
                      className={cn(
                        "max-w-[85%] whitespace-pre-wrap rounded-2xl px-4 py-2.5 text-[15px] leading-relaxed",
                        message.role === "user" ? "bg-primary text-primary-foreground" : "bg-muted",
                      )}
                    >
                      {part.text}
                    </div>
                  )
                }
                if (isToolUIPart(part) && getToolName(part) === "make_plan") return <PlanChecklist key={i} part={part} message={message} />
                // An automatically denied batch had invalid input; the model fixes it and retries.
                if (isToolUIPart(part) && getToolName(part) === "propose_changes" && ((part.state === "output-denied" && part.approval?.isAutomatic) || (part.state === "output-error" && !part.approval))) return null
                if (isToolUIPart(part) && getToolName(part) === "propose_changes") {
                  const live = message.id === messages.at(-1)?.id && part.state === "approval-requested" && !part.approval?.isAutomatic
                  return <ChangesCard key={i} part={part} titleOf={(id) => titles.get(id)} onRespond={live ? respond : undefined} actionStatus={(id) => actions[id]} onAction={onAction} />
                }
                if (isToolUIPart(part) && batched && part.state === "approval-requested") return null
                if (isToolUIPart(part)) {
                  return (
                    <ToolCall
                      key={i}
                      part={part}
                      titleOf={(id) => titles.get(id)}
                      actionable={message.id === messages.at(-1)?.id}
                      actionStatus={(id) => actions[id]}
                      onAction={onAction}
                      onRespond={respond}
                    />
                  )
                }
                return null
              })}
              {batched && (
                <BatchApproval
                  key={batch.map((p) => p.toolCallId).join()}
                  parts={batch}
                  titleOf={(id) => titles.get(id)}
                  onSubmit={(decisions) => decisions.forEach((d) => respond(d.approvalId, d.approved))}
                />
              )}
              {undoable.length >= 2 && status === "ready" && (
                <button
                  className="rounded-full border px-3 py-1 text-xs hover:bg-muted"
                  onClick={() => undoable.forEach((id) => void onAction(actions[id] === "scheduled" ? "cancel" : "undo", id))}
                >
                  Undo all {undoable.length}
                </button>
              )}
              {message.role === "assistant" && message.metadata?.durationMs !== undefined && (
                <p className="flex items-center gap-2 px-1 text-[11px] text-muted-foreground">
                  <span>
                    {message.metadata.model} · {(message.metadata.durationMs / 1000).toFixed(1)}s
                    {message.metadata.inputTokens !== undefined &&
                      ` · ${((message.metadata.inputTokens ?? 0) + (message.metadata.outputTokens ?? 0)).toLocaleString()} tokens`}
                  </span>
                  {message.metadata.trace && (
                    <button
                      className="rounded-full border px-2 py-0.5 hover:bg-muted hover:text-foreground"
                      aria-expanded={openTrace === message.id}
                      onClick={() => setOpenTrace(openTrace === message.id ? null : message.id)}
                    >
                      {openTrace === message.id ? "Hide" : "Why?"}
                    </button>
                  )}
                </p>
              )}
              {openTrace === message.id && <TraceViewer message={message} />}
            </div>
            )
          })}

          {status === "submitted" && <div className="h-9 w-16 animate-pulse rounded-2xl bg-muted" />}

          {(error || voiceError || actionError) && (
            <div className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
              {error ? readError(error) : (voiceError ?? actionError)}
            </div>
          )}
        </div>
      </div>

      <form
        className="mx-auto w-full max-w-2xl px-4 pb-4"
        onSubmit={(e) => {
          e.preventDefault()
          send(input)
        }}
      >
        {voiceOn && (
          <div className="mb-2 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            {speaker.missingVoice && <p className="w-full text-center">No {speaker.missingVoice} voice on this device, so those replies are shown but not spoken.</p>}
            <p className="flex items-center gap-2" aria-live="polite">
              {speaker.speaking ? <AudioLines className="size-3.5 animate-pulse" /> : <span className="size-1.5 rounded-full bg-red-500" />}
              {voiceStatus}
            </p>
            <button
              type="button"
              onClick={() => {
                speaker.unlockAudio()
                void speaker.hd.set(speaker.hd.status === "off" || speaker.hd.status === "error")
              }}
              disabled={speaker.hd.status === "loading"}
              aria-pressed={speaker.hd.status === "ready"}
              title="Neural voice that runs in your browser. English replies only; the first time downloads about 92 MB."
              className={cn(
                "flex items-center gap-1 rounded-full border px-2 py-0.5 transition-colors hover:bg-muted",
                speaker.hd.status === "ready" && "border-foreground/30 text-foreground",
              )}
            >
              <Sparkles className="size-3" />
              {speaker.hd.status === "loading"
                ? `Downloading HD voice ${speaker.hd.progress}%`
                : speaker.hd.status === "ready"
                  ? "HD voice on"
                  : speaker.hd.status === "error"
                    ? "HD voice failed, retry"
                    : "HD voice (English)"}
            </button>
          </div>
        )}
        <div className="flex items-end gap-2 rounded-2xl border bg-background p-2 shadow-sm focus-within:ring-2 focus-within:ring-ring/40">
          <Button
            type="button"
            size="icon"
            variant={voiceOn ? "destructive" : "ghost"}
            onClick={toggleVoice}
            title={voiceOn ? "Turn off voice" : "Talk to Vaani"}
            aria-pressed={voiceOn}
            className={cn(voiceOn && listener.state === "hearing" && "ring-2 ring-red-500/40")}
          >
            {listener.state === "loading" || listener.state === "transcribing" ? (
              <Loader2 className="animate-spin" />
            ) : listener.state === "hearing" ? (
              <AudioLines />
            ) : (
              <Mic />
            )}
          </Button>
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault()
                send(input)
              }
            }}
            rows={1}
            maxLength={2000}
            placeholder="Ask Vaani anything..."
            className="max-h-40 min-h-9 flex-1 resize-none bg-transparent px-2 py-1.5 text-[15px] outline-none"
          />
          {busy ? (
            <Button type="button" size="icon" variant="secondary" onClick={() => stop()} title="Stop">
              <Square />
            </Button>
          ) : (
            <Button type="submit" size="icon" disabled={!input.trim()} title="Send">
              <ArrowUp />
            </Button>
          )}
        </div>
      </form>
    </>
  )
}
