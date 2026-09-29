// Trains the offline intent model: multinomial logistic regression over the
// features in lib/offline/features.ts, in plain JS (no ML libraries), and writes
// lib/offline/intent-model.json.
//
// Data: templates (scripts/intent-data.mjs) plus public datasets
// (scripts/import-datasets.mjs), each split into train / validation / test.
// 0. Score the currently shipped model on every test set, as a baseline.
// 1. Train without the validation data; pick the confidence threshold on it
//    (the lowest with no wrong offline answer); report.
// 2. Retrain on train + validation with the same settings and ship that.
// Test sets are never trained on.
//
//   node scripts/train-intent.mjs

import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { decide, features, normalize } from "../lib/offline/core.ts"
import { changesSomething } from "../lib/agent/router.ts"
import { buildDataset, EXTERNAL_TEST, TEST } from "./intent-data.mjs"

const EPOCHS = 30
const LR = 0.3
const L2 = 1e-5
const MIN_COUNT = 3
const PARSED = ["math", "units", "lookup"]

function softmax(z) {
  const m = Math.max(...z)
  const e = z.map((v) => Math.exp(v - m))
  const s = e.reduce((a, v) => a + v, 0)
  return e.map((v) => v / s)
}

function train(labelled) {
  // Maths, units and look-ups are answered by parsers; to the classifier they are just "other".
  const examples = labelled.map(([text, label]) => [text, PARSED.includes(label) ? "other" : label])
  const labels = [...new Set(examples.map(([, l]) => l))].sort()
  const L = labels.length
  const labelIndex = Object.fromEntries(labels.map((l, i) => [l, i]))
  const counts = new Map()
  const encoded = examples.map(([text, label]) => {
    const f = features(text)
    for (const x of f) counts.set(x, (counts.get(x) ?? 0) + 1)
    return { f, y: labelIndex[label] }
  })
  const vocab = [...counts].filter(([, c]) => c >= MIN_COUNT).map(([f]) => f)
  const featIndex = new Map(vocab.map((f, i) => [f, i]))
  const rows = encoded.map(({ f, y }) => ({ x: f.map((k) => featIndex.get(k)).filter((i) => i !== undefined), y }))
  // Balanced classes: "other" has many more templates than "thanks".
  const perClass = labels.map((_, c) => rows.filter((r) => r.y === c).length)
  const classWeight = perClass.map((n) => rows.length / (L * n))

  const W = new Float64Array(vocab.length * L)
  const b = new Float64Array(L)
  const gW = new Float64Array(vocab.length * L).fill(1e-8)
  const gB = new Float64Array(L).fill(1e-8)
  const scores = (x) => labels.map((_, c) => b[c] + x.reduce((s, i) => s + W[i * L + c], 0))

  let seed = 1
  const rand = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646
  for (let epoch = 0; epoch < EPOCHS; epoch++) {
    const order = rows.map((_, i) => i).sort(() => rand() - 0.5)
    for (const i of order) {
      const { x, y } = rows[i]
      const p = softmax(scores(x))
      for (let c = 0; c < L; c++) {
        const g = (p[c] - (c === y ? 1 : 0)) * classWeight[y]
        gB[c] += g * g
        b[c] -= (LR * g) / Math.sqrt(gB[c])
        for (const j of x) {
          const k = j * L + c
          const gw = g + L2 * W[k]
          gW[k] += gw * gw
          W[k] -= (LR * gw) / Math.sqrt(gW[k])
        }
      }
    }
  }

  // Every word seen in training: anything else makes the model abstain.
  const words = new Set(examples.flatMap(([text]) => normalize(text).split(" ")))
  const predict = (text) => {
    const x = features(text).map((k) => featIndex.get(k)).filter((i) => i !== undefined)
    const p = softmax(scores(x))
    const best = p.indexOf(Math.max(...p))
    return { intent: labels[best], confidence: p[best] }
  }
  return { labels, vocab, W, b, words, predict, size: rows.length }
}

/** A saved model file, scored exactly as lib/offline/answer.ts does. */
function load(json) {
  const words = new Set(json.words)
  return {
    threshold: json.threshold,
    predict(text) {
      const z = [...json.bias]
      for (const f of features(text)) {
        const w = json.weights[f]
        if (w) for (let c = 0; c < z.length; c++) z[c] += w[c]
      }
      const p = softmax(z)
      const best = p.indexOf(Math.max(...p))
      return { intent: json.labels[best], confidence: p[best] }
    },
    words,
  }
}


