"use client"

import { useState } from "react"
import { getToolName, isToolUIPart } from "ai"
import { Check, CheckCircle2, Circle, CircleDashed, ListChecks, ShieldCheck, X, XCircle } from "lucide-react"
import { Button } from "@/components/ui/button"
import { TOOL_LABELS } from "@/lib/agent/tool-labels"
import { describeProposal, isWriteTool, unescapeNewlines } from "@/lib/agent/describe"
import { EmailCountdown, type ActionOp, type ActionStatus } from "./tool-call"
import type { VaaniUIMessage } from "@/lib/agent/types"
import { cn } from "@/lib/utils"

type Part = VaaniUIMessage["parts"][number]
type ToolPart = Extract<Part, { toolCallId: string }>

type StepState = "done" | "waiting" | "skipped" | "todo"

type Change = { tool: string; input: Record<string, unknown> }
type ChangeResult = { tool: string; ok: boolean; error?: string; result?: unknown }

/** Tool calls in order, with each change inside a propose_changes batch as its own "call". */
function flatCalls(message: VaaniUIMessage) {
  return message.parts.filter(isToolUIPart).flatMap((p) => {
    if (getToolName(p) !== "propose_changes") return [{ name: getToolName(p), toolCallId: p.toolCallId, state: p.state as string, approval: p.approval }]
    const changes = ((p.input as { changes?: Change[] })?.changes ?? []) as Change[]
    const results = p.state === "output-available" ? ((p.output as { results?: ChangeResult[] })?.results ?? []) : []
    return changes.map((c, i) => ({
      name: c.tool,
      toolCallId: `${p.toolCallId}:${i}`,
      state: p.state === "output-available" ? (results[i]?.ok ? "output-available" : "output-error") : (p.state as string),
      approval: p.approval,
    }))
  })
}

/** Maps each plan step to the tool call that carried it out (the n-th call of that tool, in order). */
function stepStates(message: VaaniUIMessage, steps: { tool?: string }[]): StepState[] {
  const calls = flatCalls(message).filter((c) => c.name !== "make_plan")
  const used = new Set<string>()
  return steps.map((step) => {
    const call = step.tool ? calls.find((c) => c.name === step.tool && !used.has(c.toolCallId)) : undefined
    if (!call) return "todo"
    used.add(call.toolCallId)
    if (call.state === "output-available") return "done"
    if (call.state === "approval-requested") return "waiting"
    if (call.state === "output-denied" || call.state === "output-error" || (call.state === "approval-responded" && call.approval?.approved === false)) return "skipped"
    return "todo"
  })
}

const ICON: Record<StepState, typeof Circle> = { done: CheckCircle2, waiting: CircleDashed, skipped: XCircle, todo: Circle }

/** The agent's plan as a live checklist: steps tick off as their tools run. */
export function PlanChecklist({ part, message }: { part: ToolPart; message: VaaniUIMessage }) {
  const plan = (part.state === "output-available" ? part.output : part.input) as { goal?: string; steps?: { title: string; tool?: string }[] } | undefined
  if (!plan?.steps?.length) return null
  const states = stepStates(message, plan.steps)
  return (
    <div className="w-full max-w-md space-y-2 rounded-2xl border border-border/60 bg-background/70 p-4 text-sm" data-testid="plan">
      <p className="flex items-center gap-2 font-medium">
        <ListChecks className="size-4 text-muted-foreground" />
        {plan.goal}
      </p>
      <ol className="space-y-1">
        {plan.steps.map((s, i) => {
          const Icon = ICON[states[i]]
          return (
            <li key={i} className={cn("flex items-center gap-2", states[i] === "skipped" && "text-muted-foreground line-through")}>
              <Icon className={cn("size-3.5 shrink-0", states[i] === "done" ? "text-emerald-600 dark:text-emerald-400" : states[i] === "waiting" ? "text-amber-600" : "text-muted-foreground")} />
              {s.title}
              {states[i] === "waiting" && <span className="text-xs text-amber-700 dark:text-amber-400">needs your OK</span>}
            </li>
          )
        })}
      </ol>
    </div>
  )
}

/**
 * A propose_changes batch: every change listed (summaries built by code from
 * the exact inputs), approved or rejected as one signed decision.
 */
