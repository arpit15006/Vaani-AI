"use client"

import { getToolName, isToolUIPart } from "ai"
import { ArrowRight, ChevronRight, Cpu, PauseCircle, Sparkles, Wrench } from "lucide-react"
import { TOOL_LABELS } from "@/lib/agent/tool-labels"
import type { VaaniUIMessage } from "@/lib/agent/types"

const fmtTokens = (n?: number) => (n === undefined ? "?" : n >= 1000 ? `${(n / 1000).toFixed(1)}K` : String(n))

function Json({ value, max = 700 }: { value: unknown; max?: number }) {
  const text = JSON.stringify(value, null, 2) ?? ""
  return (
    <pre className="max-h-48 overflow-auto rounded bg-muted/60 p-2 text-[11px] leading-snug whitespace-pre-wrap break-all">
      {text.length > max ? `${text.slice(0, max)}\n… (${text.length - max} more characters)` : text}
    </pre>
  )
}

/**
 * "Why did Vaani do that?": each model call in order, the tools it chose with
 * their inputs, outputs and timing, and any fallback to another model.
 */
export function TraceViewer({ message }: { message: VaaniUIMessage }) {
  const trace = message.metadata?.trace
  if (!trace || (trace.steps.length === 0 && !trace.quick)) return <p className="text-xs text-muted-foreground">No trace recorded for this reply.</p>

  const toolParts = new Map(message.parts.filter(isToolUIPart).map((p) => [p.toolCallId, p]))
  const totalIn = trace.steps.reduce((s, x) => s + (x.inputTokens ?? 0), 0)
  const totalOut = trace.steps.reduce((s, x) => s + (x.outputTokens ?? 0), 0)

  return (
    <div className="w-full space-y-3 rounded-2xl border border-border/60 bg-background/80 p-4 text-xs backdrop-blur" data-testid="trace">
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground">
        <span>{trace.steps.length} model call{trace.steps.length === 1 ? "" : "s"}</span>
        <span>
          {fmtTokens(totalIn)} in / {fmtTokens(totalOut)} out tokens
        </span>
        {message.metadata?.durationMs !== undefined && <span>{(message.metadata.durationMs / 1000).toFixed(1)}s last request</span>}
      </div>

      {trace.quick && (
        <p className="flex items-start gap-1.5">
          <Sparkles className="mt-px size-3.5 shrink-0 text-muted-foreground" />
          <span>
            Answered by Vaani&apos;s offline intent model, no LLM:{" "}
            <span className="font-medium text-foreground">{trace.quick.intent.replace("_", " ")}</span> ({Math.round(trace.quick.confidence * 100)}% sure).{" "}
            <span className="text-muted-foreground">
              {trace.quick.why === "instant" ? "A question code answers exactly, so no model was needed." : trace.quick.why === "rate-limited" ? "Every model was rate limited." : "Today's model budget is used up."} The reply is built from your data by code.
            </span>
          </span>
        </p>
      )}

      {trace.route && !trace.quick && (
        <p className="text-muted-foreground">
          Router: <span className="font-medium text-foreground">{trace.route.route === "light" ? "small, fast model" : "large model"}</span> ({trace.route.reason})
          {trace.tools && `, offered ${trace.tools.offered} of ${trace.tools.total} tools`}
        </p>
      )}

      {trace.fallbacks.length > 0 && (
        <div className="space-y-1">
          {trace.fallbacks.map((f, i) => (
            <p key={i} className="flex flex-wrap items-center gap-1.5 text-amber-700 dark:text-amber-300">
              {f.from} <span className="rounded bg-amber-500/10 px-1">{f.status ?? "error"}</span> <ArrowRight className="size-3" /> {f.to}
            </p>
          ))}
        </div>
      )}

      <ol className="space-y-2">
        {trace.steps.map((step, i) => (
          <li key={i} className="space-y-1.5">
            {step.resumed && (
              <p className="flex items-center gap-1.5 text-muted-foreground">
                <PauseCircle className="size-3.5" /> paused for your approval, then resumed
              </p>
            )}
            <p className="flex flex-wrap items-center gap-1.5">
              <Cpu className="size-3.5 text-muted-foreground" />
              <span className="font-medium">Step {i + 1}</span>
              <span className="text-muted-foreground">
                {step.model} · {step.ms} ms · {fmtTokens(step.inputTokens)} in / {fmtTokens(step.outputTokens)} out
                {step.finishReason && step.finishReason !== "tool-calls" ? ` · ${step.finishReason}` : ""}
              </span>
            </p>
            {step.toolCallIds.map((id) => {
              const part = toolParts.get(id)
              const name = part ? getToolName(part) : "tool"
              return (
                <details key={id} className="ml-5 rounded-xl border border-border/60 bg-muted/30 px-2.5 py-1.5">
                  <summary className="flex cursor-pointer list-none items-center gap-1.5">
                    <ChevronRight className="size-3 transition-transform [details[open]_&]:rotate-90" />
                    <Wrench className="size-3 text-muted-foreground" />
                    <span className="font-medium">{TOOL_LABELS[name] ?? name}</span>
                    <code className="text-muted-foreground">{name}</code>
                    <span className="text-muted-foreground">
                      {part?.state.replace(/-/g, " ")}
                      {trace.toolMs[id] !== undefined ? ` · ${trace.toolMs[id]} ms` : ""}
                    </span>
                  </summary>
                  <div className="mt-1.5 space-y-1.5">
                    <p className="text-muted-foreground">Input</p>
                    <Json value={part?.input} />
                    {part?.state === "output-available" && (
                      <>
                        <p className="text-muted-foreground">Output</p>
                        <Json value={part.output} />
                      </>
                    )}
                    {part?.state === "output-error" && <p className="text-destructive">{part.errorText}</p>}
                  </div>
                </details>
              )
            })}
          </li>
        ))}
      </ol>
    </div>
  )
}
