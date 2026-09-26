"use client"

import { useEffect, useState } from "react"
import { getToolName, type DynamicToolUIPart, type ToolUIPart } from "ai"
import {
  CalendarDays,
  CalendarPlus,
  CalendarX,
  CalendarClock,
  Check,
  CircleAlert,
  CloudSun,
  Globe,
  Inbox,
  Loader2,
  Mail,
  MailOpen,
  Repeat,
  Send,
  ShieldCheck,
  X,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { TOOL_LABELS } from "@/lib/agent/tool-labels"
import { describeSchedule, type Schedule } from "@/lib/routines"

type AnyToolPart = ToolUIPart | DynamicToolUIPart

const TOOL_ICONS: Record<string, typeof Mail> = {
  list_events: CalendarDays,
  create_event: CalendarPlus,
  update_event: CalendarClock,
  delete_event: CalendarX,
  list_emails: Inbox,
  read_email: MailOpen,
  send_email: Send,
  get_weather: CloudSun,
  web_search: Globe,
  create_routine: Repeat,
  list_routines: Repeat,
  delete_routine: Repeat,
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

function ApprovalDetails({ name, input, titleOf }: { name: string; input: Record<string, unknown>; titleOf: (id: string) => string | undefined }) {
  const eventTitle = (id: unknown) => titleOf(String(id)) ?? String(id)
  switch (name) {
    case "send_email":
      return (
        <>
          <Row label="To" value={String(input.to ?? "")} />
          <Row label="Subject" value={String(input.subject ?? "")} />
          <Row label="Body" value={String(input.body ?? "")} />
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
    if (current !== "scheduled") return
    const tick = setInterval(() => {
      const secs = Math.max(0, Math.ceil((Date.parse(sendAt) - Date.now()) / 1000))
      setLeft(secs)
      if (secs === 0) {
        clearInterval(tick)
        onAction("commit", id) // server sends too; both paths are idempotent
      }
    }, 250)
    return () => clearInterval(tick)
  }, [current, sendAt, id, onAction])

  if (current === "scheduled" && left > 0) {
    return (
      <span className="flex items-center gap-2">
        <span className="text-muted-foreground">sending in {left}s</span>
        <button className="font-medium underline-offset-2 hover:underline" onClick={() => onAction("cancel", id)}>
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
}: {
  part: AnyToolPart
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
  const meta = { label: TOOL_LABELS[name] ?? name, icon: TOOL_ICONS[name] ?? CircleAlert }
  const Icon = meta.icon
  const input = (part.input ?? {}) as Record<string, unknown>

  if (part.state === "approval-requested" && part.approval && !part.approval.isAutomatic && actionable) {
    const approvalId = part.approval.id
    return (
      <div className="rounded-xl border border-amber-500/40 bg-amber-500/5 p-4 space-y-3">
        <div className="flex items-center gap-2 text-sm font-medium">
          <ShieldCheck className="size-4 text-amber-600 dark:text-amber-400" />
          Vaani wants to: {meta.label.toLowerCase()}
        </div>
        <div className="space-y-1.5">
          <ApprovalDetails name={name} input={input} titleOf={titleOf} />
        </div>
        {part.approval.requestReason && (
          <p className="flex items-start gap-1.5 rounded-md bg-amber-500/10 px-2 py-1.5 text-xs text-amber-800 dark:text-amber-300">
            <CircleAlert className="mt-0.5 size-3.5 shrink-0" />
            {part.approval.requestReason}
          </p>
        )}
        <div className="flex gap-2 pt-1">
          <Button size="sm" onClick={() => onRespond(approvalId, true)}>
            <Check /> Approve
          </Button>
          <Button size="sm" variant="outline" onClick={() => onRespond(approvalId, false)}>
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
            ? { text: "skipped", tone: "text-muted-foreground" }
          : { text: "running", tone: "text-muted-foreground" }

  const running = status.text === "running"

  const output = (part.state === "output-available" ? part.output : null) as
    | { actionId?: string; scheduled?: { actionId: string; sendAt: string } }
    | null

  if (output?.scheduled && onAction) {
    return (
      <div className="flex w-fit max-w-full items-center gap-2 rounded-lg border bg-muted/40 px-3 py-1.5 text-xs">
        <Icon className="size-3.5 text-muted-foreground" />
        <span className="font-medium">{meta.label}</span>
        <EmailCountdown id={output.scheduled.actionId} sendAt={output.scheduled.sendAt} status={actionStatus?.(output.scheduled.actionId)} onAction={onAction} />
      </div>
    )
  }

  if (output?.actionId && onAction) {
    const st = actionStatus?.(output.actionId) ?? "done"
    return (
      <div className="flex w-fit max-w-full items-center gap-2 rounded-lg border bg-muted/40 px-3 py-1.5 text-xs">
        <Icon className="size-3.5 text-muted-foreground" />
        <span className="font-medium">{meta.label}</span>
        {st === "undone" ? (
          <span className="text-muted-foreground">undone</span>
        ) : (
          <>
            <span className="text-emerald-600 dark:text-emerald-400">approved · done</span>
            <button className="font-medium underline-offset-2 hover:underline" onClick={() => onAction("undo", output.actionId!)}>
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
        <span className="flex items-center gap-1.5 rounded-lg border bg-muted/40 px-3 py-1.5">
          <Icon className="size-3.5 text-muted-foreground" />
          <span className="font-medium">{meta.label}</span>
        </span>
        {sources.map((url) => (
          <a
            key={url}
            href={url}
            target="_blank"
            rel="noopener noreferrer nofollow"
            className="max-w-48 truncate rounded-full border px-2.5 py-1 text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            {new URL(url).hostname.replace(/^www\./, "")}
          </a>
        ))}
      </div>
    )
  }

  return (
    <div className="flex items-center gap-2 rounded-lg border bg-muted/40 px-3 py-1.5 text-xs w-fit max-w-full">
      {running ? <Loader2 className="size-3.5 animate-spin" /> : <Icon className="size-3.5 text-muted-foreground" />}
      <span className="font-medium">{meta.label}</span>
      <span className={cn("truncate", status.tone)}>{status.text}</span>
      {part.state === "output-error" && <span className="truncate text-muted-foreground">{part.errorText}</span>}
    </div>
  )
}
