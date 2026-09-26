// PWA and proactive-assistant smoke test against a running server:
// manifest, service worker, daily briefing card (Listen, dismiss, ?briefing=1),
// push subscription API, and a push delivered to the service worker over CDP
// that must end up as a visible notification.
//
//   BASE_URL=http://localhost:3000 node scripts/pwa-smoke.mjs
//
// Real delivery through FCM/Mozilla/Apple can't be automated (browsers refuse
// push registration under automation); lib/server/push.test.ts covers the
// encrypted, VAPID-signed request and this covers push -> notification.

import { chromium } from "playwright"
import { createECDH, randomBytes } from "node:crypto"

const BASE = process.env.BASE_URL ?? "http://localhost:3000"
let failures = 0
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`)
  if (!ok) failures++
}

// The default headless shell has no notifications; the full Chromium build does.
const browser = await chromium.launch({ channel: "chromium" })
const ctx = await browser.newContext({ timezoneId: "Asia/Kolkata" })
await ctx.grantPermissions(["notifications"], { origin: new URL(BASE).origin }) // Chromium needs the origin
await ctx.addInitScript(() => {
  window.__spoken = []
  const synth = { speaking: false, getVoices: () => [], speak(u) { window.__spoken.push(u.text); setTimeout(() => u.onend?.(), 20) }, cancel() {}, addEventListener() {} }
  Object.defineProperty(window, "speechSynthesis", { value: synth, configurable: true })
  window.SpeechSynthesisUtterance = class { constructor(t) { this.text = t } }
})
const page = await ctx.newPage()
page.on("pageerror", (e) => console.log("PAGEERROR", e.message.slice(0, 200)))

// ---- Manifest ----
const manifest = await (await page.request.get(BASE + "/manifest.webmanifest")).json()
check("manifest is installable", manifest.display === "standalone" && manifest.icons.some((i) => i.sizes === "512x512") && manifest.icons.some((i) => i.purpose === "maskable"))

// ---- Briefing card ----
await page.goto(BASE + "/chat")
await page.evaluate(() => localStorage.removeItem("vaani_briefing_day"))
await page.reload()
const card = page.getByRole("region", { name: "Daily briefing" })
await card.waitFor({ timeout: 30000 })
const title = await card.getByRole("heading").innerText()
const lines = await card.locator("li").allInnerTexts()
check("briefing card shows on first open of the day", /^Good (morning|afternoon|evening)/.test(title) && lines.length >= 2, `${title} | ${lines.join(" | ")}`)
await card.getByRole("button", { name: "Listen" }).click()
await page.waitForFunction((n) => window.__spoken.length >= n, lines.length + 1, { timeout: 10000 }).catch(() => {})
const spoken = await page.evaluate(() => window.__spoken.join(" "))
check("Listen reads the whole briefing aloud", spoken.startsWith(title.split(",")[0]) && spoken.includes(lines.at(-1).split(",")[0]), `${spoken.length} chars`)
await card.getByRole("button", { name: "Dismiss briefing" }).click()
await page.reload()
await page.getByRole("heading", { name: /namaste/i }).or(page.locator('[data-role="assistant"]').first()).first().waitFor({ timeout: 30000 })
await page.waitForTimeout(1500)
check("dismissed briefing stays hidden today", (await card.count()) === 0)
await page.goto(BASE + "/chat?briefing=1")
await card.waitFor({ timeout: 15000 }).catch(() => {})
check("tapping the morning notification (?briefing=1) reopens it", (await card.count()) === 1 && !page.url().includes("briefing"))

// ---- Service worker ----
const sw = await page.evaluate(async () => (await navigator.serviceWorker.ready).active?.scriptURL)
check("service worker is registered", sw?.endsWith("/sw.js"), sw)

// ---- Push subscription API ----
const bad = await page.request.post(BASE + "/api/push", { data: { subscription: { endpoint: "https://169.254.169.254/x", keys: { p256dh: "a", auth: "b" } } } })
check("rejects push endpoints that aren't real push services", bad.status() === 400)
const ecdh = createECDH("prime256v1")
ecdh.generateKeys()
const fake = { endpoint: `https://fcm.googleapis.com/fcm/send/vaani-smoke-${randomBytes(6).toString("hex")}`, keys: { p256dh: ecdh.getPublicKey("base64url"), auth: randomBytes(16).toString("base64url") } }
const sub = await page.request.post(BASE + "/api/push", { data: { subscription: fake, timezone: "Asia/Kolkata", language: "en" } })
const status = await (await page.request.get(BASE + "/api/push")).json()
check("subscribes a browser", sub.status() === 200 && status.configured && status.subscribed)
const off = await page.request.delete(BASE + "/api/push", { data: { endpoint: fake.endpoint } })
const after = await (await page.request.get(BASE + "/api/push")).json()
check("unsubscribes", off.status() === 200 && !after.subscribed)

// ---- The reminders button ----
const bell = page.getByRole("button", { name: "Reminders" })
check("reminders button is offered", await bell.isVisible())

// ---- A push delivered to the service worker shows a notification ----
const cdp = await ctx.newCDPSession(page)
const registration = new Promise((resolve) => cdp.on("ServiceWorker.workerRegistrationUpdated", (e) => e.registrations[0] && resolve(e.registrations[0].registrationId)))
await cdp.send("ServiceWorker.enable")
const registrationId = await registration
await cdp.send("ServiceWorker.deliverPushMessage", {
  origin: new URL(BASE).origin,
  registrationId,
  data: JSON.stringify({ title: "Daily standup", body: "In 10 min, at 10:00 · Google Meet", url: "/chat", tag: "smoke" }),
})
await page.waitForTimeout(1000)
const shown = await page.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications()).map((n) => ({ title: n.title, body: n.body, url: n.data?.url })))
check("push becomes a notification", shown.some((n) => n.title === "Daily standup" && n.body.startsWith("In 10 min") && n.url === "/chat"), JSON.stringify(shown))

await browser.close()

console.log(failures ? `\n${failures} check(s) failed` : "\nAll PWA checks passed")
process.exit(failures ? 1 : 0)
