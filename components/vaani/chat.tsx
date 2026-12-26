"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { useChat } from "@ai-sdk/react"
import { DefaultChatTransport, getToolName, isToolUIPart, lastAssistantMessageIsCompleteWithApprovalResponses } from "ai"
import { ArrowDown, ArrowUp, AudioLines, Undo2, CalendarDays, CloudSun, Globe, Mail, ShieldCheck, SquarePen, X, LayoutPanelLeft, Loader2, MessageSquare, Mic, PanelRightClose, PanelRightOpen, Sparkles, Square } from "lucide-react"
import { Button } from "@/components/ui/button"
import { ThemeToggle } from "@/components/ui/theme-toggle"
import { UpdatesBell } from "./updates-bell"
import { SantaHat, Snowfall, SnowToggle } from "./snowfall"
import { AskGallery } from "./ask-gallery"
import { COMPOSE_EVENT } from "./result-cards"
import { GoogleConnectPill } from "./google-connect"
import { BriefingCard } from "./briefing-card"
import { VaaniHeroOrb, VaaniMark, VaaniOrb } from "./brand"
import { MessageActions } from "./message-actions"
import { RichText } from "./rich-text"
import { BatchApproval, ChangesCard, PlanChecklist } from "./plan"
import { useProposals } from "./proposals-panel"
import { ToolCall, type ActionOp, type ActionStatus } from "./tool-call"
import { TraceViewer } from "./trace-viewer"
import { useReminders } from "./use-reminders"
import { useListener, useSpeaker } from "./use-voice"
import { streamingSupported, useStreamingListener } from "./use-streaming-listener"
import { LiveOverlay, type LiveApproval, type LivePhase } from "./live-overlay"
import { RealisticVoicePicker } from "./realistic-voice-picker"
import { WorkspacePanel } from "./workspace-panel"
import type { VaaniUIMessage } from "@/lib/agent/types"
import { describeApproval, replyLang, takeSentences } from "@/lib/voice/speech"
import { takeSpeakable, vocabularyFrom } from "@/lib/voice/streaming"
import { describeProposal, isWriteTool } from "@/lib/agent/describe"
import { closeAllWhatsAppTabs, openWhatsAppTab, wantsWhatsApp } from "@/lib/whatsapp-window"
import { TOOL_LABELS } from "@/lib/agent/tool-labels"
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

