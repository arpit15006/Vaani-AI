"use client"

import { useEffect, useState } from "react"
import { Bot, CalendarDays, Inbox, LogOut, RotateCcw, Send, ShieldCheck } from "lucide-react"
import { AgentPanel } from "./agent-panel"
import type { useProposals } from "./proposals-panel"
import { CategoryChip, useTriage } from "./triage-panel"
import { Button } from "@/components/ui/button"
import { buttonVariants } from "@/components/ui/button-variants"
import type { GoogleAccount } from "./chat"
import { cn } from "@/lib/utils"
import type { DemoState } from "@/lib/workspace/types"

type Tab = "calendar" | "inbox" | "sent" | "agent"

function dayLabel(date: string) {
  return new Date(`${date}T00:00:00`).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "short" })
}

function GooglePanel({
  account,
  onDisconnect,
  memoryVersion,
  proposals,
  triage,
}: {
  account: GoogleAccount
  onDisconnect: () => void
  memoryVersion: number
  proposals: ReturnType<typeof useProposals>
  triage: ReturnType<typeof useTriage>
}) {
  const has = (scope: string) => account.scopes.some((s) => s.endsWith(scope))
  const access = [
    { label: "Calendar (read and change)", ok: has("calendar.events") },
    { label: "Gmail (read)", ok: has("gmail.readonly") },
    { label: "Gmail (send)", ok: has("gmail.send") },
  ]
  return (
    <div className="flex h-full flex-col">
      <div className="border-b px-4 py-3">
        <p className="text-sm font-semibold">Your Google account</p>
        <p className="truncate text-xs text-muted-foreground">{account.email}</p>
      </div>
      <div className="flex-1 space-y-4 overflow-y-auto p-4 text-sm">
        <div className="space-y-1.5">
          <p className="text-xs font-medium text-muted-foreground">Access you granted</p>
          {access.map((a) => (
            <p key={a.label} className="flex items-center gap-2">
              <span className={cn("size-1.5 rounded-full", a.ok ? "bg-emerald-500" : "bg-muted-foreground/40")} />
              {a.label}
              {!a.ok && <span className="text-xs text-muted-foreground">(not granted)</span>}
            </p>
          ))}
        </div>
        <div className="flex gap-2 rounded-lg border bg-muted/40 p-3 text-xs text-muted-foreground">
          <ShieldCheck className="size-4 shrink-0" />
          <p>
            Vaani reads on its own but every event change and every email waits for your approval. Your Google token is stored
            encrypted and removed when you disconnect.
          </p>
        </div>
        <AgentPanel proposals={proposals} triage={triage} memoryVersion={memoryVersion} />
        <Button variant="outline" size="sm" onClick={onDisconnect}>
          <LogOut /> Disconnect Google
        </Button>
      </div>
    </div>
  )
}

