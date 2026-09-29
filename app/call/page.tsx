import type { Metadata } from "next"
import { Suspense } from "react"
import { CallScreen } from "@/components/vaani/call-screen"

export const metadata: Metadata = {
  title: "Vaani is calling",
  description: "Your morning briefing from Vaani.",
}

export default function CallPage() {
  return (
    <Suspense fallback={<div className="fixed inset-0 bg-[#050505]" />}>
      <CallScreen />
    </Suspense>
  )
}