/** An icon for a suggested prompt, from what it's about. */
function suggestionIcon(text: string) {
  const t = text.toLowerCase()
  if (/security|phishing|verify/.test(t)) return ShieldCheck
  if (/email|inbox|reply|mail/.test(t)) return Mail
  if (/rain|weather|mausam/.test(t)) return CloudSun
  if (/news|latest|trade/.test(t)) return Globe
  if (/calendar|schedule|kal|call|meeting|[\u0900-\u0DFF]/.test(t)) return CalendarDays
  return Sparkles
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

// What fetch throws when the network is down: Chrome, Firefox, Safari.
const NETWORK_ERROR = /failed to fetch|networkerror|load failed|network request failed|err_internet_disconnected/i
const OFFLINE_MESSAGE = "Couldn't reach Vaani. Check your connection and try again."

function readError(error: Error): string {
  let message = error.message
  try {
    message = JSON.parse(error.message).error ?? error.message
  } catch {}
  if (!message) return "Something went wrong. Please try again."
  return NETWORK_ERROR.test(message) ? OFFLINE_MESSAGE : message
}

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => {
    throw new Error(OFFLINE_MESSAGE)
  })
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
  // Desktop only: the workspace panel can be folded away so the chat gets the full width.
  const [panelOpen, setPanelOpen] = useState(true)
  useEffect(() => {
    try {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- restoring a saved preference once
      if (localStorage.getItem("vaani_panel") === "closed") setPanelOpen(false)
    } catch {}
  }, [])
  const showPanel = (open: boolean) => {
    setPanelOpen(open)
    try {
      localStorage.setItem("vaani_panel", open ? "open" : "closed")
    } catch {}
  }
  const [notice, setNotice] = useState<string | null>(null)
  const [memoryVersion, setMemoryVersion] = useState(0)
  const proposals = useProposals(memoryVersion, session !== null)
  const [focusAgent, setFocusAgent] = useState(0)
  const [agentTab, setAgentTab] = useState<"today" | "settings">("today")
  const openAgent = (tab: "today" | "settings") => {
    setAgentTab(tab)
    setView("workspace")
    showPanel(true)
    setFocusAgent((n) => n + 1)
  }
  const reviewRequests = () => openAgent("today")
  // Tapping a "needs your OK" notification opens /chat?review=1.
  useEffect(() => {
    const url = new URL(window.location.href)
    if (!url.searchParams.has("review")) return
    url.searchParams.delete("review")
    url.searchParams.delete("proposal")
    window.history.replaceState(null, "", url.pathname + url.search)
    // One-time read of the notification deep link: open the panel on the Agent tab (not saved as a preference).
    // eslint-disable-next-line react-hooks/set-state-in-effect -- see above
    setView("workspace")
    setPanelOpen(true)
    setFocusAgent((n) => n + 1)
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

  const loaded = useRef(false)
  useEffect(() => {
    loaded.current = session !== null
  }, [session])
  // Bumped on every load from the server, so the chat remounts with the server's copy
  // even when the chat id is the same (e.g. "Reload chat" after an error).
  const [epoch, setEpoch] = useState(0)
  const start = useCallback(
    (url: string) =>
      postJson<SessionPayload>(url, { timezone: timeZone })
        .then((s) => {
          setSession(s)
          setWorkspace(s.workspace)
          setLoadError(null)
          setEpoch((n) => n + 1)
        })
        .catch((err: Error) => {
          setLoadError(err.message)
          // A failed reset or reload keeps the chat on screen and says why; only a first load shows the full-page error.
          if (loaded.current) setNotice(err.message)
        }),
    [timeZone],
  )

  /** A fresh conversation; the server starts storing it with its first message. */
  const newChat = () => {
    setSession((s) => (s ? { ...s, chat: { id: crypto.randomUUID(), messages: [] } } : s))
    setView("chat")
  }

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
    <div data-snow-stage className="app-backdrop relative flex h-dvh flex-col pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)]">
      <div aria-hidden className="app-grid pointer-events-none absolute inset-x-0 top-0 h-80" />
      {/* December 1 to January 6: snow that settles on the ledges marked data-snow-ledge, and its visitors; above the chat, below the live overlay. */}
      <Snowfall />
      <a href="#composer" className="sr-only z-50 rounded-full bg-background px-3 py-2 text-sm font-medium shadow focus:not-sr-only focus:absolute focus:top-2 focus:left-2">
        Skip to message box
      </a>

      <header className="relative z-10 flex min-h-14 shrink-0 items-center justify-between gap-2 border-b border-border/60 bg-background/70 px-3 pt-[env(safe-area-inset-top)] backdrop-blur-xl sm:px-5">
        <Link href="/" aria-label="Vaani home" className="flex shrink-0 items-center gap-2.5 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-4">
          <VaaniMark className="size-7" />
          {/* The wordmark gives way on the narrowest phones, so the header controls keep their size. */}
          <span className="hidden font-[family-name:var(--font-orbitron)] text-lg font-extrabold tracking-tight min-[400px]:inline">Vaani</span>
          <span className="hidden items-center gap-1.5 rounded-full border border-border/70 bg-background/60 px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground min-[420px]:inline-flex">
            <span className={cn("size-1.5 rounded-full", session?.google ? "bg-emerald-500" : "bg-amber-500")} />
            {session?.google ? "Google" : "Demo"}
          </span>
        </Link>
        <div className="flex min-w-0 items-center gap-1.5">
          {session && !session.google && session.googleAvailable && <GoogleConnectPill />}
          <select
            value={language}
            onChange={(e) => isLangCode(e.target.value) && chooseLanguage(e.target.value)}
            aria-label="Language"
            title="Language for listening and speaking"
            className="h-9 min-w-0 max-w-28 cursor-pointer rounded-full border border-border/70 bg-background/60 px-3 text-base font-medium sm:text-xs text-foreground transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-brand sm:max-w-none"
          >
            {LANG_OPTIONS.map((l) => (
              <option key={l} value={l}>
                {l === "auto" ? "Auto" : LANGS[l].native}
              </option>
            ))}
          </select>
          <div className="flex items-center rounded-full border border-border/70 bg-background/60 p-0.5">
            {session && (
              <Button variant="ghost" size="icon" className="rounded-full" onClick={newChat} aria-label="New chat" title="New chat">
                <SquarePen />
              </Button>
            )}
            {session && <UpdatesBell push={reminders.state} onTogglePush={() => void toggleReminders()} onSettings={() => openAgent("settings")} />}
            <Button
              variant="ghost"
              size="sm"
              className="rounded-full lg:hidden"
              aria-label={view === "chat" ? "Workspace" : "Chat"}
              onClick={() => setView(view === "chat" ? "workspace" : "chat")}
            >
              {view === "chat" ? <LayoutPanelLeft /> : <MessageSquare />}
              <span className="hidden sm:inline">{view === "chat" ? "Workspace" : "Chat"}</span>
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="relative hidden rounded-full lg:inline-flex"
              onClick={() => showPanel(!panelOpen)}
              aria-expanded={panelOpen}
              aria-controls="workspace-panel"
              aria-label={panelOpen ? "Hide workspace panel" : "Show workspace panel"}
              title={panelOpen ? "Hide workspace panel" : "Show workspace panel"}
            >
              {panelOpen ? <PanelRightClose /> : <PanelRightOpen />}
              {!panelOpen && proposals.pending > 0 && (
                <span className="absolute top-1.5 right-1.5 size-2 rounded-full bg-amber-500 ring-2 ring-background" aria-label={`${proposals.pending} waiting for your OK`} />
              )}
            </Button>
            <SnowToggle />
            <ThemeToggle />
          </div>
        </div>
      </header>

      <div className="relative flex min-h-0 flex-1">
        <main className={cn("relative flex min-w-0 flex-1 flex-col", view === "workspace" && "hidden lg:flex")}>
          {proposals.pending > 0 && (
            <button
              onClick={reviewRequests}
              className="animate-rise mx-auto mt-4 flex w-[calc(100%-2rem)] max-w-3xl cursor-pointer items-center justify-between gap-3 rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-left text-sm backdrop-blur transition-colors hover:bg-amber-500/15"
            >
              <span className="flex items-center gap-2.5">
                <span className="relative flex size-2">
                  <span className="absolute inline-flex size-full animate-ping rounded-full bg-amber-500 opacity-60 motion-reduce:hidden" />
                  <span className="relative inline-flex size-2 rounded-full bg-amber-500" />
                </span>
                {proposals.pending} {proposals.pending === 1 ? "request needs" : "requests need"} your OK
              </span>
              <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-xs font-medium text-amber-700 dark:text-amber-300">Review</span>
            </button>
          )}
          {notice && (
            <div className="animate-rise mx-auto mt-4 flex w-[calc(100%-2rem)] max-w-3xl items-start justify-between gap-3 rounded-2xl border border-border/70 bg-background/70 px-4 py-2.5 text-sm shadow-sm backdrop-blur" role="status">
              <span>{notice}</span>
              <button className="-m-1 rounded-full p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground" onClick={() => setNotice(null)} aria-label="Dismiss">
                <X className="size-4" />
              </button>
            </div>
          )}
          {session && workspace ? (
            <ChatPane
              key={`${session.chat.id}:${epoch}`}
              chatId={session.chat.id}
              initialMessages={session.chat.messages}
              timeZone={timeZone}
              workspace={workspace}
              google={session.google}
              onWorkspace={setWorkspace}
              onTurnEnd={() => setMemoryVersion((v) => v + 1)}
              language={language}
              onNewChat={newChat}
              onReload={() => start("/api/session")}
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

        <aside
          id="workspace-panel"
          className={cn(
            "w-full border-l border-border/60 bg-background/50 backdrop-blur-xl lg:block lg:shrink-0 lg:overflow-hidden",
            // Width animates; visibility flips at the end of closing, so hidden controls leave the tab order.
            "lg:transition-[width,visibility] lg:duration-300 lg:ease-out motion-reduce:transition-none",
            panelOpen ? "lg:w-[380px]" : "lg:invisible lg:w-0 lg:border-l-0",
            view === "chat" ? "hidden" : "block",
          )}
        >
          {/* Fixed width inside, so the content slides instead of reflowing while the panel opens or closes. */}
          <div className="h-full w-full lg:w-[380px]">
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
                focusAgentTab={agentTab}
              />
            )}
          </div>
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

/** The reply above was written before an Undo or Cancel: say so, so it doesn't read as still true. */
function reversalNote(statuses: (ActionStatus | undefined)[]) {
  const undone = statuses.includes("undone")
  const cancelled = statuses.includes("cancelled")
  if (undone && cancelled) return "You undid part of this afterwards, and cancelled the email before it went out."
  if (undone) return statuses.every((x) => x === "undone") ? "You undid this afterwards, so it's back the way it was." : "You undid part of this afterwards."
  if (cancelled) return "You cancelled this email before it went out, so it wasn't sent."
  if (statuses.includes("failed")) return "The email didn't go out: sending failed."
  return null
}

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
  onNewChat,
  onReload,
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
  onNewChat: () => void
  /** Loads this chat again from the server (the source of truth). */
  onReload: () => void
}) {
  const [input, setInput] = useState("")
  /** What was last typed and sent, until the reply comes back. */
  const lastTyped = useRef<string | null>(null)
  const [openTrace, setOpenTrace] = useState<string | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  // The box grows with what's typed (up to its max height), and shrinks back once it's sent.
  const inputRef = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    const el = inputRef.current
    if (!el) return
    el.style.height = "auto"
    el.style.height = `${el.scrollHeight}px`
  }, [input])
  // A reply picked from a card (or anything else that fills the box): there to change or send.
  useEffect(() => {
    const fill = (e: Event) => {
      const text = (e as CustomEvent<string>).detail
      if (typeof text !== "string") return
      setInput(text)
      requestAnimationFrame(() => {
        inputRef.current?.focus()
        inputRef.current?.setSelectionRange(text.length, text.length)
      })
    }
    window.addEventListener(COMPOSE_EVENT, fill)
    return () => window.removeEventListener(COMPOSE_EVENT, fill)
  }, [])
  /** Which reply "Read aloud" is reading, so only that one shows Stop. */
  const [readingId, setReadingId] = useState<string | null>(null)

  const languageRef = useRef(language)
  useEffect(() => {
    languageRef.current = language
  }, [language])
  /** Answering "How did the meeting go?": the meeting goes with the next message, once. */
  const checkinRef = useRef<string | null>(null)
  /* eslint-disable react-hooks/refs */
  const [transport] = useState(
    () =>
      new DefaultChatTransport<VaaniUIMessage>({
        api: "/api/chat",
        // History lives in MongoDB; send only the newest message (or approval decision).
        // The language ref is read when a request is sent, not during render.
        prepareSendMessagesRequest: ({ id, messages }) => {
          const checkin = messages.at(-1)?.role === "user" ? checkinRef.current : null
          if (checkin) checkinRef.current = null
          return { body: { id, message: messages.at(-1), timezone: timeZone, language: languageRef.current, ...(checkin && { checkin }) } }
        },
      }),
  )
  /* eslint-enable react-hooks/refs */

  const { messages, setMessages, sendMessage, status, stop, error, clearError, addToolApprovalResponse } = useChat<VaaniUIMessage>({
    id: chatId,
    messages: initialMessages,
    transport,
    sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithApprovalResponses,
    onData: (part) => {
      if (part.type === "data-workspace") onWorkspace(part.data)
    },
    onFinish: ({ isError }) => {
      if (!isError) lastTyped.current = null
      onTurnEnd()
    },
    // The request failed (offline, rate limited, ...): give the typed text back so it isn't lost,
    // and take its bubble away, since the server never got it (no duplicate when it's sent again).
    onError: () => {
      const text = lastTyped.current
      lastTyped.current = null
      closeAllWhatsAppTabs()
      if (!text) return
      setInput((current) => (current.trim() ? current : text))
      setMessages((list) => {
        const last = list.at(-1)
        return last?.role === "user" && textOf(last).trim() === text.trim() ? list.slice(0, -1) : list
      })
    },
  })
  // A finished reply, read once by screen readers (the streaming words would be read piece by piece).
  const [replyAnnounced, setReplyAnnounced] = useState("")
  const wasStreaming = useRef(false)
  useEffect(() => {
    if (status === "streaming" || status === "submitted") {
      wasStreaming.current = true
      return
    }
    if (!wasStreaming.current || status !== "ready") return
    wasStreaming.current = false
    const last = messages.at(-1)
    if (last?.role !== "assistant") return
    const text = last.parts.map((p) => (p.type === "text" ? p.text : "")).join(" ").replace(/[*_#`>]/g, "").trim()
    if (text) setReplyAnnounced(`Vaani: ${text.slice(0, 600)}`)
  }, [status, messages])

  // "Plan your week?" (Sunday's notification) opens /chat?ask=plan: the request is made for them.
  useEffect(() => {
    const url = new URL(window.location.href)
    if (url.searchParams.get("ask") !== "plan") return
    url.searchParams.delete("ask")
    window.history.replaceState(null, "", url.pathname + url.search)
    void sendMessage({ text: "Plan my week" })
  }, [sendMessage])

  // Tapping "How did the design review go?" opens /chat?checkin=<event>: she asks here, and the answer
  // goes with the meeting's details, so follow-ups reach the right people.
  useEffect(() => {
    const url = new URL(window.location.href)
    const id = url.searchParams.get("checkin")
    if (!id) return
    url.searchParams.delete("checkin")
    window.history.replaceState(null, "", url.pathname + url.search)
    void fetch(`/api/checkins?id=${encodeURIComponent(id)}`)
      .then((r) => (r.ok ? (r.json() as Promise<{ title: string; body: string }>) : null))
      .catch(() => null)
      .then((q) => {
        if (!q) return
        checkinRef.current = id
        setMessages((list) => [...list, { id: `checkin-${id}`, role: "assistant", parts: [{ type: "text", text: `${q.title} ${q.body}` }] } as VaaniUIMessage])
        inputRef.current?.focus()
      })
  }, [setMessages])

  // Follow new text only while the reader is at the bottom; scrolling up to read stays put.
  const atBottom = useRef(true)
  const [showJump, setShowJump] = useState(false)
  const onScroll = () => {
    const el = scrollRef.current
    if (!el) return
    atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120
    setShowJump(!atBottom.current)
  }
  const jumpToLatest = () => {
    atBottom.current = true
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" })
  }
  // The first paint of a restored chat jumps straight to the end; later updates glide. An empty chat stays at the top.
  const painted = useRef(false)
  const hasMessages = useRef(false)
  useEffect(() => {
    hasMessages.current = messages.length > 0
    if (messages.length === 0) return
    if (atBottom.current) scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: painted.current ? "smooth" : "auto" })
    painted.current = true
  }, [messages])
  // Content can also grow without a new message (the briefing loading, Undo notes, an email
  // preview opening): stay pinned to the end while the reader is there.
  const contentRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const content = contentRef.current
    const scroller = scrollRef.current
    if (!content || !scroller || typeof ResizeObserver === "undefined") return
    let last = content.offsetHeight
    const observer = new ResizeObserver(() => {
      const grew = content.offsetHeight > last
      last = content.offsetHeight
      if (grew && atBottom.current && hasMessages.current) scroller.scrollTop = scroller.scrollHeight
    })
    observer.observe(content)
    return () => observer.disconnect()
  }, [])

  const busy = status === "submitted" || status === "streaming"
  const titles = eventTitles(messages, google ? null : workspace)
  const sender = useMemo(() => (google ? { name: google.name, email: google.email } : workspace?.owner), [google, workspace])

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

  const actionsRef = useRef(actions)
  useEffect(() => {
    actionsRef.current = actions
  }, [actions])
  const onAction = useCallback(
    async (op: ActionOp, id: string) => {
      setActionError(null)
      const before = actionsRef.current[id]
      // Optimistic, so a tap shows at once (and can't be repeated); the server has the last word.
      const optimistic: ActionStatus | null = op === "cancel" ? "cancelled" : op === "undo" ? "undone" : null
      if (optimistic) setActions((prev) => ({ ...prev, [id]: optimistic }))
      // A failed cancel must not leave "cancelled, not sent" showing while the email still goes out.
      const restore = () =>
        optimistic &&
        setActions((prev) => {
          if (prev[id] !== optimistic) return prev
          const next = { ...prev }
          if (before === undefined) delete next[id]
          else next[id] = before
          return next
        })
      try {
        const res = await fetch(`/api/actions/${id}/${op}`, { method: "POST" })
        const data = await res.json().catch(() => ({}))
        if (!res.ok) {
          restore()
          setActionError(data.error ?? (op === "cancel" ? "Couldn't cancel. The email may still send." : "That didn't work."))
          return
        }
        setActions((prev) => ({ ...prev, [id]: data.status }))
        if (data.workspace) onWorkspace(data.workspace)
      } catch {
        restore()
        setActionError(op === "cancel" ? "Couldn't cancel. Check your connection; the email may still send." : "That didn't go through. Check your connection.")
      }
    },
    [onWorkspace],
  )

  function send(text: string) {
    const trimmed = text.trim()
    if (!trimmed || busy) return
    clearError()
    atBottom.current = true
    lastTyped.current = text
    sendMessage({ text: trimmed })
    setInput("")
  }

  // Each approval is answered once: a double tap (or a tap plus a spoken "haan") mustn't send it twice.
  const answered = useRef(new Set<string>())
  function respond(approvalId: string, approved: boolean) {
    if (answered.current.has(approvalId)) return
    answered.current.add(approvalId)
    atBottom.current = true
    // A talk link going out on WhatsApp: open the tab now, while this is still a click.
    if (approved) {
      for (const m of messages)
        for (const part of m.parts)
          if (part.type === "tool-call_contact" && "approval" in part && part.approval?.id === approvalId && wantsWhatsApp(part.input)) openWhatsAppTab(part.toolCallId)
    }
    addToolApprovalResponse({ id: approvalId, approved, reason: approved ? undefined : REJECT_REASON })
  }

  // ---- Recovering from a failed turn ----
  const lastMessage = messages.at(-1)
  // Approve/Reject was tapped but the request carrying it failed: the decision can be sent again.
  const unsentDecision = status === "error" && lastMessage?.role === "assistant" && lastMessage.parts.some((p) => isToolUIPart(p) && p.state === "approval-responded")
  const retryDecision = () => {
    clearError()
    atBottom.current = true
    void sendMessage()
  }
  // Restored from the server with no reply after the question (the page closed mid-turn, or the turn failed).
  const unanswered = status === "ready" && lastMessage?.role === "user" && lastMessage.id === initialMessages.at(-1)?.id
  const askAgain = () => {
    const text = textOf(lastMessage).trim()
    if (!text || busy) return
    setMessages((list) => list.slice(0, -1))
    send(text)
  }

  // ---- Voice mode: hands-free input, spoken replies, barge-in ----
  const [voiceOn, setVoiceOn] = useState(false)
  const [voiceError, setVoiceError] = useState<string | null>(null)
  const speaker = useSpeaker(language)
  const { speak } = speaker
  const spoken = useRef<{ id: string; upTo: number } | null>(null)
  // "stream": the browser's real-time recogniser (live captions). "whisper": VAD + Whisper fallback.
  const [engine, setEngine] = useState<"stream" | "whisper">("stream")
  useEffect(() => {
    try {
      if (localStorage.getItem("vaani_voice_engine") === "whisper") setEngine("whisper")
    } catch {}
  }, [])
  const [voiceNote, setVoiceNote] = useState<string | null>(null)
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
      sendMessage({ text, metadata: { voice: true } })
    }
  })

  // Names in play, so the recogniser can pick "Utkarsh" over "Uttarj": people and places in
  // this conversation, the user's memories and account. Memories load when voice starts.
  const memoryText = useRef<string[]>([])
  useEffect(() => {
    if (!voiceOn) return
    fetch("/api/memories")
      .then((r) => (r.ok ? r.json() : []))
      .then((list: { text: string }[]) => (memoryText.current = list.map((m) => m.text)))
      .catch(() => {})
  }, [voiceOn])
  const vocabularySource = useRef<string[]>([])
  useEffect(() => {
    vocabularySource.current = [
      google?.name ?? workspace?.owner.name ?? "",
      ...messages.slice(-30).map((m) => m.parts.map((p) => (p.type === "text" ? p.text : "input" in p || "output" in p ? JSON.stringify([p.input, p.output]) : "")).join(" ")),
    ]
  })
  const vocabulary = useCallback(() => vocabularyFrom([...vocabularySource.current, ...memoryText.current]), [])

  const listenerOpts = {
    onUserSpeech: speaker.stop, // barge-in: the moment the user talks, Vaani stops
    onTranscript: (text: string) => onTranscript.current(text),
    onError: setVoiceError,
    recentlySpoken: speaker.recentlySpoken,
    vocabulary,
    language,
  }
  const whisper = useListener(listenerOpts)
  const streamer = useStreamingListener({
    ...listenerOpts,
    // The browser recogniser can't reach its service: carry on with Whisper.
    onUnavailable: () => {
      setEngine("whisper")
      try {
        localStorage.setItem("vaani_voice_engine", "whisper")
      } catch {}
      setVoiceNote("This browser's live recognition isn't working, so Vaani switched to standard voice. Please say that again.")
      void whisper.start()
    },
  })
  const listener = engine === "stream" ? streamer : whisper

  // The mic went away on its own (blocked mid-session, unplugged, the recogniser gave up):
  // leave voice mode rather than showing "Listening" with nothing listening. The error stays on screen.
  const micWasLive = useRef(false)
  const stopSpeaking = speaker.stop
  useEffect(() => {
    if (!voiceOn) {
      micWasLive.current = false
      return
    }
    if (listener.state !== "off") {
      micWasLive.current = true
      return
    }
    if (!micWasLive.current) return
    micWasLive.current = false
    setVoiceOn(false)
    stopSpeaking()
  }, [voiceOn, listener.state, stopSpeaking])

  const { setBargeInMode: streamBargeIn } = streamer
  const { setBargeInMode: whisperBargeIn } = whisper
  useEffect(() => {
    streamBargeIn(speaker.speaking)
    whisperBargeIn(speaker.speaking)
  }, [speaker.speaking, streamBargeIn, whisperBargeIn])

  // Speak the reply as it streams in: the first clause as soon as it's there, then sentence by sentence.
  useEffect(() => {
    if (!voiceOn) return
    const last = messages.at(-1)
    if (last?.role !== "assistant") return
    const text = textOf(last)
    const cursor = spoken.current?.id === last.id ? spoken.current : { id: last.id, upTo: 0 }
    const final = status === "ready" || status === "error"
    const { chunks, rest } = takeSpeakable(text.slice(cursor.upTo), final, cursor.upTo === 0)
    chunks.forEach(speak)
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
      await Promise.all([streamer.stop(), whisper.stop()])
      return
    }
    setVoiceError(null)
    setVoiceNote(null)
    const useStream = engine === "stream" && streamingSupported()
    if (!useStream) setEngine("whisper")
    const mic = useStream ? streamer : whisper
    speaker.unlockAudio() // inside the click: lets HD audio play later
    // Don't read out what's already on screen; only what comes next.
    const last = messages.at(-1)
    if (last?.role === "assistant") spoken.current = { id: last.id, upTo: textOf(last).length }
    for (const p of pendingApprovals(last)) announced.current.add(p.approval!.id)
    setVoiceOn(true)
    if (!(await mic.start())) setVoiceOn(false)
  }

  // ---- Live screen state ----
  const lastMsg = messages.at(-1)
  const lastUserText = textOf([...messages].reverse().find((m) => m.role === "user"))
  const livePhase: LivePhase =
    listener.state === "loading"
      ? "starting"
      : speaker.speaking
        ? "speaking"
        : busy
          ? "thinking"
          : listener.state === "hearing"
            ? "hearing"
            : "listening"
  const liveApprovals: LiveApproval[] = pendingApprovals(lastMsg).map((p) => {
    const name = p.type.slice(5)
    const input = (p.input ?? {}) as Record<string, unknown>
    const changes = (input.changes ?? []) as { tool: string; input: Record<string, unknown> }[]
    const describe = (tool: string, inp: Record<string, unknown>) =>
      isWriteTool(tool) ? describeProposal(tool, inp, titles.get(String(inp.eventId ?? ""))) : (TOOL_LABELS[tool] ?? tool)
    return {
      id: p.approval!.id,
      summary: name === "propose_changes" ? changes.map((c) => describe(c.tool, c.input)).join(" · ") : describe(name, input),
      warning: p.approval?.requestReason,
    }
  })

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
              : language === "auto"
                ? "Listening. Tip: pick your language at the top for better accuracy."
                : `Listening in ${LANGS[language].label}. Just speak.`

  return (
    <>
      {voiceOn && (
        <LiveOverlay
          phase={livePhase}
          heard={(engine === "stream" && streamer.interim) || lastUserText}
          reply={lastMsg?.role === "assistant" ? textOf(lastMsg) : ""}
          approvals={liveApprovals}
          onApprove={(approved) => pendingApprovals(lastMsg).forEach((p) => respond(p.approval!.id, approved))}
          getLevel={engine === "stream" ? streamer.getLevel : () => (whisper.state === "hearing" ? 0.6 : 0)}
          onInterrupt={speaker.stop}
          onEnd={() => void toggleVoice()}
          hd={{
            label: speaker.hd.status === "loading" ? `HD voice ${speaker.hd.progress}%` : speaker.hd.status === "ready" ? "HD voice on" : "HD voice (English)",
            active: speaker.hd.status === "ready",
            busy: speaker.hd.status === "loading",
            toggle: () => {
              speaker.unlockAudio()
              void speaker.hd.set(speaker.hd.status === "off" || speaker.hd.status === "error")
            },
          }}
          realistic={<RealisticVoicePicker status={speaker.realistic.status} voice={speaker.realistic.voice} note={speaker.realistic.note} onChange={speaker.realistic.set} onGesture={speaker.unlockAudio} className="text-xs" />}
          note={
            voiceError ??
            voiceNote ??
            (listener.state === "loading"
              ? engine === "whisper"
                ? "Loading voice (the first time downloads about 16 MB)…"
                : "Waiting for the microphone…"
              : speaker.missingVoice
                ? `No ${speaker.missingVoice} voice on this device, so those replies are shown but not spoken.`
                : null)
          }
        />
      )}
      <div className="relative flex min-h-0 flex-1 flex-col">
      <div className="sr-only" aria-live="polite">
        {replyAnnounced}
      </div>
      <div ref={scrollRef} onScroll={onScroll} aria-busy={busy} data-snow-clip className="relative flex-1 overflow-y-auto">
        <div ref={contentRef} className={cn("mx-auto flex max-w-3xl flex-col gap-7 px-4 py-8 sm:px-6", messages.length === 0 && "min-h-full")}>
          <BriefingCard timeZone={timeZone} lang={language === "hi" ? "hi" : "en"} onListen={listenTo} />
          {messages.length === 0 && (
            // An empty chat: the orb in the middle of the screen, the greeting and suggestions under it.
            <div className="animate-rise flex flex-1 flex-col items-center justify-center gap-7 text-center">
              <div className="relative -mb-4">
                <VaaniHeroOrb />
                <SantaHat />
              </div>
              <div className="space-y-3">
                <h1 className="text-3xl font-semibold tracking-tight text-balance sm:text-4xl">
                  Namaste{google ? `, ${google.name.split(" ")[0]}` : ""},{" "}
                  <span className="bg-linear-to-r from-foreground to-muted-foreground bg-clip-text text-transparent">I&apos;m Vaani.</span>
                </h1>
                <p className="mx-auto max-w-xl text-pretty text-muted-foreground">
                  {google
                    ? `Connected to ${google.email}. I read your calendar and inbox and search the web; anything that changes them waits for your approval.`
                    : "Your calendar and inbox, handled by voice or text in English, Hinglish and more. This demo is a private sandbox, so try anything: I read on my own, and never send or change anything without your OK."}
                </p>
              </div>
              <div className="grid w-full gap-2.5 text-left sm:grid-cols-2">
                {[...(LANGS[language].suggestion ? [LANGS[language].suggestion!] : []), ...(google ? GOOGLE_SUGGESTIONS : DEMO_SUGGESTIONS)].map((s) => {
                  const Icon = suggestionIcon(s)
                  return (
                    <button
                      key={s}
                      onClick={() => send(s)}
                      data-snow-ledge="sill"
                      className="group flex min-h-14 cursor-pointer items-center gap-3 rounded-2xl text-left border border-border/70 bg-background/60 px-3.5 py-3 text-sm backdrop-blur transition-all duration-200 hover:-translate-y-0.5 hover:border-brand/40 hover:bg-background hover:shadow-md focus-visible:outline-2 focus-visible:outline-brand motion-reduce:hover:translate-y-0"
                    >
                      <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-muted text-muted-foreground transition-colors group-hover:bg-brand/15 group-hover:text-brand">
                        <Icon className="size-4" />
                      </span>
                      <span className="line-clamp-2">{s}</span>
                    </button>
                  )
                })}
              </div>
              <AskGallery
                google={Boolean(google)}
                onPick={(text) => {
                  setInput(text)
                  requestAnimationFrame(() => {
                    const el = inputRef.current
                    el?.focus()
                    el?.setSelectionRange(text.length, text.length)
                  })
                }}
              />
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <ShieldCheck className="size-3.5" />
                Reads on its own. Every email and change waits for your OK.
              </p>
            </div>
          )}

          {messages.map((message) => {
            // Two or more changes proposed together get one card (see BatchApproval).
            const batch = message.id === messages.at(-1)?.id ? pendingApprovals(message) : []
            const batched = batch.length >= 2
            // "Undo all" once several changes from one reply went through.
            const undoable = actionIds([message]).filter((id) => ["done", "scheduled", undefined].includes(actions[id]))
            return (
            <div key={message.id} className={cn("group animate-rise flex gap-3", message.role === "user" ? "justify-end" : "justify-start")}>
              {message.role === "assistant" && <VaaniOrb active={busy && message.id === messages.at(-1)?.id} className="mt-1 size-6" />}
              <div className={cn("flex min-w-0 flex-col gap-2.5", message.role === "user" ? "max-w-[85%] items-end" : "flex-1 items-start")}>
              {message.parts.map((part, i) => {
                if (part.type === "text" && part.text.trim()) {
                  if (message.role === "user") {
                    return (
                      <div
                        key={i}
                        data-role="user"
                        className="rounded-[22px] bg-muted px-4 py-2.5 text-[15px] leading-relaxed whitespace-pre-wrap text-foreground [overflow-wrap:anywhere]"
                      >
                        {message.metadata?.voice && (
                          <AudioLines aria-label="Spoken" className="mr-1.5 -mt-0.5 inline size-3.5 text-muted-foreground" />
                        )}
                        {part.text}
                      </div>
                    )
                  }
                  const streamingHere = status === "streaming" && message.id === messages.at(-1)?.id && i === message.parts.findLastIndex((p) => p.type === "text")
                  return (
                    <div key={i} data-role="assistant" className="max-w-full pt-0.5 text-[15px] leading-7 text-foreground">
                      <RichText text={part.text} caret={streamingHere} />
                    </div>
                  )
                }
                if (isToolUIPart(part) && getToolName(part) === "make_plan") return <PlanChecklist key={i} part={part} message={message} />
                // An automatically denied batch had invalid input; the model fixes it and retries.
                if (isToolUIPart(part) && getToolName(part) === "propose_changes" && ((part.state === "output-denied" && part.approval?.isAutomatic) || (part.state === "output-error" && !part.approval))) return null
                if (isToolUIPart(part) && getToolName(part) === "propose_changes") {
                  const live = message.id === messages.at(-1)?.id && part.state === "approval-requested" && !part.approval?.isAutomatic
                  return (
                    <ChangesCard
                      key={i}
                      part={part}
                      titleOf={(id) => titles.get(id)}
                      onRespond={live ? respond : undefined}
                      actionStatus={(id) => actions[id]}
                      onAction={onAction}
                      stalled={message.id === messages.at(-1)?.id && status === "error"}
                    />
                  )
                }
                if (isToolUIPart(part) && batched && part.state === "approval-requested") return null
                if (isToolUIPart(part)) {
                  return (
                    <ToolCall
                      key={i}
                      part={part}
                      titleOf={(id) => titles.get(id)}
                      actionable={message.id === messages.at(-1)?.id}
                      stalled={message.id !== messages.at(-1)?.id ? "stopped" : status === "error" ? "failed" : busy ? undefined : "stopped"}
                      actionStatus={(id) => actions[id]}
                      onAction={onAction}
                      onRespond={respond}
                      sender={sender}
                    />
                  )
                }
                return null
              })}
              {message.role === "assistant" &&
                !(busy && message.id === messages.at(-1)?.id) &&
                !message.parts.some((p) => isToolUIPart(p) || (p.type === "text" && p.text.trim())) && (
                  <p className="pt-1 text-sm text-muted-foreground">Stopped before replying.</p>
                )}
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
                  className="cursor-pointer rounded-full border border-border/70 bg-background/60 px-3 py-1 text-xs font-medium transition-colors hover:bg-muted"
                  onClick={() => undoable.forEach((id) => void onAction(actions[id] === "scheduled" ? "cancel" : "undo", id))}
                >
                  Undo all {undoable.length}
                </button>
              )}
              {message.role === "assistant" && message.metadata?.durationMs !== undefined && (
                <MessageActions
                  text={message.parts.map((p) => (p.type === "text" ? p.text : "")).join("\n\n").trim()}
                  metadata={message.metadata}
                  latest={message.id === messages.at(-1)?.id}
                  traceOpen={openTrace === message.id}
                  onTrace={message.metadata.trace ? () => setOpenTrace(openTrace === message.id ? null : message.id) : undefined}
                  reading={speaker.speaking && readingId === message.id}
                  onSpeak={(text) => {
                    speaker.unlockAudio()
                    speaker.stop()
                    setReadingId(message.id)
                    speak(text)
                  }}
                  onStopSpeaking={speaker.stop}
                />
              )}
              {message.role === "assistant" && reversalNote(actionIds([message]).map((id) => actions[id])) && (
                <p className="flex items-center gap-1.5 text-xs text-muted-foreground" data-testid="reversal-note">
                  <Undo2 className="size-3.5 shrink-0" aria-hidden />
                  {reversalNote(actionIds([message]).map((id) => actions[id]))}
                </p>
              )}
              {openTrace === message.id && <TraceViewer message={message} />}
              </div>
            </div>
            )
          })}

          {status === "submitted" && (
            <div className="animate-rise flex items-center gap-3" role="status">
              <VaaniOrb active className="size-6" />
              <span className="text-shimmer text-sm font-medium">Thinking</span>
            </div>
          )}

          {unanswered && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border border-border/70 bg-background/60 px-4 py-2.5 text-sm text-muted-foreground" role="status">
              <span>Vaani didn&apos;t get to reply to this.</span>
              <button type="button" onClick={askAgain} className="cursor-pointer rounded-full border border-border/70 px-3 py-1 text-xs font-medium text-foreground transition-colors hover:bg-muted">
                Ask again
              </button>
            </div>
          )}

          {(error || voiceError || actionError) && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border border-destructive/30 bg-destructive/5 px-4 py-2.5 text-sm text-destructive" role="alert">
              <span className="min-w-0 flex-1">{error ? readError(error) : (voiceError ?? actionError)}</span>
              {error && (
                <span className="flex flex-wrap gap-2">
                  {unsentDecision && (
                    <button type="button" onClick={retryDecision} className="cursor-pointer rounded-full border border-destructive/30 px-3 py-1 text-xs font-medium transition-colors hover:bg-destructive/10">
                      Send my answer again
                    </button>
                  )}
                  {/full|new chat|start a new one/i.test(readError(error)) ? (
                    <button type="button" onClick={onNewChat} className="cursor-pointer rounded-full border border-destructive/30 px-3 py-1 text-xs font-medium transition-colors hover:bg-destructive/10">
                      New chat
                    </button>
                  ) : (
                    <button type="button" onClick={onReload} className="cursor-pointer rounded-full border border-destructive/30 px-3 py-1 text-xs font-medium transition-colors hover:bg-destructive/10">
                      Reload chat
                    </button>
                  )}
                </span>
              )}
              {!error && (
                <button
                  type="button"
                  onClick={() => {
                    setVoiceError(null)
                    setActionError(null)
                  }}
                  className="-m-1 cursor-pointer rounded-full p-1 transition-colors hover:bg-destructive/10"
                  aria-label="Dismiss"
                >
                  <X className="size-4" />
                </button>
              )}
            </div>
          )}
        </div>
      </div>
      {showJump && (
        <button
          type="button"
          onClick={jumpToLatest}
          aria-label="Jump to the latest message"
          className="animate-rise absolute bottom-3 left-1/2 flex size-9 -translate-x-1/2 cursor-pointer items-center justify-center rounded-full border border-border/70 bg-background/90 text-muted-foreground shadow-lg shadow-black/5 backdrop-blur transition-colors hover:text-foreground"
        >
          <ArrowDown className="size-4" />
        </button>
      )}
      </div>

      <form
        className="relative mx-auto w-full max-w-3xl px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-6 sm:pb-4"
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
            <RealisticVoicePicker status={speaker.realistic.status} voice={speaker.realistic.voice} note={speaker.realistic.note} onChange={speaker.realistic.set} onGesture={speaker.unlockAudio} />
          </div>
        )}
        <div data-snow-ledge="ground" className="flex items-end gap-2 rounded-[28px] border border-border/70 bg-background/80 p-2 shadow-xl shadow-black/5 backdrop-blur-xl transition-[border-color,box-shadow] duration-200 focus-within:border-foreground/25 focus-within:ring-4 focus-within:ring-foreground/[0.05] dark:shadow-black/30">
          <Button
            type="button"
            size="icon"
            variant={voiceOn ? "destructive" : "ghost"}
            onClick={toggleVoice}
            title={voiceOn ? "Turn off voice" : "Talk to Vaani"}
            aria-label={voiceOn ? "Turn off voice" : "Talk to Vaani"}
            aria-pressed={voiceOn}
            className={cn(
              "size-10 rounded-full",
              !voiceOn && "bg-brand/10 text-brand hover:bg-brand/20 hover:text-brand",
              voiceOn && listener.state === "hearing" && "ring-2 ring-red-500/40",
            )}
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
            ref={inputRef}
            id="composer"
            aria-label="Message Vaani"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              // Enter that confirms an IME composition (Hindi, Japanese, ...) isn't a send.
              if (e.nativeEvent.isComposing || e.keyCode === 229) return
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault()
                send(input)
              }
            }}
            rows={1}
            maxLength={2000}
            placeholder="Ask Vaani anything..."
            // 16px on phones: iOS Safari zooms the page into any smaller text field.
            className="max-h-40 min-h-10 flex-1 resize-none bg-transparent px-2 py-2 text-base outline-none placeholder:text-muted-foreground/70 sm:text-[15px]"
          />
          {busy ? (
            <Button type="button" size="icon" variant="secondary" className="size-10 rounded-full" onClick={() => stop()} title="Stop" aria-label="Stop">
              <Square className="fill-current" />
            </Button>
          ) : (
            <Button type="submit" size="icon" className="size-10 rounded-full transition-transform active:scale-95" disabled={!input.trim()} title="Send" aria-label="Send">
              <ArrowUp />
            </Button>
          )}
        </div>
        <p className="mt-2 hidden text-center text-[11px] text-muted-foreground sm:block">Vaani can make mistakes. Every email and calendar change waits for your approval.</p>
      </form>
    </>
  )
}
