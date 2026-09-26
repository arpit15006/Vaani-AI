"use client"

import type { ReactNode } from "react"
import { ConnectPanel } from "./connect-panel"
import { MemoryPanel } from "./memory-panel"
import { RoutinesPanel } from "./routines-panel"
import { TriagePanel, type useTriage } from "./triage-panel"
import { ProposalsPanel, type useProposals } from "./proposals-panel"
import type { DemoState } from "@/lib/workspace/types"

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <div className="px-1">
        <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>
        {hint && <p className="text-[11px] text-muted-foreground/80">{hint}</p>}
      </div>
      {children}
    </section>
  )
}

/** Everything Vaani does on its own: requests awaiting approval, routines, memory, connected apps. */
export function AgentPanel({
  proposals,
  triage,
  memoryVersion,
  onWorkspace,
}: {
  proposals: ReturnType<typeof useProposals>
  triage: ReturnType<typeof useTriage>
  memoryVersion: number
  onWorkspace?: (w: DemoState) => void
}) {
  return (
    <div className="space-y-6">
      <Section title="Waiting for your OK" hint="From routines, inbox triage and connected apps. Nothing runs until you approve.">
        <ProposalsPanel state={proposals} onWorkspace={onWorkspace} />
      </Section>
      <Section title="Inbox triage and meeting prep" hint="Runs on its own every 15 minutes once notifications are on.">
        <TriagePanel state={triage} onDone={() => void proposals.refresh()} />
      </Section>
      <Section title="Routines" hint="Recurring tasks Vaani runs on its own. Ask for one in chat.">
        <RoutinesPanel version={memoryVersion} onRan={() => void proposals.refresh()} />
      </Section>
      <Section title="What Vaani knows about you">
        <MemoryPanel version={memoryVersion} />
      </Section>
      <Section title="Connected apps (MCP)" hint="Use Vaani from Cursor, VS Code or any MCP client. They read on their own; changes wait for your OK here.">
        <ConnectPanel />
      </Section>
    </div>
  )
}