export function WorkspacePanel({
  state,
  google,
  googleAvailable,
  onReset,
  onDisconnectGoogle,
  memoryVersion,
  proposals,
  onWorkspace,
  focusAgent,
}: {
  state: DemoState
  google: GoogleAccount | null
  googleAvailable: boolean
  onReset: () => void
  onDisconnectGoogle: () => void
  memoryVersion: number
  proposals: ReturnType<typeof useProposals>
  onWorkspace: (w: DemoState) => void
  /** Bumped to jump to the Agent tab (e.g. from a notification). */
  focusAgent: number
}) {
  const [tab, setTab] = useState<Tab>("calendar")
  const triage = useTriage(memoryVersion)
  const category = new Map(triage.data?.triage.map((t) => [t.emailId, t.category]))
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- external request to show the Agent tab
    if (focusAgent) setTab("agent")
  }, [focusAgent])
  if (google) return <GooglePanel account={google} onDisconnect={onDisconnectGoogle} memoryVersion={memoryVersion} proposals={proposals} triage={triage} />

  const byDay = new Map<string, DemoState["events"]>()
  for (const e of [...state.events].sort((a, b) => a.start.localeCompare(b.start))) {
    const day = e.start.slice(0, 10)
    byDay.set(day, [...(byDay.get(day) ?? []), e])
  }

  const tabs: { id: Tab; label: string; icon: typeof Inbox; count?: number }[] = [
    { id: "calendar", label: "Calendar", icon: CalendarDays },
    { id: "inbox", label: "Inbox", icon: Inbox, count: state.inbox.filter((m) => m.unread).length },
    { id: "sent", label: "Sent", icon: Send, count: state.sent.length },
    { id: "agent", label: "Agent", icon: Bot, count: proposals.pending },
  ]

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between border-b px-4 py-3">
        <div>
          <p className="text-sm font-semibold">Demo workspace</p>
          <p className="text-xs text-muted-foreground">Sandboxed calendar and inbox for {state.owner.name}</p>
        </div>
        <Button variant="ghost" size="icon-sm" onClick={onReset} title="Reset demo">
          <RotateCcw />
        </Button>
      </div>

      <div className="flex gap-0.5 overflow-x-auto border-b px-2 py-1.5">
        {tabs.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={cn(
              "flex shrink-0 items-center gap-1.5 rounded-md px-2 py-1 text-xs transition-colors",
              tab === t.id ? "bg-muted font-medium" : "text-muted-foreground hover:text-foreground",
            )}
          >
            <t.icon className="size-3.5" />
            {t.label}
            {!!t.count && <span className="rounded-full bg-primary px-1.5 text-[10px] text-primary-foreground">{t.count}</span>}
          </button>
        ))}
      </div>

      {googleAvailable && (
        <div className="border-b px-4 py-2.5">
          {/* A plain link: the OAuth flow is a full-page redirect to Google. */}
          <a href="/api/google/connect" className={cn(buttonVariants({ variant: "outline", size: "sm" }), "w-full")}>
            Use my Google account instead
          </a>
        </div>
      )}

      <div className="flex-1 overflow-y-auto p-3 space-y-4">
        {tab === "agent" && <AgentPanel proposals={proposals} triage={triage} memoryVersion={memoryVersion} onWorkspace={onWorkspace} />}

        {tab === "calendar" &&
          [...byDay.entries()].map(([day, events]) => (
            <section key={day} className="space-y-1.5">
              <h3 className="px-1 text-xs font-medium text-muted-foreground">{dayLabel(day)}</h3>
              {events.map((e) => (
                <div key={e.id} className="rounded-lg border px-3 py-2">
                  <p className="text-sm font-medium">{e.title}</p>
                  <p className="text-xs text-muted-foreground">
                    {e.start.slice(11)} to {e.end.slice(11)}
                    {e.location ? ` · ${e.location}` : ""}
                  </p>
                </div>
              ))}
            </section>
          ))}

        {tab === "inbox" &&
          [...state.inbox]
            .sort((a, b) => b.receivedAt.localeCompare(a.receivedAt))
            .map((m) => (
              <div key={m.id} className="rounded-lg border px-3 py-2 space-y-0.5">
                <div className="flex items-center gap-2">
                  {m.unread && <span className="size-1.5 shrink-0 rounded-full bg-blue-500" />}
                  {category.get(m.id) && <CategoryChip category={category.get(m.id)!} />}
                  <p className={cn("truncate text-sm", m.unread && "font-semibold")}>{m.subject}</p>
                </div>
                <p className="truncate text-xs text-muted-foreground">{m.from}</p>
              </div>
            ))}

        {tab === "sent" &&
          (state.sent.length === 0 ? (
            <p className="px-1 text-sm text-muted-foreground">Nothing sent yet. Vaani can only send after you approve.</p>
          ) : (
            [...state.sent].reverse().map((m) => (
              <div key={m.id} className="rounded-lg border px-3 py-2 space-y-1">
                <p className="text-sm font-medium">{m.subject}</p>
                <p className="text-xs text-muted-foreground">To {m.to}</p>
                <p className="text-xs whitespace-pre-wrap line-clamp-4">{m.body}</p>
              </div>
            ))
          ))}
      </div>
    </div>
  )
}
