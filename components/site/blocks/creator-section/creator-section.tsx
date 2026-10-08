import { ArrowUpRightIcon, GlobeIcon } from 'lucide-react'

import Image from 'next/image'
import Link from 'next/link'

// Component Imports
import { Badge } from '@/components/site/ui/badge'
import { MatterButton } from '@/components/site/ui/matter-button'
import { MotionPreset } from '@/components/site/ui/motion-preset'
import { SpinningText } from '@/components/site/blocks/spinning-text'
import { TextShimmer } from '@/components/site/blocks/text-shimmer'
import Card3DEffect from '@/components/site/blocks/testimonials-component/card-3d-effect'
import GithubIcon from '@/components/site/assets/svg/github-icon'
import LinkedinIcon from '@/components/site/assets/svg/linkedin-icon'

import { CREATOR_PHOTO, creatorData } from '@/components/site/assets/data/creator-data'
import { VAANI_VERSION } from '@/lib/site/version'

/** The portrait: his photo once it's set, until then his initials on Vaani's graphite orb, ringed by his name. */
const Portrait = () => (
  <div className='relative aspect-4/5 w-full overflow-hidden rounded-2xl border bg-[#050505] text-[#fafafa]'>
    {CREATOR_PHOTO ? (
      <Image
        src={CREATOR_PHOTO}
        alt={`Portrait of ${creatorData.name}`}
        fill
        sizes='(min-width: 768px) 40vw, 100vw'
        // His face sits in the top third of the photo: keep it in view when the card crops.
        className='object-cover object-[50%_18%]'
      />
    ) : (
      <>
        <div
          aria-hidden='true'
          className='absolute inset-0 bg-[radial-gradient(700px_380px_at_50%_-10%,rgba(255,255,255,0.12),transparent_70%),radial-gradient(420px_320px_at_50%_45%,rgba(25,175,253,0.14),transparent_70%)]'
        />
        <div
          aria-hidden='true'
          className='absolute inset-0 [mask-image:radial-gradient(ellipse_70%_55%_at_50%_40%,#000_25%,transparent_75%)] bg-[linear-gradient(rgba(255,255,255,0.05)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,0.05)_1px,transparent_1px)] bg-size-[40px_40px]'
        />
        <div className='absolute inset-x-0 top-[40%] grid -translate-y-1/2 place-items-center'>
          <div className='relative grid size-72 place-items-center sm:size-80'>
            <SpinningText
              className='absolute inset-0 text-xs font-medium tracking-[0.2em] text-white/55 uppercase'
              radius={14}
              duration={30}
            >
              {`${creatorData.name} ✦ Designer & engineer ✦ `}
            </SpinningText>
            <div
              role='img'
              aria-label={`${creatorData.name}, initials`}
              className='grid size-36 place-items-center rounded-full sm:size-40'
              style={{
                background: 'radial-gradient(circle at 32% 28%, #8a8a8a, #3a3a3a 45%, #141414 80%, #050505)',
                boxShadow:
                  '0 0 0 1px rgba(255,255,255,0.12), 0 0 90px 6px rgba(25,175,253,0.22), 0 24px 50px -16px rgba(0,0,0,0.9)'
              }}
            >
              <span className='font-[family-name:var(--font-orbitron)] text-3xl font-extrabold tracking-wider text-white [text-shadow:0_2px_12px_rgba(0,0,0,0.6)] sm:text-4xl'>
                {creatorData.initials}
              </span>
            </div>
          </div>
        </div>
      </>
    )}

    <div className='absolute inset-x-0 bottom-0 bg-linear-to-t from-black via-black/80 to-transparent p-6 pt-16'>
      <p className='text-xl font-medium'>{creatorData.name}</p>
      <p className='text-sm text-white/65'>{creatorData.since}</p>
    </div>
  </div>
)

const iconButton = '**:data-[slot=button]:size-10 **:data-[slot=button]:px-0'

