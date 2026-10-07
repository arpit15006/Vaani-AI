import type { Db } from "mongodb"
import { collections } from "./mongo"

export interface Metrics {
  since: Date
  turns: number
  latencyMs: { p50: number | null; p95: number | null }
  tokensPerTurn: { p50: number | null }
  models: { name: string; turns: number }[]
  tools: { name: string; calls: number }[]
  outcomes: { name: string; turns: number }[]
  /** Router split: how many turns each tier took, and what they cost. */
  routes: { name: "light" | "heavy"; turns: number; p50Ms: number | null; p50Tokens: number | null }[]
  /** Web chat, app chat, Talk and the call: what a turn costs in each, and how often code did the work. */
  surfaces: { name: Surface; turns: number; p50Ms: number | null; p50Tokens: number | null; modelCalls: number | null; prefetched: number; instant: number }[]
}

export type Surface = "web" | "app-chat" | "talk" | "call"

/**
 * Aggregate, anonymous numbers over agent_runs for the public metrics page.
 * One round trip: a $facet runs every breakdown over the same filtered set.
 */
export async function getMetrics(db: Db, days = 7, now = new Date()): Promise<Metrics> {
  const since = new Date(now.getTime() - days * 24 * 60 * 60 * 1000)
  const [result] = await collections(db)
    .runs.aggregate<{
      summary: { turns: number; latency: (number | null)[]; tokens: (number | null)[] }[]
      models: { _id: string; turns: number }[]
      tools: { _id: string; calls: number }[]
      outcomes: { _id: string; turns: number }[]
      routes: { _id: "light" | "heavy"; turns: number; latency: (number | null)[]; tokens: (number | null)[] }[]
      surfaces: { _id: Surface; turns: number; latency: (number | null)[]; tokens: (number | null)[]; modelCalls: number | null; prefetched: number; instant: number }[]
    }>([
      { $match: { createdAt: { $gte: since } } },
      {
        $facet: {
          summary: [
            {
              $group: {
                _id: null,
                turns: { $sum: 1 },
                latency: { $percentile: { input: "$durationMs", p: [0.5, 0.95], method: "approximate" } },
                tokens: {
                  $percentile: {
                    input: { $add: [{ $ifNull: ["$inputTokens", 0] }, { $ifNull: ["$outputTokens", 0] }] },
                    p: [0.5],
                    method: "approximate",
                  },
                },
              },
            },
          ],
          models: [{ $group: { _id: "$model", turns: { $sum: 1 } } }, { $sort: { turns: -1 } }],
          tools: [{ $unwind: "$tools" }, { $group: { _id: "$tools.name", calls: { $sum: 1 } } }, { $sort: { calls: -1 } }],
          outcomes: [{ $group: { _id: "$outcome", turns: { $sum: 1 } } }, { $sort: { turns: -1 } }],
          routes: [
            { $match: { route: { $in: ["light", "heavy"] } } },
            {
              $group: {
                _id: "$route",
                turns: { $sum: 1 },
                latency: { $percentile: { input: "$durationMs", p: [0.5], method: "approximate" } },
                tokens: { $percentile: { input: { $add: [{ $ifNull: ["$inputTokens", 0] }, { $ifNull: ["$outputTokens", 0] }] }, p: [0.5], method: "approximate" } },
              },
            },
            { $sort: { _id: 1 } },
          ],
          surfaces: [
            {
              $group: {
                _id: { $ifNull: ["$surface", "web"] },
                turns: { $sum: 1 },
                latency: { $percentile: { input: "$durationMs", p: [0.5], method: "approximate" } },
                tokens: { $percentile: { input: { $add: [{ $ifNull: ["$inputTokens", 0] }, { $ifNull: ["$outputTokens", 0] }] }, p: [0.5], method: "approximate" } },
                modelCalls: { $avg: "$modelCalls" },
                prefetched: { $sum: { $cond: [{ $ifNull: ["$prefetched", false] }, 1, 0] } },
                instant: { $sum: { $cond: [{ $eq: ["$modelCalls", 0] }, 1, 0] } },
              },
            },
            { $sort: { turns: -1 } },
          ],
        },
      },
    ])
    .toArray()

  const s = result?.summary[0]
  return {
    since,
    turns: s?.turns ?? 0,
    latencyMs: { p50: s?.latency[0] ?? null, p95: s?.latency[1] ?? null },
    tokensPerTurn: { p50: s?.tokens[0] ?? null },
    models: (result?.models ?? []).map((m) => ({ name: m._id, turns: m.turns })),
    tools: (result?.tools ?? []).map((t) => ({ name: t._id, calls: t.calls })),
    outcomes: (result?.outcomes ?? []).map((o) => ({ name: o._id, turns: o.turns })),
    routes: (result?.routes ?? []).map((r) => ({ name: r._id, turns: r.turns, p50Ms: r.latency[0] ?? null, p50Tokens: r.tokens[0] ?? null })),
    surfaces: (result?.surfaces ?? []).map((r) => ({
      name: r._id,
      turns: r.turns,
      p50Ms: r.latency[0] ?? null,
      p50Tokens: r.tokens[0] ?? null,
      modelCalls: r.modelCalls === null ? null : Math.round(r.modelCalls * 10) / 10,
      prefetched: r.prefetched,
      instant: r.instant,
    })),
  }
}

