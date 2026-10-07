"use client"

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react"
import { ChevronDown, Link2, Loader2, Phone, Plus, Trash2, UserRound } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

type CallStatus = "queued" | "calling" | "done" | "no_answer" | "voicemail" | "failed"
type OutcomeKind = "agreed" | "reschedule" | "declined" | "message_left" | "callback_later" | "no_answer" | "unknown"

interface PublicCall {
  id: string
  status: CallStatus
  contact: { name: string; phone: string; shown: string; email: string | null }
  purpose: "remind" | "message" | "reschedule" | "ask" | "schedule"
  /** Finding a time to meet: the meeting and the days looked in. */
  schedule?: { title: string; durationMinutes: number; from: string; to: string } | null
  message: string
  script: { opening: string; says: string; ifAsked: string }
  meeting: { id: string; title: string; start: string; end: string } | null
  mayReschedule: boolean
  options: { start: string; end: string }[]
  startedAt: string | null
  endedAt: string | null
  durationSecs: number | null
  summary: string | null
  outcome: { kind: OutcomeKind; proposedStart?: string; proposedEnd?: string; free?: boolean; notes?: string } | null
  transcript: { role: "agent" | "user"; text: string; at: number }[]
  followUp: { proposalId?: string; callbackId?: string; status: "none" | "waiting" | "approved" | "rejected" | "told" | "expired" | "failed"; toldBy?: "email" | "call" | "whatsapp" | "invite"; whatsappUrl?: string; note?: string } | null
  /** "link": a WhatsApp link they talk to Vaani through in the browser. */
  via?: "phone" | "link"
  openedAt?: string | null
  channels?: ("email" | "whatsapp")[]
  emailed?: boolean
  /** WhatsApp with the message filled in, for you to send. */
  whatsappUrl?: string | null
  /** Reaching them again later, as you asked. */
  checkBack?: { at: string; ask: string; status: "scheduled" | "sent" | "skipped" | "cancelled" | "failed"; note: string | null; callId: string | null } | null
  /** This conversation checks back on an earlier one. */
  checksBackOn?: string | null
  /** A check-back sent a fresh link before this one was opened. */
  superseded?: boolean
  /** Sent with the same message to several people: reported back together. */
  grouped?: boolean
  /** They wrote back to the link's email instead (or as well). */
  emailReply?: { subject: string; summary: string; receivedAt: string } | null
  confirms: string | null
  error: string | null
  createdAt: string
}

interface PhoneContact {
  id: string
  name: string
  phone: string
  shown: string
  email: string | null
  source: "manual" | "iphone"
}

interface Overview {
  available: boolean
  reason: string | null
  minutesLeft: number
  minutesPerMonth: number
  calls: PublicCall[]
}

const POLL_MS = 3_000
const RUNNING: CallStatus[] = ["queued", "calling"]
const isRunning = (c: PublicCall) => RUNNING.includes(c.status)

const ago = (iso: string) => {
  const mins = Math.round((Date.now() - Date.parse(iso)) / 60_000)
  return mins < 1 ? "just now" : mins < 60 ? `${mins} min ago` : mins < 1440 ? `${Math.round(mins / 60)} h ago` : `${Math.round(mins / 1440)} d ago`
}

/** "Thu 2 Oct, 3:30 PM" from an ISO or "YYYY-MM-DDTHH:mm" time; the raw text if it won't parse. */
function formatTime(value: string) {
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return value
  return d.toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })
}

const STATUS_CHIP: Record<CallStatus, { text: string; tone: string }> = {
  queued: { text: "Calling…", tone: "border-brand/30 bg-brand/10 text-brand" },
  calling: { text: "Calling…", tone: "border-brand/30 bg-brand/10 text-brand" },
  done: { text: "Done", tone: "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400" },
  no_answer: { text: "No answer", tone: "border-border/70 bg-muted/60 text-muted-foreground" },
  voicemail: { text: "Voicemail", tone: "border-border/70 bg-muted/60 text-muted-foreground" },
  failed: { text: "Failed", tone: "border-destructive/30 bg-destructive/5 text-destructive" },
}

const SOURCE_LABEL: Record<PhoneContact["source"], string> = { manual: "added here", iphone: "iPhone" }

