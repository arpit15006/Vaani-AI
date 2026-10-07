// Spending summaries from bank and UPI alert emails, worked out fresh each time (nothing about money is
// stored). On request ("how much did I spend this week?"), and, only if the user turns it on, every
// Sunday evening as a notification.

import type { Db } from "mongodb"
import { collections } from "@/lib/db/mongo"
import type { SessionDoc } from "@/lib/db/schema"
import { readSpend, summarise } from "@/lib/money"
import { nowLocal } from "@/lib/time"
import type { Workspace } from "@/lib/workspace/types"
import { notice } from "./notices"
import { buildWorkspace } from "./workspace"

/** Alert emails read per summary (the alerts' own short text is enough; no email is opened in full). */
const ALERTS = 50

export const moneyOn = (s: Pick<SessionDoc, "money">) => s.money?.enabled === true

/** The last `days` days of spending, summarised. */
export async function spending(workspace: Workspace, days: number) {
  const d = Math.min(31, Math.max(1, Math.round(days)))
  const alerts = await workspace.listEmails({ query: `newer_than:${d}d (debited OR spent OR paid OR "sent to" OR transaction OR purchase) -credited -otp`, limit: ALERTS })
  const spends = alerts.flatMap((e) => {
    const s = readSpend(e.subject, e.body, e.receivedAt.slice(0, 16))
    return s ? [s] : []
  })
  const label = d === 7 ? "this week" : d === 1 ? "today" : `in the last ${d} days`
  return summarise(spends, label)
}

/** Sunday 7 to 7:30 pm, for users who turned it on: the week's summary, once. */
export async function runMoneySummaries(db: Db, opts: { now?: Date; deadline?: number } = {}): Promise<{ sent: number }> {
  const now = opts.now ?? new Date()
  let sent = 0
  for (const s of await collections(db).sessions.find({ "money.enabled": true, google: { $exists: true }, expiresAt: { $gt: now } }).limit(50).toArray()) {
    if (opts.deadline && Date.now() > opts.deadline) break
    const local = nowLocal(s.timeZone, now)
    if (new Date(`${local.slice(0, 10)}T12:00:00Z`).getUTCDay() !== 0 || local.slice(11, 16) < "19:00" || local.slice(11, 16) >= "19:30") continue
    if (await collections(db).notices.findOne({ _id: `${s._id}:money:${local.slice(0, 10)}` })) continue
    const sum = await spending(buildWorkspace(s, s.timeZone), 7).catch(() => null)
    if (!sum) continue
    if (await notice(db, s._id, { kind: "money", key: local.slice(0, 10), title: "Your week in spending", body: sum.text, url: "/chat" }, now)) sent++
  }
  return { sent }
}
