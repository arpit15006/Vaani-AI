import type { Db } from "mongodb"
import { buildBriefing, type Briefing } from "@/lib/briefing"
import type { SessionDoc } from "@/lib/db/schema"
import { cached, cacheKey } from "@/lib/db/tool-cache"
import { collections } from "@/lib/db/mongo"
import { nowLocal } from "@/lib/time"
import { getWeather, summarizeWeather } from "@/lib/weather"
import { buildWorkspace } from "./workspace"

const DEMO_CITY = "Bengaluru"
const UNREAD_SHOWN = 5

/**
 * Today's briefing for a session: calendar, weather and inbox, read in
 * parallel. Any part that fails is simply left out. Zero LLM tokens.
 */
export async function briefingFor(db: Db, session: SessionDoc, opts: { timeZone: string; lang: "en" | "hi"; city?: string | null; now?: Date }): Promise<Briefing> {
  const ws = buildWorkspace(session, opts.timeZone)
  const now = nowLocal(opts.timeZone, opts.now)
  const day = now.slice(0, 10)
  const city = session.google ? opts.city : DEMO_CITY

  const [events, unread, weather, waiting] = await Promise.allSettled([
    ws.listEvents({ from: `${day}T00:00`, to: `${day}T23:59` }),
    // One more than is shown, to know whether the count is exact.
    ws.listEmails({ unreadOnly: true, primaryOnly: true, limit: UNREAD_SHOWN + 1 }),
    city ? cached(db, cacheKey("weather", { city, days: 1 }), 30 * 60_000, () => getWeather(city, 1)) : Promise.reject(new Error("no city")),
    collections(db).proposals.countDocuments({ sessionId: session._id, status: "pending" }),
  ])

  return buildBriefing({
    name: ws.owner().name,
    now,
    events: events.status === "fulfilled" ? events.value : [],
    unread: unread.status === "fulfilled" ? unread.value.slice(0, UNREAD_SHOWN) : [],
    moreUnread: unread.status === "fulfilled" && unread.value.length > UNREAD_SHOWN,
    weather: weather.status === "fulfilled" ? summarizeWeather(weather.value) : null,
    lang: opts.lang,
    waiting: waiting.status === "fulfilled" ? waiting.value : 0,
  })
}
