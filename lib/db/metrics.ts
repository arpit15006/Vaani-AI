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
}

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
  }
}

/** Latest eval runs, newest first, for the quality section of /metrics. */
export async function getEvalRuns(db: Db, limit = 14) {
  return collections(db).evalRuns.find({}, { projection: { results: 1, passed: 1, total: 1, byCategory: 1, createdAt: 1, commit: 1, tokens: 1 } }).sort({ createdAt: -1 }).limit(limit).toArray()
}
