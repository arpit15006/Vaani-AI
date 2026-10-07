import { birthdaysFor, publicBirthday } from "@/lib/server/birthdays"
import { requireCaller } from "@/lib/server/caller"

/** GET /api/birthdays: birthdays in the next week (today first), each with a wish ready to send. */
export async function GET(req: Request) {
  const ctx = await requireCaller(req)
  if (ctx instanceof Response) return ctx
  const birthdays = await birthdaysFor(ctx.db, ctx.session, 7).catch(() => [])
  return Response.json({ birthdays: birthdays.map(publicBirthday) }, { headers: { "Cache-Control": "no-store" } })
}
