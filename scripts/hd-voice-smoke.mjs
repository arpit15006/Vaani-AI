// HD voice (Kokoro) end to end with a fake microphone: the model downloads in a
// worker, an English reply is synthesised in the browser and played through
// WebAudio, and the browser voice is not used. Prints time-to-first-audio.
//
//   BASE_URL=http://localhost:3000 node scripts/hd-voice-smoke.mjs <wav>
// wav: ~45 s of silence (model download), "What's on my calendar tomorrow?", silence.

import { chromium } from "playwright"

const BASE = process.env.BASE_URL ?? "http://localhost:3000"
const WAV = process.argv[2]
if (!WAV) throw new Error("usage: hd-voice-smoke.mjs <wav>")
const t0 = Date.now(); const log = (...a) => console.log(((Date.now()-t0)/1000).toFixed(1)+"s", ...a)
const browser = await chromium.launch({ args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-audio-capture=${WAV}%noloop`] })
const ctx = await browser.newContext({ permissions: ["microphone"], timezoneId: "Asia/Kolkata" })
await ctx.addInitScript(() => {
  localStorage.setItem("vaani_hd_voice", "1")
  localStorage.setItem("vaani_voice_engine", "whisper")
  window.__hd = []; window.__browserTts = []
  const start = AudioBufferSourceNode.prototype.start
  AudioBufferSourceNode.prototype.start = function (...a) { window.__hd.push({ at: performance.now(), dur: this.buffer?.duration, ctx: this.context.state }); return start.apply(this, a) }
  const synth = { speaking: false, getVoices: () => [], speak(u) { window.__browserTts.push(u.text); setTimeout(() => u.onend?.(), 100) }, cancel() {}, addEventListener() {} }
  Object.defineProperty(window, "speechSynthesis", { value: synth, configurable: true })
  window.SpeechSynthesisUtterance = class { constructor(t) { this.text = t } }
})
const page = await ctx.newPage()
page.on("pageerror", e => log("PAGEERROR", e.message.slice(0,200)))
page.on("console", m => m.type()==="error" && log("console.error", m.text().slice(0,200)))
await page.goto(BASE + "/chat")
await page.getByRole("heading", { name: /namaste/i }).waitFor({ timeout: 30000 })
await Promise.all([page.waitForResponse(r => r.url().endsWith("/api/session/reset")), page.getByTitle("Reset demo").click().then(() => page.getByTestId("confirm-reset").click())])
await page.getByTitle("Talk to Vaani").click()
log("mic clicked")
await page.getByText("HD voice on").waitFor({ timeout: 150000 }).then(() => log("HD model READY"), () => log("HD not ready in time; status:", ))
log("crossOriginIsolated:", await page.evaluate(() => crossOriginIsolated), "cores:", await page.evaluate(() => navigator.hardwareConcurrency)); log("hd button:", await page.locator("button[title^='Neural voice']").innerText().catch(()=>"?"))
await page.locator('[data-role="user"]').first().waitFor({ timeout: 90000 }); log("user said:", await page.locator('[data-role="user"]').first().innerText())
await page.locator('[data-role="assistant"]').first().waitFor({ timeout: 60000 }); const replyAt = Date.now(); log("reply:", (await page.locator('[data-role="assistant"]').first().innerText()).slice(0,120))
await page.waitForFunction(() => window.__hd.length > 0, null, { timeout: 60000 }).then(() => log("first HD audio started, +" + ((Date.now()-replyAt)/1000).toFixed(1) + "s after reply text appeared"), () => log("NO HD playback"))
await page.waitForTimeout(8000)
const hd = await page.evaluate(() => window.__hd), btts = await page.evaluate(() => window.__browserTts)
log("HD clips:", hd.length, "durations:", hd.map(h => h.dur?.toFixed(1)+"s").join(", "), "ctx state:", hd[0]?.ctx)
log("browser TTS used for:", JSON.stringify(btts))
await browser.close()
