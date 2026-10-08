import { SITE_URL } from '@/lib/site/url'
import AboutUs from '@/components/site/blocks/about-us-section/about-us-section'
import BlogCarousel from '@/components/site/blocks/blog-component/blog-component'
import CreatorSection from '@/components/site/blocks/creator-section/creator-section'
import CTA from '@/components/site/blocks/cta-section/cta-section'
import HeroSection from '@/components/site/blocks/hero-section/hero-section'
import IphoneSection from '@/components/site/blocks/iphone-section/iphone-section'
import EverydaySection from '@/components/site/blocks/everyday-section/everyday-section'
import TestimonialsComponent from '@/components/site/blocks/testimonials-component/testimonials-component'
import UseCases from '@/components/site/blocks/use-cases/use-cases'

import { aboutUsData } from '@/components/site/assets/data/about-us-data'
import { useCasesData } from '@/components/site/assets/data/use-cases'
import { getPosts } from '@/lib/site/posts'

const jsonLd = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@context': 'https://schema.org',
      '@type': 'WebSite',
      '@id': `${SITE_URL}#website`,
      name: 'Vaani',
      description:
        'Vaani is a voice-first AI assistant for your calendar and inbox. She calls your iPhone each morning with a briefing, works in English, Hinglish and four more Indian languages, and never changes anything without your approval.',
      url: `${SITE_URL}`,
      inLanguage: 'en-US'
    }
  ]
}

const Home = async () => {
  const posts = await getPosts()

  const featuredPosts = posts.filter(post => post.featured)

  return (
    <>
      {/* Hero Section */}
      <HeroSection />

      {/* What she does for you, day to day */}
      <EverydaySection />

      {/* New since launch: the iPhone app and the morning call */}
      <IphoneSection />

      {/* <Use Cases /> */}
      <UseCases useCases={useCasesData} />

      {/* About Us Section */}
      <AboutUs aboutUsData={aboutUsData} />

      {/* Testimonials Section */}
      <TestimonialsComponent />

      {/* Blog Carousel Section */}
      <BlogCarousel blogPosts={featuredPosts} />

      {/* Made by */}
      <CreatorSection />

      {/* CTA Section */}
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

export default Home
