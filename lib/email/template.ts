/**
 * The look of every email Vaani sends: the model writes plain text, and this
 * turns it into a designed HTML email (dark header with Vaani's logo, "on
 * behalf of" the user, styled paragraphs, headings and lists, a signature and
 * an honest footer) plus a plain-text part for clients that don't show HTML.
 *
 * Email HTML is its own dialect: tables for layout, inline styles, no SVG or
 * web fonts in Gmail. No dependencies, so the approval card can show a live
 * preview with the same code the server sends.
 */

export interface EmailSender {
  name: string
  email: string
}

export interface RenderedEmail {
  html: string
  text: string
}

const INK = "#0a0a0a"
const BODY = "#303030"
const MUTED = "#8a8a8a"
/** Monochrome, like the landing page. */
const ACCENT = "#0a0a0a"
const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,'Noto Sans','Noto Sans Devanagari',sans-serif"

const BULLET = /^\s*[-*•–]\s+/
const NUMBERED = /^\s*\d{1,2}[.)]\s+/
const RULE = /^\s*([-*_=])\1{2,}\s*$/

export function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;")
}

/** Escapes, then adds the little formatting models use: **bold**, links and email addresses. */
function inline(s: string): string {
  return escapeHtml(s)
    .replace(/\*\*(.+?)\*\*/g, `<strong style="color:${INK};font-weight:600">$1</strong>`)
    .replace(/\bhttps?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)]/g, (url) => `<a href="${url}" style="color:${ACCENT};text-decoration:none;border-bottom:1px solid #cfcfcf">${url}</a>`)
    .replace(
      /(^|[\s(])([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/g,
      (_, pre: string, addr: string) => `${pre}<a href="mailto:${addr}" style="color:${ACCENT};text-decoration:none">${addr}</a>`,
    )
}

/** A list item; a leading "Label:" (e.g. "Morning: Grand Palace") is set in bold. */
function listItem(line: string, marker: string): string {
  const text = line.replace(BULLET, "").replace(NUMBERED, "")
  const label = /^([^:]{1,28}):\s+(.+)$/.exec(text)
  const content = label ? `<strong style="color:${INK};font-weight:600">${escapeHtml(label[1])}:</strong> ${inline(label[2])}` : inline(text)
  return `<tr><td valign="top" width="22" style="padding:0 0 8px 2px;font:600 13px/25px ${FONT};color:${ACCENT}">${marker}</td><td style="padding:0 0 8px;font:15px/25px ${FONT};color:${BODY}">${content}</td></tr>`
}

function list(lines: string[]): string {
  const numbered = lines.every((l) => NUMBERED.test(l))
  const dot = `<span style="display:inline-block;width:6px;height:6px;border-radius:3px;background:${ACCENT};vertical-align:middle;margin-bottom:2px"></span>`
  const rows = lines.map((l, i) => listItem(l, numbered ? `${i + 1}.` : dot)).join("")
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:0 0 18px">${rows}</table>`
}

const paragraph = (lines: string[]) => `<p style="margin:0 0 16px;font:15px/1.7 ${FONT};color:${BODY}">${lines.map(inline).join("<br>")}</p>`
const heading = (text: string) => `<p style="margin:26px 0 10px;font:600 16px/1.4 ${FONT};color:${INK};letter-spacing:-0.01em">${inline(text.replace(/:\s*$/, ""))}</p>`
const eyebrow = (text: string) =>
  `<p style="margin:30px 0 4px;font:700 11px/1.4 ${FONT};color:#737373;letter-spacing:0.16em;text-transform:uppercase">${escapeHtml(text.replace(/:\s*$/, ""))}</p>`
const divider = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td style="padding:8px 0 6px"><div style="height:1px;background:#ededed;line-height:1px;font-size:0">&nbsp;</div></td></tr></table>`
/** A paragraph that is only "[Label](https://…)": a pill button, like the app's primary buttons. */
const BUTTON = /^\[([^\]]{1,40})\]\((https:\/\/[^\s)]+)\)$/
const button = (label: string, url: string) =>
  `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 24px"><tr><td style="border-radius:999px;background:${INK}"><a href="${escapeHtml(url)}" style="display:inline-block;padding:14px 28px;font:600 15px/1 ${FONT};color:#ffffff;text-decoration:none;border-radius:999px">${escapeHtml(label)}</a></td></tr></table>`
/** In the plain-text part, a button reads as "Label: https://…". */
const plainButtons = (body: string) => body.replace(/^\[([^\]]{1,40})\]\((https:\/\/[^\s)]+)\)$/gm, "$1: $2")

