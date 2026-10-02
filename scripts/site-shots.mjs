// Captures the real screenshots used on the marketing site (public/site/*).
// Runs against a live server with the real agent; dark mode, 2x resolution.
//
//   BASE_URL=http://localhost:3000 node scripts/site-shots.mjs

import { chromium } from "playwright"

const BASE = process.env.BASE_URL ?? "http://localhost:3000"
const OUT = "public/site"
const browser = await chromium.launch({ args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] })

const dark = () => {
  localStorage.setItem("vaaniai_theme", "dark")
  localStorage.setItem("vaani_briefing_day", new Date().toLocaleDateString("en-CA"))
}
const ctx = await browser.newContext({ viewport: { width: 820, height: 820 }, deviceScaleFactor: 2, timezoneId: "Asia/Kolkata", permissions: ["microphone"] })
await ctx.addInitScript(dark)
// A scripted recogniser and silent speech, for the live-mode shot.
await ctx.addInitScript(() => {
  window.__recs = []
  window.SpeechRecognition = class {
    constructor() { window.__recs.push(this) }
    start() { this.running = true; setTimeout(() => this.onstart?.(), 10) }
    stop() { this.abort() }
    abort() { if (this.running) { this.running = false; setTimeout(() => this.onend?.(), 10) } }
  }
  window.__say = async (text) => {
    const rec = window.__recs.findLast((r) => r.running)
    const emit = (t, f) => rec.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: t }], { isFinal: f })] })
    const words = text.split(" ")
    for (let i = 1; i <= words.length; i++) { emit(words.slice(0, i).join(" "), false); await new Promise((r) => setTimeout(r, 60)) }
    emit(text, true)
  }
  const synth = { speaking: false, getVoices: () => [], speak(u) { synth.speaking = true; setTimeout(() => { synth.speaking = false; u.onend?.() }, 4000) }, cancel() { synth.speaking = false }, addEventListener() {} }
  Object.defineProperty(window, "speechSynthesis", { value: synth, configurable: true })
  window.SpeechSynthesisUtterance = class { constructor(t) { this.text = t } }
})

const page = await ctx.newPage()
const shot = (p, name, opts = {}) => p.screenshot({ path: `${OUT}/${name}.jpg`, type: "jpeg", quality: 86, ...opts })
const ask = async (text) => {
  await page.getByPlaceholder("Ask Vaani anything...").fill(text)
  await page.keyboard.press("Enter")
  await page.waitForTimeout(400)
}
const settled = () => page.getByTitle("Send").waitFor({ timeout: 120_000 })
async function reset() {
  await page.goto(BASE + "/chat")
  await page.getByRole("heading", { name: /namaste/i }).or(page.locator("[data-role]").first()).first().waitFor({ timeout: 30_000 })
  if (await page.getByTitle("Reset demo").isVisible().catch(() => false)) {
    await Promise.all([page.waitForResponse((r) => r.url().endsWith("/api/session/reset")), page.getByTitle("Reset demo").click().then(() => page.getByTestId("confirm-reset").click())])
  } else {
    await page.getByRole("button", { name: "Workspace" }).click()
    await Promise.all([page.waitForResponse((r) => r.url().endsWith("/api/session/reset")), page.getByTitle("Reset demo").click().then(() => page.getByTestId("confirm-reset").click())])
    await page.getByRole("button", { name: "Chat" }).click()
  }
  await page.getByRole("heading", { name: /namaste/i }).waitFor({ timeout: 30_000 })
}
/** The same conversation in a portrait tab (same session). */
async function portrait(name, prepare) {
  const p = await ctx.newPage()
  await p.setViewportSize({ width: 430, height: 880 })
  await p.goto(BASE + "/chat")
  await p.locator("[data-role]").first().waitFor({ timeout: 30_000 }).catch(() => {})
  await p.waitForTimeout(800)
  if (prepare) await prepare(p)
  await p.screenshot({ path: `${OUT}/conversations/${name}.jpg`, type: "jpeg", quality: 86 })
  await p.close()
}
const done = []
const only = process.env.SHOTS ? process.env.SHOTS.split(",") : null
const want = (name) => !only || only.includes(name)

