import type { Metadata } from 'next'

// Component Imports
import FaqSection from '@/components/site/blocks/faq-section/faq-section'
import CTA from '@/components/site/blocks/cta-section/cta-section'

// Data Imports
import { faqData } from '@/components/site/assets/data/faq-data'

export const metadata: Metadata = {
  title: 'FAQs',
  description:
    'Answers about Vaani: languages, cost, live voice, background agents, MCP, privacy and safety.',
  keywords: ['Vaani FAQ', 'voice assistant', 'privacy', 'MCP'],
  alternates: {
    canonical: `${process.env.NEXT_PUBLIC_APP_URL}/faqs`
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
      '@id': `${process.env.NEXT_PUBLIC_APP_URL}/faqs#webpage`,
      name: 'FAQs',
      description:
        'Answers about Vaani: languages, cost, live voice, background agents, MCP, privacy and safety.',
      url: `${process.env.NEXT_PUBLIC_APP_URL}/faqs`,
      isPartOf: {
        '@id': `${process.env.NEXT_PUBLIC_APP_URL}#website`
      },
      potentialAction: {
        '@type': 'ReadAction',
        target: [`${process.env.NEXT_PUBLIC_APP_URL}/faqs`]
      }
    }
  ]
}

const FaqPage = () => {
  return (
    <>
      <FaqSection faqData={faqData} />

      <CTA />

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

export default FaqPage
