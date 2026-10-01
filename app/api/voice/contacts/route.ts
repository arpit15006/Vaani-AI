import { requireCaller } from "@/lib/server/caller"
import { jsonError } from "@/lib/server/http"
import { addContact, listContacts, OutboundError, publicContact, removeContact } from "@/lib/server/outbound"

/** GET /api/voice/contacts: the people Vaani may phone for this account. */
export async function GET(req: Request) {
  const ctx = await requireCaller(req)
  if (ctx instanceof Response) return ctx
  return Response.json({ contacts: (await listContacts(ctx.db, ctx.session)).map(publicContact) })
}

/** POST /api/voice/contacts {name, phone, email?, source?} or {contacts: [...]} (from the iPhone's picker). */
export async function POST(req: Request) {
  const ctx = await requireCaller(req)
  if (ctx instanceof Response) return ctx
  if (!ctx.session.google) return jsonError(403, "Phone calls are for connected Google accounts.")
  const body = (await req.json().catch(() => null)) as { contacts?: unknown; name?: unknown; phone?: unknown; email?: unknown; source?: unknown } | null
  const items = (Array.isArray(body?.contacts) ? body.contacts : [body]).slice(0, 50) as { name?: unknown; phone?: unknown; email?: unknown; source?: unknown }[]
  const added = []
  const problems: string[] = []
  for (const c of items) {
    if (typeof c?.name !== "string" || typeof c?.phone !== "string") {
      problems.push("A name and a phone number are needed.")
      continue
    }
    try {
      added.push(publicContact(await addContact(ctx.db, ctx.session, { name: c.name, phone: c.phone, email: typeof c.email === "string" ? c.email : undefined, source: c.source === "iphone" ? "iphone" : "manual" })))
    } catch (err) {
      problems.push(err instanceof OutboundError ? `${c.name}: ${err.message}` : `${c.name}: couldn't be saved.`)
    }
  }
  if (!added.length && problems.length) return jsonError(400, problems[0])
  return Response.json({ contacts: added, problems })
}

/** DELETE /api/voice/contacts?id=pc_… */
export async function DELETE(req: Request) {
  const ctx = await requireCaller(req)
  if (ctx instanceof Response) return ctx
  const id = new URL(req.url).searchParams.get("id") ?? ""
  if (!/^pc_[a-f0-9-]{36}$/.test(id)) return jsonError(400, "Which contact?")
  return Response.json({ removed: await removeContact(ctx.db, ctx.session, id) })
}
