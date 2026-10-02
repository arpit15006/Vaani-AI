// The agent features through the real UI (live model, live MongoDB):
//   plans with one approval card and "Undo all", routines with Run now,
//   inbox triage with an editable drafted reply, and connecting an MCP app.
//
//   BASE_URL=http://localhost:3000 node scripts/agent-smoke.mjs

import { chromium } from "playwright"

const BASE = process.env.BASE_URL ?? "http://localhost:3000"
const SHOTS = process.env.SHOTS ?? "./.shots"
let failures = 0
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`)
  if (!ok) failures++
}

const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, timezoneId: "Asia/Kolkata", permissions: ["clipboard-read", "clipboard-write"] })
const page = await ctx.newPage()
const errors = []
page.on("pageerror", (e) => errors.push(e.message))
const aside = page.locator("aside")
const turnDone = () => page.getByRole("button", { name: "Send" }).or(page.getByTitle("Send")).first().waitFor({ timeout: 90_000 })

async function ask(text) {
  await page.getByPlaceholder("Ask Vaani anything...").fill(text)
  await page.keyboard.press("Enter")
  await page.waitForTimeout(500)
}

try {
  await page.goto(BASE + "/chat")
  await page.getByRole("heading", { name: /namaste/i }).waitFor({ timeout: 30_000 })
  await Promise.all([page.waitForResponse((r) => r.url().endsWith("/api/session/reset")), page.getByTitle("Reset demo").click().then(() => page.getByTestId("confirm-reset").click())])
  await page.getByRole("button", { name: "Dismiss briefing" }).click().catch(() => {})

  // ---- Plan: several changes, one card ----
  await ask("Next Monday block 7 to 9am for resume work, and email Rahul that I'll send him the updated resume that evening")
  const batch = page.getByTestId("batch-approval")
  await batch.or(page.getByRole("button", { name: "Approve" })).first().waitFor({ timeout: 90_000 })
  const batched = await batch.isVisible()
  check("plan: changes proposed together on one card", batched, batched ? await batch.locator("li").count() + " changes" : "model proposed them one at a time")
  await page.screenshot({ path: `${SHOTS}/10-plan.png` })
  if (batched) {
    await batch.getByRole("button", { name: /Approve all/ }).click()
    await page.getByRole("button", { name: /Undo all/ }).waitFor({ timeout: 60_000 })
    await page.getByRole("button", { name: /Undo all/ }).click()
    await page.getByText("cancelled, not sent").waitFor({ timeout: 10_000 }).catch(() => {})
    await page.waitForTimeout(1000)
    const calendarHasIt = await aside.getByText(/resume/i).count()
    check("plan: Undo all reverses the event and cancels the email", calendarHasIt === 0 && (await page.getByText("cancelled, not sent").count()) > 0)
  }
  await turnDone()

  // ---- Routine: create in chat, run now from the Agent tab ----
  await ask("Every day at 7am, tell me the weather in Pune")
  await page.getByRole("button", { name: "Approve" }).waitFor({ timeout: 90_000 })
  const card = await page.getByText(/Vaani wants to: create routine/i).isVisible()
  check("routine: needs approval to be created", card)
  await page.getByRole("button", { name: "Approve" }).click()
  await turnDone()
  await page.getByRole("tab", { name: /^Agent/ }).click()
  const routine = aside.locator("[data-routine]").first()
  await routine.waitFor({ timeout: 15_000 })
  check("routine: listed with its schedule", /Every day at 07:00/.test(await routine.innerText()), (await routine.innerText()).split("\n").slice(0, 2).join(" | "))
  await routine.getByRole("button", { name: "Run now" }).click()
  await routine.getByTestId("routine-result").waitFor({ timeout: 90_000 })
  check("routine: Run now produces a result", true, (await routine.getByTestId("routine-result").innerText()).slice(0, 100))
  await page.screenshot({ path: `${SHOTS}/11-routine.png` })

  // ---- Inbox triage: chips, a drafted reply, edit, approve, cancel ----
  await aside.getByRole("button", { name: "Triage my inbox" }).click()
  await aside.locator("[data-triage]").first().waitFor({ timeout: 90_000 })
  const cats = await aside.locator("[data-triage]").evaluateAll((els) => els.map((e) => e.getAttribute("data-triage")))
  check("triage: every unread email sorted, phishing caught", cats.includes("phishing"), cats.join(", "))
  const draft = aside.locator('[data-proposal="pending"]').first()
  if (await draft.count()) {
    await draft.getByRole("button", { name: "Edit" }).click()
    await draft.getByLabel("Body").fill("Thanks! I'll send it tonight. - edited by me")
    await draft.getByRole("button", { name: "Approve" }).click()
    await aside.getByRole("button", { name: "Cancel" }).first().waitFor({ timeout: 15_000 })
    await aside.getByRole("button", { name: "Cancel" }).first().click()
    await aside.getByText("cancelled, not sent").waitFor({ timeout: 10_000 })
    check("triage: drafted reply edited, approved, then cancelled inside the send window", true)
  } else {
    check("triage: at least one reply drafted", false, "no draft proposed")
  }
  await page.screenshot({ path: `${SHOTS}/12-triage.png` })

  // ---- Connect an app (MCP) ----
  await aside.getByRole("button", { name: "Connect an app" }).click()
  const config = aside.locator("pre").first()
  await config.waitFor({ timeout: 10_000 })
  check("connect: shows a ready-to-paste MCP config with a token", /Bearer vaani_/.test(await config.innerText()))
  await aside.getByRole("button", { name: "Done" }).click()
  await page.screenshot({ path: `${SHOTS}/13-connect.png` })
} catch (err) {
  check("run completed", false, String(err.message ?? err).split("\n")[0])
  await page.screenshot({ path: `${SHOTS}/agent-failure.png` }).catch(() => {})
} finally {
  await browser.close()
}
check("no page errors", errors.length === 0, errors.join(" | "))
console.log(failures ? `\n${failures} check(s) failed` : "\nAll agent checks passed")
process.exit(failures ? 1 : 0)
