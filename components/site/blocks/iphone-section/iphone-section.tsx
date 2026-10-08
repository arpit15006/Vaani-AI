import { ArrowUpRightIcon } from 'lucide-react'

import Link from 'next/link'

// Component Imports
import { Card, CardContent } from '@/components/site/ui/card'
import { MatterButton } from '@/components/site/ui/matter-button'
import { MotionPreset } from '@/components/site/ui/motion-preset'
import { NumberTicker } from '@/components/site/ui/number-ticker'
import { TextShimmer } from '@/components/site/blocks/text-shimmer'
import Card3DEffect from '@/components/site/blocks/testimonials-component/card-3d-effect'

// What shipped after the site went up on 28 Sep. Every line is something the app does today.
const releases = [
  {
    date: '29 Sep',
    title: 'The morning call',
    description:
      'Vaani rings at the time you choose, as a real call or an alarm, and briefs you: meetings, what needs attention, your Primary inbox and the weather.'
  },
  {
    date: '29 Sep',
    title: 'A native iPhone app',
    description:
      'Built in SwiftUI, with a lock-screen Live Activity, a home-screen widget, Smart Wake for early meetings and your past briefings kept on the phone.'
  },
  {
    date: '30 Sep',
    title: 'A voice that talks back',
    description:
      'A realistic voice on the call and in web chat. Interrupt her, ask anything; she makes a change only after you say yes.'
  },
  {
    date: '1 Oct',
    title: 'She reaches out for you',
    description:
      'By email, WhatsApp or both, with a link the other person taps to talk to Vaani in their browser. She never agrees to anything for you.'
  },
  {
    date: '1 Oct',
    title: 'Talk, at the centre',
    description: 'Five tabs: Today, Briefings, Talk, People and Settings. Talk by voice or chat, with approvals in the app.'
  }
]

// An example of how a morning call goes, step by step, as the app runs it.
const call: { from: 'vaani' | 'you'; text: string }[] = [
  { from: 'vaani', text: 'Good morning, Arpit. Is this a good time?' },
  { from: 'you', text: 'Haan, bolo.' },
  { from: 'vaani', text: 'Quick, the usual, or all the details?' },
  { from: 'you', text: 'Quick.' },
  {
    from: 'vaani',
    text: 'Three meetings today, the first at 10 with Priya. One email needs you, from Rahul. Light rain after 4.'
  },
  { from: 'you', text: 'Move my 4 PM to 5.' },
  { from: 'vaani', text: 'Move Interview prep to 5 PM? Say yes and it’s done.' },
  { from: 'you', text: 'Yes.' }
]

const stats = [
  { value: 1026, label: 'Automated tests' },
  { value: 56, label: 'Agent tools' },
  { value: 6, label: 'Languages' },
  { value: 50, label: 'Reach-out scenarios tested' }
]

