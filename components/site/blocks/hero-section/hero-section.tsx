'use client'

import { useEffect, useState } from 'react'

import Link from 'next/link'

import Spline from '@splinetool/react-spline'

import { ArrowDownIcon, ArrowUpRightIcon, AudioLinesIcon, LanguagesIcon } from 'lucide-react'

import { motion } from 'motion/react'

// Component Imports
import { MotionPreset } from '@/components/site/ui/motion-preset'
import { TextScramble } from '@/components/site/blocks/text-scramble'
import { SpinningText } from '@/components/site/blocks/spinning-text'
import { MatterButton } from '@/components/site/ui/matter-button'

import Wordmark from '@/components/site/assets/svg/robo'
import InfoSvg from '@/components/site/blocks/hero-section/info-svg'
import FeatureSection from '@/components/site/blocks/features-section/features-section'

import { cn } from '@/lib/utils'

const HeroSection = () => {
  const [hoveredDot1, setHoveredDot1] = useState<boolean>(false)
  const [hoveredDot2, setHoveredDot2] = useState<boolean>(false)
  const [hoveredDot3, setHoveredDot3] = useState<boolean>(false)
  const [hoveredDot4, setHoveredDot4] = useState<boolean>(false)
  const [showDots, setShowDots] = useState<boolean>(false)

  useEffect(() => {
    setTimeout(() => {
      setHoveredDot1(true)
    }, 3100)
  }, [])

  useEffect(() => {
    const handleScroll = () => {
      // Show dots after scrolling down approximately 40% of the viewport height
      const scrollThreshold = window.innerHeight * 0.75

      setShowDots(window.scrollY > scrollThreshold)
    }

    window.addEventListener('scroll', handleScroll)

    return () => window.removeEventListener('scroll', handleScroll)
  }, [])

  return (
    <section id='home' className='relative flex flex-1 flex-col pt-6 pb-6 sm:pt-8 sm:pb-8 lg:pb-12'>
      <div className='z-2 lg:sticky lg:top-245 lg:left-1/2 lg:h-0 lg:w-full'>
        <div className='absolute left-1/2 aspect-[2.1] w-full max-w-400 -translate-x-1/2 max-lg:top-[13%] max-md:top-[14%] max-sm:top-[20%] max-sm:aspect-[1.9] lg:bottom-0 lg:aspect-[1.6] xl:aspect-2/1'>
          <Spline scene='https://prod.spline.design/kZDDjO5HuC9GJUM2/scene.splinecode' />
          <div className='from-background absolute inset-x-0 -bottom-0.5 h-10 bg-linear-to-t to-transparent' />

          {showDots && (
            <MotionPreset
              fade
              delay={0.2}
              transition={{ duration: 0.5 }}
              inView={false}
              className='absolute top-32 left-1/2 -translate-x-1/2 hover:z-1 max-xl:hidden'
            >
              <div
                className={cn('group relative size-7.5 animate-pulse rounded-full bg-white/40 p-1', {
                  'animate-none': hoveredDot1
                })}
                onMouseEnter={() => {
                  setHoveredDot1(true)
                  setHoveredDot2(false)
                  setHoveredDot3(false)
                  setHoveredDot4(false)
                }}
                onMouseLeave={() => setHoveredDot1(false)}
              >
                <div className='size-5.5 rounded-full bg-white' />
                <div
                  className={cn(
                    'absolute top-4 left-4 -z-1',
                    hoveredDot1 ? 'inline-block' : 'hidden group-hover:inline-block'
                  )}
                >
                  <div className='relative'>
                    <InfoSvg className='text-border' isHovered={hoveredDot1} />
                    <motion.div
                      key={hoveredDot1 ? 'visible' : 'hidden'}
                      className='bg-background absolute top-25 right-5 w-full min-w-sm translate-x-full space-y-2.5 rounded-lg rounded-tl-4xl rounded-br-4xl border px-5 py-9 shadow-md [corner-bottom-right-shape:superellipse(0)] [corner-top-left-shape:superellipse(0)] before:absolute before:inset-0 before:bottom-1/4 before:left-1/6 before:-z-1 before:-translate-x-full before:-translate-y-[54%]'
                      initial={{ opacity: 0, scale: 0.95 }}
                      animate={hoveredDot1 ? { opacity: 1, scale: 1 } : { opacity: 0, scale: 0.95 }}
                      transition={{
                        duration: 0.6,
                        delay: 0.4,
                        ease: 'easeInOut'
                      }}
                    >
                      <h6 className='text-2xl font-medium'>Hears You, Live</h6>
                      <p className='text-muted-foreground mb-6'>
                        Real-time listening with live captions in English, Hinglish, Tamil, Telugu, Bengali and Marathi.
                        Talk over Vaani anytime and she stops to listen.
                      </p>
                      <MatterButton asChild>
                        <Link href='/chat'>
                          Learn more
                          <ArrowUpRightIcon />
                        </Link>
                      </MatterButton>
                    </motion.div>
                  </div>
                </div>
              </div>
            </MotionPreset>
          )}

          {showDots && (
            <MotionPreset
              fade
              delay={0.4}
              transition={{ duration: 0.5 }}
              inView={false}
              className='absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 hover:z-1 max-xl:hidden'
            >
              <div
                className={cn('group relative size-7.5 animate-pulse rounded-full bg-white/40 p-1 delay-500', {
                  'animate-none': hoveredDot2
                })}
                onMouseEnter={() => {
                  setHoveredDot2(true)
                  setHoveredDot1(false)
                  setHoveredDot3(false)
                  setHoveredDot4(false)
                }}
                onMouseLeave={() => setHoveredDot2(false)}
              >
                <div className='size-5.5 rounded-full bg-white' />

                <div
                  className={cn(
                    'absolute bottom-10 left-0 -z-1',
                    hoveredDot2 ? 'inline-block' : 'hidden group-hover:inline-block'
                  )}
                >
                  <div className='relative'>
                    <InfoSvg className='text-border -rotate-60' isHovered={hoveredDot2} />
                    <motion.div
                      key={hoveredDot2 ? 'visible' : 'hidden'}
                      className='bg-background absolute -top-25 right-5 w-full min-w-sm translate-x-full space-y-2.5 rounded-lg rounded-tl-4xl rounded-br-4xl border px-5 py-9 shadow-md [corner-bottom-right-shape:superellipse(0)] [corner-top-left-shape:superellipse(0)] before:absolute before:inset-0 before:top-1/4 before:left-1/6 before:-z-1 before:-translate-x-full'
                      initial={{ opacity: 0, scale: 0.95 }}
                      animate={hoveredDot2 ? { opacity: 1, scale: 1 } : { opacity: 0, scale: 0.95 }}
                      transition={{
                        duration: 0.5,
                        delay: 0.4,
                        ease: 'easeInOut'
                      }}
                    >
                      <h6 className='text-2xl font-medium'>Thinks With Tools</h6>
                      <p className='text-muted-foreground mb-6'>
                        One agent loop with 56 tools for your calendar, inbox, people, bills and trips, routed to the
                        right model by plain code at zero token cost.
                      </p>
                      <MatterButton asChild>
                        <Link href='/blog/a-zero-token-router'>
                          Learn more
                          <ArrowUpRightIcon />
                        </Link>
                      </MatterButton>
                    </motion.div>
                  </div>
                </div>
              </div>
            </MotionPreset>
          )}

          {showDots && (
            <MotionPreset
              fade
              delay={0.6}
              transition={{ duration: 0.5 }}
              inView={false}
              className='absolute top-[44%] left-[57%] -translate-x-1/2 -translate-y-1/2 hover:z-1 max-xl:hidden'
            >
              <div
                className={cn('group relative size-7.5 animate-pulse rounded-full bg-white/40 p-1 delay-700', {
                  'animate-none': hoveredDot3
                })}
                onMouseEnter={() => {
                  setHoveredDot3(true)
                  setHoveredDot1(false)
                  setHoveredDot2(false)
                  setHoveredDot4(false)
                }}
                onMouseLeave={() => setHoveredDot3(false)}
              >
                <div className='size-5.5 rounded-full bg-white' />

                <div
                  className={cn(
                    'absolute bottom-22.5 -left-15 -z-1',
                    hoveredDot3 ? 'inline-block' : 'hidden group-hover:inline-block'
                  )}
                >
                  <div className='relative'>
                    <InfoSvg className='text-border -rotate-90' isHovered={hoveredDot3} />
                    <motion.div
                      key={hoveredDot3 ? 'visible' : 'hidden'}
                      className='bg-background absolute top-20 right-20 w-full min-w-sm translate-x-full -translate-y-full space-y-2.5 rounded-lg rounded-tl-4xl rounded-br-4xl border px-5 py-9 shadow-md [corner-bottom-right-shape:superellipse(0)] [corner-top-left-shape:superellipse(0)] before:absolute before:inset-0 before:bottom-1/4 before:left-1/4 before:-z-1 before:-translate-x-full before:translate-y-full'
                      initial={{ opacity: 0, scale: 0.95 }}
                      animate={hoveredDot3 ? { opacity: 1, scale: 1 } : { opacity: 0, scale: 0.95 }}
                      transition={{
                        duration: 0.5,
                        delay: 0.4,
                        ease: 'easeInOut'
                      }}
                    >
                      <h6 className='text-2xl font-medium'>Acts Only With Your OK</h6>
                      <p className='text-muted-foreground mb-6'>
                        Every email and calendar change waits on a signed approval card, and every change can be undone.
                      </p>
                      <MatterButton asChild>
                        <Link href='/blog/every-write-needs-your-ok'>
                          Learn more
                          <ArrowUpRightIcon />
                        </Link>
                      </MatterButton>
                    </motion.div>
                  </div>
                </div>
              </div>
            </MotionPreset>
          )}

          {showDots && (
            <MotionPreset
              fade
              delay={0.8}
              transition={{ duration: 0.5 }}
              inView={false}
              className='absolute top-[77%] left-[54%] -translate-x-1/2 -translate-y-1/2 hover:z-1 max-xl:hidden'
            >
              <div
                className={cn('group size-7.5 animate-pulse rounded-full bg-white/40 p-1 delay-200', {
                  'animate-none': hoveredDot4
                })}
                onMouseEnter={() => {
                  setHoveredDot4(true)
                  setHoveredDot1(false)
                  setHoveredDot2(false)
                  setHoveredDot3(false)
                }}
                onMouseLeave={() => setHoveredDot4(false)}
              >
                <div className='size-5.5 rounded-full bg-white' />

                <div
                  className={cn(
                    'absolute -top-2 -left-10 -z-1',
                    hoveredDot4 ? 'inline-block' : 'hidden group-hover:inline-block'
                  )}
                >
                  <div className='relative'>
                    <InfoSvg className='text-border scale-60' isHovered={hoveredDot4} />
                    <motion.div
                      key={hoveredDot4 ? 'visible' : 'hidden'}
                      className='bg-background absolute -top-5 right-17 w-full min-w-sm translate-x-full space-y-2.5 rounded-lg rounded-tl-4xl rounded-br-4xl border px-5 py-9 shadow-md [corner-bottom-right-shape:superellipse(0)] [corner-top-left-shape:superellipse(0)] before:absolute before:inset-0 before:left-[30%] before:-z-1 before:-translate-x-full'
                      initial={{ opacity: 0, scale: 0.95 }}
                      animate={hoveredDot4 ? { opacity: 1, scale: 1 } : { opacity: 0, scale: 0.95 }}
                      transition={{
                        duration: 0.5,
                        delay: 0.3,
                        ease: 'easeIn'
                      }}
                    >
                      <h6 className='text-2xl font-medium'>Works While You&apos;re Away</h6>
                      <ul className='text-muted-foreground mb-6 list-disc pl-6'>
                        <li>Calls your iPhone each morning with a briefing.</li>
                        <li>Triages your inbox and drafts replies.</li>
                        <li>Briefs you before meetings and runs your routines.</li>
                      </ul>
                      <MatterButton asChild>
                        <Link href='/#use-cases'>
                          Learn more
                          <ArrowUpRightIcon />
                        </Link>
                      </MatterButton>
                    </motion.div>
                  </div>
                </div>
              </div>
            </MotionPreset>
          )}
        </div>
      </div>

      <div className='mx-auto flex max-w-7xl flex-1 flex-col justify-between gap-24 px-4 sm:px-6 lg:gap-31 lg:px-8'>
        <div className='grid grid-cols-1 items-center gap-4 sm:gap-6 md:grid-cols-2 lg:gap-8'>
          <MotionPreset
            component='h1'
            fade
            delay={3.9}
            transition={{ duration: 0.5 }}
            inView={false}
            className='line-clamp-3 text-2xl font-semibold sm:text-3xl lg:text-6xl'
          >
            <TextScramble delay={3.9}>Your Voice-First AI Assistant</TextScramble>
          </MotionPreset>

          <MotionPreset
            component='p'
            fade
            delay={4.75}
            transition={{ duration: 0.5 }}
            inView={false}
            className='text-muted-foreground text-base lg:text-xl'
          >
            Talk to Vaani in English, Hinglish or four more Indian languages. She runs your calendar and inbox, plans
            multi-step tasks, and never sends or changes anything without your OK.
          </MotionPreset>
        </div>

        <MotionPreset
          className='relative flex aspect-128/29 items-center'
          inView={false}
          motionProps={{
            initial: { opacity: 0 },
            animate: { opacity: [0, 1, 0.3, 1, 0.3, 1] },
            transition: { duration: 1.2, times: [0, 0.1, 0.3, 0.5, 0.7, 1], delay: 2.8 }
          }}
        >
          <Wordmark className='absolute inset-x-0 w-full' />
        </MotionPreset>

        <MotionPreset
          fade
          slide={{ direction: 'down' }}
          delay={5}
          transition={{ duration: 0.5 }}
          inView={false}
          className='flex items-start justify-between gap-6 overflow-hidden max-lg:z-2'
        >
          <div className='divide-border grid grid-cols-2 divide-x max-md:w-full'>
            <div className='space-y-5.5 p-4 pl-0 md:max-w-38'>
              <div className='space-y-1'>
                <h2>Languages</h2>
                <p className='text-muted-foreground text-sm font-light'>Hinglish and Indian scripts, by voice.</p>
              </div>
              <div className='flex items-center gap-2.5'>
                <LanguagesIcon className='size-6' />
                <span className='text-xl'>6 spoken</span>
              </div>
            </div>
            <div className='space-y-5.5 p-4 pr-0 md:max-w-38'>
              <div className='space-y-1'>
                <h2>Real-time</h2>
                <p className='text-muted-foreground text-sm font-light'>Live captions, barge-in, instant replies.</p>
              </div>
              <div className='flex items-center gap-2.5'>
                <AudioLinesIcon className='size-6' />
                <span className='text-xl'>~1.9s reply</span>
              </div>
            </div>
          </div>

          <div className='border-foreground relative grid size-42.5 place-content-center rounded-full border max-md:hidden'>
            <div className='border-foreground grid size-26.25 place-content-center rounded-full border'>
              <ArrowDownIcon className='z-10 size-18.25 stroke-[1.5]' />
            </div>
            <div className='absolute inset-0 w-full translate-y-1/2'>
              <SpinningText className='z-10' radius={6.375}>
                Scroll down ✦ Scroll down ✦ Scroll down ✦
              </SpinningText>
            </div>
          </div>
        </MotionPreset>
      </div>

      <FeatureSection />
    </section>
  )
}

export default HeroSection
