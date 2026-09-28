import type { Metadata, Viewport } from "next"
import { Inter, Orbitron } from "next/font/google"
import "./globals.css"

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
})

// The Vaani wordmark font (headers in the app and on the site).
const orbitron = Orbitron({ subsets: ["latin"], variable: "--font-orbitron", weight: ["800"] })

export const metadata: Metadata = {
  title: "Vaani - your AI assistant for calendar and email",
  description:
    "Vaani manages your calendar and inbox in English or Hinglish. It reads and plans on its own, and never sends or changes anything without your approval.",
  appleWebApp: { capable: true, title: "Vaani", statusBarStyle: "black-translucent" },
}

export const viewport: Viewport = {
  themeColor: "#171717",
}

// Apply the saved or system theme before first paint to avoid a flash.
const themeScript = `try{var t=localStorage.getItem("vaaniai_theme");if(t==="dark"||(!t&&matchMedia("(prefers-color-scheme: dark)").matches))document.documentElement.classList.add("dark")}catch(e){}`

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`${inter.variable} ${orbitron.variable}`} data-scroll-behavior="smooth" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="antialiased">{children}</body>
    </html>
  )
}
