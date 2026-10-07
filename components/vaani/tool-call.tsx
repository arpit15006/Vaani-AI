"use client"

import { BirthdaysCard, ListsCard, ReplyOptions, SpendingCard, SplitCard, TripsCard } from "./result-cards"
import { useEffect, useMemo, useRef, useState } from "react"
import { getToolName, type DynamicToolUIPart, type ToolUIPart } from "ai"
import { Divide, BookOpen, MessageCircle, Reply, Bell, Wallet, FileSearch, Ticket, Gift, MapPin,
  Brain,
  BrainCog,
  CalendarSearch,
  ClipboardList,
  ListChecks,
  CalendarDays,
  CalendarPlus,
  CalendarX,
  CalendarClock,
  Check,
  ChevronDown,
  CircleAlert,
  CloudSun,
  Contact,
  Globe,
  Inbox,
  Loader2,
  Mail,
  MailOpen,
  Phone,
  Repeat,
  Send,
  ShieldCheck,
  X, MessagesSquare } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { TOOL_LABELS } from "@/lib/agent/tool-labels"
import { describeSchedule, type Schedule } from "@/lib/routines"
import { renderEmail, type EmailSender } from "@/lib/email/template"
import { closeWhatsAppTab, sendToWhatsAppTab } from "@/lib/whatsapp-window"

type AnyToolPart = ToolUIPart | DynamicToolUIPart

const TOOL_ICONS: Record<string, typeof Mail> = {
  list_events: CalendarDays,
  create_event: CalendarPlus,
  update_event: CalendarClock,
  delete_event: CalendarX,
  list_emails: Inbox,
  read_email: MailOpen,
  find_contact: Contact,
  send_email: Send,
  get_weather: CloudSun,
  web_search: Globe,
  create_routine: Repeat,
  list_routines: Repeat,
  delete_routine: Repeat,
  call_contact: MessagesSquare,
  reach_outs: MessagesSquare,
  cancel_check_back: MessagesSquare,
  change_day: CalendarClock,
  track_promise: ListChecks,
  upcoming_birthdays: Gift,
  reply_options: Reply,
  whatsapp_message: MessageCircle,
  journal_entry: BookOpen,
  split_expense: Divide,
  read_journal: BookOpen,
  upcoming_trips: Ticket,
  spending_summary: Wallet,
  set_reminder: Bell,
  list_reminders: Bell,
  cancel_reminder: Bell,
  find_files: FileSearch,
  read_attachment: FileSearch,
  news_topics: Globe,
  plan_week: CalendarDays,
  keep_in_touch: Contact,
  newsletters: Inbox,
  unsubscribe: Inbox,
  note_decision: ClipboardList,
  recall_decisions: ClipboardList,
  protect_time: CalendarClock,
  list_protected_time: CalendarClock,
  stop_protected_time: CalendarClock,
  add_to_list: ListChecks,
  show_lists: ListChecks,
  check_off_list: ListChecks,
  share_list: ListChecks,
  remind_at_place: MapPin,
  list_place_reminders: MapPin,
  cancel_place_reminder: MapPin,
  list_promises: ListChecks,
  update_promise: ListChecks,
  find_free_slots: CalendarSearch,
  remember: Brain,
  forget: BrainCog,
  meeting_prep: ClipboardList,
  make_plan: ListChecks,
  propose_changes: ShieldCheck,
}

function formatWhen(local?: string) {
  if (!local) return "-"
  const [date, time] = local.split("T")
  const d = new Date(`${date}T00:00:00`)
  return `${d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" })}${time ? `, ${time}` : ""}`
}

function Row({ label, value }: { label: string; value?: string | number }) {
  if (value === undefined || value === "") return null
  return (
    <div className="grid grid-cols-[5.5rem_1fr] gap-2 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <span className="break-words whitespace-pre-wrap">{value}</span>
    </div>
  )
}

