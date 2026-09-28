import type { Metadata } from 'next'

import { getPosts } from '@/lib/site/posts'

// Section Imports
import BlogSection from '@/components/site/blog/blog-section'
import HeroSection from '@/components/site/blog/hero-section'
import CTA from '@/components/site/blocks/cta-section/cta-section'

export const metadata: Metadata = {
  title: 'Engineering notes',
  description: 'How Vaani was built: red-teaming, a zero-token router, real-time Hinglish voice and human-in-the-loop design.',
  keywords: ['engineering', 'AI agents', 'voice AI', 'LLM evals'],
  alternates: {
    canonical: `${process.env.NEXT_PUBLIC_APP_URL}/blog`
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
      '@id': `${process.env.NEXT_PUBLIC_APP_URL}#webpage`,
      name: 'Engineering notes',
      description: 'How Vaani was built.',
      url: `${process.env.NEXT_PUBLIC_APP_URL}/blog`,
      isPartOf: {
        '@id': `${process.env.NEXT_PUBLIC_APP_URL}#website`
      },
      potentialAction: {
        '@type': 'ReadAction',
        target: [`${process.env.NEXT_PUBLIC_APP_URL}/blog`]
      }
    }
  ]
}

const BlogPage = async () => {
  const posts = await getPosts()

  // Get only featured posts for the hero section (Currently set to 2, but can be adjusted as needed)
  const featuredPosts = posts.filter(post => post.featured).slice(0, 2)

  return (
    <>
      <HeroSection posts={featuredPosts} />

      <BlogSection posts={posts} />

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

export default BlogPage
