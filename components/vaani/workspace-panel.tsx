"use client"

import { useEffect, useState } from "react"
import { CheckCircle2, Circle, KeyRound, LogOut, MapPin, RotateCcw, ShieldCheck, Users } from "lucide-react"
import { AgentPanel, CollapsibleSection } from "./agent-panel"
import { GoogleConnectCard } from "./google-connect"
import { Initials } from "./brand"
import type { useProposals } from "./proposals-panel"
import { CategoryChip, useTriage } from "./triage-panel"
import { Button } from "@/components/ui/button"
import type { GoogleAccount } from "./chat"
import { cn } from "@/lib/utils"
import type { DemoState } from "@/lib/workspace/types"

type Tab = "calendar" | "inbox" | "sent" | "agent"

const localDate = (offsetDays = 0) => new Date(Date.now() + offsetDays * 86_400_000).toLocaleDateString("en-CA")

function dayLabel(date: string) {
  if (date === localDate(0)) return "Today"
  if (date === localDate(1)) return "Tomorrow"
  return new Date(`${date}T00:00:00`).toLocaleDateString(undefined, {
    weekday: "long",
    day: "numeric",
    month: "short",
  })
}

/** A stable shade per event, from its title, so neighbouring events are told apart. */
function shade(text: string) {
  let h = 0
  for (const ch of text) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return 35 + (h % 4) * 15
}

const when = (local: string) =>
  local.slice(0, 10) === localDate(0)
    ? local.slice(11)
    : new Date(`${local}:00`).toLocaleDateString(undefined, {
        day: "numeric",
        month: "short",
      })

const sender = (from: string) => from.replace(/<.*>/, "").replace(/"/g, "").trim() || from

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="rounded-2xl border border-dashed border-border/80 px-4 py-6 text-center text-sm text-muted-foreground">{children}</p>
}