const EVAL_FIELDS = { results: 1, passed: 1, total: 1, byCategory: 1, createdAt: 1, commit: 1, tokens: 1, suite: 1, label: 1 }

/** Latest runs of one suite with the default config, newest first, for /metrics. */
export async function getEvalRuns(db: Db, suite: "core" | "redteam" = "core", limit = 14) {
  const suiteFilter = suite === "core" ? { suite: { $ne: "redteam" as const } } : { suite }
  return collections(db)
    .evalRuns.find({ ...suiteFilter, label: { $exists: false } }, { projection: EVAL_FIELDS })
    .sort({ createdAt: -1 })
    .limit(limit)
    .toArray()
}

/**
 * The newest core run made with the router off, and the newest router-on run
 * before it: the A/B pair behind the router's claim on /metrics.
 */
export async function getRouterComparison(db: Db) {
  const off = await collections(db).evalRuns.findOne({ label: "router-off", suite: { $ne: "redteam" } }, { sort: { createdAt: -1 }, projection: EVAL_FIELDS })
  if (!off) return null
  const on = await collections(db).evalRuns.findOne(
    { label: { $exists: false }, suite: { $ne: "redteam" }, createdAt: { $gte: new Date(off.createdAt.getTime() - 6 * 60 * 60_000) } },
    { sort: { createdAt: -1 }, projection: EVAL_FIELDS },
  )
  return on ? { on, off } : null
}

/** Groq's listed price for gpt-oss-120b on a paid plan (USD per million tokens), for "what it would cost". Vaani runs on the free tier. */
export const PAID_PRICE = { input: 0.15, output: 0.6 }

export interface AssistantMetrics {
  /** Changes Vaani proposed on her own (routines, triage, follow-ups, promises): what the user did with them. */
  approvals: { status: string; count: number }[]
  /** All model tokens in the window, and what they'd cost at the paid price. */
  tokens: { input: number; output: number; turns: number; usd: number; usdPer1000Turns: number }
  /** What Vaani told the user on her own in the last 3 days (notices are kept 3 days), by kind. */
  proactive: { kind: string; count: number }[]
}

export async function getAssistantMetrics(db: Db, days = 7, now = new Date()): Promise<AssistantMetrics> {
  const since = new Date(now.getTime() - days * 24 * 60 * 60_000)
  const c = collections(db)
  const [approvals, tokens, proactive] = await Promise.all([
    c.proposals.aggregate<{ _id: string; count: number }>([{ $match: { createdAt: { $gte: since } } }, { $group: { _id: "$status", count: { $sum: 1 } } }, { $sort: { count: -1, _id: 1 } }]).toArray(),
    c.runs
      .aggregate<{ input: number; output: number; turns: number }>([
        { $match: { createdAt: { $gte: since } } },
        { $group: { _id: null, input: { $sum: { $ifNull: ["$inputTokens", 0] } }, output: { $sum: { $ifNull: ["$outputTokens", 0] } }, turns: { $sum: 1 } } },
      ])
      .toArray(),
    c.notices.aggregate<{ _id: string; count: number }>([{ $group: { _id: "$kind", count: { $sum: 1 } } }, { $sort: { count: -1, _id: 1 } }]).toArray(),
  ])
  const t = tokens[0] ?? { input: 0, output: 0, turns: 0 }
  const usd = (t.input * PAID_PRICE.input + t.output * PAID_PRICE.output) / 1_000_000
  return {
    approvals: approvals.map((a) => ({ status: a._id, count: a.count })),
    tokens: { input: t.input, output: t.output, turns: t.turns, usd, usdPer1000Turns: t.turns ? (usd / t.turns) * 1000 : 0 },
    proactive: proactive.map((p) => ({ kind: p._id, count: p.count })),
  }
}
