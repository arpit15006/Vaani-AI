// Downloads two public intent datasets, maps their labels onto the offline
// model's intents, and writes scripts/data/intents-external.json for
// scripts/train-intent.mjs. Sources and licences: docs/DATA_SOURCES.md.
//
//   node scripts/import-datasets.mjs
//
// Mapping rules (examples that don't fit a rule are dropped, never guessed):
// - CLINC150 "calendar" naming a date Vaani can parse -> calendar_day.
//   Without a date it's usually an item look-up ("is her birthday on my calendar"): dropped.
// - "meeting_schedule" -> next_event ("when is my meeting with Dan"), or calendar_day
//   if it names a date; time ranges ("between 10 and 3") are dropped.
// - greeting, thank_you, what_can_i_ask_you -> greeting, thanks, help; a goodbye that
//   says thanks -> thanks.
// - weather -> weather; date, and time without another place or zone -> datetime.
// - calculator, measurement_conversion, definition -> math, units, lookup: these are
//   answered by parsers, so they are test labels only (training sees them as other).
// - Every other CLINC intent and its out-of-scope set -> other.
// - Hinglish-TOP (Roman-script Hinglish): GET_WEATHER -> weather; alarms, reminders,
//   messages, navigation, music, timers -> other. Its local-events domain is left
//   out (see below).

import { mkdirSync, writeFileSync } from "node:fs"

const CLINC_URL = "https://raw.githubusercontent.com/clinc/oos-eval/master/data/data_full.json"
const HTOP_URL = "https://raw.githubusercontent.com/google-research-datasets/Hinglish-TOP-Dataset/main/Dataset/Human%20Annotated%20Data"
const OTHER_PER_INTENT = { train: 25, validation: 5 }

const MONTH = "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)"
const EXPLICIT = new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH}\\b|\\b${MONTH}\\s+\\d{1,2}(?:st|nd|rd|th)?\\b`, "g")
const DATE_WORD = /\b(today|tonight|tomorrow|yesterday|monday|tuesday|wednesday|thursday|friday|saturday|sunday|this week|next week|weekend)\b/

/** "date" if it names one date Vaani's parser handles, "unclear" if it has other numbers, else "none". */
function dateKind(text) {
  const t = text.toLowerCase()
  const explicit = t.match(EXPLICIT) ?? []
  // Holidays named after a weekday aren't that weekday.
  const rest = t.replace(EXPLICIT, " ").replace(/\b(black|good) friday\b/g, " holiday ")
  if (/\d/.test(rest)) return "unclear"
  return explicit.length + (DATE_WORD.test(rest) ? 1 : 0) > 0 ? "date" : "none"
}

function mapClinc(text, intent) {
  if (intent === "weather") return "weather"
  if (intent === "date") return "datetime"
  // The time somewhere else, or in a time zone, isn't the user's own clock.
  if (intent === "time") return /\b(in|at)\s+\w|\b(zone|cst|est|pst|gmt|utc)\b/i.test(text) ? "other" : "datetime"
  // Answered by parsers and look-ups, not the classifier (see lib/offline/core.ts).
  if (intent === "calculator") return "math"
  if (intent === "measurement_conversion") return "units"
  if (intent === "definition") return "lookup"
  if (intent === "greeting") return "greeting"
  if (intent === "thank_you") return "thanks"
  // "thanks for your help, goodbye!" is thanks as far as a reply goes.
  if (intent === "goodbye" && /\b(thanks?|thank you)\b/i.test(text)) return "thanks"
  if (intent === "what_can_i_ask_you") return "help"
  if (intent === "calendar") return dateKind(text) === "date" ? "calendar_day" : null
  if (intent === "meeting_schedule") {
    const kind = dateKind(text)
    return kind === "unclear" ? null : kind === "date" ? "calendar_day" : "next_event"
  }
  return "other"
}

function seeded(seed) {
  return () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646
}

/** At most `n` examples per CLINC intent that maps to "other", so 140 intents don't drown the rest. */
function capOther(rows, n, rand) {
  const byIntent = new Map()
  for (const r of rows) {
    if (r.label !== "other" || r.source !== "clinc") continue
    byIntent.set(r.intent, [...(byIntent.get(r.intent) ?? []), r])
  }
  const keep = new Set()
  for (const list of byIntent.values()) for (const r of list.sort(() => rand() - 0.5).slice(0, n)) keep.add(r)
  return rows.filter((r) => r.label !== "other" || r.source !== "clinc" || keep.has(r))
}

async function get(url) {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`${url} -> ${res.status}`)
  return res.text()
}

const rand = seeded(11)
const clinc = JSON.parse(await get(CLINC_URL))
const out = { train: [], validation: [], test: [] }
const stats = {}
const add = (split, text, label, source, intent) => {
  out[split].push({ text: text.trim(), label, source, intent })
  const k = `${source} ${split} ${label}`
  stats[k] = (stats[k] ?? 0) + 1
}

for (const [split, key] of [["train", "train"], ["validation", "val"], ["test", "test"]]) {
  let rows = []
  for (const [text, intent] of clinc[key]) {
    const label = mapClinc(text, intent)
    if (label) rows.push({ text, label, source: "clinc", intent })
  }
  if (split !== "test") rows = capOther(rows, OTHER_PER_INTENT[split], rand)
  for (const r of rows) add(split, r.text, r.label, "clinc", r.intent)
  for (const [text] of clinc[`oos_${key}`]) add(split, text, "other", "clinc-oos", "oos")
}

for (const split of ["train", "validation", "test"]) {
  const tsv = await get(`${HTOP_URL}/${split}.tsv`)
  for (const line of tsv.split("\n").slice(1)) {
    const cols = line.replace(/\r$/, "").split("\t")
    if (cols.length < 5 || !cols[1]?.trim()) continue
    // Its "event" domain is local events ("things to do this weekend"), but for
    // Vaani "Thursday ko kya set hai" is a calendar question: too ambiguous to label.
    if (cols[4].trim() === "event") continue
    const intent = /\[IN:(\w+)/.exec(cols[3])?.[1] ?? cols[4].trim()
    add(split, cols[1], intent === "GET_WEATHER" ? "weather" : "other", "hinglish-top", intent)
  }
}

mkdirSync(new URL("./data/", import.meta.url), { recursive: true })
const file = new URL("./data/intents-external.json", import.meta.url)
// One row per line: small diffs when the mapping changes.
const lines = (rows) => rows.map((r) => "    " + JSON.stringify([r.text, r.label, r.source, r.intent])).join(",\n")
writeFileSync(file, `{\n  "train": [\n${lines(out.train)}\n  ],\n  "validation": [\n${lines(out.validation)}\n  ],\n  "test": [\n${lines(out.test)}\n  ]\n}\n`)

for (const [k, v] of Object.entries(stats).sort()) console.log(k.padEnd(40), v)
console.log(`\nwrote scripts/data/intents-external.json: ${out.train.length} train, ${out.validation.length} validation, ${out.test.length} test`)
