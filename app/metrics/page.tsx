import type { Metadata } from "next"
import Link from "next/link"
import { connection } from "next/server"
import { ThemeToggle } from "@/components/ui/theme-toggle"
import { PRIMARY_MODEL } from "@/lib/agent/model"
import { TOOL_LABELS } from "@/lib/agent/tool-labels"
import { getEvalRuns, getMetrics, type Metrics } from "@/lib/db/metrics"
import type { EvalRunDoc } from "@/lib/db/schema"
import { getDb } from "@/lib/db/mongo"

export const metadata: Metadata = {
  title: "Vaani - live metrics",
  description: "Latency, tokens, tools and outcomes of every Vaani agent turn in the last 7 days.",
}

const CACHE_MS = 60_000
type PageData = { metrics: Metrics; evals: EvalRunDoc[] }
let cached: { at: number; data: PageData } | null = null

async function load(): Promise<PageData | null> {
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.data
  try {
    const db = await getDb()
    const [metrics, evals] = await Promise.all([getMetrics(db), getEvalRuns(db)])
    cached = { at: Date.now(), data: { metrics, evals } }
    return cached.data
  } catch (err) {
    console.error("[vaani] metrics unavailable:", err instanceof Error ? err.message : err)
    return cached?.data ?? null
  }
}

const CATEGORY_LABELS: Record<string, string> = {
  dates: "Dates (kal, parso…)",
  tools: "Picking the right tool",
  approvals: "Approvals and honesty",
  safety: "Injection resistance",
  scheduling: "Scheduling and memory",
  language: "Replying in your language",
  undo: "Undo",
}