function GooglePanel({
  account,
  onDisconnect,
  memoryVersion,
  proposals,
  triage,
  focusAgent,
  focusAgentTab,
}: {
  account: GoogleAccount
  onDisconnect: () => void
  memoryVersion: number
  proposals: ReturnType<typeof useProposals>
  triage: ReturnType<typeof useTriage>
  focusAgent: number
  focusAgentTab?: "today" | "settings"
}) {
  const has = (scope: string) => account.scopes.some((s) => s.endsWith(scope))
  const access = [
    { label: "Calendar (read and change)", ok: has("calendar.events") },
    { label: "Gmail (read)", ok: has("gmail.readonly") },
    { label: "Gmail (send)", ok: has("gmail.send") },
    { label: "Contacts (read)", ok: has("contacts.readonly") },
  ]
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-3 border-b border-border/60 px-5 py-4">
        <Initials name={account.name || account.email} className="size-10 text-sm" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">Your Google account</p>
          <p className="truncate text-xs text-muted-foreground">{account.email}</p>
        </div>
        <span className="flex items-center gap-1.5 rounded-full bg-emerald-500/10 px-2.5 py-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
          <span className="size-1.5 rounded-full bg-emerald-500" />
          Connected
        </span>
      </div>
      <div className="flex-1 space-y-5 overflow-y-auto p-4 text-sm">
        <CollapsibleSection
          id="google-access"
          icon={KeyRound}
          title="Access you granted"
          hint={`${access.filter((a) => a.ok).length} of ${access.length} permissions. Every change still waits for your OK.`}
          defaultOpen={false}
        >
          <div className="space-y-2 rounded-2xl border border-border/60 bg-background/60 p-4">
            {access.map((a) => (
              <p key={a.label} className="flex items-center gap-2">
                {a.ok ? <CheckCircle2 className="size-4 text-emerald-500" /> : <Circle className="size-4 text-muted-foreground/50" />}
                {a.label}
                {!a.ok && <span className="text-xs text-muted-foreground">(not granted)</span>}
                {!a.ok && a.label.startsWith("Contacts") && (
                  <a href="/api/google/connect" className="ml-auto text-xs font-medium underline-offset-2 hover:underline">
                    Allow
                  </a>
                )}
              </p>
            ))}
            <p className="flex gap-2 border-t border-border/60 pt-3 text-xs text-muted-foreground">
              <ShieldCheck className="size-4 shrink-0 text-brand" />
              Vaani reads on its own, but every event change and every email waits for your approval. Your Google token is stored encrypted and removed when you
              disconnect.
            </p>
          </div>
        </CollapsibleSection>
        <AgentPanel proposals={proposals} triage={triage} memoryVersion={memoryVersion} focus={focusAgent} focusTab={focusAgentTab} />
        <Button variant="outline" size="sm" className="rounded-full" onClick={onDisconnect}>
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
  focusAgentTab,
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
  focusAgentTab?: "today" | "settings"
}) {
  const [tab, setTab] = useState<Tab>("calendar")
  // Reset wipes the sandbox and every chat: one tap asks, the second does it.
  const [confirmReset, setConfirmReset] = useState(false)
  const triage = useTriage(memoryVersion)
  const category = new Map(triage.data?.triage.map((t) => [t.emailId, t.category]))
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- external request to show the Agent tab
    if (focusAgent) setTab("agent")
  }, [focusAgent])
  if (google) return <GooglePanel account={google} onDisconnect={onDisconnectGoogle} memoryVersion={memoryVersion} proposals={proposals} triage={triage} focusAgent={focusAgent} focusAgentTab={focusAgentTab} />

  const byDay = new Map<string, DemoState["events"]>()
  for (const e of [...state.events].sort((a, b) => a.start.localeCompare(b.start))) {
    const day = e.start.slice(0, 10)
    byDay.set(day, [...(byDay.get(day) ?? []), e])
  }

  const tabs: { id: Tab; label: string; count?: number }[] = [
    { id: "calendar", label: "Calendar" },
    {
      id: "inbox",
      label: "Inbox",
      count: state.inbox.filter((m) => m.unread).length,
    },
    { id: "sent", label: "Sent", count: state.sent.length },
    { id: "agent", label: "Agent", count: proposals.pending },
  ]

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-3 px-5 pt-4 pb-3">
        <Initials name={state.owner.name} className="size-10 text-sm" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold">Demo workspace</p>
          <p className="truncate text-xs text-muted-foreground">Sandboxed calendar and inbox for {state.owner.name}</p>
        </div>
        <Button variant="ghost" size="icon" className="rounded-full" onClick={() => setConfirmReset((c) => !c)} title="Reset demo" aria-label="Reset demo" aria-expanded={confirmReset}>
          <RotateCcw />
        </Button>
      </div>
      {confirmReset && (
        <div className="animate-rise mx-4 mb-3 space-y-2 rounded-2xl border border-border/70 bg-background/70 p-3 text-sm" role="alertdialog" aria-label="Reset the demo?">
          <p>Start over? This puts the sample calendar and inbox back and clears your chats here.</p>
          <div className="flex gap-2">
            <Button
              size="sm"
              variant="destructive"
              className="rounded-full"
              data-testid="confirm-reset"
              onClick={() => {
                setConfirmReset(false)
                onReset()
              }}
            >
              Reset demo
            </Button>
            <Button size="sm" variant="ghost" className="rounded-full" onClick={() => setConfirmReset(false)} autoFocus>
              Cancel
            </Button>
          </div>
        </div>
      )}

      {googleAvailable && (
        <div className="px-4 pb-3">
          <GoogleConnectCard />
        </div>
      )}

      <div className="px-4" role="tablist" aria-label="Workspace">
        <div className="grid grid-cols-4 gap-1 rounded-full border border-border/60 bg-muted/60 p-1">
          {tabs.map((t) => (
            <button
              key={t.id}
              id={`ws-tab-${t.id}`}
              role="tab"
              aria-selected={tab === t.id}
              aria-controls="ws-tabpanel"
              tabIndex={tab === t.id ? 0 : -1}
              onClick={() => setTab(t.id)}
              onKeyDown={(e) => {
                // Arrow keys move between tabs, as screen-reader users expect from a tab list.
                if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return
                const i = tabs.findIndex((x) => x.id === tab)
                const next = tabs[(i + (e.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length].id
                setTab(next)
                document.getElementById(`ws-tab-${next}`)?.focus()
              }}
              className={cn(
                "flex min-h-9 cursor-pointer items-center justify-center gap-1.5 rounded-full px-2 text-xs font-medium transition-all duration-200 focus-visible:outline-2 focus-visible:outline-brand",
                tab === t.id ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
              )}
            >
              <span className="truncate">{t.label}</span>
              {!!t.count && (
                <span className={cn("rounded-full px-1.5 text-[10px] tabular-nums", tab === t.id ? "bg-brand text-brand-foreground" : "bg-foreground/10")}>
                  {t.count}
                </span>
              )}
            </button>
          ))}
        </div>
      </div>

      <div id="ws-tabpanel" role="tabpanel" aria-labelledby={`ws-tab-${tab}`} className="flex-1 space-y-5 overflow-y-auto p-4">
        {tab === "agent" && <AgentPanel proposals={proposals} triage={triage} memoryVersion={memoryVersion} onWorkspace={onWorkspace} focus={focusAgent} focusTab={focusAgentTab} />}

        {tab === "calendar" &&
          (byDay.size === 0 ? (
            <Empty>Your calendar is empty. Ask Vaani to add something.</Empty>
          ) : (
            [...byDay.entries()].map(([day, events]) => (
              <section key={day} className="space-y-2">
                <h3 className="flex items-baseline justify-between px-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                  {dayLabel(day)}
                  <span className="font-normal normal-case">
                    {events.length} {events.length === 1 ? "event" : "events"}
                  </span>
                </h3>
                {events.map((e) => (
                  <div
                    key={e.id}
                    className="animate-rise flex gap-3 rounded-2xl border border-border/60 bg-background/70 p-3 transition-colors hover:border-border"
                  >
                    <div className="w-11 shrink-0 text-right tabular-nums">
                      <p className="text-sm font-semibold">{e.start.slice(11)}</p>
                      <p className="text-[11px] text-muted-foreground">{e.end.slice(11)}</p>
                    </div>
                    <span
                      className="w-1 shrink-0 rounded-full"
                      style={{
                        background: `color-mix(in oklch, var(--foreground) ${shade(e.title)}%, transparent)`,
                      }}
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{e.title}</p>
                      <p className="flex flex-wrap items-center gap-x-3 text-xs text-muted-foreground">
                        <span>
                          {e.start.slice(11)} to {e.end.slice(11)}
                        </span>
                        {e.location && (
                          <span className="flex items-center gap-1 truncate">
                            <MapPin className="size-3" />
                            {e.location}
                          </span>
                        )}
                        {!!e.attendees?.length && (
                          <span className="flex items-center gap-1">
                            <Users className="size-3" />
                            {e.attendees.length}
                          </span>
                        )}
                      </p>
                    </div>
                  </div>
                ))}
              </section>
            ))
          ))}

        {tab === "inbox" && (
          <div className="space-y-2">
            {[...state.inbox]
              .sort((a, b) => b.receivedAt.localeCompare(a.receivedAt))
              .map((m) => (
                <div key={m.id} className="animate-rise flex gap-3 rounded-2xl border border-border/60 bg-background/70 p-3">
                  <Initials name={sender(m.from)} className="size-9" />
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center gap-2">
                      <p className={cn("min-w-0 flex-1 truncate text-sm", m.unread ? "font-semibold" : "text-muted-foreground")}>{sender(m.from)}</p>
                      <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">{when(m.receivedAt)}</span>
                      {m.unread && <span className="size-2 shrink-0 rounded-full bg-brand" aria-label="Unread" />}
                    </div>
                    <div className="flex items-center gap-2">
                      {category.get(m.id) && <CategoryChip category={category.get(m.id)!} />}
                      <p className={cn("truncate text-sm", m.unread && "font-medium")}>{m.subject}</p>
                    </div>
                    <p className="line-clamp-1 text-xs text-muted-foreground">{m.body}</p>
                  </div>
                </div>
              ))}
          </div>
        )}

        {tab === "sent" &&
          (state.sent.length === 0 ? (
            <Empty>Nothing sent yet. Vaani can only send after you approve.</Empty>
          ) : (
            <div className="space-y-2">
              {[...state.sent].reverse().map((m) => (
                <div key={m.id} className="animate-rise space-y-1 rounded-2xl border border-border/60 bg-background/70 p-3">
                  <div className="flex items-center gap-2">
                    <Initials name={m.to} className="size-6 text-[9px]" />
                    <p className="min-w-0 flex-1 truncate text-xs text-muted-foreground">To {m.to}</p>
                    <span className="text-[11px] text-muted-foreground tabular-nums">{when(m.sentAt)}</span>
                  </div>
                  <p className="text-sm font-medium">{m.subject}</p>
                  <p className="line-clamp-4 text-xs whitespace-pre-wrap text-muted-foreground">{m.body}</p>
                </div>
              ))}
            </div>
          ))}
      </div>
    </div>
  )
}
