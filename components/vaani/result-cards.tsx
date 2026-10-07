"use client"

import { useState } from "react"
import { Bus, Check, Clapperboard, Copy, Gift, Plane, Ticket, TrainFront } from "lucide-react"
import { cn } from "@/lib/utils"

const card = "w-full max-w-md rounded-2xl border border-border/70 bg-background/70 text-sm shadow-xs backdrop-blur"
const rupees = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`

/** Birthdays coming up, each with its wish ready on WhatsApp when there's a number. */
export function BirthdaysCard({ birthdays }: { birthdays: { name: string; when: string; turns?: number; whatsappUrl?: string }[] }) {
  return (
    <ul className={cn(card, "divide-y divide-border/50")} aria-label="Birthdays">
      {birthdays.map((b) => (
        <li key={`${b.name}-${b.when}`} className="flex items-center gap-3 px-3 py-2.5">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-pink-500/12 text-pink-600 dark:text-pink-300">
            <Gift className="size-4" aria-hidden />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate font-medium">{b.name}</span>
            <span className="block text-xs text-muted-foreground">
              {b.when}
              {b.turns ? ` · turns ${b.turns}` : ""}
            </span>
          </span>
          {b.whatsappUrl?.startsWith("https://wa.me/") && (
            <a
              href={b.whatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`Wish ${b.name} on WhatsApp`}
              className="inline-flex min-h-9 shrink-0 items-center rounded-full bg-[#25d366] px-3 text-xs font-semibold text-[#0b2e17] hover:brightness-95 focus-visible:ring-2 focus-visible:ring-[#25d366]/50 focus-visible:outline-none"
            >
              Wish
            </a>
          )}
        </li>
      ))}
    </ul>
  )
}

const TRIP_ICONS = { train: TrainFront, flight: Plane, bus: Bus, movie: Clapperboard } as Record<string, typeof Ticket>

/** "2026-10-12T06:40" as "Mon 12 Oct, 6:40 AM" (the time as booked, no time zone change). */
export function tripWhen(start: string): string {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(start)) return start
  const d = new Date(`${start.slice(0, 16)}:00Z`)
  if (Number.isNaN(d.getTime())) return start
  return d.toLocaleString("en-IN", { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true, timeZone: "UTC" }).replace(/\b(am|pm)\b/, (m) => m.toUpperCase())
}

/** Bookings as tickets: when, from where, PNR (copyable) and seat. */
export function TripsCard({ trips }: { trips: { kind?: string; title: string; start: string; place: string | null; reference: string | null; seat: string | null }[] }) {
  return (
    <div className="w-full max-w-md space-y-2">
      {trips.map((t) => {
        const Icon = TRIP_ICONS[t.kind ?? ""] ?? Ticket
        return (
          <div key={`${t.title}-${t.start}`} className={cn(card, "overflow-hidden")}>
            <div className="flex items-start gap-3 px-3.5 pt-3 pb-2.5">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-brand/12 text-brand">
                <Icon className="size-4" aria-hidden />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block font-semibold">{t.title}</span>
                <span className="block text-xs text-muted-foreground">
                  {tripWhen(t.start)}
                  {t.place ? ` · ${t.place}` : ""}
                </span>
              </span>
            </div>
            {(t.reference || t.seat) && (
              <div className="flex items-center gap-4 border-t border-dashed border-border/80 px-3.5 py-2 text-xs">
                {t.reference && <Copyable label="PNR" value={t.reference} />}
                {t.seat && (
                  <span>
                    <span className="text-muted-foreground">Seat </span>
                    <span className="font-medium">{t.seat}</span>
                  </span>
                )}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}

function Copyable({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <button
      type="button"
      onClick={() => {
        void navigator.clipboard?.writeText(value).then(() => {
          setCopied(true)
          setTimeout(() => setCopied(false), 1500)
        })
      }}
      aria-label={`${label} ${value}. Copy`}
      className="-mx-1 inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-lg px-1 hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
    >
      <span className="text-muted-foreground">{label}</span>
      <span className="font-mono font-medium tracking-wide">{value}</span>
      {copied ? <Check className="size-3.5 text-emerald-600" aria-hidden /> : <Copy className="size-3.5 text-muted-foreground" aria-hidden />}
      <span className="sr-only" aria-live="polite">{copied ? "Copied" : ""}</span>
    </button>
  )
}

/** Lists with a box to tick each thing off (and back), saved at once. */
export function ListsCard({ lists }: { lists: { list: string; label: string; items: { id: string; text: string; due?: string }[] }[] }) {
  const [done, setDone] = useState<Record<string, boolean>>({})
  const [failed, setFailed] = useState(false)
  const toggle = async (id: string) => {
    const next = !done[id]
    setDone((d) => ({ ...d, [id]: next }))
    setFailed(false)
    const res = await fetch("/api/lists", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id, done: next }) }).catch(() => null)
    if (!res?.ok) {
      setDone((d) => ({ ...d, [id]: !next }))
      setFailed(true)
    }
  }
  const shown = lists.filter((l) => l.items.length)
  if (!shown.length) return null
  return (
    <div className={cn(card, "space-y-3 p-3")}>
      {shown.map((l) => (
        <fieldset key={l.list}>
          <legend className="pb-1 text-xs font-semibold text-muted-foreground">{l.label}</legend>
          <ul>
            {l.items.map((i) => (
              <li key={i.id}>
                <label className="flex min-h-10 cursor-pointer items-center gap-3 rounded-lg px-1 hover:bg-muted/60">
                  <input type="checkbox" checked={Boolean(done[i.id])} onChange={() => void toggle(i.id)} className="size-4.5 cursor-pointer accent-[var(--brand)]" />
                  <span className={cn("flex-1", done[i.id] && "text-muted-foreground line-through")}>{i.text}</span>
                  {i.due && <span className="text-xs text-muted-foreground">{i.due.slice(5).split("-").reverse().join("/")}</span>}
                </label>
              </li>
            ))}
          </ul>
        </fieldset>
      ))}
      {failed && (
        <p role="alert" className="text-xs text-destructive">
          Couldn&apos;t save that. Try again.
        </p>
      )}
    </div>
  )
}

const CATEGORY_NAMES: Record<string, string> = { food: "Food", groceries: "Groceries", shopping: "Shopping", travel: "Travel", bills: "Bills", entertainment: "Entertainment", health: "Health", transfers: "Sent to people", other: "Other" }

/** Spending by category as bars, biggest first, with the amounts written out (the bars only show the shape). */
export function SpendingCard({ total, byCategory, days }: { total: number; byCategory: { category: string; amount: number }[]; days: number }) {
  if (!byCategory.length) return null
  const max = Math.max(...byCategory.map((c) => c.amount))
  return (
    <div className={cn(card, "p-3.5")}>
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-xs text-muted-foreground">{days === 7 ? "This week" : `Last ${days} days`}</span>
        <span className="text-lg font-semibold tabular-nums">{rupees(total)}</span>
      </div>
      <ul className="mt-2.5 space-y-2">
        {byCategory.slice(0, 6).map((c) => (
          <li key={c.category} className="grid grid-cols-[6.5rem_1fr_auto] items-center gap-2 text-xs">
            <span className="truncate text-muted-foreground">{CATEGORY_NAMES[c.category] ?? c.category}</span>
            <span aria-hidden className="h-2 overflow-hidden rounded-full bg-muted">
              <span className="block h-full rounded-full bg-brand" style={{ width: `${Math.max(4, (c.amount / max) * 100)}%` }} />
            </span>
            <span className="font-medium tabular-nums">{rupees(c.amount)}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** Fills the message box (the chat listens), for the user to change or send. */
export const COMPOSE_EVENT = "vaani:compose"

/** Replies to pick from: one goes into the message box as "send this", to change or send (and still approved before it goes). */
export function ReplyOptions({ to, subject, options }: { to: string; subject: string; options: { label: string; body: string }[] }) {
  const who = to.replace(/<[^>]*>/, "").replace(/"/g, "").trim() || to
  return (
    <div className={cn(card, "space-y-2 p-3")}>
      <p className="px-1 text-xs text-muted-foreground">
        Reply to {who} · {subject}
      </p>
      {options.map((o, i) => (
        <button
          key={i}
          type="button"
          onClick={() => window.dispatchEvent(new CustomEvent(COMPOSE_EVENT, { detail: `Send this reply to ${who}: "${o.body}"` }))}
          className="block w-full cursor-pointer rounded-xl border border-border/70 bg-background px-3 py-2.5 text-left transition-colors hover:border-brand/40 hover:bg-brand/5 focus-visible:outline-2 focus-visible:outline-brand"
        >
          <span className="block text-xs font-semibold text-brand">{o.label}</span>
          <span className="line-clamp-3 block whitespace-pre-line">{o.body}</span>
        </button>
      ))}
      <p className="px-1 text-[11px] text-muted-foreground">Pick one to change or send it. Nothing goes until you OK it.</p>
    </div>
  )
}

/** A bill split: each share, and a WhatsApp message for each person (with the user's UPI ID) to tap Send. */
export function SplitCard({ total, what, shares, yours, messages }: { total: number; what: string; shares: { name: string; amount: number }[]; yours: number; messages: { to: string; url?: string; note?: string }[] }) {
  const msgFor = (name: string) => messages.find((m) => m.to === name || m.to.split(" ")[0] === name.split(" ")[0])
  return (
    <div className={cn(card, "p-3.5")}>
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-xs text-muted-foreground capitalize">{what}</span>
        <span className="text-lg font-semibold tabular-nums">{rupees(total)}</span>
      </div>
      <ul className="mt-2 divide-y divide-border/50">
        {shares.map((s) => {
          const m = msgFor(s.name)
          return (
            <li key={s.name} className="flex min-h-11 items-center gap-3 py-1.5">
              <span className="min-w-0 flex-1 truncate">{s.name}</span>
              <span className="font-medium tabular-nums">{rupees(s.amount)}</span>
              {m?.url?.startsWith("https://wa.me/") ? (
                <a href={m.url} target="_blank" rel="noopener noreferrer" aria-label={`Send ${s.name} their share on WhatsApp`} className="inline-flex min-h-9 items-center rounded-full bg-[#25d366] px-3 text-xs font-semibold text-[#0b2e17] hover:brightness-95 focus-visible:ring-2 focus-visible:ring-[#25d366]/50 focus-visible:outline-none">
                  Send
                </a>
              ) : (
                <span className="w-12" />
              )}
            </li>
          )
        })}
        {yours > 0 && (
          <li className="flex min-h-11 items-center gap-3 py-1.5 text-muted-foreground">
            <span className="flex-1">You</span>
            <span className="tabular-nums">{rupees(yours)}</span>
            <span className="w-12" />
          </li>
        )}
      </ul>
    </div>
  )
}
