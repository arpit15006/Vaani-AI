import { ArrowRightIcon } from 'lucide-react'

import Link from 'next/link'

// Component Imports
import { MatterButton } from '@/components/site/ui/matter-button'
import { Card, CardContent } from '@/components/site/ui/card'
import { MotionPreset } from '@/components/site/ui/motion-preset'

interface CTAProps {
  title?: string
  description?: string
  buttonText?: string
  buttonLink?: string
  backgroundImage?: string
  backgroundImageDark?: string
  illustrationImage?: string
  illustrationImageDark?: string
}

const CTA = ({
  title = 'Ready to Talk to Vaani?',
  description = 'No signup and no card. Open the demo, tap the mic and speak in English or Hinglish: you get a private sandboxed calendar and inbox to try anything.',
  buttonText = 'Try the Live Demo',
  buttonLink = '/chat',
  backgroundImage = '/site/cta-bg.png',
  backgroundImageDark = '/site/cta-bg.png',
  illustrationImage = '/site/cta-illustration.png',
  illustrationImageDark = '/site/cta-illustration.png'
}: CTAProps) => {
  return (
    <section className='py-8 sm:py-16 lg:py-24'>
      <div className='mx-auto max-w-7xl px-4 sm:px-6 lg:px-8'>
        <MotionPreset fade blur slide={{ direction: 'down', offset: 50 }} transition={{ duration: 0.7 }}>
          <Card className='group relative z-1 overflow-hidden rounded-2xl py-0 shadow-none ring-0'>
            <div className='absolute inset-0 -z-1'>
              <img
                src={backgroundImage}
                alt=''
                className='h-full w-full object-cover dark:hidden'
              />
              <img
                src={backgroundImageDark}
                alt=''
                className='hidden h-full w-full object-cover dark:block'
              />
            </div>
            <CardContent className='lg:px-14'>
              <div className='grid h-full min-h-108 grid-cols-1 items-end gap-5 lg:grid-cols-2 lg:gap-10'>
                {/* Left Column - Content */}
                <div className='flex h-full flex-col justify-center space-y-8 py-6 text-white'>
                  <h2 className='text-2xl font-medium sm:text-3xl lg:text-4xl'>{title}</h2>

                  <p className='text-base opacity-80 md:text-xl'>{description}</p>

                  <div>
                    <MatterButton asChild>
                      <Link href={buttonLink}>
                        {buttonText}
                        <ArrowRightIcon className='h-4 w-4 -rotate-45' />
                      </Link>
                    </MatterButton>
                  </div>
                </div>

                {/* Right Column - Image */}
                {(illustrationImage || illustrationImageDark) && (
                  <div className='relative pt-6'>
                    <img
                      src={illustrationImage}
                      alt='Vaani live voice mode'
                      className='w-full object-cover transition-transform duration-300 group-hover:scale-105 max-lg:mx-auto max-lg:max-w-100 dark:hidden'
                    />
                    <img
                      src={illustrationImageDark}
                      alt='Vaani live voice mode'
                      className='hidden w-full object-cover transition-transform duration-300 group-hover:scale-105 dark:block'
                    />
                  </div>
                )}
              </div>
            </CardContent>
          </Card>
        </MotionPreset>
      </div>
    </section>
  )
}

export default CTA