/** The email exactly as the recipient will see it, rendered by the same template the server sends. */
function EmailPreview({ subject, body, sender }: { subject: string; body: string; sender: EmailSender }) {
  const [open, setOpen] = useState(false)
  const [height, setHeight] = useState(480)
  const frame = useRef<HTMLIFrameElement>(null)
  const html = useMemo(() => renderEmail({ subject, body, sender, logoSrc: "/email/vaani-logo.png" }).html, [subject, body, sender])
  return (
    <div className="pt-1">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="inline-flex items-center gap-1 rounded-full text-xs font-medium text-brand hover:underline focus-visible:ring-2 focus-visible:ring-brand/40 focus-visible:outline-none"
      >
        <ChevronDown className={cn("size-3.5 transition-transform", open && "rotate-180")} />
        {open ? "Hide preview" : "Preview the email"}
      </button>
      {open && (
        <iframe
          ref={frame}
          title="Email preview"
          srcDoc={html}
          // Same-origin (no scripts) so the frame can be sized to its content.
          sandbox="allow-same-origin"
          onLoad={() => setHeight(Math.min(frame.current?.contentDocument?.documentElement.scrollHeight ?? 480, 900))}
          style={{ height }}
          className="animate-rise mt-2 w-full rounded-xl border border-border/60 bg-[#f5f5f5]"
        />
      )}
    </div>
  )
}

function ApprovalDetails({
  name,
  input,
  titleOf,
  sender,
}: {
  name: string
  input: Record<string, unknown>
  titleOf: (id: string) => string | undefined
  sender?: EmailSender
}) {
  const eventTitle = (id: unknown) => titleOf(String(id)) ?? String(id)
  switch (name) {
    case "send_email":
      return (
        <>
          <Row label="To" value={String(input.to ?? "")} />
          <Row label="Subject" value={String(input.subject ?? "")} />
          <Row label="Body" value={String(input.body ?? "")} />
          {sender && <EmailPreview subject={String(input.subject ?? "")} body={String(input.body ?? "")} sender={sender} />}
        </>
      )
    case "create_event":
      return (
        <>
          <Row label="Title" value={String(input.title ?? "")} />
          <Row label="When" value={formatWhen(`${input.date}T${input.startTime}`)} />
          <Row label="Duration" value={input.durationMinutes ? `${input.durationMinutes} min` : "60 min"} />
          <Row label="Location" value={input.location as string | undefined} />
        </>
      )
    case "update_event":
      return (
        <>
          <Row label="Event" value={eventTitle(input.eventId)} />
          <Row label="New title" value={input.newTitle as string | undefined} />
          <Row label="New date" value={input.newDate as string | undefined} />
          <Row label="New time" value={input.newStartTime as string | undefined} />
          <Row label="Duration" value={input.newDurationMinutes ? `${input.newDurationMinutes} min` : undefined} />
        </>
      )
    case "delete_event":
      return <Row label="Event" value={eventTitle(input.eventId)} />
    case "create_routine":
      return (
        <>
          <Row label="Routine" value={String(input.title ?? "")} />
          <Row label="When" value={describeSchedule({ days: (input.days ?? []) as Schedule["days"], time: String(input.time ?? "") })} />
          <Row label="Each time" value={String(input.instruction ?? "")} />
        </>
      )
    case "delete_routine":
      return <Row label="Routine" value={String(input.routineId ?? "")} />
    case "call_contact":
      return (
        <>
          <Row label="To" value={[input.name, input.email, input.phone].filter(Boolean).join(" · ")} />
          {Array.isArray(input.channels) && input.channels.length > 0 && (
            <Row label="Link by" value={(input.channels as string[]).map((c) => (c === "email" ? "Email, sent from your Gmail" : "WhatsApp, you tap Send")).join(" · ")} />
          )}
          <Row label="She'll say" value={String(input.message ?? "")} />
          <p className="pt-1 text-xs leading-relaxed text-muted-foreground">
            They get a link to talk to her in their browser. She introduces herself as your assistant, delivers this, and reports back. If they suggest another time she checks your calendar and asks you first; she never agrees to anything for you.
          </p>
        </>
      )
    default:
      return <pre className="text-xs whitespace-pre-wrap">{JSON.stringify(input, null, 2)}</pre>
  }
}

export type ActionStatus = "done" | "undone" | "scheduled" | "sending" | "sent" | "cancelled" | "failed"
export type ActionOp = "undo" | "cancel" | "commit"