/** Plain text (as the model wrote it) to email HTML: paragraphs, headings, lists and dividers. */
export function bodyToHtml(body: string): string {
  const blocks = body
    .replace(/\r\n?/g, "\n")
    .trim()
    .split(/\n\s*\n/)
    .map((b) => b.split("\n").map((l) => l.trimEnd()).filter((l) => l.trim()))
    .filter((b) => b.length)

  return blocks
    .map((lines, i) => {
      const [first] = lines
      if (lines.length === 1 && RULE.test(first)) return divider
      const cta = lines.length === 1 ? BUTTON.exec(first.trim()) : null
      if (cta) return button(cta[1], cta[2])
      if (lines.length === 1 && /^#{1,4}\s+/.test(first)) return eyebrow(first.replace(/^#+\s+/, ""))
      // A short title line on its own ("Day-by-Day Plan"), but not a greeting or a sign-off near the end.
      const words = first.trim().split(/\s+/).length
      if (lines.length === 1 && first.length <= 48 && words >= 2 && !/[.!?,;:]$/.test(first) && /^[A-Z0-9]/.test(first) && i > 0 && i < blocks.length - 2) {
        return eyebrow(first)
      }
      return blockToHtml(lines)
    })
    .join("\n")
}

const isItem = (l: string) => BULLET.test(l) || NUMBERED.test(l)
const indent = (l: string) => /^\s*/.exec(l)![0].length

/**
 * One block of lines: a title followed by its items becomes a heading and a
 * list ("Day 1 – Arrival" then "- Check in", or "• Day 1:" then indented
 * "– Check in"), items become lists, a wrapped item's next line joins it, and
 * anything else is a paragraph.
 */
function blockToHtml(lines: string[]): string {
  const out: string[] = []
  let para: string[] = []
  let items: string[] = []
  const flush = () => {
    if (para.length) out.push(paragraph(para))
    if (items.length) out.push(list(items))
    para = []
    items = []
  }
  lines.forEach((line, k) => {
    const next = lines[k + 1]
    const text = line.replace(BULLET, "").replace(NUMBERED, "").replace(/^#+\s+/, "").trim()
    const introducesItems = next !== undefined && isItem(next) && (isItem(line) ? indent(next) > indent(line) && /:$/.test(text) : true)
    // A long lead-in sentence ("Please find the details below:") stays a sentence.
    const isTitle = introducesItems && text.length <= 70 && !/[.!?]$/.test(text) && text.split(/\s+/).length <= 10
    if (isTitle) {
      flush()
      out.push(heading(text))
    } else if (isItem(line)) {
      if (para.length) flush()
      items.push(line)
    } else if (items.length) {
      items[items.length - 1] += ` ${line.trim()}`
    } else {
      para.push(line)
    }
  })
  flush()
  return out.join("")
}

function initials(name: string): string {
  return (
    name
      .split(/[\s._@-]+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]!.toUpperCase())
      .join("") || "?"
  )
}

/** Hidden text some inboxes show next to the subject; without it they'd show the logo's alt text. */
function preheader(body: string): string {
  const text = body.replace(/\s+/g, " ").replace(/[*#]/g, "").trim().slice(0, 110)
  return `<div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all">${escapeHtml(text)}${"&#8199;&#847; ".repeat(20)}</div>`
}

export function renderEmail(opts: {
  subject: string
  body: string
  sender: EmailSender
  /** "cid:…" in a sent email, a normal URL in the in-app preview. */
  logoSrc: string
  logoSize?: { width: number; height: number }
  appUrl?: string
}): RenderedEmail {
  const name = opts.sender.name.trim() || opts.sender.email
  const firstName = name.split(/\s+/)[0]
  const { width = 136, height = 120 } = opts.logoSize ?? {}
  const site = opts.appUrl?.replace(/\/$/, "")
  const vaani = site ? `<a href="${escapeHtml(site)}" style="color:${MUTED};text-decoration:none;font-weight:600">Vaani</a>` : "Vaani"

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${escapeHtml(opts.subject)}</title>
<style>
  @media (max-width:620px){
    .v-pad{padding-left:24px!important;padding-right:24px!important}
    .v-card{border-radius:18px!important}
    .v-outer{padding:12px 8px 28px!important}
    .v-sig{width:100%!important}
  }
</style>
</head>
<body style="margin:0;padding:0;background:#f5f5f5;-webkit-text-size-adjust:100%">
${preheader(plainButtons(opts.body))}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f5f5f5">
<tr><td align="center" class="v-outer" style="padding:32px 16px 40px">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="v-card" style="max-width:600px;background:#ffffff;border:1px solid #e5e5e5;border-radius:24px;overflow:hidden;border-collapse:separate">
    <tr><td align="center" style="background-color:${INK};background-image:radial-gradient(ellipse 70% 90% at 50% 0%,rgba(255,255,255,0.16),rgba(10,10,10,0) 70%);padding:36px 24px 30px">
      <img src="${escapeHtml(opts.logoSrc)}" width="${width}" height="${height}" alt="Vaani" style="display:block;border:0;outline:none;width:${width}px;height:${height}px;color:#ffffff;font:800 22px ${FONT};letter-spacing:0.2em">
      <p style="margin:20px 0 0;font:600 10px/1.4 ${FONT};color:#a3a3a3;letter-spacing:0.24em;text-transform:uppercase">On behalf of</p>
      <p style="margin:4px 0 0;font:500 16px/1.4 ${FONT};color:#ffffff;letter-spacing:0.01em">${escapeHtml(name)}</p>
    </td></tr>
    <tr><td style="height:3px;line-height:3px;font-size:0;background-color:${ACCENT};background-image:linear-gradient(90deg,#171717,#737373 30%,#f5f5f5 50%,#737373 70%,#171717)">&nbsp;</td></tr>
    <tr><td class="v-pad" style="padding:40px 48px 12px;overflow-wrap:anywhere;word-break:break-word">
      <h1 style="margin:0 0 24px;font:600 22px/1.35 ${FONT};color:${INK};letter-spacing:-0.015em">${escapeHtml(opts.subject)}</h1>
      ${bodyToHtml(opts.body)}
    </td></tr>
    <tr><td class="v-pad" style="padding:8px 48px 40px">
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" class="v-sig" style="width:100%;max-width:100%;table-layout:fixed;background:#fafafa;border:1px solid #ededed;border-radius:16px">
        <tr>
          <td width="60" style="width:60px;padding:16px 0 16px 16px">
            <div style="width:44px;height:44px;border-radius:22px;background-color:#262626;color:#ffffff;font:600 15px/44px ${FONT};text-align:center;letter-spacing:0.02em">${escapeHtml(initials(name))}</div>
          </td>
          <td style="padding:16px 16px 16px 14px;overflow-wrap:anywhere;word-break:break-word">
            <p style="margin:0;font:600 15px/1.35 ${FONT};color:${INK};overflow-wrap:anywhere;word-break:break-word">${escapeHtml(name)}</p>
            <p style="margin:2px 0 0;font:13px/1.4 ${FONT};color:${MUTED};overflow-wrap:anywhere;word-break:break-all"><a href="mailto:${escapeHtml(opts.sender.email)}" style="color:${MUTED};text-decoration:none">${escapeHtml(opts.sender.email)}</a></p>
          </td>
        </tr>
      </table>
    </td></tr>
  </table>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px">
    <tr><td align="center" style="padding:22px 24px 0;font:12px/1.7 ${FONT};color:${MUTED}">
      <span style="display:inline-block;width:8px;height:8px;border-radius:4px;background-color:${ACCENT};background-image:radial-gradient(circle at 30% 30%,#fafafa,#a3a3a3 42%,#262626 78%,#0a0a0a);vertical-align:middle;margin:0 6px 2px 0"></span>Written by ${vaani}, ${escapeHtml(firstName)}&#8217;s AI assistant, and sent with ${escapeHtml(firstName)}&#8217;s approval.<br>
      Just hit reply to reach ${escapeHtml(firstName)} directly.
    </td></tr>
  </table>
</td></tr>
</table>
</body>
</html>`

  const text = `${plainButtons(opts.body).trim()}\n\n--\n${name}\n${opts.sender.email}\n\nWritten by Vaani, ${firstName}'s AI assistant, and sent with ${firstName}'s approval.\n`
  return { html, text }
}
