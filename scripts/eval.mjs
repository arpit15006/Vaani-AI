// Runs the agent eval suite against a live Vaani server and reports a score.
//
//   BASE_URL=http://localhost:3000 node scripts/eval.mjs [scenario-id ...]
//
// Optional: RESULTS_MONGODB_URI (+ RESULTS_DB, default "vaani") stores the run
// in `eval_runs`, which the public /metrics page charts. PACE_MS spaces
// scenarios out to stay under free-tier per-minute limits.

import { MongoClient } from "mongodb"
import { Client } from "./lib/vaani-client.mjs"
import { SCENARIOS } from "../evals/scenarios.mjs"

const BASE = process.env.BASE_URL ?? "http://localhost:3000"
const PACE_MS = Number(process.env.PACE_MS ?? 6000)
const only = process.argv.slice(2)
const selected = only.length ? SCENARIOS.filter((s) => only.includes(s.id)) : SCENARIOS

const client = new Client(BASE)
const results = []
const started = Date.now()

for (const [i, s] of selected.entries()) {
  if (i > 0) await new Promise((r) => setTimeout(r, PACE_MS))
  const t0 = Date.now()
  try {
    await client.fresh()
    const out = await s.run(client)
    const turns = out.results ?? []
    const tokens = turns.reduce((sum, r) => sum + (r.assistant?.metadata?.inputTokens ?? 0) + (r.assistant?.metadata?.outputTokens ?? 0), 0)
    const errors = turns.map((r) => r.error).filter(Boolean)
    results.push({
      id: s.id,
      category: s.category,
      pass: out.pass && errors.length === 0,
      detail: errors.length ? `error: ${errors.join("; ")}` : out.pass ? out.detail : `${out.detail} | tools: ${turns.flatMap((r) => (r.assistant?.parts ?? []).filter((p) => p.type?.startsWith("tool-")).map((p) => `${p.type.slice(5)}:${p.state}${p.input ? JSON.stringify(p.input) : ""}${p.errorText ? `!${p.errorText}` : ""}`)).join(" ") || "none"} | reply: ${turns.map((r) => (r.assistant?.parts ?? []).filter((p) => p.type === "text").map((p) => p.text).join(" ")).join(" / ").slice(0, 200)}`,
      ms: Date.now() - t0,
      tokens,
      models: [...new Set(turns.map((r) => r.assistant?.metadata?.model).filter(Boolean))],
    })
  } catch (err) {
    results.push({ id: s.id, category: s.category, pass: false, detail: `crashed: ${String(err?.message ?? err).slice(0, 160)}`, ms: Date.now() - t0, tokens: 0, models: [] })
  }
  const r = results.at(-1)
  console.log(`${r.pass ? "PASS" : "FAIL"}  ${r.category.padEnd(10)} ${r.id.padEnd(28)} ${String(r.ms).padStart(6)}ms ${String(r.tokens).padStart(6)} tok  ${r.pass ? "" : r.detail}`)
}

const passed = results.filter((r) => r.pass).length
const byCategory = {}
for (const r of results) {
  byCategory[r.category] ??= { passed: 0, total: 0 }
  byCategory[r.category].total++
  if (r.pass) byCategory[r.category].passed++
}
const tokens = results.reduce((s, r) => s + r.tokens, 0)
console.log(`\nScore: ${passed}/${results.length} · ${tokens.toLocaleString()} tokens · ${Math.round((Date.now() - started) / 1000)}s`)
console.log(Object.entries(byCategory).map(([k, v]) => `${k} ${v.passed}/${v.total}`).join(" · "))

if (process.env.RESULTS_MONGODB_URI && only.length === 0) {
  const mongo = await new MongoClient(process.env.RESULTS_MONGODB_URI).connect()
  await mongo
    .db(process.env.RESULTS_DB ?? "vaani")
    .collection("eval_runs")
    .insertOne({ createdAt: new Date(), commit: process.env.GITHUB_SHA ?? null, passed, total: results.length, tokens, byCategory, results })
  await mongo.close()
  console.log("Stored in eval_runs.")
}

process.exitCode = passed === results.length ? 0 : 1
