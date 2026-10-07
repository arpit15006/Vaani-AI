"use client"

import { useEffect, useState, type KeyboardEvent, type ReactNode } from "react"
import { Bell, BookOpen, Brain, Smartphone, HeartHandshake, ChevronDown, FileSearch, Mic, Gift, ListTodo, Moon, Wallet, Handshake, MapPin, MessageCircleQuestion, Inbox, MessagesSquare, PhoneCall, Plug, Repeat, ShieldCheck, type LucideIcon } from "lucide-react"
import { ConnectPanel } from "./connect-panel"
import { MemoryPanel } from "./memory-panel"
import { RoutinesPanel } from "./routines-panel"
import { TriagePanel, type useTriage } from "./triage-panel"
import { MorningCallPanel } from "./morning-call-panel"
import { CallsPanel } from "./calls-panel"
import { ProposalsPanel, type useProposals } from "./proposals-panel"
import { PromisesPanel } from "./promises-panel"
import { PlacesPanel } from "./places-panel"
import { CheckinsToggle } from "./checkins-toggle"
import { BirthdaysPanel } from "./birthdays-panel"
import { ListsPanel } from "./lists-panel"
import { WrapUpSetting } from "./wrapup-setting"
import { FilesPanel } from "./files-panel"
import { MoneySetting } from "./money-setting"
import { NotificationSettings } from "./notification-settings"
import { RemindersPanel } from "./reminders-panel"
import { RecorderPanel } from "./recorder-panel"
import { JournalPanel } from "./journal-panel"
import { ConnectIphoneCard, IphonePairing } from "./iphone-pairing"
import { NewsTopics } from "./news-topics"
import { TouchPanel } from "./touch-panel"
import type { DemoState } from "@/lib/workspace/types"
import { cn } from "@/lib/utils"
import { VAANI_VERSION } from "@/lib/site/version"

/** Whether a section is open, remembered per section in this browser only. */
function useSectionOpen(id: string, defaultOpen: boolean) {
  const key = `vaani_section_${id}`
  const [open, setOpen] = useState(defaultOpen)
  useEffect(() => {
    try {
      const saved = localStorage.getItem(key)
      // eslint-disable-next-line react-hooks/set-state-in-effect -- read once after hydration
      if (saved === "open" || saved === "closed") setOpen(saved === "open")
    } catch {
      // Storage blocked (private window): the section keeps its default.
    }
  }, [key])
  const toggle = () =>
    setOpen((o) => {
      try {
        localStorage.setItem(key, o ? "closed" : "open")
      } catch {}
      return !o
    })
  return [open, toggle] as const
}

/** A panel section whose header folds it away. */
export function CollapsibleSection({
  id,
  icon: Icon,
  title,
  hint,
  badge,
  defaultOpen = true,
  children,
}: {
  id: string
  icon: LucideIcon
  title: string
  hint?: string
  badge?: number
  defaultOpen?: boolean
  children: ReactNode
}) {
  const [open, toggle] = useSectionOpen(id, defaultOpen)
  const bodyId = `section-${id}`
  return (
    <section>
      <button
        type="button"
        onClick={toggle}
        aria-expanded={open}
        aria-controls={bodyId}
        className="group flex w-full cursor-pointer items-start gap-2.5 rounded-xl px-1 py-1 text-left transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
      >
        <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg bg-brand/10 text-brand">
          <Icon className="size-3.5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2 text-sm font-semibold">
            <h3>{title}</h3>
            {!!badge && (
              <span className="rounded-full bg-amber-500/15 px-1.5 text-[10px] font-medium text-amber-700 tabular-nums dark:text-amber-300">{badge}</span>
            )}
          </span>
          {hint && <span className="block text-xs font-normal text-muted-foreground">{hint}</span>}
        </span>
        <ChevronDown
          aria-hidden
          className={cn("mt-1.5 size-4 shrink-0 text-muted-foreground transition-transform duration-200 group-hover:text-foreground", !open && "-rotate-90")}
        />
      </button>
      {/* Grid rows animate between 0fr and 1fr, so the section folds smoothly at any height. */}
      <div
        id={bodyId}
        className={cn(
          "grid transition-[grid-template-rows,opacity] duration-300 ease-out motion-reduce:transition-none",
          open ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
        )}
      >
        <div inert={!open} className="-mx-1 min-h-0 overflow-hidden px-1">
          <div className="pt-3 pb-1">{children}</div>
        </div>
      </div>
    </section>
  )
}

