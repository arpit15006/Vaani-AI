import type { Metadata, Viewport } from "next"
import { getDb } from "@/lib/db/mongo"
import { talkFor } from "@/lib/server/outbound"
import { TalkRoom } from "@/components/vaani/talk-room"

type Props = { params: Promise<{ token: string }> }

export const dynamic = "force-dynamic"

// Generic on purpose: link previews (WhatsApp, email link scanners) fetch this page, and
// must not learn whose assistant it is or what it's about. The specifics stay in the page body.
// No referrer, so the token in the URL never leaves with a click on an outbound link.
const TITLE = "Vaani wants a quick word"
const DESCRIPTION = "Tap to talk to Vaani in your browser, no app needed."
export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  referrer: "no-referrer",
  robots: { index: false, follow: false },
  openGraph: { title: TITLE, description: DESCRIPTION, siteName: "Vaani", type: "website" },
  twitter: { card: "summary_large_image", title: TITLE, description: DESCRIPTION },
}

export const viewport: Viewport = {
  themeColor: "#050505",
  viewportFit: "cover",
}

export default async function TalkPage({ params }: Props) {
  const { token } = await params
  // A database hiccup isn't an expired link: say so, so they try again instead of giving up.
  const talk = await getDb()
    .then((db) => talkFor(db, token))
    .catch(() => "unavailable" as const)
  if (!talk || talk === "unavailable") {
    return <TalkRoom token={token} userName="Vaani" contactName="there" about="" state={talk === "unavailable" ? "unavailable" : "expired"} />
  }
  return <TalkRoom token={token} userName={talk.userName} contactName={talk.contactName} about={talk.about} state={talk.state} />
}