/** One line on how the call went, in plain English. */
function outcomeLine(c: PublicCall): string | null {
  const o = c.outcome
  if (!o) return c.status === "no_answer" ? (c.via === "link" ? "They haven't opened the link" : "No answer") : c.status === "voicemail" ? "Left a voicemail" : c.status === "failed" ? (c.error ?? "It didn't go through.") : c.summary
  switch (o.kind) {
    case "agreed":
      return "They're fine with it"
    case "reschedule":
      return o.proposedStart ? `${c.schedule ? "Picked" : "Asked for"} ${formatTime(o.proposedStart)}` : c.schedule ? "Wants to meet; no time yet" : "Asked for another time"
    case "declined":
      return "Can't make it"
    case "message_left":
      return "Left a voicemail"
    case "callback_later":
      return "Couldn't talk; try later"
    case "no_answer":
      return "No answer"
    case "unknown":
      return c.summary
  }
}

function Transcript({ turns, name }: { turns: PublicCall["transcript"]; name: string }) {
  const [open, setOpen] = useState(false)
  if (!turns.length) return null
  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="inline-flex min-h-11 items-center gap-1 rounded-full text-xs font-medium text-brand hover:underline focus-visible:ring-2 focus-visible:ring-brand/40 focus-visible:outline-none"
      >
        <ChevronDown className={cn("size-3.5 transition-transform", open && "rotate-180")} aria-hidden />
        {open ? "Hide transcript" : `Transcript (${turns.length} turns)`}
      </button>
      {open && (
        <ol className="animate-rise mt-1 space-y-1.5 rounded-xl border border-border/60 bg-muted/30 px-3 py-2 text-xs">
          {turns.map((t, i) => (
            <li key={i} className="grid grid-cols-[3.5rem_1fr] gap-2">
              <span className={cn("truncate font-medium", t.role === "agent" ? "text-brand" : "text-muted-foreground")}>{t.role === "agent" ? "Vaani" : name}</span>
              <span className="whitespace-pre-wrap">{t.text}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}

/** The check-back still to come (with a way to call it off), or what became of it. */
function CheckBackLine({ call, onChange }: { call: PublicCall; onChange: (c: PublicCall) => void }) {
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const cb = call.checkBack
  if (!cb) return null
  if (cb.status === "sent") return <p className="text-xs text-muted-foreground">Checked back {formatTime(cb.at)}.</p>
  if (cb.status !== "scheduled") return cb.note ? <p className="text-xs text-muted-foreground">{cb.note}</p> : null
  async function cancel() {
    setBusy(true)
    setFailed(false)
    const res = await fetch(`/api/voice/calls/${encodeURIComponent(call.id)}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "cancel_check_back" }) }).catch(() => null)
    setBusy(false)
    if (res?.ok) onChange((await res.json()) as PublicCall)
    else setFailed(true)
  }
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border/60 bg-muted/30 px-3 py-1.5 text-xs">
      <span className="min-w-0 flex-1">
        Checks back {formatTime(cb.at)} unless {call.contact.name.split(" ")[0]} gets back first: &ldquo;{cb.ask}&rdquo;
      </span>
      <button
        type="button"
        disabled={busy}
        onClick={() => void cancel()}
        className="inline-flex min-h-9 items-center rounded-full px-3 font-medium text-muted-foreground hover:bg-muted hover:text-destructive focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none disabled:opacity-60"
      >
        {busy ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : "Cancel"}
      </button>
      {failed && <span role="alert" className="w-full text-destructive">Couldn&apos;t cancel it. Try again.</span>}
    </div>
  )
}

function CallRow({ call, onChange }: { call: PublicCall; onChange: (c: PublicCall) => void }) {
  const running = isRunning(call)
  // A link waits to be opened, then they're talking: no "Calling…".
  const linkChip =
    call.via !== "link"
      ? null
      : running
        ? { ...STATUS_CHIP.calling, text: call.openedAt ? "Talking…" : "Link sent" }
        : call.superseded
          ? { ...STATUS_CHIP.no_answer, text: "Sent again" }
          : call.status === "no_answer"
          ? { ...STATUS_CHIP.no_answer, text: "Not opened" }
          : call.status === "done"
            ? { ...STATUS_CHIP.done, text: "Talked" }
            : call.status === "failed"
              ? { ...STATUS_CHIP.failed, text: "Didn't go through" }
              : null
  const chip = linkChip ?? STATUS_CHIP[call.status]
  const line = outcomeLine(call)
  return (
    <li data-call={call.status} className="animate-rise space-y-2 rounded-2xl border border-border/60 bg-background/70 p-4 text-sm">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 font-medium">
            {call.via === "link" ? (
              <Link2 className={cn("size-3.5 shrink-0 text-muted-foreground", running && "animate-pulse text-brand motion-reduce:animate-none")} aria-hidden />
            ) : (
              <Phone className={cn("size-3.5 shrink-0 text-muted-foreground", running && "animate-pulse text-brand motion-reduce:animate-none")} aria-hidden />
            )}
            <span className="truncate">{call.contact.name}</span>
          </p>
          <p className="text-xs text-muted-foreground">
            {call.checksBackOn ? "Checking back · " : ""}
            {call.grouped ? "Group message · " : ""}
            {ago(call.startedAt ?? call.createdAt)}
            {call.durationSecs ? ` · ${Math.max(1, Math.round(call.durationSecs / 60))} min` : ""}
            {call.meeting ? ` · ${call.meeting.title}` : ""}
          </p>
        </div>
        <span className={cn("shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-medium whitespace-nowrap", chip.tone)}>
          {running && <Loader2 className="mr-1 inline size-3 animate-spin" aria-hidden />}
          {chip.text}
        </span>
      </div>
      {running ? (
        <p className="line-clamp-2 text-xs text-muted-foreground">&ldquo;{call.message}&rdquo;</p>
      ) : call.superseded ? (
        <p className="text-xs text-muted-foreground">Not opened, so the check-back sent it again.</p>
      ) : (
        line && <p className={cn("text-xs", call.status === "failed" ? "text-destructive" : "text-foreground")}>{line}</p>
      )}
      {call.outcome?.notes && !running && <p className="text-xs text-muted-foreground">{call.outcome.notes}</p>}
      {call.via === "link" && running && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          {call.emailed && <span>Link emailed.</span>}
          {call.whatsappUrl && !call.openedAt && <WhatsAppButton href={call.whatsappUrl} />}
        </div>
      )}
      {call.followUp?.whatsappUrl && <WhatsAppButton href={call.followUp.whatsappUrl} label="Send the confirmation on WhatsApp" />}
      {call.followUp?.status === "waiting" && (
        <p className="rounded-xl border border-amber-500/30 bg-amber-500/5 px-3 py-1.5 text-xs text-amber-800 dark:text-amber-200">Waiting for your OK (see Requests)</p>
      )}
      {call.followUp?.note && <p className="text-xs text-amber-800 dark:text-amber-200">{call.followUp.note}</p>}
      {call.followUp?.status === "told" && !call.followUp.whatsappUrl && (
        <p className="text-xs text-muted-foreground">{call.contact.name} has been told{call.followUp.toldBy === "call" ? " by phone" : call.followUp.toldBy === "email" ? " by email" : call.followUp.toldBy === "whatsapp" ? " on WhatsApp" : call.followUp.toldBy === "invite" ? " by the Google invitation" : ""}.</p>
      )}
      {call.emailReply && (
        <p className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 px-3 py-1.5 text-xs text-emerald-800 dark:text-emerald-200">
          Wrote back by email, {formatTime(call.emailReply.receivedAt)}: {call.emailReply.summary}
        </p>
      )}
      <CheckBackLine call={call} onChange={onChange} />
      <Transcript turns={call.transcript} name={call.contact.name} />
    </li>
  )
}

/** WhatsApp can't be sent for you: this opens it with the message filled in. */
function WhatsAppButton({ href, label = "Send on WhatsApp" }: { href: string; label?: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex min-h-9 items-center rounded-full bg-[#25d366] px-3.5 text-xs font-semibold text-white hover:brightness-95 focus-visible:ring-2 focus-visible:ring-[#25d366]/50 focus-visible:outline-none"
    >
      {label}
    </a>
  )
}

/**
 * People Vaani talks to on your behalf: who she can reach, the minutes left
 * this month, and how each conversation went. Started from chat ("ask Priya…").
 */
export function CallsPanel({ version = 0 }: { version?: number }) {
  const [overview, setOverview] = useState<Overview | null>(null)
  const [loadError, setLoadError] = useState(false)
  const [contacts, setContacts] = useState<PhoneContact[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  const [adding, setAdding] = useState(false)
  const [form, setForm] = useState({ name: "", phone: "", email: "" })
  const [formError, setFormError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    setLoadError(false)
    const [o, c] = await Promise.all([
      fetch("/api/voice/calls")
        .then((r) => (r.ok ? (r.json() as Promise<Overview>) : null))
        .catch(() => null),
      fetch("/api/voice/contacts")
        .then((r) => (r.ok ? (r.json() as Promise<{ contacts: PhoneContact[] }>) : null))
        .catch(() => null),
    ])
    if (o) setOverview(o)
    else setLoadError(true)
    if (c) setContacts(c.contacts)
  }, [])

  // Again after every chat turn: "reach out to Priya" from the chat shows up here without a reload.
  useEffect(() => {
    void load()
  }, [load, version])

  // While any call is queued or on the line, ask about each one every few seconds;
  // once one finishes, reload everything so the outcome and the minutes left are fresh.
  const runningIds = (overview?.calls ?? []).filter(isRunning).map((c) => c.id)
  const runningKey = runningIds.join(",")
  const reloading = useRef(false)
  useEffect(() => {
    if (!runningKey) return
    const ids = runningKey.split(",")
    // A talk link nobody has opened yet changes slowly: asked about every fifth tick (15 s), not every 3 s.
    const unopened = new Set<string>()
    let ticks = 0
    const tick = async () => {
      if (document.visibilityState !== "visible" || reloading.current) return
      ticks++
      const due = ids.filter((id) => !unopened.has(id) || ticks % 5 === 0)
      if (!due.length) return
      const fresh = await Promise.all(
        due.map((id) =>
          fetch(`/api/voice/calls/${encodeURIComponent(id)}`)
            .then((r) => (r.ok ? (r.json() as Promise<PublicCall>) : null))
            .catch(() => null),
        ),
      )
      const updates = fresh.filter((c): c is PublicCall => c !== null)
      for (const c of updates) {
        if (c.via === "link" && !c.openedAt) unopened.add(c.id)
        else unopened.delete(c.id)
      }
      if (!updates.length) return
      setOverview((prev) => (prev ? { ...prev, calls: prev.calls.map((c) => updates.find((u) => u.id === c.id) ?? c) } : prev))
      if (updates.some((c) => !isRunning(c))) {
        reloading.current = true
        await load().finally(() => {
          reloading.current = false
        })
      }
    }
    const t = setInterval(() => void tick(), POLL_MS)
    return () => clearInterval(t)
  }, [runningKey, load])

  async function add(e: FormEvent) {
    e.preventDefault()
    setFormError(null)
    setError(null)
    setSaving(true)
    try {
      const res = await fetch("/api/voice/contacts", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: form.name, phone: form.phone, ...(form.email.trim() && { email: form.email }) }),
      })
      const data = (await res.json().catch(() => ({}))) as { contacts?: PhoneContact[]; problems?: string[]; error?: string }
      if (!res.ok) {
        setFormError(data.error ?? "Couldn't save that contact.")
        return
      }
      const added = data.contacts ?? []
      // Same number again: the server updates the saved contact rather than adding a second.
      setContacts((prev) => [...added, ...(prev ?? []).filter((c) => !added.some((a) => a.id === c.id))].sort((a, b) => a.name.localeCompare(b.name)))
      if (data.problems?.length) setFormError(data.problems[0])
      else {
        setForm({ name: "", phone: "", email: "" })
        setAdding(false)
      }
    } catch {
      setFormError("Couldn't save. Check your connection.")
    } finally {
      setSaving(false)
    }
  }

  async function remove(c: PhoneContact) {
    setError(null)
    const before = contacts
    setContacts((prev) => prev?.filter((x) => x.id !== c.id) ?? null)
    const res = await fetch(`/api/voice/contacts?id=${encodeURIComponent(c.id)}`, { method: "DELETE" }).catch(() => null)
    if (!res?.ok) {
      setContacts(before)
      setError(`Couldn't remove ${c.name}. Try again.`)
    }
  }

  if (!overview) {
    if (!loadError) return <p className="rounded-2xl border border-dashed border-border/80 px-4 py-4 text-center text-xs leading-relaxed text-muted-foreground">Loading…</p>
    return (
      <div className="flex items-center gap-3 text-sm">
        <p className="text-destructive">Couldn&apos;t load your calls.</p>
        <Button size="sm" variant="outline" className="rounded-full" onClick={() => void load()}>
          Retry
        </Button>
      </div>
    )
  }

  const { available, reason, minutesLeft, minutesPerMonth } = overview
  const calls = [...overview.calls].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
  const inputClass = "h-11 w-full rounded-xl border border-border/70 bg-background px-3 text-base sm:text-sm focus-visible:outline-2 focus-visible:outline-brand"

  return (
    <div className="space-y-4 text-sm">
      <p className={cn("text-xs", available ? "text-muted-foreground" : "rounded-xl border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-amber-800 dark:text-amber-200")}>
        {available ? (
          <>
            <span className="font-medium text-foreground tabular-nums">{minutesLeft}</span> of {minutesPerMonth} minutes left this month
          </>
        ) : (
          (reason ?? "This isn't available right now.")
        )}
      </p>

      {error && <p className="rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-1.5 text-xs text-destructive">{error}</p>}

      <section className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h4 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Contacts she can reach</h4>
          {!adding && (
            <Button size="sm" variant="outline" className="rounded-full" disabled={!available} onClick={() => setAdding(true)}>
              <Plus /> Add
            </Button>
          )}
        </div>

        {contacts === null ? (
          <p className="text-xs text-muted-foreground">Loading…</p>
        ) : contacts.length === 0 && !adding ? (
          <p className="rounded-2xl border border-dashed border-border/80 px-4 py-4 text-center text-xs leading-relaxed text-muted-foreground">
            Add someone, or just ask in chat: Vaani also finds emails and numbers in your Google contacts.
          </p>
        ) : (
          contacts.length > 0 && (
            <ul className="space-y-1.5">
              {contacts.map((c) => (
                <li key={c.id} data-contact={c.id} className="flex items-center gap-2.5 rounded-2xl border border-border/60 bg-background/70 py-1.5 pr-1.5 pl-3.5">
                  <UserRound className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{c.name}</span>
                    <span className="block truncate text-xs text-muted-foreground tabular-nums">
                      {c.shown}
                      {c.email ? ` · ${c.email}` : ""}
                    </span>
                  </span>
                  <span className="shrink-0 rounded-full border border-border/70 bg-muted/60 px-2 py-0.5 text-[10px] font-medium text-muted-foreground">{SOURCE_LABEL[c.source] ?? c.source}</span>
                  <button
                    type="button"
                    aria-label={`Remove ${c.name}`}
                    title="Remove"
                    onClick={() => void remove(c)}
                    className="flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-destructive focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          )
        )}

        {adding && (
          <form onSubmit={(e) => void add(e)} className="animate-rise space-y-2 rounded-2xl border border-border/60 bg-muted/30 p-3">
            <fieldset disabled={!available || saving} className="space-y-2">
              <legend className="sr-only">Add a person Vaani can call</legend>
              <div className="grid gap-2 sm:grid-cols-2">
                <label className="space-y-1">
                  <span className="text-xs text-muted-foreground">Name</span>
                  <input required autoFocus value={form.name} maxLength={80} onChange={(e) => setForm({ ...form, name: e.target.value })} className={inputClass} autoComplete="name" />
                </label>
                <label className="space-y-1">
                  <span className="text-xs text-muted-foreground">Phone</span>
                  <input
                    required
                    type="tel"
                    inputMode="tel"
                    value={form.phone}
                    placeholder="+91 98765 43210"
                    onChange={(e) => setForm({ ...form, phone: e.target.value })}
                    aria-invalid={formError ? true : undefined}
                    aria-describedby={formError ? "add-contact-error" : undefined}
                    className={cn(inputClass, "tabular-nums")}
                    autoComplete="tel"
                  />
                </label>
              </div>
              <label className="block space-y-1">
                <span className="text-xs text-muted-foreground">Email (optional, so she can confirm in writing)</span>
                <input type="email" value={form.email} maxLength={120} onChange={(e) => setForm({ ...form, email: e.target.value })} className={inputClass} autoComplete="email" />
              </label>
              {formError && (
                <p id="add-contact-error" role="alert" className="text-xs text-destructive">
                  {formError}
                </p>
              )}
              <div className="flex gap-2">
                <Button type="submit" size="sm" className="rounded-full px-4">
                  {saving ? <Loader2 className="animate-spin" /> : <Plus />} Save
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="rounded-full"
                  onClick={() => {
                    setAdding(false)
                    setFormError(null)
                  }}
                >
                  Cancel
                </Button>
              </div>
            </fieldset>
          </form>
        )}
      </section>

      <section className="space-y-2">
        <h4 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Conversations</h4>
        {calls.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-border/80 px-4 py-4 text-center text-xs leading-relaxed text-muted-foreground">
            Nothing yet. Try: &ldquo;Tell Rahul I&apos;m running ten minutes late.&rdquo; She asks whether to send the link by email or WhatsApp.
          </p>
        ) : (
          <ul className="space-y-2">
            {calls.map((c) => (
              <CallRow key={c.id} call={c} onChange={(fresh) => setOverview((prev) => (prev ? { ...prev, calls: prev.calls.map((x) => (x.id === fresh.id ? fresh : x)) } : prev))} />
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
