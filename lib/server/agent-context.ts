import type { Db } from "mongodb"
import { isToolUIPart } from "ai"
import type { ToolDeps } from "@/lib/agent/tools"
import type { VaaniUIMessage } from "@/lib/agent/types"
import { actionOutcomes, recordAction, scheduleEmail, UNCONFIRMED } from "@/lib/db/actions"
import { addMemory, deleteMemory, listMemories, memoryNote, memoryOwner } from "@/lib/db/memories"
import { cachedContacts, listAliases } from "@/lib/db/people"
import { buildDirectory, findPeople, type Person } from "@/lib/people/directory"
import { createRoutine, deleteRoutine, listRoutines } from "@/lib/db/routines"
import type { SessionDoc } from "@/lib/db/schema"
import { saveWorkspace } from "@/lib/db/sessions"
import { cached, cacheKey } from "@/lib/db/tool-cache"
import { computeDayPlan } from "@/lib/agent/day-plan"
import { addMinutes, nowLocal } from "@/lib/time"
import { addPromise, listPromises, promiseLine, setPromise } from "./promises"
import { activePlaceReminders, addPlaceReminder, setPlaceReminder } from "./places"
import { birthdaysFor, whenSaid } from "./birthdays"
import { addItems, checkOff, listMessage, showLists } from "./lists"
import { addFocusRule, describeFocus, listFocusRules, planFocusDay, stopFocusRule } from "./focus"
import { publicTrip, upcomingTrips } from "./trips"
import { addJournal, addNote, readJournal, recall } from "./notes"
import { DRIVE_SCOPE } from "@/lib/google/oauth"
import { spending } from "./money"
import { excerptFor, pdfText } from "./attachments"
import { unsubscribeFrom } from "./unsubscribe"
import { getTopics, setTopics } from "./news"
import { weekFor } from "./week"
import { addTouch, listTouch, stopTouch } from "./touch"
import { addReminder, cancelReminder, describeReminder, listReminders } from "./reminders"
import { collections } from "@/lib/db/mongo"
import { waLink } from "@/lib/voice/whatsapp"
import { isUpiId, shareMessage, splitShares } from "@/lib/split"
import { webSearch } from "@/lib/search"
import { detectLang, LANGS, type LangCode } from "@/lib/voice/languages"
import { isHinglish } from "@/lib/voice/speech"
import { getWeather } from "@/lib/weather"
import { DemoWorkspace } from "@/lib/workspace/demo"
import type { Contact, Workspace } from "@/lib/workspace/types"
import { defaultCountryCode, normalizePhone } from "@/lib/voice/phone"
import { cancelCheckBacks, checkReach, groupReachOuts, listContacts as listPhoneContacts, matchPhones, publicCall, reachOuts, startCall } from "./outbound"
import { sharedQuota } from "./quotas"
import { modeOf } from "./session-payload"
import { buildWorkspace } from "./workspace"

const MINUTE = 60_000

/**
 * Everything the agent's tools need for one session, wherever the agent runs:
 * the chat route, a routine, inbox triage, or an MCP client.
 */