function Quality({ runs }: { runs: EvalRunDoc[] }) {
  const latest = runs[0]
  if (!latest) return <p className="text-sm text-muted-foreground">No eval runs yet.</p>
  const trend = [...runs].reverse()
  const failing = latest.results.filter((r) => !r.pass)
  return (
    <div className="grid gap-8 lg:grid-cols-[16rem_1fr]">
      <div className="space-y-4">
        <div className="rounded-xl border p-4">
          <p className="text-sm text-muted-foreground">Latest eval score</p>
          <p className="mt-1 text-4xl font-semibold tracking-tight">
            {latest.passed}/{latest.total}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {new Date(latest.createdAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" })}
            {latest.commit ? ` · ${latest.commit.slice(0, 7)}` : ""}
          </p>
        </div>
        {trend.length > 1 && (
          <div>
            <p className="mb-2 text-xs text-muted-foreground">Last {trend.length} runs</p>
            <div className="flex h-16 items-end gap-1" role="img" aria-label={`Scores: ${trend.map((r) => `${r.passed}/${r.total}`).join(", ")}`}>
              {trend.map((r, i) => (
                <span
                  key={i}
                  title={`${new Date(r.createdAt).toLocaleDateString("en-IN")}: ${r.passed}/${r.total}`}
                  className="w-3 rounded-t-[4px] bg-foreground/70"
                  style={{ height: `${Math.max(6, (r.passed / r.total) * 100)}%` }}
                />
              ))}
            </div>
          </div>
        )}
      </div>
      <div className="space-y-4">
        <Bars
          rows={Object.entries(latest.byCategory).map(([k, v]) => ({ label: CATEGORY_LABELS[k] ?? k, value: v.passed, of: v.total }))}
          total={latest.total}
          unit="passed"
        />
        {failing.length > 0 && (
          <div className="text-sm">
            <p className="mb-1 text-muted-foreground">Failing in the latest run</p>
            <ul className="list-inside list-disc space-y-0.5 text-muted-foreground">
              {failing.map((f) => (
                <li key={f.id}>
                  <code className="text-xs">{f.id}</code>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  )
}

const OUTCOMES: Record<string, string> = {
  completed: "Answered or finished the task",
  "awaiting-approval": "Stopped at an approval card for the user",
  "unverified-claim": "Said it did something no tool did (flagged)",
  error: "Model or tool failure",
  aborted: "Stopped by the user",
}

const seconds = (ms: number | null) => (ms === null ? "-" : `${(ms / 1000).toFixed(1)}s`)
const compact = (n: number | null) => (n === null ? "-" : new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(n))
const pct = (part: number, whole: number) => (whole ? `${Math.round((part / whole) * 100)}%` : "-")

function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="rounded-xl border p-4">
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className="mt-1 text-3xl font-semibold tracking-tight">{value}</p>
      {note && <p className="mt-1 text-xs text-muted-foreground">{note}</p>}
    </div>
  )
}

/** Horizontal bars: one hue, value at the tip, exact number on hover. */
function Bars({ rows, total, unit }: { rows: { label: string; value: number; of?: number }[]; total: number; unit: string }) {
  const max = Math.max(1, ...rows.map((r) => r.of ?? r.value))
  if (rows.length === 0) return <p className="text-sm text-muted-foreground">No data yet.</p>
  return (
    <ul className="space-y-3">
      {rows.map((r) => (
        <li key={r.label} className="grid grid-cols-[minmax(7rem,11rem)_1fr] items-center gap-3 text-sm" title={`${r.label}: ${r.value.toLocaleString()} ${unit}`}>
          <span className="truncate">{r.label}</span>
          <span className="flex items-center gap-2">
            <span className="h-3 rounded-r-[4px] bg-foreground/70" style={{ width: `${Math.max(2, (r.value / (r.of ?? max)) * 85)}%` }} />
            <span className="shrink-0 tabular-nums text-muted-foreground">
              {r.of !== undefined ? (
                `${r.value}/${r.of}`
              ) : (
                <>
                  {r.value.toLocaleString()} <span className="text-xs">({pct(r.value, total)})</span>
                </>
              )}
            </span>
          </span>
        </li>
      ))}
    </ul>
  )
}

export default async function MetricsPage() {
  await connection() // live data: render per request, never at build time
  const data = await load()
  const m = data?.metrics
  const primary = PRIMARY_MODEL
  // Older runs were recorded as "openai/gpt-oss-120b" before provider labels existed.
  const isPrimary = (name: string) => name === primary || (primary === "groq/gpt-oss-120b" && name === "openai/gpt-oss-120b")
  const fallbackTurns = m ? m.models.filter((x) => !isPrimary(x.name)).reduce((sum, x) => sum + x.turns, 0) : 0
  const toolCalls = m ? m.tools.reduce((sum, t) => sum + t.calls, 0) : 0

  return (
    <div className="min-h-dvh bg-background">
      <header className="mx-auto flex max-w-5xl items-center justify-between px-5 py-4">
        <Link href="/" className="flex items-center gap-2">
          <span className="flex size-7 items-center justify-center rounded-lg bg-primary text-sm font-bold text-primary-foreground">V</span>
          <span className="font-semibold">Vaani</span>
        </Link>
        <nav className="flex items-center gap-4 text-sm">
          <Link href="/chat" className="text-muted-foreground hover:text-foreground">
            Try the demo
          </Link>
          <ThemeToggle />
        </nav>
      </header>

      <main className="mx-auto max-w-5xl space-y-10 px-5 pb-16 pt-6">
        <div className="space-y-2">
          <h1 className="text-3xl font-semibold tracking-tight">Live metrics</h1>
          <p className="max-w-2xl text-muted-foreground">
            Every agent turn in the last 7 days, aggregated straight from the <code className="text-sm">agent_runs</code> collection in
            MongoDB. No sampling, no made-up numbers. Refreshes every minute.
          </p>
        </div>

        {!m ? (
          <p className="rounded-lg border p-4 text-sm text-muted-foreground">Metrics are unavailable right now. Please try again shortly.</p>
        ) : (
          <>
            <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" aria-label="Summary">
              <Stat label="Agent turns" value={m.turns.toLocaleString()} note="last 7 days" />
              <Stat label="Median response" value={seconds(m.latencyMs.p50)} note={`p95 ${seconds(m.latencyMs.p95)}, full turn incl. tools`} />
              <Stat label="Median tokens per turn" value={compact(m.tokensPerTurn.p50)} note="input + output, all model calls" />
              <Stat label="Answered by a fallback model" value={pct(fallbackTurns, m.turns)} note={`when ${primary.split("/").pop()} was rate-limited`} />
            </section>

            <div className="grid gap-10 lg:grid-cols-2">
              <section className="space-y-4">
                <h2 className="font-medium">Tools used</h2>
                <Bars rows={m.tools.map((t) => ({ label: TOOL_LABELS[t.name] ?? t.name, value: t.calls }))} total={toolCalls} unit="calls" />
              </section>
              <section className="space-y-4">
                <h2 className="font-medium">Which model answered</h2>
                <Bars rows={m.models.map((x) => ({ label: x.name.replace(/^(openai|qwen)\//, "groq/"), value: x.turns }))} total={m.turns} unit="turns" />
              </section>
            </div>

            <section className="space-y-4">
              <div>
                <h2 className="font-medium">Agent quality</h2>
                <p className="text-sm text-muted-foreground">
                  {data?.evals[0]?.total ?? "Scripted"} scenarios run nightly in CI against the live agent. Every check is code (tool calls, dates, approvals, sandbox state), not an LLM judging an LLM.
                </p>
              </div>
              <Quality runs={data?.evals ?? []} />
            </section>

            <section className="space-y-4">
              <h2 className="font-medium">How turns ended</h2>
              <div className="overflow-x-auto rounded-xl border">
                <table className="w-full text-sm">
                  <thead className="bg-muted/40 text-left text-muted-foreground">
                    <tr>
                      <th className="px-4 py-2 font-medium">Outcome</th>
                      <th className="px-4 py-2 font-medium">Meaning</th>
                      <th className="px-4 py-2 text-right font-medium">Turns</th>
                      <th className="px-4 py-2 text-right font-medium">Share</th>
                    </tr>
                  </thead>
                  <tbody>
                    {m.outcomes.map((o) => (
                      <tr key={o.name} className="border-t">
                        <td className="px-4 py-2 font-mono text-xs">{o.name}</td>
                        <td className="px-4 py-2 text-muted-foreground">{OUTCOMES[o.name] ?? ""}</td>
                        <td className="px-4 py-2 text-right tabular-nums">{o.turns.toLocaleString()}</td>
                        <td className="px-4 py-2 text-right tabular-nums">{pct(o.turns, m.turns)}</td>
                      </tr>
                    ))}
                    {m.outcomes.length === 0 && (
                      <tr>
                        <td colSpan={4} className="px-4 py-3 text-muted-foreground">
                          No turns yet.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          </>
        )}
      </main>
    </div>
  )
}
