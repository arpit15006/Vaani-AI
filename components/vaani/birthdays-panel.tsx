"use client"

import { useEffect, useState } from "react"
import { Gift, Mail } from "lucide-react"
import { Skeleton } from "./skeleton"

interface PublicBirthday {
  name: string
  date: string
  when: string
  turns?: number
  email?: string
  message: string
  whatsappUrl?: string
}

/** Birthdays in the next week, from Google Contacts, each with a wish ready: WhatsApp (tap Send) or email. */
export function BirthdaysPanel({ version }: { version: number }) {
  const [list, setList] = useState<PublicBirthday[] | null>(null)
  useEffect(() => {
    void fetch("/api/birthdays")
      .then((r) => (r.ok ? (r.json() as Promise<{ birthdays: PublicBirthday[] }>) : null))
      .catch(() => null)
      .then((d) => setList(d?.birthdays ?? []))
  }, [version])
  if (!list) return <Skeleton rows={2} />
  if (!list.length)
    return (
      <p className="rounded-2xl border border-dashed border-border/80 px-4 py-4 text-center text-xs leading-relaxed text-muted-foreground">
        No birthdays in the next week. They come from the birthdays saved in your Google Contacts.
      </p>
    )
  return (
    <ul className="space-y-1.5 text-sm">
      {list.map((b) => (
        <li key={`${b.name}-${b.date}`} className="flex flex-wrap items-center gap-2 rounded-2xl border border-border/60 bg-background/70 py-2 pr-2 pl-3.5">
          <Gift className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          <span className="min-w-0 flex-1">
            <span className="block font-medium">{b.name}</span>
            <span className="block text-xs text-muted-foreground">
              {b.when === "today" ? "Today" : b.when === "tomorrow" ? "Tomorrow" : b.when}
              {b.turns ? ` · turning ${b.turns}` : ""}
            </span>
          </span>
          {b.whatsappUrl && (
            <a href={b.whatsappUrl} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-9 items-center rounded-full bg-[#25d366] px-3.5 text-xs font-semibold text-[#0b2e17] hover:brightness-95 focus-visible:ring-2 focus-visible:ring-[#25d366]/50 focus-visible:outline-none">
              Wish on WhatsApp
            </a>
          )}
          {b.email && (
            <a
              href={`mailto:${b.email}?subject=${encodeURIComponent("Happy birthday!")}&body=${encodeURIComponent(b.message)}`}
              aria-label={`Email ${b.name} a birthday wish`}
              className="grid size-11 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
            >
              <Mail className="size-4" />
            </a>
          )}
        </li>
      ))}
    </ul>
  )
}
