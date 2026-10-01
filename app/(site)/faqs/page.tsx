import { SITE_URL } from '@/lib/site/url'
import type { Metadata } from 'next'

// Component Imports
import FaqSection from '@/components/site/blocks/faq-section/faq-section'
import CTA from '@/components/site/blocks/cta-section/cta-section'

// Data Imports
import { faqData } from '@/components/site/assets/data/faq-data'

export const metadata: Metadata = {
  title: 'FAQs',
  description:
    'Answers about Vaani: languages, cost, the morning call, reaching out for you, live voice, MCP, privacy and safety.',
  keywords: ['Vaani FAQ', 'voice assistant', 'privacy', 'MCP'],
  alternates: {
    canonical: `${SITE_URL}/faqs`
  }
}

const jsonLd = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@context': 'https://schema.org',
      '@type': 'WebSite',
      '@id': `${SITE_URL}#website`,
      name: 'Vaani',
      description: 'Vaani is a voice-first AI assistant for your calendar and inbox that never changes anything without your approval.',
      url: `${SITE_URL}`,
      inLanguage: 'en-US'
    },
    {
      '@context': 'https://schema.org',
      '@type': 'WebPage',
      '@id': `${SITE_URL}/faqs#webpage`,
      name: 'FAQs',
      description:
        'Answers about Vaani: languages, cost, the morning call, reaching out for you, live voice, MCP, privacy and safety.',
      url: `${SITE_URL}/faqs`,
      isPartOf: {
        '@id': `${SITE_URL}#website`
      },
      potentialAction: {
        '@type': 'ReadAction',
        target: [`${SITE_URL}/faqs`]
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
