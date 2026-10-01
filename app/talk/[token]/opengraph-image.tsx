import { ImageResponse } from "next/og"

export const size = { width: 1200, height: 630 }
export const contentType = "image/png"
export const alt = "Vaani: tap to talk"

/** The card WhatsApp shows under the link: the orb, the wordmark, one line. No personal details. */
export default function Image() {
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center", gap: 64, background: "radial-gradient(900px 420px at 50% -10%, rgba(255,255,255,0.12), transparent 70%), #050505", color: "#fafafa", fontFamily: "sans-serif" }}>
        <div style={{ width: 260, height: 260, borderRadius: 999, background: "radial-gradient(circle at 30% 30%, #fafafa, #a3a3a3 42%, #262626 78%, #0a0a0a)", boxShadow: "0 0 90px 10px rgba(25,175,253,0.35)" }} />
        <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
          <div style={{ fontSize: 112, fontWeight: 800, letterSpacing: -2 }}>Vaani</div>
          <div style={{ fontSize: 40, color: "#a3a3a3" }}>Tap to talk · no app needed</div>
          <div style={{ display: "flex", marginTop: 12, padding: "14px 30px", borderRadius: 999, background: "#fafafa", color: "#050505", fontSize: 32, fontWeight: 700, alignSelf: "flex-start" }}>Talk to Vaani</div>
        </div>
      </div>
    ),
    size,
  )
}