try {
  // ---- "Why?" trace ----
  if (want("trace")) {
  await reset()
  await ask("What's on my calendar tomorrow?")
  await settled()
  await page.getByRole("button", { name: "Why?" }).last().click()
  await page.getByTestId("trace").waitFor()
  await page.getByTestId("trace").scrollIntoViewIfNeeded()
  await shot(page, "use-cases/trace")
  await portrait("trace", async (p) => {
    await p.getByRole("button", { name: "Why?" }).last().click()
    await p.getByTestId("trace").scrollIntoViewIfNeeded()
  })
  done.push("trace")

  }

  // ---- A plan on one card ----
  if (want("plan")) {
  await reset()
  await ask("Next Monday block 7 to 9am for resume work, and email Rahul that I'll send him the updated resume that evening")
  await page.getByTestId("batch-approval").or(page.getByRole("button", { name: "Approve" })).first().waitFor({ timeout: 120_000 })
  await page.waitForTimeout(800)
  await shot(page, "use-cases/plan")
  await portrait("plan", async (p) => p.getByTestId("batch-approval").or(p.getByRole("button", { name: "Approve" })).first().scrollIntoViewIfNeeded())
  done.push("plan")
  }

  // ---- Routine: create, then run now (also triage and MCP, in the same Agent tab) ----
  if (want("routine")) {
  await reset()
  await ask("Every day at 7am, tell me the weather in Pune")
  await page.getByRole("button", { name: "Approve" }).waitFor({ timeout: 120_000 })
  await page.getByRole("button", { name: "Approve" }).click()
  await settled()
  await page.getByRole("button", { name: "Workspace" }).click()
  await page.getByRole("tab", { name: /^Agent/ }).click()
  const routine = page.locator("aside [data-routine]").first()
  await routine.waitFor({ timeout: 20_000 })
  await routine.getByRole("button", { name: "Run now" }).click()
  await routine.getByTestId("routine-result").waitFor({ timeout: 120_000 })
  await routine.scrollIntoViewIfNeeded()
  await page.evaluate(() => document.querySelector("aside [data-routine]")?.closest("section")?.scrollIntoView({ block: "start" }))
  await page.waitForTimeout(400)
  await shot(page, "use-cases/routine")
  done.push("routine")

  // ---- Inbox triage ----
  await page.locator("aside").getByRole("button", { name: "Triage my inbox" }).click()
  await page.locator("aside [data-triage]").first().waitFor({ timeout: 120_000 })
  await page.evaluate(() => document.querySelector("aside [data-proposal]")?.scrollIntoView({ block: "start" }))
  await page.waitForTimeout(500)
  await shot(page, "use-cases/triage")
  await portrait("triage", async (p) => {
    await p.getByRole("button", { name: "Workspace" }).click()
    await p.getByRole("tab", { name: /^Agent/ }).click()
    await p.locator("aside [data-proposal]").first().waitFor({ timeout: 20_000 })
    await p.evaluate(() => document.querySelector("aside [data-triage]")?.scrollIntoView({ block: "center" }))
    await p.waitForTimeout(400)
  })
  done.push("triage")

  // ---- Connect an app (MCP), token masked ----
  await page.locator("aside").getByRole("button", { name: "Connect an app" }).click()
  await page.locator("aside pre").first().waitFor()
  await page.evaluate(() => {
    for (const pre of document.querySelectorAll("aside pre")) pre.textContent = pre.textContent.replace(/vaani_[A-Za-z0-9_-]+/g, "vaani_••••••••••••")
    document.querySelector("aside pre")?.closest("section")?.scrollIntoView({ block: "start" })
  })
  await page.waitForTimeout(400)
  await shot(page, "use-cases/mcp")
  await page.locator("aside").getByRole("button", { name: "Done" }).click()
  done.push("mcp")
  }

  // ---- Live voice ----
  if (want("live")) {
  await reset()
  await page.getByTitle("Talk to Vaani").click()
  await page.getByRole("dialog", { name: "Live conversation" }).waitFor()
  await page.waitForFunction(() => window.__recs.some((r) => r.running))
  await page.evaluate(() => window.__say("What's on my calendar tomorrow?"))
  await page.getByTestId("live-reply").waitFor({ timeout: 120_000 })
  await page.waitForFunction(() => document.querySelector("[data-testid=live-phase]")?.textContent?.includes("Speaking"), null, { timeout: 60_000 }).catch(() => {})
  await page.waitForTimeout(1200)
  await shot(page, "use-cases/live")
  await page.setViewportSize({ width: 430, height: 880 })
  await page.waitForTimeout(600)
  await page.screenshot({ path: `${OUT}/conversations/live.jpg`, type: "jpeg", quality: 86 })
  done.push("live")
  }
} catch (err) {
  console.error("FAILED after", done.join(", "), "-", String(err.message ?? err).split("\n")[0])
  await page.screenshot({ path: "/tmp/site-shots-failure.png" }).catch(() => {})
  process.exitCode = 1
} finally {
  await browser.close()
}
console.log("captured:", done.join(", "))
