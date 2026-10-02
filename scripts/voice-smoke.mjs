// End-to-end voice test with a fake microphone: Chrome plays a WAV file as mic
// input, Silero VAD segments it, Whisper transcribes it, the agent answers, and
// the reply is "spoken" (speechSynthesis is recorded, since headless has no audio).
//
//   BASE_URL=http://localhost:3000 node scripts/voice-smoke.mjs <ask.wav> <approve.wav>
//
// ask.wav:     silence, "What's on my calendar tomorrow?", silence
// approve.wav: silence, "Kal shaam 6 baje Priya ke saath meeting rakh do", ~12 s silence, "Haan, kar do", silence

import { chromium } from "playwright"

const BASE = process.env.BASE_URL ?? "http://localhost:3000"
const [askWav, approveWav] = process.argv.slice(2)
if (!askWav || !approveWav) throw new Error("usage: voice-smoke.mjs <ask.wav> <approve.wav>")

const results = []
const check = (name, ok, detail = "") => results.push({ name, ok: !!ok, detail })

// Record what Vaani says instead of playing it.
const recordSpeech = () => {
  window.__spoken = []
  const synth = {
    speaking: false,
    getVoices: () => [{ name: "Rishi", lang: "en-IN", localService: true }],
    speak(u) {
      window.__spoken.push(u.text)
      setTimeout(() => u.onend?.(), 200)
    },
    cancel() {},
    addEventListener() {},
  }
  Object.defineProperty(window, "speechSynthesis", { value: synth, configurable: true })
  window.SpeechSynthesisUtterance = class {
    constructor(text) {
      this.text = text
    }
  }
}

async function run(wav, name, steps) {
  const browser = await chromium.launch({
    args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-audio-capture=${wav}%noloop`],
  })
  const problems = []
  try {
    const ctx = await browser.newContext({ timezoneId: "Asia/Kolkata", permissions: ["microphone"] })
    // This suite covers the Whisper path (the live recogniser has its own suite).
    await ctx.addInitScript(() => localStorage.setItem("vaani_voice_engine", "whisper"))
    await ctx.addInitScript(recordSpeech)
    const page = await ctx.newPage()
    page.on("pageerror", (e) => problems.push(e.message.slice(0, 160)))
    await page.goto(BASE + "/chat")
    await page.getByRole("heading", { name: /namaste/i }).waitFor({ timeout: 20_000 })
    // Fresh sandbox and chat for every run.
    await Promise.all([page.waitForResponse((r) => r.url().endsWith("/api/session/reset")), page.getByTitle("Reset demo").click().then(() => page.getByTestId("confirm-reset").click())])
    await page.getByRole("heading", { name: /namaste/i }).waitFor({ timeout: 20_000 })
    const started = Date.now()
    await page.getByTitle("Talk to Vaani").click()
    await page.getByText(/^Listening/).first().waitFor({ timeout: 60_000 })
    check(`${name}: mic + VAD ready`, true, `${Date.now() - started}ms`)
    await steps(page)
  } catch (err) {
    check(`${name}: completed`, false, String(err.message ?? err).split("\n")[0])
  } finally {
    check(`${name}: no page errors`, problems.length === 0, problems.join(" | "))
    await browser.close()
  }
}

const spoken = (page) => page.evaluate(() => window.__spoken)
const userBubbles = (page) => page.locator('[data-role="user"]').allInnerTexts()

await run(askWav, "ask", async (page) => {
  await page.locator('[data-role="user"]').first().waitFor({ timeout: 30_000 })
  const said = (await userBubbles(page))[0]
  check("ask: speech transcribed into a message", /calendar tomorrow/i.test(said), said)
  await page.getByText(/Checked calendar/).waitFor({ timeout: 30_000 })
  await page.waitForFunction(() => window.__spoken.length > 0, null, { timeout: 30_000 })
  await page.waitForTimeout(1500)
  const out = (await spoken(page)).join(" ")
  check("ask: reply was spoken", /rahul|ananya|tomorrow|kal/i.test(out), out.slice(0, 120))
})

await run(approveWav, "approve", async (page) => {
  await page.getByText(/Vaani wants to: create event/i).waitFor({ timeout: 40_000 })
  check("approve: Hinglish speech -> approval card", true, (await userBubbles(page))[0])
  await page.waitForFunction(() => window.__spoken.some((t) => /haan ya na|yes or no/i.test(t)), null, { timeout: 15_000 })
  check("approve: approval question asked out loud", true, (await spoken(page)).find((t) => /haan ya na|yes or no/i.test(t)))
  await page.getByText(/approved · done/).waitFor({ timeout: 40_000 })
  check("approve: spoken 'haan, kar do' approved it", true)
  // Synthetic speech sometimes loses the name ("Priya"), so check the slot rather than the title.
  const added = await page.locator("aside").getByText(/^18:00 to /).first().waitFor({ timeout: 15_000 }).then(() => true, () => false)
  check("approve: 6 pm event added to the sandbox", added)
  check("approve: 'haan' was not sent as a chat message", (await userBubbles(page)).length === 1, (await userBubbles(page)).join(" / "))
})

for (const r of results) console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.name}${r.detail ? `  (${r.detail})` : ""}`)
console.log(`\n${results.filter((r) => r.ok).length}/${results.length} passed`)
process.exitCode = results.every((r) => r.ok) ? 0 : 1
