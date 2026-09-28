// Renders the marketing site's artwork (public/site/*) from HTML: the CTA
// background and phone illustration, engineering-note covers, the author
// monogram and the social share image. Re-run after changing any of them.
//
//   node scripts/site-art.mjs

import { readFileSync } from "node:fs"
import { chromium } from "playwright"

const OUT = "public/site"
const mark = (size, fg = "#fafafa", bg = "#171717") => `
  <svg width="${size}" height="${size}" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="${bg}"/>
  <path d="M6.6 9.6 L12.4 21.5 L17.1 12.1" stroke="${fg}" stroke-width="2.75" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
  <rect x="19.7" y="12.4" width="2.4" height="6.3" rx="1.2" fill="${fg}"/><rect x="24" y="9" width="2.4" height="13.1" rx="1.2" fill="${fg}"/></svg>`
const base = `<style>
  @import url('https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600&family=Orbitron:wght@800&display=block');
  *{margin:0;box-sizing:border-box} html,body{background:transparent}
  body{font-family:Geist,system-ui,sans-serif;color:#fafafa}
  .grid{position:absolute;inset:0;background-image:linear-gradient(rgba(255,255,255,.05) 1px,transparent 1px),linear-gradient(90deg,rgba(255,255,255,.05) 1px,transparent 1px);background-size:48px 48px;mask-image:radial-gradient(ellipse at 70% 40%,#000 20%,transparent 75%)}
</style>`
const live = `data:image/jpeg;base64,${readFileSync(`${OUT}/conversations/live.jpg`).toString("base64")}`

const notes = [
  ["red-team", "Red-Teaming Our Own Agent", "13 attacks · 0 harmful actions · 0 leaks", "#f43f5e", "M12 3l8 4v5c0 5-3.5 8.5-8 9-4.5-.5-8-4-8-9V7l8-4z"],
  ["router", "A Zero-Token Router", "−26% tokens per turn", "#22c55e", "M4 12h6l3-6 3 12 3-6h1"],
  ["voice", "Real-Time Hinglish Voice", "~1.9 s to the first spoken word", "#818cf8", "M4 10v4M8 7v10M12 4v16M16 7v10M20 10v4"],
  ["approvals", "Every Write Needs Your OK", "Signed approvals · proposals · undo", "#f59e0b", "M5 12l4 4 10-10"],
  ["background", "Background Agents on a Free Tier", "Every 15 minutes, exactly once", "#06b6d4", "M12 7v5l3 2M12 3a9 9 0 110 18 9 9 0 010-18z"],
]

const jobs = [
  ["cta-bg.png", 1600, 720, `<div style="position:relative;width:1600px;height:720px;overflow:hidden;background:radial-gradient(900px 500px at 78% 35%,#4338ca 0%,#1e1b4b 45%,#0a0a0a 80%)"><div class="grid"></div>
    <div style="position:absolute;right:-120px;top:-160px;width:700px;height:700px;border-radius:50%;background:radial-gradient(circle,#a5b4fc55,transparent 60%)"></div></div>`],
  ["cta-illustration.png", 900, 980, `<div style="width:900px;height:980px;display:grid;place-items:end center">
    <div style="width:430px;height:900px;border-radius:56px;padding:14px;background:#1f1f23;box-shadow:0 40px 120px -20px #6366f1aa, inset 0 0 0 2px #3f3f46;transform:rotate(-6deg) translateY(40px)">
      <div style="width:100%;height:100%;border-radius:44px;overflow:hidden;background:url(${live}) center top/cover"></div></div></div>`],
  ["avatar.png", 256, 256, `<div style="width:256px;height:256px;border-radius:50%;display:grid;place-items:center;background:linear-gradient(135deg,#6366f1,#1e1b4b);font:600 100px Geist">AP</div>`],
  ["og-image.png", 1200, 630, `<div style="position:relative;width:1200px;height:630px;overflow:hidden;background:radial-gradient(700px 420px at 80% 50%,#3730a3 0%,#0a0a0a 70%);padding:80px">
    <div class="grid"></div>
    <div style="position:relative;display:flex;align-items:center;gap:20px">${mark(64, "#171717", "#fafafa")}<span style="font:800 56px Orbitron">Vaani</span></div>
    <p style="position:relative;margin-top:56px;font:600 64px/1.1 Geist;max-width:760px">Your voice-first AI assistant</p>
    <p style="position:relative;margin-top:24px;font:400 28px/1.4 Geist;color:#a1a1aa;max-width:720px">Calendar and inbox in English, Hinglish and more. Never acts without your OK.</p>
    <div style="position:absolute;right:90px;top:170px;width:290px;height:290px;border-radius:50%;background:radial-gradient(circle at 30% 30%,#a5b4fc,#6366f1 45%,#312e81);box-shadow:0 0 140px -10px #6366f1"></div></div>`],
  ...notes.map(([slug, title, stat, accent, icon]) => [
    `notes/${slug}.png`,
    1200,
    630,
    `<div style="position:relative;width:1200px;height:630px;overflow:hidden;background:radial-gradient(640px 420px at 82% 40%,${accent}55 0%,#0a0a0a 72%);padding:72px">
      <div class="grid"></div>
      <div style="position:relative;display:flex;align-items:center;gap:14px;color:#a1a1aa;font:500 22px Geist;letter-spacing:.14em;text-transform:uppercase">${mark(36)}Engineering notes</div>
      <p style="position:relative;margin-top:120px;font:600 60px/1.08 Geist;max-width:700px">${title}</p>
      <p style="position:relative;margin-top:24px;font:500 28px Geist;color:${accent}">${stat}</p>
      <svg style="position:absolute;right:110px;top:150px" width="300" height="300" viewBox="0 0 24 24" fill="none" stroke="${accent}" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"><path d="${icon}"/></svg></div>`,
  ]),
]

const browser = await chromium.launch()
for (const [file, w, h, html] of jobs) {
  const page = await browser.newPage({ viewport: { width: w, height: h } })
  await page.setContent(`${base}${html}`, { waitUntil: "networkidle" })
  await page.evaluate(() => document.fonts.ready)
  await page.screenshot({ path: `${OUT}/${file}`, omitBackground: true })
  await page.close()
  console.log("rendered", file)
}
await browser.close()
