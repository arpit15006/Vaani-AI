import Link from 'next/link'

import GithubIcon from '@/components/site/assets/svg/github-icon'
import LinkedinIcon from '@/components/site/assets/svg/linkedin-icon'
import Logo from '@/components/site/assets/svg/logo'

import { VAANI_VERSION } from '@/lib/site/version'

import { GlobeIcon } from 'lucide-react'

const product = [
  { label: 'Try the demo', href: '/chat' },
  { label: 'Live metrics', href: '/metrics' },
  { label: 'Engineering notes', href: '/blog' },
  { label: 'Source code', href: 'https://github.com/arpit15006/Vaani-AI' }
]

const pages = [
  { label: 'Features', href: '/#everyday' },
  { label: 'On your iPhone', href: '/#iphone' },
  { label: 'Use cases', href: '/#use-cases' },
  { label: 'Conversations', href: '/#testimonials' },
  { label: 'About', href: '/about-us' },
  { label: 'FAQs', href: '/faqs' }
]

const LinkList = ({ title, links }: { title: string; links: { label: string; href: string }[] }) => (
  <div className='flex flex-col gap-8'>
    <span className='text-muted-foreground pl-18 max-lg:pl-18 md:text-lg lg:text-xl'>{title}</span>
    <ul className='space-y-8'>
      {links.map((l, i) => (
        <li key={l.href} className='flex items-center gap-11 lg:max-xl:gap-7'>
          <span className='text-muted-foreground w-7 md:text-lg lg:text-xl'>{String(i + 1).padStart(2, '0')}</span>
          <Link href={l.href} className='link-animated text-2xl sm:text-3xl lg:text-4xl'>
            {l.label}
          </Link>
        </li>
      ))}
    </ul>
  </div>
)

const Footer = () => {
  return (
    <footer>
      <div className='relative mx-auto max-w-7xl overflow-hidden px-4 sm:px-6 lg:px-8'>
        <div className='flex justify-between gap-8 py-8 max-lg:flex-col sm:py-16 lg:py-24 lg:max-xl:gap-10'>
          <div className='max-w-95.5 space-y-8 max-lg:space-y-6'>
            <Link href='/#home' className='inline-flex items-center gap-3'>
              <Logo className='size-8' />
              <span className='font-[family-name:var(--font-orbitron)] text-[1.75rem] leading-6.5 font-semibold'>Vaani</span>
            </Link>

            <div className='flex flex-col gap-8 max-lg:gap-4'>
              <div>
                <p className='text-lg font-medium'>Built by Arpit Kumar Patel</p>
                <p className='text-muted-foreground'>
                  An open-source, voice-first AI agent built on free tiers: Next.js, the Vercel AI SDK, MongoDB and Groq, with a native iPhone app in SwiftUI.
                </p>
              </div>

              <div className='flex items-center gap-4'>
                <Link href='https://github.com/arpit15006' target='_blank' aria-label='GitHub'>
                  <GithubIcon className='text-muted-foreground hover:text-primary size-5' />
                </Link>
                <Link href='https://www.linkedin.com/in/arpit-kumar-patel-260238324' target='_blank' aria-label='LinkedIn'>
                  <LinkedinIcon className='text-muted-foreground hover:text-primary size-5' />
                </Link>
                <Link href='https://arpitkumarpatel.me' target='_blank' aria-label='Portfolio'>
                  <GlobeIcon className='text-muted-foreground hover:text-primary size-5' />
                </Link>
              </div>
            </div>
          </div>
          <div className='grid gap-8 sm:grid-cols-2 lg:max-xl:gap-6 xl:min-w-172'>
            <LinkList title='Product' links={product} />
            <LinkList title='Pages' links={pages} />
          </div>
        </div>

        <div className='text-muted-foreground flex flex-wrap items-center gap-6 py-6 text-nowrap md:justify-end'>
          <Link href='https://github.com/arpit15006/Vaani-AI' className='hover:text-foreground font-light underline transition-colors duration-300'>
            Open source
          </Link>
          <Link href='/faqs' className='hover:text-foreground font-light underline transition-colors duration-300'>
            Privacy & data
          </Link>
          <Link
            href='/about-us#creator'
            className='hover:text-foreground group inline-flex items-center gap-2.5 font-light transition-colors duration-300'
          >
            <span className='vaani-orb size-2.5 rounded-full transition-transform duration-300 group-hover:scale-125' aria-hidden='true' />
            <span>© {new Date().getFullYear()} Arpit Kumar Patel</span>
            <span aria-hidden='true'>·</span>
            <span className='text-foreground inline-flex items-baseline gap-1.5'>
              <span className='font-[family-name:var(--font-orbitron)] text-sm font-semibold'>Vaani</span>
              <span className='font-[family-name:var(--font-geist-mono)] text-xs'>{VAANI_VERSION}</span>
            </span>
          </Link>
        </div>

        <img
          src='/site/footer-illustration.webp'
          alt=''
          className='absolute -bottom-16 left-15.5 w-95 rotate-15 max-lg:hidden xl:w-105'
        />
      </div>
    </footer>
  )
}

export default Footer