/** "Sending in 7s · Cancel": the undo window before an approved email actually goes out. */
export function EmailCountdown({ id, sendAt, status, onAction }: { id: string; sendAt: string; status?: ActionStatus; onAction: (op: ActionOp, id: string) => void }) {
  const [left, setLeft] = useState(() => Math.max(0, Math.ceil((Date.parse(sendAt) - Date.now()) / 1000)))
  const current = status ?? "scheduled"
  useEffect(() => {
    if (current !== "scheduled" && current !== "sending") return
    // If this device's clock runs ahead of the server's, the first commit can come
    // back still "scheduled" (or "sending" while another worker sends it); keep
    // asking, backing off, until it's sent or failed.
    const RETRY_MS = [0, 1_500, 3_000, 5_000, 8_000, 13_000, 20_000]
    let tries = 0
    let nextAt = 0
    const tick = setInterval(() => {
      const secs = Math.max(0, Math.ceil((Date.parse(sendAt) - Date.now()) / 1000))
      setLeft(secs)
      if (secs > 0 || Date.now() < nextAt) return
      if (tries >= RETRY_MS.length) return clearInterval(tick)
      onAction("commit", id) // server sends too; all paths are idempotent
      tries++
      nextAt = Date.now() + (RETRY_MS[tries] ?? 0)
    }, 250)
    return () => clearInterval(tick)
  }, [current, sendAt, id, onAction])

  if (current === "scheduled" && left > 0) {
    return (
      <span className="flex items-center gap-2">
        <span className="text-muted-foreground">sending in {left}s</span>
        <button type="button" className="-my-1.5 cursor-pointer rounded-full px-1.5 py-1.5 font-medium underline-offset-2 hover:underline" onClick={() => onAction("cancel", id)}>
          Cancel
        </button>
      </span>
    )
  }
  const label: Record<string, [string, string]> = {
    scheduled: ["sending…", "text-muted-foreground"],
    sending: ["sending…", "text-muted-foreground"],
    sent: ["sent", "text-emerald-600 dark:text-emerald-400"],
    cancelled: ["cancelled, not sent", "text-muted-foreground"],
    failed: ["failed to send", "text-destructive"],
  }
  const [text, tone] = label[current] ?? ["", ""]
  return <span className={tone}>{text}</span>
}

