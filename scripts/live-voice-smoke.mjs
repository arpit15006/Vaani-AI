// Live voice mode end to end, with a scripted speech recogniser standing in
// for the browser's (a real microphone can't be scripted). Everything else is
// real: endpointing, the agent, spoken replies, barge-in, voice approvals and
// the live screen. Prints how fast Vaani starts talking after you stop.
//
//   BASE_URL=http://localhost:3000 node scripts/live-voice-smoke.mjs

import { chromium } from "playwright"

const BASE = process.env.BASE_URL ?? "http://localhost:3000"
const SHOTS = process.env.SHOTS ?? "./.shots"
let failures = 0
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`)
  if (!ok) failures++
}

// SPEECH_WAV (optional): a recording played as the microphone, for the silent-recogniser check.
const browser = await chromium.launch({
  args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", ...(process.env.SPEECH_WAV ? [`--use-file-for-fake-audio-capture=${process.env.SPEECH_WAV}`] : [])],
})
const ctx = await browser.newContext({ permissions: ["microphone"], timezoneId: "Asia/Kolkata", viewport: { width: 1280, height: 860 } })
await ctx.addInitScript(() => {
  // Scripted recogniser: window.__say(text) streams interim words, then a final result.
  window.__recs = []
  class FakeRecognition {
    constructor() {
      window.__recs.push(this)
    }
    start() {
      this.running = true
      setTimeout(() => this.onstart?.(), 10)
    }
    stop() {
      this.abort()
    }
    abort() {
      if (!this.running) return
      this.running = false
      setTimeout(() => this.onend?.(), 10)
    }
    emit(results) {
      this.onresult?.({ resultIndex: 0, results: results.map(([t, f]) => Object.assign([{ transcript: t }], { isFinal: f })) })
    }
  }
  window.SpeechRecognition = FakeRecognition
  window.__say = async (text, { finalAfter = 0 } = {}) => {
    const rec = window.__recs.findLast((r) => r.running)
    const words = text.split(" ")
    for (let i = 1; i <= words.length; i++) {
      rec.emit([[words.slice(0, i).join(" "), false]])
      await new Promise((r) => setTimeout(r, 60))
    }
    await new Promise((r) => setTimeout(r, finalAfter))
    rec.emit([[text, true]])
    window.__stoppedTalking = performance.now()
  }
  // Speech output: record what's spoken and when; each clip "plays" for 1.5 s.
  window.__spoken = []
  const synth = {
    speaking: false,
    getVoices: () => [],
    speak(u) {
      window.__spoken.push({ text: u.text, at: performance.now() })
      synth.speaking = true
      u._t = setTimeout(() => {
        synth.speaking = false
        u.onend?.()
      }, 1500)
      synth._current = u
    },
    cancel() {
      if (synth._current) clearTimeout(synth._current._t)
      synth.speaking = false
      window.__cancelled = (window.__cancelled ?? 0) + 1
      synth._current?.onend?.()
    },
    addEventListener() {},
  }
  Object.defineProperty(window, "speechSynthesis", { value: synth, configurable: true })
  window.SpeechSynthesisUtterance = class {
    constructor(t) {
      this.text = t
    }
  }
})
const page = await ctx.newPage()
const errors = []
page.on("pageerror", (e) => errors.push(e.message))
const phase = () => page.getByTestId("live-phase").innerText()

try {
  await page.goto(BASE + "/chat")
  await page.getByRole("heading", { name: /namaste/i }).waitFor({ timeout: 30_000 })
  await Promise.all([page.waitForResponse((r) => r.url().endsWith("/api/session/reset")), page.getByTitle("Reset demo").click().then(() => page.getByTestId("confirm-reset").click())])
  await page.getByTitle("Talk to Vaani").click()
  const overlay = page.getByRole("dialog", { name: "Live conversation" })
  await overlay.waitFor({ timeout: 10_000 })
  await page.waitForFunction(() => window.__recs.some((r) => r.running), null, { timeout: 10_000 })
  await page.getByTestId("live-phase").filter({ hasText: "Listening" }).waitFor({ timeout: 5000 }).catch(() => {})
  check("live screen opens and starts listening", /listening/i.test(await phase()), await phase())

  // ---- A question, with live captions ----
  const saying = page.evaluate(() => window.__say("What's on my calendar tomorrow?"))
  await page.getByTestId("live-heard").filter({ hasText: "What's on" }).waitFor({ timeout: 5000 })
  check("live captions while speaking", true, await page.getByTestId("live-heard").innerText())
  await saying
  await page.waitForFunction(() => window.__spoken.length > 0, null, { timeout: 60_000 })
  const latency = await page.evaluate(() => Math.round(window.__spoken[0].at - window.__stoppedTalking))
  check("Vaani answers out loud", true, `first words ${latency} ms after you stopped talking: "${(await page.evaluate(() => window.__spoken[0].text)).slice(0, 60)}"`)
  await page.screenshot({ path: `${SHOTS}/14-live.png` })

  // ---- Barge-in ----
  await page.waitForFunction(() => window.speechSynthesis.speaking, null, { timeout: 20_000 }).catch(() => {})
  const wasSpeaking = await page.evaluate(() => window.speechSynthesis.speaking)
  const before = await page.evaluate(() => window.__cancelled ?? 0)
  await page.evaluate(() => {
    const rec = window.__recs.findLast((r) => r.running)
    rec.emit([["wait wait stop", false]])
  })
  await page.waitForTimeout(300)
  const after = await page.evaluate(() => window.__cancelled ?? 0)
  check("talking over Vaani stops her (barge-in)", !wasSpeaking || after > before, wasSpeaking ? `cancelled ${after - before}x` : "she had already finished")
  await page.evaluate(() => {
    const rec = window.__recs.findLast((r) => r.running)
    rec.emit([["", false]])
  })
  await page.waitForTimeout(1200)

  // ---- A change, approved by voice ----
  await page.evaluate(() => window.__say("Kal shaam 6 baje Priya ke saath 30 min call rakh do"))
  await page.getByTestId("live-approval").waitFor({ timeout: 90_000 })
  check("approval card on the live screen", true, (await page.getByTestId("live-approval").innerText()).split("\n")[0])
  await page.screenshot({ path: `${SHOTS}/15-live-approval.png` })
  await page.waitForTimeout(2500)
  await page.evaluate(() => window.__say("haan kar do"))
  await page.getByTestId("live-approval").waitFor({ state: "detached", timeout: 30_000 })
  await page.waitForFunction(() => document.querySelector("aside")?.textContent?.match(/Priya/g)?.length >= 2, null, { timeout: 60_000 }).catch(() => {})
  const added = await page.locator("aside").getByText(/call with priya|priya/i).count()
  check("saying 'haan kar do' approved it", added >= 2, `${added} Priya items in the calendar`)

  // ---- End ----
  await page.getByRole("button", { name: "End conversation" }).click()
  await overlay.waitFor({ state: "detached", timeout: 5000 })
  const userMsgs = await page.locator('[data-role="user"]').allInnerTexts()
  check("ending returns to the chat with the transcript", userMsgs.length >= 2 && !userMsgs.some((m) => /^haan/i.test(m)), userMsgs.join(" | "))
  check("microphone released", await page.evaluate(() => !window.__recs.some((r) => r.running)))

  // ---- A recogniser that silently returns nothing (some Chromium builds) ----
  const wav = process.env.SPEECH_WAV
  if (wav) {
    const dead = await browser.newContext({ permissions: ["microphone"], timezoneId: "Asia/Kolkata" })
    await dead.addInitScript(() => {
      window.SpeechRecognition = class {
        start() {
          setTimeout(() => this.onstart?.(), 10)
        }
        stop() {}
        abort() {}
      }
    })
    const p2 = await dead.newPage()
    await p2.goto(BASE + "/chat")
    await p2.getByRole("heading", { name: /namaste/i }).waitFor({ timeout: 30_000 })
    await p2.getByTitle("Talk to Vaani").click()
    const switched = await p2
      .getByText(/switched to standard voice/)
      .waitFor({ timeout: 20_000 })
      .then(() => true, () => false)
    check("a silent recogniser falls back to Whisper on its own", switched && (await p2.evaluate(() => localStorage.getItem("vaani_voice_engine"))) === "whisper")
    await dead.close()
  }
} catch (err) {
  check("run completed", false, String(err.message ?? err).split("\n")[0])
  await page.screenshot({ path: `${SHOTS}/live-failure.png` }).catch(() => {})
} finally {
  await browser.close()
}
check("no page errors", errors.length === 0, errors.join(" | "))
console.log(failures ? `\n${failures} check(s) failed` : "\nAll live voice checks passed")
process.exit(failures ? 1 : 0)