export function ChangesCard({
  part,
  titleOf,
  onRespond,
  actionStatus,
  onAction,
  stalled = false,
}: {
  part: ToolPart
  titleOf: (id: string) => string | undefined
  /** The request carrying the decision failed; it can be sent again. */
  stalled?: boolean
  onRespond?: (approvalId: string, approved: boolean) => void
  actionStatus?: (id: string) => ActionStatus | undefined
  onAction?: (op: ActionOp, id: string) => void
}) {
  const changes = ((part.input as { changes?: Change[] })?.changes ?? []) as Change[]
  const results = part.state === "output-available" ? ((part.output as { results?: ChangeResult[] })?.results ?? []) : null
  const pending = part.state === "approval-requested" && part.approval && onRespond
  return (
    <div className={cn("w-full max-w-xl space-y-3 rounded-2xl border border-border/60 bg-background/70 p-4", pending && "border-amber-500/30 bg-linear-to-b from-amber-500/10 to-amber-500/[0.02] shadow-sm")} data-testid={pending ? "batch-approval" : "batch-result"}>
      <p className="flex items-center gap-2 text-sm font-medium">
        <ShieldCheck className="size-4 text-amber-600 dark:text-amber-400" />
        {pending ? `Vaani wants to make ${changes.length} changes` : `${changes.length} changes`}
      </p>
      <ul className="space-y-2">
        {changes.map((c, i) => {
          const summary = isWriteTool(c.tool) ? describeProposal(c.tool, c.input, titleOf(String(c.input.eventId ?? ""))) : c.tool
          const r = results?.[i]
          return (
            <li key={i} className="text-sm">
              <span className="flex items-start gap-2">
                {results ? r?.ok ? <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-emerald-600" /> : <XCircle className="mt-0.5 size-3.5 shrink-0 text-destructive" /> : <Circle className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />}
                <span>
                  <span className="block">{summary}</span>
                  {c.tool === "send_email" && <span className="line-clamp-3 block whitespace-pre-wrap text-xs text-muted-foreground">{unescapeNewlines(String(c.input.body ?? ""))}</span>}
                  {r && !r.ok && <span className="block text-xs text-destructive">{r.error}</span>}
                  {r?.ok && <ChangeStatus result={r.result} actionStatus={actionStatus} onAction={onAction} />}
                </span>
              </span>
            </li>
          )
        })}
      </ul>
      {pending && part.approval?.requestReason && <p className="text-xs text-amber-800 dark:text-amber-300">{part.approval.requestReason}</p>}
      {pending && (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" className="rounded-full px-4" onClick={() => onRespond(part.approval!.id, true)}>
            <Check /> Approve all
          </Button>
          <Button size="sm" variant="outline" className="rounded-full px-4" onClick={() => onRespond(part.approval!.id, false)}>
            <X /> Reject all
          </Button>
        </div>
      )}
      {!pending && !results && (
        <p className={cn("text-xs text-muted-foreground", part.state === "output-error" && "text-destructive")}>
          {part.state === "output-denied" || part.approval?.approved === false
            ? "Not made"
            : part.state === "output-error"
              ? `Not made: ${"errorText" in part && part.errorText ? part.errorText : "something went wrong"}`
              : part.state === "approval-requested"
                ? "Not answered, so nothing was changed"
                : stalled
                  ? "Approved, not sent yet"
                  : "Working…"}
        </p>
      )}
    </div>
  )
}

/** Per-change safety net inside a batch: the email countdown / Cancel, or "undone" for calendar changes. */
function ChangeStatus({ result, actionStatus, onAction }: { result: unknown; actionStatus?: (id: string) => ActionStatus | undefined; onAction?: (op: ActionOp, id: string) => void }) {
  const r = result as { actionId?: string; scheduled?: { actionId: string; sendAt: string } } | undefined
  if (r?.scheduled && onAction) {
    return (
      <span className="block text-xs">
        <EmailCountdown id={r.scheduled.actionId} sendAt={r.scheduled.sendAt} status={actionStatus?.(r.scheduled.actionId)} onAction={onAction} />
      </span>
    )
  }
  if (r?.actionId && actionStatus?.(r.actionId) === "undone") return <span className="block text-xs text-muted-foreground">undone</span>
  return null
}

/**
 * Several changes proposed together get one card: tick the ones you want and
 * approve once. Summaries are built by code from the exact inputs that will run.
 */
export function BatchApproval({
  parts,
  titleOf,
  onSubmit,
}: {
  parts: ToolPart[]
  titleOf: (id: string) => string | undefined
  onSubmit: (decisions: { approvalId: string; approved: boolean }[]) => void
}) {
  const [checked, setChecked] = useState<Record<string, boolean>>(() => Object.fromEntries(parts.map((p) => [p.approval!.id, true])))
  const selected = parts.filter((p) => checked[p.approval!.id]).length
  return (
    <div className="w-full max-w-xl space-y-3 rounded-2xl border border-amber-500/30 bg-linear-to-b from-amber-500/10 to-amber-500/[0.02] p-4 shadow-sm" data-testid="batch-approval">
      <p className="flex items-center gap-2 text-sm font-medium">
        <ShieldCheck className="size-4 text-amber-600 dark:text-amber-400" />
        Vaani wants to make {parts.length} changes
      </p>
      <ul className="space-y-2">
        {parts.map((p) => {
          const name = getToolName(p)
          const input = (p.input ?? {}) as Record<string, unknown>
          const summary = isWriteTool(name) ? describeProposal(name, input, titleOf(String(input.eventId ?? ""))) : TOOL_LABELS[name] ?? name
          const id = p.approval!.id
          return (
            <li key={id} className="text-sm">
              <label className="flex cursor-pointer items-start gap-2">
                <input type="checkbox" className="mt-1" checked={checked[id]} onChange={(e) => setChecked({ ...checked, [id]: e.target.checked })} aria-label={summary} />
                <span className="space-y-0.5">
                  <span className="block">{summary}</span>
                  {name === "send_email" && <span className="line-clamp-3 block whitespace-pre-wrap text-xs text-muted-foreground">{String(input.body ?? "")}</span>}
                  {p.approval?.requestReason && <span className="block text-xs text-amber-800 dark:text-amber-300">{p.approval.requestReason}</span>}
                </span>
              </label>
            </li>
          )
        })}
      </ul>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" className="rounded-full px-4" disabled={selected === 0} onClick={() => onSubmit(parts.map((p) => ({ approvalId: p.approval!.id, approved: !!checked[p.approval!.id] })))}>
          <Check /> Approve {selected === parts.length ? "all" : `${selected} selected`}
        </Button>
        <Button size="sm" variant="outline" className="rounded-full px-4" onClick={() => onSubmit(parts.map((p) => ({ approvalId: p.approval!.id, approved: false })))}>
          <X /> Reject all
        </Button>
      </div>
    </div>
  )
}
