import type { Metadata, Viewport } from "next"
import { VaaniChat } from "@/components/vaani/chat"

export const metadata: Metadata = {
  title: "Vaani - Try the demo",
  description: "Talk to Vaani, a voice-first AI assistant, on a sandboxed calendar and inbox.",
}

// Edge to edge on iPhone (the installed app's status bar is translucent); the page pads itself by the safe-area insets.
export const viewport: Viewport = {
  themeColor: "#171717",
  viewportFit: "cover",
}

export default function ChatPage() {
  return <VaaniChat />
}