type AgentTab = "today" | "people" | "automations" | "settings"
const AGENT_TABS: { id: AgentTab; label: string }[] = [
  { id: "today", label: "Today" },
  { id: "people", label: "People" },
  { id: "automations", label: "Automations" },
  { id: "settings", label: "Settings" },
]

/** Everything Vaani does on its own, in four tabs: what's on today, people, what runs by itself, and settings. */
export function AgentPanel({
  proposals,
  triage,
  memoryVersion,
  onWorkspace,
  focus = 0,
  focusTab = "today",
}: {
  proposals: ReturnType<typeof useProposals>
  triage: ReturnType<typeof useTriage>
  memoryVersion: number
  onWorkspace?: (w: DemoState) => void
  /** Bumped to bring the requests waiting for an OK into view (a notification asked to review them). */
  focus?: number
  /** Which tab that brings into view. */
  focusTab?: AgentTab
}) {
  const [tab, setTab] = useState<AgentTab>("today")
  useEffect(() => {
    try {
      const saved = localStorage.getItem("vaani_agent_tab")
      // eslint-disable-next-line react-hooks/set-state-in-effect -- restoring the last tab once after hydration
      if (saved && AGENT_TABS.some((t) => t.id === saved)) setTab(saved as AgentTab)
    } catch {}
  }, [])
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- an outside request to show what's waiting
    if (focus) setTab(focusTab)
  }, [focus, focusTab])
  const choose = (t: AgentTab) => {
    setTab(t)
    try {
      localStorage.setItem("vaani_agent_tab", t)
    } catch {}
  }
  // Arrow keys move between tabs (the WAI-ARIA tabs pattern).
  const onKey = (e: KeyboardEvent, i: number) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return
    e.preventDefault()
    const next = AGENT_TABS[(i + (e.key === "ArrowRight" ? 1 : AGENT_TABS.length - 1)) % AGENT_TABS.length]
    choose(next.id)
    document.getElementById(`agent-tab-${next.id}`)?.focus()
  }
  return (
    <div className="space-y-5">
      <ConnectIphoneCard />
      <div role="tablist" aria-label="Agent sections" className="flex gap-1 rounded-full border border-border/60 bg-muted/40 p-1">
        {AGENT_TABS.map((t, i) => (
          <button
            key={t.id}
            id={`agent-tab-${t.id}`}
            role="tab"
            type="button"
            aria-selected={tab === t.id}
            aria-controls={`agent-panel-${t.id}`}
            tabIndex={tab === t.id ? 0 : -1}
            onClick={() => choose(t.id)}
            onKeyDown={(e) => onKey(e, i)}
            className={cn(
              "relative inline-flex min-h-10 flex-1 cursor-pointer items-center justify-center gap-1 rounded-full px-2 text-xs font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none",
              tab === t.id ? "bg-background text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {t.label}
            {t.id === "today" && proposals.pending > 0 && (
              <span className="rounded-full bg-amber-500/15 px-1.5 text-[10px] text-amber-700 tabular-nums dark:text-amber-300" aria-label={`${proposals.pending} waiting for your OK`}>
                {proposals.pending}
              </span>
            )}
          </button>
        ))}
      </div>

      <div role="tabpanel" id={`agent-panel-${tab}`} aria-labelledby={`agent-tab-${tab}`} className="space-y-5">
        {tab === "today" && (
          <>
            {proposals.pending > 0 && (
              <CollapsibleSection id="approvals" icon={ShieldCheck} title="Waiting for your OK" hint="Nothing runs until you approve." badge={proposals.pending}>
                <ProposalsPanel state={proposals} onWorkspace={onWorkspace} />
              </CollapsibleSection>
            )}
            <CollapsibleSection id="lists" icon={ListTodo} title="Lists" hint="Shopping, to-do, anything. Or just say: 'add milk to my shopping list'.">
              <ListsPanel version={memoryVersion} />
            </CollapsibleSection>
            <CollapsibleSection id="promises" icon={Handshake} title="Promises and bills" hint="Who said they'd do what, and bills due. Reminded on the day.">
              <PromisesPanel version={memoryVersion} />
            </CollapsibleSection>
            <CollapsibleSection id="reminders" icon={Bell} title="Reminders" hint="Ones that repeat: 'my tablet at 9 PM every day'.">
              <RemindersPanel version={memoryVersion} />
            </CollapsibleSection>
            <CollapsibleSection id="birthdays" icon={Gift} title="Birthdays this week" hint="From your Google Contacts. A wish is ready to send." defaultOpen={false}>
              <BirthdaysPanel version={memoryVersion} />
            </CollapsibleSection>
            <CollapsibleSection id="places" icon={MapPin} title="Reminders at places" hint="Your iPhone reminds you when you get there." defaultOpen={false}>
              <PlacesPanel version={memoryVersion} />
            </CollapsibleSection>
            <CollapsibleSection id="journal" icon={BookOpen} title="Journal" hint="A line a day. Or tell Vaani: 'add to my journal'." defaultOpen={false}>
              <JournalPanel version={memoryVersion} />
            </CollapsibleSection>
            <CollapsibleSection id="recorder" icon={Mic} title="Record a meeting" hint="Vaani writes the summary, decisions and who does what." defaultOpen={false}>
              <RecorderPanel />
            </CollapsibleSection>
            {proposals.pending === 0 && (
              <CollapsibleSection id="approvals" icon={ShieldCheck} title="Waiting for your OK" hint="From routines, inbox triage, conversations and connected apps." defaultOpen={false}>
                <ProposalsPanel state={proposals} onWorkspace={onWorkspace} />
              </CollapsibleSection>
            )}
          </>
        )}

        {tab === "people" && (
          <>
            <CollapsibleSection id="calls" icon={MessagesSquare} title="Conversations she has for you" hint="Ask in chat: 'reach out to Priya about tomorrow'. She sends a link and shows you what she'll say first.">
              <CallsPanel version={memoryVersion} />
            </CollapsibleSection>
            <CollapsibleSection id="touch" icon={HeartHandshake} title="Stay in touch" hint="A nudge when it's been a while.">
              <TouchPanel version={memoryVersion} />
            </CollapsibleSection>
          </>
        )}

        {tab === "automations" && (
          <>
            <CollapsibleSection id="morning-call" icon={PhoneCall} title="Morning call" hint="Your briefing at the time you choose, on your iPhone or this browser.">
              <MorningCallPanel />
              <div className="mt-4">
                <NewsTopics />
              </div>
            </CollapsibleSection>
            <CollapsibleSection id="wrapup" icon={Moon} title="Evening wrap-up">
              <WrapUpSetting />
            </CollapsibleSection>
            <CollapsibleSection id="checkins" icon={MessageCircleQuestion} title="After-meeting check-ins">
              <CheckinsToggle />
            </CollapsibleSection>
            <CollapsibleSection id="routines" icon={Repeat} title="Routines" hint="Recurring tasks Vaani runs on its own. Ask for one in chat.">
              <RoutinesPanel version={memoryVersion} onRan={() => void proposals.refresh()} />
            </CollapsibleSection>
            <CollapsibleSection id="triage" icon={Inbox} title="Inbox triage and meeting prep" hint="Runs on its own every 15 minutes once notifications are on." defaultOpen={false}>
              <TriagePanel state={triage} onDone={() => void proposals.refresh()} />
            </CollapsibleSection>
            <CollapsibleSection id="money" icon={Wallet} title="Weekly spending" defaultOpen={false}>
              <MoneySetting />
            </CollapsibleSection>
          </>
        )}

        {tab === "settings" && (
          <>
            <CollapsibleSection id="iphone" icon={Smartphone} title="Your iPhone" hint="Pair the Vaani iPhone app, or remove one.">
              <IphonePairing hint />
            </CollapsibleSection>
            <CollapsibleSection id="notifications" icon={Bell} title="Notifications" hint="Which updates notify you, and when to stay quiet.">
              <NotificationSettings />
            </CollapsibleSection>
            <CollapsibleSection id="memory" icon={Brain} title="What Vaani knows about you">
              <MemoryPanel version={memoryVersion} />
            </CollapsibleSection>
            <CollapsibleSection id="files" icon={FileSearch} title="Find files" defaultOpen={false}>
              <FilesPanel />
            </CollapsibleSection>
            <CollapsibleSection
              id="apps"
              icon={Plug}
              title="Connected apps (MCP)"
              hint="Use Vaani from Cursor, VS Code or any MCP client. They read on their own; changes wait for your OK here."
              defaultOpen={false}
            >
              <ConnectPanel />
            </CollapsibleSection>
          </>
        )}
      </div>

      {/* Who made it, and which Vaani this is. */}
      <a
        href="/about-us#creator"
        className="mx-auto flex min-h-11 items-center gap-2 px-3 text-xs text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-brand"
      >
        <span aria-hidden className="vaani-orb size-2 rounded-full" />
        <span>
          <span className="font-[family-name:var(--font-orbitron)] font-extrabold text-foreground/80">Vaani</span> {VAANI_VERSION} · Designed and built by Arpit Kumar Patel
        </span>
      </a>
    </div>
  )
}