const IphoneSection = () => {
  return (
    <section id='iphone' className='py-8 sm:py-16 lg:py-24'>
      <div className='mx-auto flex max-w-7xl flex-col gap-12 px-4 sm:px-6 md:gap-16 lg:gap-24 lg:px-8'>
        <div className='grid grid-cols-1 gap-12 md:grid-cols-2 xl:gap-24'>
          {/* Left: header and what shipped */}
          <div className='flex flex-col gap-9'>
            <div className='space-y-4'>
              <MotionPreset fade blur slide={{ direction: 'down', offset: 50 }} transition={{ duration: 0.7 }}>
                <TextShimmer className='font-medium uppercase' duration={1.75}>
                  New since launch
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
                Vaani Calls You Now
              </MotionPreset>
              <MotionPreset
                component='p'
                className='text-muted-foreground text-lg'
                fade
                blur
                delay={0.6}
                slide={{ direction: 'down', offset: 50 }}
                transition={{ duration: 0.7 }}
              >
                A native iPhone app, a morning call you can talk back to, and an assistant that can reach people for you,
                all shipped in the days after this site went up.
              </MotionPreset>
            </div>

            <ul className='divide-border divide-y border-y'>
              {releases.map((item, index) => (
                <MotionPreset
                  key={item.title}
                  component='li'
                  className='flex gap-5 py-5'
                  fade
                  blur
                  delay={0.7 + index * 0.08}
                  slide={{ direction: 'down', offset: 30 }}
                  transition={{ duration: 0.6 }}
                >
                  <span className='text-muted-foreground w-14 shrink-0 pt-0.5 font-[family-name:var(--font-geist-mono)] text-sm'>
                    {item.date}
                  </span>
                  <div className='space-y-1'>
                    <h3 className='text-xl font-medium'>{item.title}</h3>
                    <p className='text-muted-foreground'>{item.description}</p>
                  </div>
                </MotionPreset>
              ))}
            </ul>
          </div>

          {/* Right: how a morning call goes */}
          <MotionPreset
            fade
            blur
            delay={0.4}
            slide={{ direction: 'down', offset: 50 }}
            transition={{ duration: 0.7 }}
            className='md:sticky md:top-28 md:self-start'
          >
            <Card3DEffect translateDepth={0.5} rotateDepth={4}>
              <Card className='gap-5 shadow-none'>
                <div className='flex items-center justify-between gap-4 px-6'>
                  <div className='flex items-center gap-3'>
                    <span className='vaani-orb size-10 shrink-0 rounded-full' aria-hidden='true' />
                    <div className='space-y-0.5'>
                      <h3 className='text-base font-semibold'>Vaani</h3>
                      <p className='text-muted-foreground text-sm'>Morning call · on your iPhone</p>
                    </div>
                  </div>
                  <span className='text-muted-foreground rounded-full border px-2.5 py-0.5 font-[family-name:var(--font-geist-mono)] text-xs'>
                    07:00
                  </span>
                </div>
                <CardContent className='flex flex-col gap-3 px-6'>
                  {call.map((line, index) => (
                    <p
                      key={index}
                      className={
                        line.from === 'you'
                          ? 'bg-primary text-primary-foreground ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-sm px-3.5 py-2 text-sm'
                          : 'bg-muted w-fit max-w-[85%] rounded-2xl rounded-bl-sm px-3.5 py-2 text-sm'
                      }
                    >
                      {line.text}
                    </p>
                  ))}
                  <div className='flex flex-wrap gap-1.5 pt-1'>
                    {['Checked calendar', 'Primary inbox', 'Weather', 'Moved after your yes'].map(t => (
                      <span key={t} className='text-muted-foreground rounded-full border px-2 py-0.5 text-xs'>
                        {t}
                      </span>
                    ))}
                  </div>
                  <p className='text-muted-foreground border-t pt-4 text-sm'>
                    Not a good time? She asks when, and rings back later with a fresh briefing.
                  </p>
                </CardContent>
              </Card>
            </Card3DEffect>
          </MotionPreset>
        </div>

        {/* Numbers now */}
        <div className='flex flex-col gap-8 md:flex-row md:items-end md:justify-between'>
          <div className='grid grid-cols-2 gap-y-6 sm:grid-cols-4 sm:divide-x'>
            {stats.map((stat, index) => (
              <MotionPreset
                key={stat.label}
                className='flex flex-col gap-1 sm:px-6 sm:first:pl-0'
                fade
                blur
                slide={{ direction: 'down', offset: 50 }}
                delay={0.2 + index * 0.15}
                transition={{ duration: 0.7 }}
              >
                <span className='text-3xl font-semibold lg:text-4xl'>
                  <NumberTicker startValue={0} value={stat.value} delay={0.3 + index * 0.15} />
                </span>
                <span className='text-muted-foreground text-sm'>{stat.label}</span>
              </MotionPreset>
            ))}
          </div>

          <MotionPreset fade blur delay={0.6} slide={{ direction: 'down', offset: 50 }} transition={{ duration: 0.7 }}>
            <MatterButton asChild>
              <Link href='/about-us#timeline'>
                See the timeline <ArrowUpRightIcon />
              </Link>
            </MatterButton>
          </MotionPreset>
        </div>
      </div>
    </section>
  )
}

export default IphoneSection
