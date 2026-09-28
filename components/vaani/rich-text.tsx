import { Fragment, type ReactNode } from "react"

// Vaani's replies are mostly a sentence or two, but drafts and summaries come
// with **bold**, bullet lists and links. This renders that little bit of
// formatting without a Markdown library (no HTML is ever injected).

const BULLET = /^\s*[-*•]\s+/
const NUMBERED = /^\s*\d{1,2}[.)]\s+/
const INLINE = /(\*\*[^*\n]+\*\*|https?:\/\/[^\s<>"')]+[^\s<>"').,;:!?])/g

function inline(text: string): ReactNode[] {
  return text.split(INLINE).map((piece, i) => {
    if (piece.startsWith("**") && piece.endsWith("**") && piece.length > 4) return <strong key={i} className="font-semibold">{piece.slice(2, -2)}</strong>
    if (/^https?:\/\//.test(piece))
      return (
        <a key={i} href={piece} target="_blank" rel="noopener noreferrer" className="underline decoration-foreground/30 underline-offset-2 transition-colors hover:decoration-foreground">
          {piece}
        </a>
      )
    return <Fragment key={i}>{piece}</Fragment>
  })
}

/** Paragraphs, bullet and numbered lists, bold and links; `caret` shows a typing caret at the end. */
export function RichText({ text, caret = false }: { text: string; caret?: boolean }) {
  const blocks = text.replace(/\r\n?/g, "\n").trim().split(/\n{2,}/)
  const end = caret ? <span aria-hidden className="ml-0.5 inline-block h-[1.1em] w-[2px] translate-y-[3px] animate-pulse rounded-full bg-foreground/70 motion-reduce:animate-none" /> : null
  return (
    <div className="space-y-3 [overflow-wrap:anywhere]">
      {blocks.map((block, b) => {
        const lines = block.split("\n")
        const last = b === blocks.length - 1
        if (lines.length > 0 && lines.every((l) => BULLET.test(l) || NUMBERED.test(l))) {
          const numbered = lines.every((l) => NUMBERED.test(l))
          const List = numbered ? "ol" : "ul"
          return (
            <List key={b} className={numbered ? "list-decimal space-y-1.5 pl-5 marker:text-muted-foreground" : "space-y-1.5"}>
              {lines.map((l, i) => (
                <li key={i} className={numbered ? "pl-1" : "flex gap-2.5"}>
                  {!numbered && <span aria-hidden className="mt-[0.7em] size-1.5 shrink-0 rounded-full bg-foreground/40" />}
                  <span>
                    {inline(l.replace(BULLET, "").replace(NUMBERED, ""))}
                    {last && i === lines.length - 1 && end}
                  </span>
                </li>
              ))}
            </List>
          )
        }
        return (
          <p key={b}>
            {lines.map((l, i) => (
              <Fragment key={i}>
                {i > 0 && <br />}
                {inline(l)}
              </Fragment>
            ))}
            {last && end}
          </p>
        )
      })}
    </div>
  )
}
