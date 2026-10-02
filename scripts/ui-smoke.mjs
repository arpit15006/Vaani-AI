// Browser smoke test of the real UI: landing, a full approve flow, persistence
// across reload, reset, theme and mobile layout. Uses ~2 model turns.
//
//   BASE_URL=http://localhost:3000 SHOTS=./shots node scripts/ui-smoke.mjs

import { chromium } from "playwright"
import { mkdirSync } from "node:fs"

const BASE = process.env.BASE_URL ?? "http://localhost:3000"
const SHOTS = process.env.SHOTS ?? "./.shots"
mkdirSync(SHOTS, { recursive: true })

const results = []
const check = (name, ok, detail = "") => results.push({ name, ok: !!ok, detail })
const problems = []

const browser = await chromium.launch()
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, timezoneId: "Asia/Kolkata", locale: "en-IN" })
  const page = await ctx.newPage()
  page.on("console", (m) => m.type() === "error" && problems.push(`console: ${m.text().slice(0, 200)}`))
  page.on("pageerror", (e) => problems.push(`pageerror: ${e.message.slice(0, 200)}`))

  // Landing
  await page.goto(BASE + "/")
  check("landing: headline", await page.getByRole("heading", { level: 1 }).isVisible())
  const cta = page.getByRole("link", { name: /try the live demo/i })
  check("landing: demo CTA points to /chat", (await cta.getAttribute("href")) === "/chat")
  await page.screenshot({ path: `${SHOTS}/1-landing.png`, fullPage: true })

  // Chat: approve flow
  await cta.click()
  await page.getByRole("heading", { name: /namaste/i }).waitFor({ timeout: 20_000 })
  check("chat: empty state + suggestions", await page.getByRole("button", { name: /Priya ke saath/ }).isVisible())
  await page.getByRole("button", { name: /Priya ke saath/ }).click()

  const card = page.getByText(/Vaani wants to: create event/i)
  await card.waitFor({ timeout: 60_000 })
  check("chat: approval card shown", true)
  await page.screenshot({ path: `${SHOTS}/2-approval.png` })

  await page.getByRole("button", { name: "Approve" }).click()
  await page.getByText(/approved · done/).waitFor({ timeout: 60_000 })
  const aside = page.locator("aside")
  const added = await aside
    .getByText(/call.*priya|priya.*call/i)
    .first()
    .waitFor({ timeout: 15_000 })
    .then(() => true, () => false)
  check("chat: approved event appears in workspace panel", added)
  const reply = await page.locator('main [data-role="assistant"]').last().innerText()
  check("chat: assistant confirmed", reply.length > 5, reply.slice(0, 100))
  await page.screenshot({ path: `${SHOTS}/3-approved.png` })

  // Persistence
  await page.reload()
  await page.getByText("Kal shaam 6 baje Priya ke saath 30 min call rakh do").waitFor({ timeout: 20_000 })
  check("reload: conversation restored from MongoDB", true)
  check("reload: no stale approval buttons", (await page.getByRole("button", { name: "Approve" }).count()) === 0)
  check("reload: sandbox change persisted", await aside.getByText(/call.*priya|priya.*call/i).first().isVisible())

  // Theme
  const before = await page.evaluate(() => document.documentElement.classList.contains("dark"))
  await page.getByRole("button", { name: /toggle theme/i }).click()
  const after = await page.evaluate(() => document.documentElement.classList.contains("dark"))
  check("theme: toggles", before !== after)
  await page.screenshot({ path: `${SHOTS}/4-theme.png` })

  // Reset
  await page.getByTitle("Reset demo").click()
  await page.getByTestId("confirm-reset").click()
  await page.getByRole("heading", { name: /namaste/i }).waitFor({ timeout: 20_000 })
  check("reset: chat cleared", true)
  check("reset: sandbox reseeded", (await aside.getByText(/call.*priya|priya.*call/i).count()) === 0)

  // ---- Trace viewer + Undo (fresh sandbox after reset) ----
  const turnDone = () => page.getByTitle("Send").waitFor({ timeout: 120_000 }) // the Stop button is gone
  const ask = async (text) => {
    await page.getByPlaceholder("Ask Vaani anything...").fill(text)
    await page.getByPlaceholder("Ask Vaani anything...").press("Enter")
  }
  await page.getByRole("button", { name: /Priya ke saath/ }).click()
  await page.getByRole("button", { name: "Approve" }).waitFor({ timeout: 60_000 })
  await page.getByRole("button", { name: "Approve" }).click()
  await page.getByRole("button", { name: "Undo" }).waitFor({ timeout: 60_000 })
  await turnDone()
  await page.getByRole("button", { name: "Why?" }).last().click()
  const trace = page.getByTestId("trace").last()
  check("trace: Why? panel shows model steps", await trace.getByText(/Step 1/).isVisible())
  check("trace: shows the approval pause and tool call", (await trace.getByText(/paused for your approval/).count()) > 0 && (await trace.getByText("create_event").count()) > 0)
  await page.screenshot({ path: `${SHOTS}/7-trace.png` })
  const callVisible = () => aside.getByText(/call.*priya|priya.*call/i).count()
  check("undo: event is in the sandbox before undo", (await callVisible()) > 0)
  await page.getByRole("button", { name: "Undo" }).click()
  await page.getByText("undone").waitFor({ timeout: 15_000 })
  await page.waitForTimeout(500)
  check("undo: event removed from the sandbox", (await callVisible()) === 0)

  // ---- Delayed send: cancel inside the window ----
  await ask("Send me a quick test email saying hello from Vaani")
  await page.getByRole("button", { name: "Approve" }).waitFor({ timeout: 60_000 })
  // Only approve what was asked for: a model that proposes something else fails the test.
  const proposed = await page.getByRole("button", { name: "Approve" }).locator("xpath=ancestor::div[contains(@class,'border')][1]").innerText()
  if (!/send email/i.test(proposed)) throw new Error(`expected a send_email approval, got: ${proposed.split("\n")[0]}`)
  await page.getByRole("button", { name: "Approve" }).click()
  await page.getByText(/sending in \d+s/).waitFor({ timeout: 60_000 })
  check("email: countdown shown before sending", true)
  await page.getByRole("button", { name: "Cancel" }).click()
  await page.getByText("cancelled, not sent").waitFor({ timeout: 15_000 })
  await page.waitForTimeout(12_000) // past the window: it must still not send
  await page.getByRole("tab", { name: /Sent/ }).first().click()
  check("email: cancelled email never reached Sent", await aside.getByText(/Nothing sent yet/).isVisible())
  await page.screenshot({ path: `${SHOTS}/8-cancelled-email.png` })

  // ---- Memory panel ----
  await turnDone() // the email turn may still be streaming on a slow fallback model
  await ask("Remember that I prefer morning meetings")
  await page.getByText(/Saved to memory/).waitFor({ timeout: 60_000 })
  await page.getByRole("tab", { name: /^Agent/ }).first().click()
  const memory = aside.getByText(/morning meetings/i)
  await memory.waitFor({ timeout: 15_000 })
  check("memory: shows up in 'What Vaani knows'", true)
  await page.screenshot({ path: `${SHOTS}/9-memory.png` })
  await aside.getByRole("button", { name: "Delete memory" }).first().click()
  await page.waitForTimeout(500)
  check("memory: user can delete it", (await aside.getByText(/morning meetings/i).count()) === 0)

  // Mobile
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  const m = await phone.newPage()
  m.on("pageerror", (e) => problems.push(`mobile pageerror: ${e.message.slice(0, 200)}`))
  for (const path of ["/", "/chat"]) {
    await m.goto(BASE + path)
    if (path === "/chat") await m.getByRole("heading", { name: /namaste/i }).waitFor({ timeout: 20_000 })
    const overflow = await m.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    check(`mobile ${path}: no horizontal scroll`, overflow <= 0, `overflow ${overflow}px`)
    await m.screenshot({ path: `${SHOTS}/5-mobile${path.replace("/", "-") || "-home"}.png`, fullPage: path === "/" })
  }
  await m.getByRole("button", { name: /workspace/i }).click()
  check("mobile: workspace toggle shows panel", await m.getByText("Demo workspace").isVisible())
  await m.screenshot({ path: `${SHOTS}/6-mobile-workspace.png` })
} catch (err) {
  check("run completed", false, String(err.message ?? err).split("\n")[0])
  await browser.contexts()[0]?.pages()[0]?.screenshot({ path: `${SHOTS}/failure.png` }).catch(() => {})
} finally {
  await browser.close()
}

check("no console or page errors", problems.length === 0, problems.join(" | "))
for (const r of results) console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.name}${r.detail ? `  (${r.detail})` : ""}`)
console.log(`\n${results.filter((r) => r.ok).length}/${results.length} passed`)
process.exitCode = results.every((r) => r.ok) ? 0 : 1