export function agentContext(db: Db, session: SessionDoc, timeZone = session.timeZone) {
  const sessionId = session._id
  const mode = modeOf(session)
  // The Google account changes and proposals are tied to, so a switched account can't act on them.
  const account = session.google?.sub
  const workspace = buildWorkspace(session, timeZone)
  let version = session.workspaceVersion ?? 0

  // Everyone the user can email. Built at most once per request, and only when needed
  // (a find_contact call or a spoken message); Google contacts come from a 6-hour cache.
  let rawContacts: Promise<Contact[]> | null = null
  const contacts = () => (rawContacts ??= session.google ? cachedContacts(db, memoryOwner(session).owner, () => workspace.listContacts()) : workspace.listContacts())
  /** A WhatsApp link to someone by name (or a number they gave), or a note on why not. */
  const whatsappTo = async (to: string, text: string, phone?: string): Promise<{ whatsappUrl?: string; to?: string; note?: string }> => {
    // A number they gave, with the country code added when it's missing ("98123 45678" in India).
    const given = phone ? normalizePhone(phone, defaultCountryCode(timeZone)) : null
    if (given) return { whatsappUrl: waLink(given, text), to }
    if (phone) return { note: `"${phone}" doesn't look like a phone number; ask for it again.` }
    const phones = await matchPhones(to, await listPhoneContacts(db, session), session.google ? await contacts() : [], defaultCountryCode(timeZone))
    const best = phones.filter((m) => m.score >= 0.9)
    if (!best.length) return { note: `No number for ${to}. Ask the user for it (then pass it as phone), or offer email.` }
    if (new Set(best.map((m) => m.phone)).size > 1) return { note: `More than one ${to} has a number (${best.map((m) => m.name).slice(0, 3).join(", ")}); ask which.` }
    return { whatsappUrl: waLink(best[0].phone, text), to: best[0].name }
  }
  let directory: Promise<Person[]> | null = null
  const people = () =>
    (directory ??= (async () => {
      const who = memoryOwner(session)
      const [all, memories, aliases] = await Promise.all([contacts(), listMemories(db, who.owner), listAliases(db, who.owner)])
      return buildDirectory({ contacts: all, memories: memories.map((m) => m.text), aliases, ownerEmail: workspace.owner().email })
    })())

  const deps: ToolDeps = {
    timeZone,
    // Shared caches: the same question from many visitors costs one upstream call per window.
    search: (query, opts) =>
      cached(db, cacheKey("search", { query, ...opts }), 60 * MINUTE, () =>
        webSearch(query, opts, {
          tavilyKey: process.env.TAVILY_API_KEY,
          // Tavily's free plan is 1,000 searches a month; past the day's share, search falls back to Wikipedia.
          allowTavily: async () => (await sharedQuota(db, "tavily", session)).ok,
        }),
      ),
    weather: (city, days) => cached(db, cacheKey("weather", { city, days }), 30 * MINUTE, () => getWeather(city, days)),
    ...(session.google && { trips: async () => (await upcomingTrips(db, session)).map((t) => { const p = publicTrip(t); return { kind: p.kind, title: p.title, start: p.start, place: p.place, reference: p.reference, seat: p.seat, line: p.line } }) }),
    ...(session.google && {
      bulk: {
        senders: async (days: number) => {
          const ws = workspace as Workspace
          if (!ws.listSenders) return []
          return (await ws.listSenders(days, 60)).map((s) => ({ name: s.name, address: s.address, count: s.count, unread: s.unread, lastSubject: s.lastSubject, canUnsubscribe: Boolean(s.unsubscribe.mailto || s.unsubscribe.url) }))
        },
        unsubscribe: async (addresses: string[]) => {
          const ws = workspace as Workspace
          const all = ws.listSenders ? await ws.listSenders(60, 100) : []
          const out = []
          for (const a of addresses) {
            const s = all.find((x) => x.address === a.toLowerCase())
            out.push(s ? await unsubscribeFrom(ws, s).catch(() => ({ sender: s.name, how: "none", ok: false })) : { sender: a, how: "none", ok: false })
          }
          return out
        },
      },
    }),
    ...(session.google && {
      attachment: async (emailId: string, question: string, filename?: string) => {
        const ws = workspace as Workspace
        if (!ws.readAttachment) throw new Error("Reading files isn't available here")
        const f = await ws.readAttachment(emailId, filename)
        if (!/pdf/i.test(f.type) && !/\.pdf$/i.test(f.filename)) {
          if (/^text\//.test(f.type)) return { file: f.filename, excerpt: excerptFor(new TextDecoder().decode(f.bytes), question) }
          return { file: f.filename, excerpt: "", note: "Only PDFs and text files can be read here; offer to open it." }
        }
        const { pages, text } = await pdfText(f.bytes)
        if (!text) return { file: f.filename, pages, excerpt: "", note: "It's a scanned PDF with no text to read; offer to open it." }
        return { file: f.filename, pages, excerpt: excerptFor(text, question) }
      },
    }),
    ...(session.google && { spending: async (days: number) => { const s = await spending(workspace, days); return { text: s.text, total: s.total, byCategory: s.byCategory } } }),
    ...(session.google && {
      files: async (query: string, from?: string) => {
        const drive = session.google!.scopes.includes(DRIVE_SCOPE)
        const q = `${query}${from && /^[^\s@]+@[^\s@]+$/.test(from) ? ` from:${from}` : ""}`
        const [mail, files] = await Promise.all([(workspace as Workspace).findAttachments?.(q, 6).catch(() => []) ?? [], drive ? ((workspace as Workspace).searchDrive?.(query, 6).catch(() => []) ?? []) : []])
        return { files: [...mail, ...files].slice(0, 10), drive }
      },
    }),
    week: () => weekFor(db, session),
    touch: {
      add: async (name, everyDays) => {
        const match = findPeople(await people(), name).filter((m) => m.score >= 0.9)
        const email = match.length && new Set(match.map((m) => m.email)).size === 1 ? match[0].email : undefined
        const phones = matchPhones(name, await listPhoneContacts(db, session), session.google ? await contacts() : [], defaultCountryCode(timeZone)).filter((m) => m.score >= 0.9)
        const phone = phones.length && new Set(phones.map((p) => p.phone)).size === 1 ? phones[0].phone : undefined
        const doc = await addTouch(db, session, { name: match[0]?.name ?? phones[0]?.name ?? name, everyDays, email, phone })
        return { id: doc._id, name: doc.name, everyDays: doc.everyDays, reach: [doc.phone && "WhatsApp", doc.email && "email"].filter(Boolean).join(" and ") || "no number or email known: the nudge has no hello ready" }
      },
      list: async () => (await listTouch(db, sessionId)).map((t) => ({ id: t._id, name: t.name, everyDays: t.everyDays })),
      stop: (id) => stopTouch(db, sessionId, id),
    },
    newsTopics: { get: () => getTopics(db, sessionId), set: (topics) => setTopics(db, sessionId, topics, timeZone) },
    reminders: {
      add: async (r) => {
        const doc = await addReminder(db, sessionId, r)
        return { id: doc._id, when: describeReminder(doc) }
      },
      list: async () => (await listReminders(db, sessionId)).map((r) => ({ id: r._id, text: r.text, when: describeReminder(r) })),
      cancel: (id) => cancelReminder(db, sessionId, id),
    },
    notes: {
      add: async (n) => ({ id: (await addNote(db, session, { ...n, source: "chat" }))._id }),
      recall: (query) => recall(db, sessionId, query),
      journal: async (text) => {
        const n = await addJournal(db, session, text)
        return { id: n._id, day: n.day }
      },
      readJournal: (query, days) => readJournal(db, sessionId, { query, days }),
    },
    focus: {
      add: async (input) => {
        const rule = await addFocusRule(db, session, input)
        const today = nowLocal(timeZone).slice(0, 10)
        const placed = []
        // Today and tomorrow right away (each block logged, so it can be undone); the scheduler keeps it up after.
        for (const date of [today, addMinutes(`${today}T00:00`, 24 * 60).slice(0, 10)]) {
          const result = await planFocusDay(db, session, rule, date, workspace, { onCreate: (e) => deps.recordAction!({ tool: "create_event", after: e }) }).catch(() => "no-room" as const)
          const block = await collections(db).focusBlocks.findOne({ _id: `${rule._id}:${date}` })
          placed.push({ date, ...(block?.start && { start: block.start }), result })
        }
        return { id: rule._id, rule: describeFocus(rule), placed }
      },
      list: async () => (await listFocusRules(db, sessionId)).map((r) => ({ id: r._id, rule: describeFocus(r) })),
      stop: (id) => stopFocusRule(db, session, id, workspace),
    },
    split: async ({ total, people, includeMe, what, upiId }) => {
      const { shares, yours } = splitShares(total, people, includeMe)
      let vpa = session.upiId
      if (upiId) {
        if (!isUpiId(upiId)) return { shares, yours, messages: [], note: `"${upiId}" doesn't look like a UPI ID (like name@okhdfc). Ask again.` }
        vpa = upiId.trim()
        await collections(db).sessions.updateOne({ _id: session._id }, { $set: { upiId: vpa } })
        session.upiId = vpa
      }
      if (!vpa) return { shares, yours, messages: [], note: "Ask the user for their UPI ID (like name@okhdfc) to put in the messages; it's kept for next time. Tell them the shares meanwhile." }
      const payee = session.google?.name || session.workspace.owner.name || "me"
      const messages = []
      for (const s of shares) {
        const r = await whatsappTo(s.name, shareMessage({ to: s.name, amount: s.amount, what, upiId: vpa, payee }))
        messages.push({ to: r.to ?? s.name, ...(r.whatsappUrl ? { url: r.whatsappUrl } : { note: r.note }) })
      }
      return { shares, yours, messages }
    },
    whatsapp: (to, text, phone) => whatsappTo(to, text, phone),
    lists: {
      add: (list, items, due) => addItems(db, sessionId, list, items, { due }),
      show: (list) => showLists(db, sessionId, list),
      check: (list, items) => checkOff(db, sessionId, list, items),
      share: async (list, to) => {
        const [shown] = await showLists(db, sessionId, list)
        const text = listMessage(shown.list, shown.items.map((i) => i.text))
        if (!shown.items.length) return { text, note: "That list is empty." }
        if (!to) return { text, note: "Who should get it? Ask, or offer email." }
        const phones = await matchPhones(to, await listPhoneContacts(db, session), session.google ? await contacts() : [], defaultCountryCode(timeZone))
        const best = phones.filter((m) => m.score >= 0.9)
        if (!best.length || new Set(best.map((m) => m.phone)).size > 1) return { text, note: best.length ? `More than one ${to} has a number; ask which.` : `No number for ${to}: offer to email it (find_contact, then send_email).` }
        return { text, whatsappUrl: waLink(best[0].phone, text), to: best[0].name }
      },
    },
    birthdays: async (days) => (await birthdaysFor(db, session, days)).map((b) => ({ name: b.name, when: whenSaid(b), date: b.date, ...(b.turns && { turns: b.turns }), ...(b.whatsappUrl && { whatsappUrl: b.whatsappUrl }), ...(b.email && { email: b.email }) })),
    places: {
      add: async (p) => {
        const r = await addPlaceReminder(db, session, p)
        return { id: r.reminder._id, phone: r.phone, known: r.known, places: r.places }
      },
      list: async () => (await activePlaceReminders(db, sessionId)).map((r) => ({ id: r._id, place: r.place, text: r.text, on: r.on, armed: r.status === "armed" })),
      cancel: async (id) => Boolean(await setPlaceReminder(db, sessionId, id, "cancelled")),
    },
    promises: {
      add: async (p) => {
        // Their address from the people the user knows, when one person clearly fits: a nudge can reach them later.
        const match = p.person ? findPeople(await people(), p.person).filter((m) => m.score >= 0.9) : []
        const email = match.length && new Set(match.map((m) => m.email)).size === 1 ? match[0].email : undefined
        const doc = await addPromise(db, session, { who: p.who, what: p.what, due: p.due, ...(p.person && { person: { name: match[0]?.name ?? p.person, ...(email && { email }) } }), source: "chat" })
        return { id: doc._id, what: doc.what, ...(doc.due && { due: doc.due }) }
      },
      list: async (who) => {
        const today = nowLocal(timeZone).slice(0, 10)
        return (await listPromises(db, sessionId, { who })).map((p) => ({ id: p._id, who: p.who, line: promiseLine(p, today) }))
      },
      set: async (id, status) => Boolean(await setPromise(db, sessionId, id, status)),
    },
    // Worked out once and kept for the approval: the plan on the card is the plan that runs.
    dayPlan: (input) => cached(db, cacheKey("day-plan", { sessionId, ...input }), 30 * MINUTE, () => computeDayPlan(workspace, input, timeZone, deps.now?.())),
    // Every change is logged so it can be undone; emails wait out a short undo window.
    recordAction: async (a) => {
      // Persist the sandbox the moment it changes, so Undo works even while Vaani is still talking.
      if (workspace instanceof DemoWorkspace) {
        const v = await saveWorkspace(db, sessionId, workspace.snapshot(), new Date(), version)
        if (v === null) console.warn("[vaani] sandbox changed mid-turn (undo?); not overwriting")
        else version = v
      }
      return recordAction(db, { sessionId, mode, ...(account && { account }), ...a })
    },
    scheduleEmail: (email) => scheduleEmail(db, { sessionId, mode, ...(account && { account }), email }),
    people: {
      find: async (name) => findPeople(await people(), name),
      // Numbers come from the contacts saved for calls and from Google contacts; the demo has none.
      phones: async (name) => matchPhones(name, await listPhoneContacts(db, session), session.google ? await contacts() : [], defaultCountryCode(timeZone)),
    },
    // Only a connected account can have calls made for it; the tool explains otherwise.
    ...(session.google && {
      outbound: {
        start: async (input) => {
          const call = publicCall(await startCall(db, session, input, { workspace, timeZone }))
          return { id: call.id, status: call.status, via: call.via as "phone" | "link", emailed: call.emailed, whatsappUrl: call.whatsappUrl, note: call.note, script: call.script }
        },
        check: (input) => checkReach(db, session, input, { workspace, timeZone }),
        list: (name) => reachOuts(db, session, name),
        group: (ids) => groupReachOuts(db, session, ids),
        cancelCheckBack: (name) => cancelCheckBacks(db, session, { name }),
      },
    }),
    memory: {
      add: async (text) => {
        const m = await addMemory(db, memoryOwner(session), text)
        return { id: m._id, text: m.text }
      },
      remove: (id) => deleteMemory(db, memoryOwner(session).owner, id),
    },
    routines: {
      create: async (r) => {
        const doc = await createRoutine(db, { sessionId, timeZone, expiresAt: session.expiresAt, ...r })
        return { id: doc._id, nextRunAt: doc.nextRunAt }
      },
      list: async () => (await listRoutines(db, sessionId)).map((r) => ({ id: r._id, title: r.title, instruction: r.instruction, schedule: r.schedule, enabled: r.enabled })),
      remove: (id) => deleteRoutine(db, sessionId, id),
    },
  }

  return {
    sessionId,
    mode,
    account,
    workspace,
    deps,
    /** The user's people directory (contacts, people emailed, memories, learned spellings). */
    people,
    /** The sandbox version this context last saw or wrote (for optimistic saves). */
    version: () => version,
  }
}

export type AgentContext = ReturnType<typeof agentContext>

/** Per-request facts for the model: memories and the language to reply in. */
export async function contextNotes(db: Db, session: SessionDoc, language?: LangCode, lastUserText?: string): Promise<string[]> {
  const memories = await listMemories(db, memoryOwner(session).owner)
  const lang = language && language !== "auto" ? LANGS[language] : null
  return [
    memoryNote(memories),
    lang
      ? `Preferred language: ${lang.label}. Reply in ${lang.label}${lang.code === "hi" ? " (Roman-script Hinglish if they write in Roman script)" : lang.code === "en" ? "" : ` using its own script`} unless the user writes in another language.`
      : lastUserText
        ? autoLanguageNote(lastUserText)
        : "",
  ].filter(Boolean)
}

/**
 * With the language on "auto", the reply follows the latest message, said explicitly every turn:
 * left to itself a model drifts into the language of a tool result or an Indian locale (Hindi
 * answers to English questions).
 */
export function autoLanguageNote(text: string): string {
  const script = detectLang(text, "auto")
  if (script !== "en") return `The user wrote in ${LANGS[script].label}: reply in ${LANGS[script].label}, in its own script.`
  if (isHinglish(text)) return "The user wrote in Roman-script Hinglish: reply in Roman-script Hinglish (never Devanagari)."
  return "The user wrote in English: reply in English only, whatever language the tool results are in."
}

type Outcome = { actionId?: string; scheduled?: { actionId: string }; userReversed?: string; deliveryFailed?: string }

/**
 * Makes the history tell the truth about what happened after a tool ran: a
 * change the user later reversed gets a `userReversed` note, and an email that
 * failed to send (sending happens after the turn) gets `deliveryFailed`. The
 * model reads it where it belongs, in the history, instead of as an extra
 * instruction next to the new message (which made it answer the old
 * cancellation instead of the new request).
 */
export async function annotateReversals(db: Db, sessionId: string, messages: VaaniUIMessage[]): Promise<VaaniUIMessage[]> {
  const ids = new Set<string>()
  for (const m of messages)
    for (const p of m.parts) {
      if (!isToolUIPart(p) || p.state !== "output-available") continue
      const o = p.output as Outcome
      const id = o?.actionId ?? o?.scheduled?.actionId
      if (id && !o.userReversed && !o.deliveryFailed) ids.add(id)
    }
  if (ids.size === 0) return messages
  const outcomes = await actionOutcomes(db, sessionId, [...ids])
  const notes = new Map<string, Partial<Outcome>>()
  for (const [id, { status, error }] of Object.entries(outcomes)) {
    if (status === "cancelled") notes.set(id, { userReversed: "The user cancelled this email before it was sent." })
    else if (status === "undone") notes.set(id, { userReversed: "The user undid this change; it is reversed." })
    // Sending happens after the turn, so without this the model believes a failed email went out.
    else if (status === "failed") notes.set(id, { deliveryFailed: error === UNCONFIRMED ? `This email may not have been sent: ${error}.` : `This email was NOT sent: ${error ?? "sending failed"}.` })
  }
  if (notes.size === 0) return messages
  return messages.map((m) => ({
    ...m,
    parts: m.parts.map((p) => {
      if (!isToolUIPart(p) || p.state !== "output-available") return p
      const o = p.output as Outcome
      const id = o?.actionId ?? o?.scheduled?.actionId
      return id && notes.has(id) ? ({ ...p, output: { ...(p.output as object), ...notes.get(id) } } as typeof p) : p
    }),
  }))
}
