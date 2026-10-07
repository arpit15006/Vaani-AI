"use client"

import { useEffect, useState } from "react"
import { Skeleton } from "./skeleton"

/** Finding files: email attachments always; Google Drive once the user allows it (names and links only, read-only). */
export function FilesPanel() {
  const [state, setState] = useState<{ connected: boolean; drive: boolean } | null>(null)
  useEffect(() => {
    void fetch("/api/files")
      .then((r) => (r.ok ? (r.json() as Promise<{ connected: boolean; drive: boolean }>) : null))
      .catch(() => null)
      .then((d) => setState(d ?? { connected: false, drive: false }))
  }, [])
  if (!state) return <Skeleton rows={1} />
  return (
    <div className="space-y-2 text-xs text-muted-foreground">
      <p>Ask: &ldquo;Find the PDF Rahul sent about the contract.&rdquo; Vaani searches your email attachments{state.drive ? " and Google Drive" : ""}, with a link to open each.</p>
      {state.connected && !state.drive && (
        <a href="/api/google/connect?drive=1" className="inline-flex min-h-11 items-center rounded-full border border-border/70 px-4 font-medium text-foreground hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none">
          Also search Google Drive (read-only)
        </a>
      )}
      {!state.connected && <p>Connect Google first.</p>}
    </div>
  )
}
