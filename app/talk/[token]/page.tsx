import type { Metadata } from "next"
import { getDb } from "@/lib/db/mongo"
import { talkFor } from "@/lib/server/outbound"
import { TalkRoom } from "@/components/vaani/talk-room"

type Props = { params: Promise<{ token: string }> }

export const dynamic = "force-dynamic"

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const talk = await talkFor(await getDb(), (await params).token).catch(() => null)
  const title = talk ? `${talk.userName}'s assistant Vaani wants a quick word` : "Vaani"
  const description = talk ? `About ${talk.about}. Tap to talk to Vaani in your browser, no app needed.` : "Talk to Vaani in your browser."
  return {
    title,
    description,
    robots: { index: false, follow: false },
    openGraph: { title, description, siteName: "Vaani", type: "website" },
    twitter: { card: "summary_large_image", title, description },
  }
}

export default async function TalkPage({ params }: Props) {
  const { token } = await params
  const talk = await talkFor(await getDb(), token).catch(() => null)
  if (!talk) {
    return <TalkRoom token={token} userName="Vaani" contactName="there" about="a message" state="expired" />
  }
  return <TalkRoom token={token} userName={talk.userName} contactName={talk.contactName} about={talk.about} state={talk.state} />
}
