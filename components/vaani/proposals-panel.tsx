"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { AlertTriangle, Bot, Check, Pencil, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import type { DemoState } from "@/lib/workspace/types"
import { cn } from "@/lib/utils"
import { closeWhatsAppTab, openWhatsAppTab, sendToWhatsAppTab } from "@/lib/whatsapp-window"

export interface Proposal {
  id: string
  source: "mcp" | "routine" | "triage" | "call" | "promise" | "followup" | "tickets"
  sourceLabel: string
  tool: string
  summary: string
  warning: string | null
  status: "pending" | "running" | "approved" | "rejected" | "failed"
  error: string | null
  draft: { to: string; subject: string; body: string } | null
  actionId: string | null
  /** What Vaani did after a decision on a reschedule that came from a phone call ("I've emailed Priya to confirm."). */
  followUp: string | null
  /** A talk link's WhatsApp message, ready to send. */
  whatsapp?: string | null
  createdAt: string
}

/** Pending requests, refreshed on demand and every 30 s while the tab is visible. */
export function useProposals(version: number, sessionReady = true) {
  const [proposals, setProposals] = useState<Proposal[] | null>(null)
  // While a decision is in flight, a poll mustn't overwrite its optimistic status;
  // `epoch` also drops a poll that started before the decision and lands after it.
  const deciding = useRef(0)
  const epoch = useRef(0)
  const refresh = useCallback(async () => {
    const started = epoch.current
    const res = await fetch("/api/proposals").catch(() => null)
    const list = res?.ok ? ((await res.json().catch(() => null)) as Proposal[] | null) : null
    if (list && deciding.current === 0 && epoch.current === started) setProposals(list)
  }, [])
  /** Runs a decision with polls held off until it settles, then refreshes. */
  const hold = useCallback(
    async <T,>(work: () => Promise<T>): Promise<T> => {
      const release = () => {
        deciding.current--
        epoch.current++
        if (deciding.current === 0) void refresh()
      }
      deciding.current++
      epoch.current++
      let result: T
      try {
        result = await work()
      } catch (err) {
        release()
        throw err
      }
      release()
      return result
    },
    [refresh],
  )
  useEffect(() => {
    if (!sessionReady) return // the API needs the session cookie, set on first visit
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on mount / when a turn ends
    void refresh()
    const t = setInterval(() => document.visibilityState === "visible" && void refresh(), 30_000)
    return () => clearInterval(t)
  }, [refresh, version, sessionReady])
  return { proposals, refresh, setProposals, hold, pending: proposals?.filter((p) => p.status === "pending").length ?? 0 }
}

const STATUS: Record<Proposal["status"], string> = {
  pending: "",
  running: "running…",
  approved: "done",
  rejected: "rejected",
  failed: "failed",
}

/**
 * Changes suggested by routines, inbox triage or connected apps (MCP). Nothing
 * runs until you approve it here; email drafts can be edited first.
 */
