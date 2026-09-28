import type { Metadata } from 'next'

import HeroSection from '@/components/site/about-us/hero-section'
import MissionSection from '@/components/site/about-us/mission-section'
import TimelineSection from '@/components/site/about-us/timeline-section/timeline-section'
import CTA from '@/components/site/blocks/cta-section/cta-section'

import { missionData } from '@/components/site/assets/data/mission-data'
import { statistics, timelineEvents } from '@/components/site/assets/data/timeline-events'

export const metadata: Metadata = {
  title: 'About',
  description:
    'Why Vaani exists, how it was built, and the milestones from version 1.0 to 2.0.',
  keywords: ['Vaani', 'about', 'AI agent'],
  alternates: {
    canonical: `${process.env.NEXT_PUBLIC_APP_URL}/about`
  }
}

const jsonLd = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@context': 'https://schema.org',
      '@type': 'WebSite',
      '@id': `${process.env.NEXT_PUBLIC_APP_URL}#website`,
      name: 'Vaani',
      description: 'Vaani is a voice-first AI assistant for your calendar and inbox that never changes anything without your approval.',
      url: `${process.env.NEXT_PUBLIC_APP_URL}`,
      inLanguage: 'en-US'
    },
    {
      '@context': 'https://schema.org',
      '@type': 'WebPage',
      '@id': `${process.env.NEXT_PUBLIC_APP_URL}/about#webpage`,
      name: 'About Us',
      description:
        'Why Vaani exists, how it was built, and the milestones from version 1.0 to 2.0.',
      url: `${process.env.NEXT_PUBLIC_APP_URL}/about`,
      isPartOf: {
        '@id': `${process.env.NEXT_PUBLIC_APP_URL}#website`
      },
      potentialAction: {
        '@type': 'ReadAction',
        target: [`${process.env.NEXT_PUBLIC_APP_URL}/about`]
      }
    }
  ]
}

const AboutUsPage = () => {
  return (
    <>
      <HeroSection />

      <MissionSection data={missionData} />

      <TimelineSection stats={statistics} timelineEvents={timelineEvents} />

      <CTA
        title='Want to See How It Works?'
        description='The whole project is open source: the agent, the evals, the red team and the tests. Read the code, or talk to Vaani yourself.'
        buttonText='Read the Code'
        buttonLink='https://github.com/arpit15006/Vaani-AI'
        backgroundImage='/site/cta-bg.png'
        backgroundImageDark='/site/cta-bg.png'
        illustrationImage=''
        illustrationImageDark=''
      />

      {/* Add JSON-LD to your page */}
      <script
        type='application/ld+json'
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(jsonLd).replace(/</g, '\\u003c')
        }}
      />
    </>
  )
}

export default AboutUsPage
