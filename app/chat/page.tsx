import type { Metadata } from "next"
import { VaaniChat } from "@/components/vaani/chat"

export const metadata: Metadata = {
  title: "Vaani - Try the demo",
  description: "Talk to Vaani, a voice-first AI assistant, on a sandboxed calendar and inbox.",
}

export default function ChatPage() {
  return <VaaniChat />
}
