import { SITE_URL } from '@/lib/site/url'
import type { ReactNode } from 'react'

import { Geist, Geist_Mono, Orbitron } from 'next/font/google'
import type { Metadata } from 'next'

import { TooltipProvider } from '@/components/site/ui/tooltip'

import Header from '@/components/site/layout/header'
import Footer from '@/components/site/layout/footer'
import type { Navigation } from '@/components/site/layout/header-navigation'

const navigationData: Navigation[] = [
  { title: 'Features', href: '/#features' },
  { title: 'iPhone', href: '/#iphone' },
  { title: 'Use Cases', href: '/#use-cases' },
  { title: 'Notes', href: '/blog' },
  { title: 'FAQs', href: '/faqs' },
  { title: 'About', href: '/about-us' },
  { title: 'Metrics', href: '/metrics' }
]

const geistSans = Geist({ variable: '--font-geist-sans', subsets: ['latin'] })
const geistMono = Geist_Mono({ variable: '--font-geist-mono', subsets: ['latin'] })
const orbitron = Orbitron({ variable: '--font-orbitron', subsets: ['latin'] })

const description =
  'Vaani is a voice-first AI assistant for your calendar and inbox that calls your iPhone each morning with a briefing. Talk in English, Hinglish, Tamil, Telugu, Bengali or Marathi; she plans, acts and never changes anything without your OK.'

export const metadata: Metadata = {
  title: { template: '%s · Vaani', default: 'Vaani · Voice-first AI assistant for your calendar and inbox' },
  description,
  keywords: ['voice assistant', 'AI agent', 'Hinglish', 'calendar assistant', 'email assistant', 'MCP server', 'AI SDK', 'morning briefing call', 'iPhone app'],
  metadataBase: new URL(SITE_URL),
  openGraph: { title: 'Vaani', description, type: 'website', siteName: 'Vaani', images: [{ url: '/site/og-image.png', width: 1200, height: 630, alt: 'Vaani' }] },
  twitter: { card: 'summary_large_image', title: 'Vaani', description }
}

const PagesLayout = ({ children }: Readonly<{ children: ReactNode }>) => {
  return (
    <TooltipProvider>
    <div className={`${geistSans.variable} ${geistMono.variable} ${orbitron.variable} site flex flex-col font-[family-name:var(--font-geist-sans)]`}>
      {/* Header Section */}
      <Header navigationData={navigationData} />

      {/* Main Content */}
      <main className='flex flex-col overflow-x-clip *:scroll-mt-24'>{children}</main>

      {/* Footer Section */}
      <Footer />
    </div>
    </TooltipProvider>
  )
}

export default PagesLayout
