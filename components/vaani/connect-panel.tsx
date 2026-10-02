"use client"

import { useCallback, useEffect, useState } from "react"
import { Check, Copy, Plug, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"

interface Token {
  id: string
  name: string
  prefix: string
  lastUsedAt: string | null
}

function CopyBlock({ label, text }: { label: string; text: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-[11px] text-muted-foreground">
        <span>{label}</span>
        <button
          className="flex items-center gap-1 hover:text-foreground"
          type="button"
          onClick={() =>
            navigator.clipboard.writeText(text).then(
              () => {
                setCopied(true)
                setTimeout(() => setCopied(false), 1500)
              },
              () => {}, // clipboard blocked: the text is still there to select by hand
            )
          }
        >
          {copied ? <Check className="size-3" /> : <Copy className="size-3" />} {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre className="overflow-x-auto rounded border bg-muted/40 p-2 text-[11px] leading-relaxed">{text}</pre>
    </div>
  )
}

/**
 * Vaani as an MCP server: create a token, paste the config into Cursor,
 * VS Code or any MCP client, and they can read the calendar and inbox through
 * Vaani. Changes they ask for land in Requests for your OK.
 */
export function ConnectPanel() {
  const [tokens, setTokens] = useState<Token[] | null>(null)
  const [name, setName] = useState("Cursor")
  const [created, setCreated] = useState<{ name: string; token: string } | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    const res = await fetch("/api/mcp/tokens").catch(() => null)
    setTokens(res?.ok ? await res.json() : [])
  }, [])
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on mount
    void load()
  }, [load])

  // One request at a time: a double-click mustn't mint two tokens.
  const [busy, setBusy] = useState<string | null>(null)
  async function create() {
    if (busy) return
    setError(null)
    setBusy("create")
    try {
      const res = await fetch("/api/mcp/tokens", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name }) })
      const data = await res.json().catch(() => ({}))
      if (res.ok) {
        setCreated({ name: data.name, token: data.token })
        await load()
      } else setError(data.error ?? "Couldn't create a token.")
    } catch {
      setError("Couldn't create a token. Check your connection.")
    }
    setBusy(null)
  }
  async function revoke(token: Token) {
    if (busy) return
    setError(null)
    setBusy(token.id)
    const before = tokens
    setTokens((prev) => prev?.filter((t) => t.id !== token.id) ?? null)
    const res = await fetch(`/api/mcp/tokens/${token.id}`, { method: "DELETE" }).catch(() => null)
    // 404: it was already gone.
    if (!res || (!res.ok && res.status !== 404)) {
      setTokens(before)
      setError(`Couldn't revoke ${token.name}. It still works; try again.`)
    }
    setBusy(null)
  }

  const url = typeof window === "undefined" ? "/api/mcp" : `${window.location.origin}/api/mcp`
  return (
    <div className="space-y-3 text-sm">
      {tokens?.map((t) => (
        <div key={t.id} className="flex items-center justify-between gap-2 rounded-2xl border border-border/60 bg-background/70 px-3.5 py-3">
          <span className="flex min-w-0 items-center gap-2">
            <Plug className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="truncate font-medium">{t.name}</span>
            <code className="text-[11px] text-muted-foreground">{t.prefix}…</code>
          </span>
          <span className="flex items-center gap-2 text-xs text-muted-foreground">
            {t.lastUsedAt ? "used" : "unused"}
            <button type="button" aria-label={`Revoke ${t.name}`} className="-my-1.5 grid size-8 place-items-center rounded-full hover:bg-muted hover:text-destructive disabled:opacity-50" disabled={busy !== null} onClick={() => void revoke(t)}>
              <Trash2 className="size-3.5" />
            </button>
          </span>
        </div>
      ))}
      {created ? (
        <div className="space-y-2 rounded-2xl border border-emerald-500/30 bg-emerald-500/5 p-3.5">
          <p className="text-xs">Token for {created.name}. Copy it now; it won&apos;t be shown again.</p>
          <CopyBlock
            label="Cursor / VS Code (mcp.json)"
            text={JSON.stringify({ mcpServers: { vaani: { url, headers: { Authorization: `Bearer ${created.token}` } } } }, null, 2)}
          />
          <CopyBlock label="Any MCP client (Streamable HTTP)" text={`URL: ${url}\nHeader: Authorization: Bearer ${created.token}`} />
          <Button size="sm" variant="outline" onClick={() => setCreated(null)}>
            Done
          </Button>
        </div>
      ) : (
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            void create()
          }}
        >
          <input aria-label="App name" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} className="min-h-9 min-w-0 flex-1 rounded-full border border-border/70 bg-background px-3 text-base sm:text-sm" />
          <Button size="sm" type="submit" disabled={!name.trim() || busy !== null}>
            Connect an app
          </Button>
        </form>
      )}
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  )
}
