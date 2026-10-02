import type { Metadata, Viewport } from "next"
import { Suspense } from "react"
import { CallScreen } from "@/components/vaani/call-screen"

export const metadata: Metadata = {
  title: "Vaani is calling",
  description: "Your morning briefing from Vaani.",
}

// The call screen already pads itself by the safe-area insets; this makes them real on iPhone.
export const viewport: Viewport = {
  themeColor: "#050505",
  viewportFit: "cover",
}

export default function CallPage() {
  return (
    <Suspense fallback={<div className="fixed inset-0 bg-[#050505]" />}>
      <CallScreen />
    </Suspense>
  )
}
