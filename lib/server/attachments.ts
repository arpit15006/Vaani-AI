// Reading a file someone sent: "what does the contract Rahul sent say about payment terms?". The PDF's
// text is read by code, and only the parts that match the question (plus its opening) go to the model,
// so a 40-page contract costs about the same as a short email.

import { extractText, getDocumentProxy } from "unpdf"

/** At most this much of a file goes to the model. */
export const EXCERPT_CHARS = 6000
const STOP = new Set(["what", "does", "the", "say", "about", "this", "that", "with", "from", "sent", "file", "pdf", "document", "and", "for", "are", "is", "in", "of", "to", "a", "an", "my", "me", "it", "how", "which", "when", "who", "tell"])

/** A PDF's text, page by page (a scanned one with no text comes back empty). */
export async function pdfText(bytes: Uint8Array): Promise<{ pages: number; text: string }> {
  const pdf = await getDocumentProxy(bytes)
  const { totalPages, text } = await extractText(pdf, { mergePages: true })
  return { pages: totalPages, text: String(text).replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim() }
}

/**
 * The parts of a long text that answer a question: its opening (who and what it is), then the
 * paragraphs sharing the most words with the question, in the order they appear, up to `max`.
 */
export function excerptFor(text: string, question: string, max = EXCERPT_CHARS): string {
  if (text.length <= max) return text
  const words = [...new Set((question.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []).filter((w) => !STOP.has(w)))]
  const paras = text.split(/\n\s*\n|(?<=\.)\s{2,}/).flatMap((p) => (p.length > 1200 ? p.match(/[\s\S]{1,1000}(?:\s|$)/g) ?? [p] : [p])).map((p) => p.trim()).filter(Boolean)
  const scored = paras.map((p, i) => ({ i, p, score: words.reduce((n, w) => n + (p.toLowerCase().includes(w) ? 1 : 0), 0) }))
  const keep = new Set<number>([0])
  let size = paras[0].length
  for (const s of [...scored].sort((a, b) => b.score - a.score || a.i - b.i)) {
    if (s.score === 0 || size + s.p.length > max) continue
    keep.add(s.i)
    size += s.p.length
  }
  return [...keep].sort((a, b) => a - b).map((i, k, all) => (k > 0 && i !== all[k - 1] + 1 ? "[…]\n" : "") + paras[i]).join("\n\n").slice(0, max)
}