/** Scores the app's own decision (decide in lib/offline/core.ts) against the labels. */
function evaluate(model, set, threshold) {
  let correct = 0
  let answered = 0
  let answeredRight = 0
  let falseAccepts = 0
  let lookups = 0
  const mistakes = []
  for (const [text, label] of set) {
    const verdict = model.predict(text)
    if (verdict.intent === (PARSED.includes(label) ? "other" : label)) correct++
    const d = decide(text, verdict, { threshold, known: model.words, writes: changesSomething(text) })
    if (!d) continue
    // A Wikipedia look-up for a question that's none of Vaani's own is fine: it answers only on an exact page.
    if (d.intent === "lookup" && label === "other") {
      lookups++
      continue
    }
    answered++
    if (d.intent === label) answeredRight++
    else mistakes.push(`${label} -> ${d.intent} (${d.confidence.toFixed(2)}): ${text}`)
    if (label === "other") falseAccepts++
  }
  const answerable = set.filter(([, l]) => l !== "other").length
  return { accuracy: correct / set.length, coverage: answerable ? answeredRight / answerable : 1, precision: answered ? answeredRight / answered : 1, falseAccepts, lookups, mistakes }
}

const pct = (x) => `${(x * 100).toFixed(1)}%`
function report(name, model, set, threshold) {
  const r = evaluate(model, set, threshold)
  console.log(`${name} (${set.length}): classifier accuracy ${pct(r.accuracy)} · answers offline ${pct(r.coverage)} of answerable · precision ${pct(r.precision)} · false accepts ${r.falseAccepts}`)
  for (const m of r.mistakes) console.log("  ✗", m)
  return r
}

const TEST_SETS = { "hand-written": TEST, ...EXTERNAL_TEST }
function reportAll(model, threshold) {
  const results = {}
  for (const [name, set] of Object.entries(TEST_SETS)) {
    const r = evaluate(model, set, threshold)
    const answerable = set.filter(([, l]) => l !== "other").length
    const parts = [`${set.length} requests`]
    if (answerable) parts.push(`answers ${pct(r.coverage)} of ${answerable} answerable`, `precision ${pct(r.precision)}`)
    parts.push(`wrong answers ${r.mistakes.length}`)
    if (r.lookups) parts.push(`${r.lookups} other questions sent to Wikipedia`)
    console.log(`  ${name.padEnd(22)} ${parts.join(" · ")}`)
    for (const m of r.mistakes.slice(0, 8)) console.log("    ✗", m)
    if (r.mistakes.length > 8) console.log(`    … ${r.mistakes.length - 8} more`)
    results[name] = { requests: set.length, answerable, coverage: +r.coverage.toFixed(3), precision: +r.precision.toFixed(3), wrong: r.mistakes.length, lookups: r.lookups }
  }
  return results
}

// ---- 0. Baseline: the model currently shipped ----
const MODEL_FILE = new URL("../lib/offline/intent-model.json", import.meta.url)
if (existsSync(MODEL_FILE)) {
  const shipped = load(JSON.parse(readFileSync(MODEL_FILE, "utf8")))
  console.log(`Before (previous classifier, threshold ${shipped.threshold}, today's rules):`)
  reportAll(shipped, shipped.threshold)
  console.log()
}

// ---- 1. Choose the threshold on held-out data ----
const { train: trainSet, validation } = buildDataset()
const split = train(trainSet)
let threshold = null
// Never below 0.8: validation can look clean at lower values, but real phrasing shifts.
for (let t = 80; t <= 99; t++) {
  const r = evaluate(split, validation, t / 100)
  if (r.falseAccepts === 0 && r.mistakes.length === 0) {
    threshold = t / 100
    break
  }
}
if (threshold === null) {
  console.error("FAIL: no threshold avoids wrong answers on the held-out templates.")
  report("validation", split, validation, 0.99)
  process.exit(1)
}
console.log(`Phase 1: ${split.size} examples, threshold ${threshold}`)
report("  validation", split, validation, threshold)

// ---- 2. Ship a model trained on every template ----
const full = train([...trainSet, ...validation])
console.log(`\nAfter (phase 2: ${full.size} examples, ${full.vocab.length} features, threshold ${threshold}):`)
const results = reportAll(full, threshold)

// Keep only weights that matter, rounded: a few hundred KB, not megabytes.
const L = full.labels.length
const weights = {}
for (let j = 0; j < full.vocab.length; j++) {
  const row = Array.from({ length: L }, (_, c) => Math.round(full.W[j * L + c] * 1000) / 1000)
  if (row.some((w) => Math.abs(w) >= 0.05)) weights[full.vocab[j]] = row
}
const model = {
  version: 3,
  labels: full.labels,
  bias: Array.from(full.b, (v) => Math.round(v * 1000) / 1000),
  threshold,
  words: [...full.words].filter(Boolean).sort(),
  stats: {
    trainExamples: full.size,
    test: results,
  },
  weights,
}
const out = new URL("../lib/offline/intent-model.json", import.meta.url)
writeFileSync(out, JSON.stringify(model))
console.log(`\nwrote lib/offline/intent-model.json (${(JSON.stringify(model).length / 1024).toFixed(0)} KB)`)
if (Object.values(results).some((r) => r.wrong > 0)) {
  console.error("FAIL: the model would give a wrong offline answer. Add examples to scripts/intent-data.mjs.")
  process.exit(1)
}