export function ProposalsPanel({ state, onWorkspace }: { state: ReturnType<typeof useProposals>; onWorkspace?: (w: DemoState) => void }) {
  const { proposals, setProposals, hold } = state
  const [editing, setEditing] = useState<{ id: string; subject: string; body: string } | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function decide(p: Proposal, op: "approve" | "reject") {
    setError(null)
    const before = p.status
    const edits = editing?.id === p.id ? { subject: editing.subject, body: editing.body } : undefined
    const setStatus = (status: Proposal["status"]) => setProposals((prev) => prev?.map((x) => (x.id === p.id ? { ...x, status } : x)) ?? null)
    setStatus(op === "approve" ? "running" : "rejected")
    // A talk link going out on WhatsApp: open the tab now, while this is still a click.
    if (op === "approve" && p.tool === "call_contact" && /WhatsApp/.test(p.summary)) openWhatsAppTab(p.id)
    await hold(async () => {
      try {
        const res = await fetch(`/api/proposals/${p.id}/${op}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ edits }) })
        const data = await res.json().catch(() => ({}))
        if (!res.ok) {
          closeWhatsAppTab(p.id)
          setStatus(before)
          setError(data.error ?? "That didn't work.")
          return
        }
        if (data.whatsapp) {
          sendToWhatsAppTab(p.id, data.whatsapp)
          setProposals((prev) => prev?.map((x) => (x.id === p.id ? { ...x, whatsapp: data.whatsapp } : x)) ?? null)
        } else closeWhatsAppTab(p.id)
        setEditing((e) => (e?.id === p.id ? null : e))
        if (data.workspace && onWorkspace) onWorkspace(data.workspace)
      } catch {
        closeWhatsAppTab(p.id)
        setStatus(before)
        setError("That didn't go through. Check your connection and try again.")
      }
    })
  }

  // Approved requests keep the chat's safety net: Undo for calendar changes, Cancel during an email's send window.
  const [undone, setUndone] = useState<Record<string, string>>({})
  async function undo(p: Proposal) {
    const res = await fetch(`/api/actions/${p.actionId}/undo`, { method: "POST" }).catch(() => null)
    if (!res) return setError("That didn't go through. Check your connection and try again.")
    const data = await res.json().catch(() => ({}))
    setUndone((u) => ({ ...u, [p.id]: res.ok ? (data.status === "cancelled" ? "cancelled, not sent" : data.status === "undone" ? "undone" : data.status) : (data.error ?? "can't undo") }))
    if (data.workspace && onWorkspace) onWorkspace(data.workspace)
  }

  if (proposals === null) return <p className="rounded-2xl border border-dashed border-border/80 px-4 py-4 text-center text-xs leading-relaxed text-muted-foreground">Loading…</p>
  if (proposals.length === 0) {
    return <p className="rounded-2xl border border-dashed border-border/80 px-4 py-4 text-center text-xs leading-relaxed text-muted-foreground">Nothing waiting. When a routine, inbox triage or a connected app wants to change something, it shows up here for your OK.</p>
  }
  return (
    <div className="space-y-2">
      {error && <p className="rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-1.5 text-xs text-destructive">{error}</p>}
      {proposals.slice(0, 12).map((p) => (
        <div key={p.id} data-proposal={p.status} className={cn("animate-rise space-y-2.5 rounded-2xl border border-border/60 bg-background/70 p-4 text-sm", p.status === "pending" && "border-amber-500/30 bg-linear-to-b from-amber-500/10 to-amber-500/[0.02] shadow-sm")}>
          <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
            <span className="flex items-center gap-1.5">
              <Bot className="size-3.5" />
              {p.sourceLabel}
            </span>
            {p.status !== "pending" && (
              <span className="flex items-center gap-2">
                <span className={cn(p.status === "failed" && "text-destructive", p.status === "approved" && !undone[p.id] && "text-emerald-600 dark:text-emerald-400")}>{undone[p.id] ?? STATUS[p.status]}</span>
                {p.status === "approved" && p.actionId && !undone[p.id] && (
                  <button className="font-medium underline-offset-2 hover:underline" onClick={() => void undo(p)}>
                    {p.tool === "send_email" ? "Cancel" : "Undo"}
                  </button>
                )}
              </span>
            )}
          </div>
          <p className="font-medium">{p.summary}</p>
          {p.followUp && (p.status === "approved" || p.status === "rejected") && <p className="text-xs text-muted-foreground">{p.followUp}</p>}
          {p.whatsapp && p.status === "approved" && (
            <a
              href={p.whatsapp}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-9 w-fit items-center rounded-full bg-[#25d366] px-3.5 text-xs font-semibold text-white hover:brightness-95 focus-visible:ring-2 focus-visible:ring-[#25d366]/50 focus-visible:outline-none"
            >
              Send on WhatsApp
            </a>
          )}
          {p.warning && (
            <p className="flex items-start gap-1.5 text-xs text-amber-700 dark:text-amber-400">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
              {p.warning}
            </p>
          )}
          {p.error && <p className="text-xs text-destructive">{p.error}</p>}
          {p.draft && p.status === "pending" && (
            editing?.id === p.id ? (
              <div className="space-y-1.5">
                <input aria-label="Subject" value={editing.subject} onChange={(e) => setEditing({ ...editing, subject: e.target.value })} className="w-full rounded border bg-background px-2 py-1 text-base sm:text-xs" />
                <textarea aria-label="Body" rows={5} value={editing.body} onChange={(e) => setEditing({ ...editing, body: e.target.value })} className="w-full rounded border bg-background px-2 py-1 text-base sm:text-xs" />
              </div>
            ) : (
              <p className="line-clamp-4 whitespace-pre-wrap rounded border bg-background/60 px-2 py-1.5 text-xs text-muted-foreground">{p.draft.body}</p>
            )
          )}
          {p.status === "pending" && (
            <div className="flex flex-wrap gap-2">
              <Button size="sm" className="rounded-full px-4" onClick={() => void decide(p, "approve")}>
                <Check /> Approve
              </Button>
              <Button size="sm" variant="outline" className="rounded-full px-4" onClick={() => void decide(p, "reject")}>
                <X /> Reject
              </Button>
              {p.draft && editing?.id !== p.id && (
                <Button size="sm" variant="ghost" className="rounded-full" onClick={() => setEditing({ id: p.id, subject: p.draft!.subject, body: p.draft!.body })}>
                  <Pencil /> Edit
                </Button>
              )}
            </div>
          )}
        </div>
      ))}
    </div>
  )
}