export function ToolCall({
  part,
  titleOf,
  actionable = true,
  actionStatus,
  onAction,
  onRespond,
  sender,
  stalled,
}: {
  part: AnyToolPart
  /** Nothing is running this step any more: the turn was stopped, or its request failed. */
  stalled?: "stopped" | "failed"
  /** Who an email goes out on behalf of, for the preview. */
  sender?: EmailSender
  /** Resolves an event id to its title, for approval cards. */
  titleOf: (eventId: string) => string | undefined
  /** False once the conversation has moved on; old approvals can't be answered. */
  actionable?: boolean
  /** Server-side status of the change this tool made (for Undo / Cancel). */
  actionStatus?: (id: string) => ActionStatus | undefined
  onAction?: (op: ActionOp, id: string) => void
  onRespond: (approvalId: string, approved: boolean) => void
}) {
  const name = getToolName(part)
  // Refused or failed: the WhatsApp tab opened on approval has nothing to show.
  const deadContact = part.type === "tool-call_contact" && (part.state === "output-error" || part.state === "output-denied")
  useEffect(() => {
    if (deadContact) closeWhatsAppTab(part.toolCallId)
  }, [deadContact, part.toolCallId])
  const meta = { label: TOOL_LABELS[name] ?? name, icon: TOOL_ICONS[name] ?? CircleAlert }
  const Icon = meta.icon
  const input = (part.input ?? {}) as Record<string, unknown>

  if (part.state === "approval-requested" && part.approval && !part.approval.isAutomatic && actionable) {
    const approvalId = part.approval.id
    return (
      <div className="w-full max-w-xl space-y-3.5 rounded-2xl border border-amber-500/30 bg-linear-to-b from-amber-500/10 to-amber-500/[0.02] p-4 shadow-sm">
        <div className="flex items-center gap-2.5 text-sm font-medium">
          <span className="flex size-7 items-center justify-center rounded-full bg-amber-500/15 text-amber-600 dark:text-amber-400">
            <ShieldCheck className="size-4" />
          </span>
          Vaani wants to: {meta.label.toLowerCase()}
        </div>
        <div className="space-y-1.5 rounded-xl border border-border/60 bg-background/70 p-3">
          <ApprovalDetails name={name} input={input} titleOf={titleOf} sender={sender} />
        </div>
        {occurrenceNote(part.approval.requestReason) && <p className="px-1 text-xs text-muted-foreground">{occurrenceNote(part.approval.requestReason)}</p>}
        {warningOf(part.approval.requestReason) && (
          <p className="flex items-start gap-1.5 rounded-xl bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
            <CircleAlert className="mt-0.5 size-3.5 shrink-0" />
            {warningOf(part.approval.requestReason)}
          </p>
        )}
        <div className="flex gap-2">
          <Button size="sm" className="rounded-full px-4" onClick={() => onRespond(approvalId, true)}>
            <Check /> Approve
          </Button>
          <Button size="sm" variant="outline" className="rounded-full px-4" onClick={() => onRespond(approvalId, false)}>
            <X /> Reject
          </Button>
        </div>
      </div>
    )
  }

  const status =
    part.state === "output-available"
      ? { text: part.approval?.approved ? "approved · done" : "done", tone: "text-emerald-600 dark:text-emerald-400" }
      : part.state === "output-error"
        ? { text: "failed", tone: "text-destructive" }
        : part.approval?.isAutomatic && part.approval.approved === false
          ? { text: "blocked by a safety rule", tone: "text-muted-foreground" }
        : part.state === "output-denied" || (part.state === "approval-responded" && part.approval?.approved === false)
          ? { text: "rejected by you", tone: "text-muted-foreground" }
          : part.state === "approval-requested"
            ? { text: "not answered", tone: "text-muted-foreground" }
          : part.state === "approval-responded" && stalled === "failed"
            ? { text: "approved, not sent yet", tone: "text-muted-foreground" }
            : stalled && part.state !== "approval-responded"
              ? { text: "stopped", tone: "text-muted-foreground" }
              : { text: "running", tone: "text-muted-foreground" }

  const running = status.text === "running"

  const output = (part.state === "output-available" ? part.output : null) as
    | { actionId?: string; scheduled?: { actionId: string; sendAt: string }; calling?: { id: string; status: string; name: string; via?: "phone" | "link"; emailed?: boolean; whatsappUrl?: string | null }; unavailable?: string; whatsapp?: { url: string; label: string }; files?: { where: string; title: string; names: string[]; from?: string; url: string }[] }
    | null

  // Results worth seeing, not just reading: birthdays with a wish, tickets, lists to tick, spending as bars.
  const rich = output as { birthdays?: Parameters<typeof BirthdaysCard>[0]["birthdays"]; trips?: Parameters<typeof TripsCard>[0]["trips"]; lists?: Parameters<typeof ListsCard>[0]["lists"]; total?: number; byCategory?: { category: string; amount: number }[] } | null
  const tool = getToolName(part)
  if (tool === "upcoming_birthdays" && rich?.birthdays?.length) return <BirthdaysCard birthdays={rich.birthdays} />
  const replies = output as { replyTo?: { to: string; subject: string }; options?: { label: string; body: string }[] } | null
  const split = output as { split?: { total: number; what: string; shares: { name: string; amount: number }[]; yours: number }; messages?: { to: string; url?: string; note?: string }[] } | null
  if (tool === "split_expense" && split?.split?.shares.length) return <SplitCard {...split.split} messages={split.messages ?? []} />
  if (tool === "reply_options" && replies?.replyTo && replies.options?.length) return <ReplyOptions to={replies.replyTo.to} subject={replies.replyTo.subject} options={replies.options} />
  if (tool === "upcoming_trips" && rich?.trips?.length) return <TripsCard trips={rich.trips} />
  if (tool === "show_lists" && rich?.lists?.some((l) => l.items.length)) return <ListsCard lists={rich.lists} />
  if (tool === "spending_summary" && rich?.byCategory?.length && typeof rich.total === "number") return <SpendingCard total={rich.total} byCategory={rich.byCategory} days={(part.input as { days?: number } | undefined)?.days ?? 7} />

  // Files found: each opens in Gmail or Drive.
  if (output?.files?.length && getToolName(part) === "find_files") return <FilesFound files={output.files} />

  // A message ready on WhatsApp (a list, a wish): it opens for the user to tap Send.
  if (output?.whatsapp?.url?.startsWith("https://wa.me/")) return <WhatsAppReady toolCallId={part.toolCallId} url={output.whatsapp.url} label={output.whatsapp.label} />

  // A talk link: emailed by itself; WhatsApp opens for the user to tap Send.
  if (output?.calling?.via === "link") {
    const c = output.calling
    return <TalkLinkResult toolCallId={part.toolCallId} name={c.name} emailed={Boolean(c.emailed)} whatsappUrl={c.whatsappUrl ?? null} />
  }
  // A phone call she's placing: the result arrives later, by her calling you back.
  if (output?.calling) {
    return (
      <div className="flex w-fit max-w-full items-center gap-2 rounded-full border border-border/70 bg-background/70 px-3 py-1.5 shadow-xs backdrop-blur text-xs">
        <Phone className="size-3.5 animate-pulse text-brand motion-reduce:animate-none" aria-hidden />
        <span className="font-medium">Calling {output.calling.name}…</span>
        <span className="truncate text-muted-foreground">she&apos;ll ring you with how it went</span>
      </div>
    )
  }

  if (output?.unavailable) {
    return (
      <div className="flex w-fit max-w-full items-center gap-2 rounded-full border border-border/70 bg-background/70 px-3 py-1.5 shadow-xs backdrop-blur text-xs">
        <Icon className="size-3.5 text-muted-foreground" />
        <span className="font-medium">{meta.label}</span>
        <span className="truncate text-muted-foreground">{output.unavailable}</span>
      </div>
    )
  }

  if (output?.scheduled && onAction) {
    return (
      <div className="flex w-fit max-w-full items-center gap-2 rounded-full border border-border/70 bg-background/70 px-3 py-1.5 shadow-xs backdrop-blur text-xs">
        <Icon className="size-3.5 text-muted-foreground" />
        <span className="font-medium">{meta.label}</span>
        <EmailCountdown id={output.scheduled.actionId} sendAt={output.scheduled.sendAt} status={actionStatus?.(output.scheduled.actionId)} onAction={onAction} />
      </div>
    )
  }

  if (output?.actionId && onAction) {
    const st = actionStatus?.(output.actionId) ?? "done"
    return (
      <div className="flex w-fit max-w-full items-center gap-2 rounded-full border border-border/70 bg-background/70 px-3 py-1.5 shadow-xs backdrop-blur text-xs">
        <Icon className="size-3.5 text-muted-foreground" />
        <span className="font-medium">{meta.label}</span>
        {st === "undone" ? (
          <span className="text-muted-foreground">undone</span>
        ) : (
          <>
            <span className="text-emerald-600 dark:text-emerald-400">approved · done</span>
            <button type="button" className="-my-1.5 cursor-pointer rounded-full px-1.5 py-1.5 font-medium underline-offset-2 hover:underline" onClick={() => onAction("undo", output.actionId!)}>
              Undo
            </button>
          </>
        )}
      </div>
    )
  }

  const sources =
    name === "web_search" && part.state === "output-available"
      ? ((part.output as { results?: { url: string }[] })?.results ?? []).map((r) => r.url).filter((u) => /^https?:\/\//.test(u)).slice(0, 4)
      : []

  if (sources.length > 0) {
    return (
      <div className="flex max-w-full flex-wrap items-center gap-1.5 text-xs">
        <span className="flex items-center gap-1.5 rounded-full border border-border/70 bg-background/70 px-3 py-1.5 shadow-xs backdrop-blur">
          <Icon className="size-3.5 text-muted-foreground" />
          <span className="font-medium">{meta.label}</span>
        </span>
        {sources.map((url) => (
          <a
            key={url}
            href={url}
            target="_blank"
            rel="noopener noreferrer nofollow"
            className="max-w-48 truncate rounded-full border border-border/70 bg-background/70 px-2.5 py-1 text-muted-foreground transition-colors hover:border-brand/40 hover:text-foreground"
          >
            {new URL(url).hostname.replace(/^www\./, "")}
          </a>
        ))}
      </div>
    )
  }

  return (
    <div className="flex items-center gap-2 rounded-full border border-border/70 bg-background/70 px-3 py-1.5 shadow-xs backdrop-blur text-xs w-fit max-w-full">
      {running ? <Loader2 className="size-3.5 animate-spin" /> : <Icon className="size-3.5 text-muted-foreground" />}
      <span className="font-medium">{meta.label}</span>
      <span className={cn("truncate", status.tone)}>{status.text}</span>
      {part.state === "output-error" && <span className="truncate text-muted-foreground">{part.errorText}</span>}
    </div>
  )
}

// An update or delete names the occurrence first ("Deletes "Daily standup", Thu 1 Oct 10:00-10:15"):
// that's information, not a warning, so only what follows it is shown in amber.
const OCCURRENCE = /^(Changes|Deletes) [^\n]*?(?=\. |$)/
const occurrenceNote = (reason?: string) => reason?.match(OCCURRENCE)?.[0] ?? null
const warningOf = (reason?: string) => (reason ? reason.replace(OCCURRENCE, "").replace(/^\.\s*/, "").trim() || null : null)

/** Files found for the user: each one opens where it is (Gmail or Google Drive). */
function FilesFound({ files }: { files: { where: string; title: string; names: string[]; from?: string; url: string }[] }) {
  return (
    <ul className="w-full max-w-md space-y-1 rounded-2xl border border-border/70 bg-background/70 p-2 text-xs shadow-xs backdrop-blur">
      {files.map((f) => (
        <li key={f.url}>
          <a href={f.url.startsWith("https://mail.google.com/") || f.url.startsWith("https://drive.google.com/") || f.url.startsWith("https://docs.google.com/") ? f.url : "#"} target="_blank" rel="noopener noreferrer" className="flex min-h-11 flex-col justify-center rounded-xl px-2 hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none">
            <span className="truncate font-medium">{f.names.join(", ")}</span>
            <span className="truncate text-muted-foreground">
              {f.where === "Google Drive" ? "Google Drive" : `${f.title}${f.from ? ` · ${f.from.replace(/<.*>/, "").trim()}` : ""}`}
            </span>
          </a>
        </li>
      ))}
    </ul>
  )
}

/** A WhatsApp message Vaani got ready: opened for you to tap Send (or a button, if the browser held the tab back). */
function WhatsAppReady({ toolCallId, url, label }: { toolCallId: string; url: string; label: string }) {
  useEffect(() => {
    sendToWhatsAppTab(toolCallId, url)
  }, [toolCallId, url])
  return (
    <div className="flex w-fit max-w-full flex-wrap items-center gap-2 rounded-2xl border border-border/70 bg-background/70 px-3 py-2 text-xs shadow-xs backdrop-blur">
      <a href={url} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-8 items-center gap-1.5 rounded-full bg-[#25d366] px-3 font-semibold text-[#0b2e17] hover:brightness-95 focus-visible:ring-2 focus-visible:ring-[#25d366]/50 focus-visible:outline-none">
        {label}
      </a>
    </div>
  )
}

/** A talk link's result: emailed, and WhatsApp opened for you (or a button, if the browser held the tab back). */
function TalkLinkResult({ toolCallId, name, emailed, whatsappUrl }: { toolCallId: string; name: string; emailed: boolean; whatsappUrl: string | null }) {
  useEffect(() => {
    if (whatsappUrl) sendToWhatsAppTab(toolCallId, whatsappUrl)
    else closeWhatsAppTab(toolCallId)
  }, [toolCallId, whatsappUrl])
  return (
    <div className="flex w-fit max-w-full flex-wrap items-center gap-2 rounded-2xl border border-border/70 bg-background/70 px-3 py-2 text-xs shadow-xs backdrop-blur">
      <Phone className="size-3.5 text-brand" aria-hidden />
      <span className="font-medium">{emailed ? `Emailed ${name} a link to talk to Vaani` : `Link for ${name} is ready`}</span>
      {whatsappUrl && (
        <a
          href={whatsappUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-8 items-center gap-1.5 rounded-full bg-[#25d366] px-3 font-semibold text-white hover:brightness-95 focus-visible:ring-2 focus-visible:ring-[#25d366]/50 focus-visible:outline-none"
        >
          Send on WhatsApp
        </a>
      )}
    </div>
  )
}
