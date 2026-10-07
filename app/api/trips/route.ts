import { requireCaller } from "@/lib/server/caller"
import { publicTrip, upcomingTrips } from "@/lib/server/trips"

/** GET /api/trips: trains, flights and shows coming up (from email), with when to remind. */
export async function GET(req: Request) {
  const ctx = await requireCaller(req)
  if (ctx instanceof Response) return ctx
  return Response.json({ trips: (await upcomingTrips(ctx.db, ctx.session)).map(publicTrip) }, { headers: { "Cache-Control": "no-store" } })
}