const CreatorSection = () => {
  return (
    <section id='creator' className='py-8 sm:py-16 lg:py-24'>
      <div className='mx-auto grid max-w-7xl grid-cols-1 items-center gap-12 px-4 sm:px-6 md:grid-cols-[2fr_3fr] lg:px-8 xl:gap-24'>
        <MotionPreset
          fade
          blur
          slide={{ direction: 'down', offset: 50 }}
          transition={{ duration: 0.7 }}
          className='mx-auto w-full max-w-md'
        >
          <Card3DEffect translateDepth={0.5} rotateDepth={5}>
            <Portrait />
          </Card3DEffect>
        </MotionPreset>

        <div className='flex flex-col gap-8'>
          <div className='space-y-4'>
            <MotionPreset fade blur slide={{ direction: 'down', offset: 50 }} transition={{ duration: 0.7 }}>
              <TextShimmer className='font-medium uppercase' duration={1.75}>
                Made by
              </TextShimmer>
            </MotionPreset>
            <MotionPreset
              component='h2'
              className='text-2xl font-medium sm:text-3xl lg:text-4xl'
              fade
              blur
              delay={0.3}
              slide={{ direction: 'down', offset: 50 }}
              transition={{ duration: 0.7 }}
            >
              {creatorData.name}
            </MotionPreset>
            <MotionPreset
              component='p'
              className='text-muted-foreground text-lg'
              fade
              blur
              delay={0.4}
              slide={{ direction: 'down', offset: 50 }}
              transition={{ duration: 0.7 }}
            >
              {creatorData.role}
            </MotionPreset>
          </div>

          <MotionPreset
            component='blockquote'
            className='border-foreground border-l-2 pl-5 text-xl leading-snug font-medium text-balance sm:text-2xl'
            fade
            blur
            delay={0.5}
            slide={{ direction: 'down', offset: 50 }}
            transition={{ duration: 0.7 }}
          >
            “{creatorData.quote}”
          </MotionPreset>

          <MotionPreset
            className='text-muted-foreground space-y-4 text-lg'
            fade
            blur
            delay={0.6}
            slide={{ direction: 'down', offset: 50 }}
            transition={{ duration: 0.7 }}
          >
            {creatorData.vision.map(paragraph => (
              <p key={paragraph.slice(0, 24)}>{paragraph}</p>
            ))}
          </MotionPreset>

          <MotionPreset
            className='flex flex-wrap gap-2.5'
            fade
            blur
            delay={0.7}
            slide={{ direction: 'down', offset: 50 }}
            transition={{ duration: 0.7 }}
          >
            {creatorData.awards.map(award => (
              <Badge key={award} variant='outline' className='h-auto px-3 py-1'>
                {award}
              </Badge>
            ))}
          </MotionPreset>

          <MotionPreset
            className='flex flex-wrap items-center justify-between gap-6 border-t pt-6'
            fade
            blur
            delay={0.8}
            slide={{ direction: 'down', offset: 50 }}
            transition={{ duration: 0.7 }}
          >
            <p className='text-muted-foreground flex items-center gap-2.5 text-sm'>
              <span className='vaani-orb size-3 rounded-full' aria-hidden='true' />
              <span>
                {creatorData.name}, <span className='font-[family-name:var(--font-orbitron)] font-semibold'>Vaani</span>{' '}
                <span className='font-[family-name:var(--font-geist-mono)]'>{VAANI_VERSION}</span>
              </span>
            </p>

            <div className='flex items-center gap-3'>
              <MatterButton asChild className={iconButton}>
                <Link href={creatorData.links.github} target='_blank' rel='noopener noreferrer' aria-label='GitHub'>
                  <GithubIcon className='size-5' />
                </Link>
              </MatterButton>
              <MatterButton asChild className={iconButton}>
                <Link href={creatorData.links.linkedin} target='_blank' rel='noopener noreferrer' aria-label='LinkedIn'>
                  <LinkedinIcon className='size-5' />
                </Link>
              </MatterButton>
              <MatterButton asChild>
                <Link href={creatorData.links.portfolio} target='_blank' rel='noopener noreferrer'>
                  <GlobeIcon />
                  Portfolio
                  <ArrowUpRightIcon />
                </Link>
              </MatterButton>
            </div>
          </MotionPreset>
        </div>
      </div>
    </section>
  )
}

export default CreatorSection
