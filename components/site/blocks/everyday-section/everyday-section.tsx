import { ArrowUpRightIcon, BellRing, CalendarSync, Car, ClipboardList, Gift, Handshake, IndianRupee, MessagesSquare, Mic, Reply, TrainFront, Wallet } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'

import Link from 'next/link'

// Component Imports
import { MatterButton } from '@/components/site/ui/matter-button'
import { MotionPreset } from '@/components/site/ui/motion-preset'
import { TextShimmer } from '@/components/site/blocks/text-shimmer'

type Feature = { icon: LucideIcon; title: string; say: string; does: string }

// The everyday things Vaani takes off your plate. Each one is a real flow in the app today: what you'd say, and what happens.
const groups: { title: string; note: string; features: Feature[] }[] = [
  {
    title: 'Your day',
    note: 'When plans change, one sentence fixes the calendar.',
    features: [
      {
        icon: CalendarSync,
        title: 'Moves the whole day',
        say: 'I’m sick today, move everything.',
        does: 'Every meeting gets a new time that fits, on one card. One tap, and an Undo.'
      },
      {
        icon: ClipboardList,
        title: 'Preps you before meetings',
        say: 'In 15 minutes: Design review',
        does: 'Who’s coming, your last email with them, and what’s still pending between you.'
      },
      {
        icon: Car,
        title: 'Tells you when to leave',
        say: 'Leave by 9:10 for Dinner with Ananya',
        does: 'The drive worked out with traffic on your iPhone. Tap for directions.'
      }
    ]
  },
  {
    title: 'Your people',
    note: 'She keeps in touch, so nothing falls through.',
    features: [
      {
        icon: MessagesSquare,
        title: 'Reaches people for you',
        say: 'Ask Rahul if 4 works, and find a time with Priya next week.',
        does: 'They get a link and talk to Vaani. She reports back and books it after your yes.'
      },
      {
        icon: Reply,
        title: 'Follows up when nobody replies',
        say: 'No reply from Rahul in 3 days',
        does: 'A short, polite follow-up is ready. Send it with one tap, or let it go.'
      },
      {
        icon: Gift,
        title: 'Remembers birthdays and old friends',
        say: 'Keep in touch with Mom every two weeks.',
        does: 'A wish, or a hello, ready on WhatsApp on the day. You just tap Send.'
      }
    ]
  },
  {
    title: 'Money and errands',
    note: 'Read from your inbox, so you never have to dig.',
    features: [
      {
        icon: Wallet,
        title: 'Bills before they’re due',
        say: 'HDFC bill, ₹4,200, due tomorrow',
        does: 'Spotted in your inbox and settled when the receipt comes. Renewals flagged before they charge.'
      },
      {
        icon: IndianRupee,
        title: 'Splits the bill',
        say: 'Split dinner ₹2,400 with Priya and Rahul.',
        does: '₹800 each, and a WhatsApp message to each with your UPI ID and a pay link.'
      },
      {
        icon: TrainFront,
        title: 'Keeps your tickets',
        say: 'What’s my PNR?',
        does: 'Trains, flights and shows from your email: seat, PNR, and a nudge before it leaves with what to take.'
      }
    ]
  },
  {
    title: 'Remembers for you',
    note: 'What was said, and who promised what.',
    features: [
      {
        icon: Mic,
        title: 'Takes the meeting notes',
        say: 'What did we decide about the launch?',
        does: 'Record the meeting in the room: a summary, decisions and who does what, searchable later.'
      },
      {
        icon: Handshake,
        title: 'Tracks promises',
        say: 'Rahul said he’d send the designs by Friday.',
        does: 'Reminded on the day, and a nudge to Rahul waits for your OK if he’s late.'
      },
      {
        icon: BellRing,
        title: 'Reminds you at the right moment',
        say: 'Remind me to buy milk when I get home.',
        does: 'At a time, every day, or when you reach a place. Done and Snooze right on the notification.'
      }
    ]
  }
]

const EverydaySection = () => {
  return (
    <section id='everyday' className='py-8 sm:py-16 lg:py-24'>
      <div className='mx-auto flex max-w-7xl flex-col gap-12 px-4 sm:px-6 md:gap-16 lg:px-8'>
        <div className='grid grid-cols-1 gap-6 md:grid-cols-2 md:items-end xl:gap-24'>
          <div className='space-y-4'>
            <MotionPreset fade blur slide={{ direction: 'down', offset: 50 }} transition={{ duration: 0.7 }}>
              <TextShimmer className='font-medium uppercase' duration={1.75}>
                What she does for you
              </TextShimmer>
            </MotionPreset>
            <MotionPreset
              component='h2'
              className='text-2xl font-medium text-balance sm:text-3xl lg:text-4xl'
              fade
              blur
              delay={0.3}
              slide={{ direction: 'down', offset: 50 }}
              transition={{ duration: 0.7 }}
            >
              The Small Things, Handled
            </MotionPreset>
          </div>
          <MotionPreset
            component='p'
            className='text-muted-foreground text-lg text-pretty'
            fade
            blur
            delay={0.5}
            slide={{ direction: 'down', offset: 50 }}
            transition={{ duration: 0.7 }}
          >
            Bills, birthdays, follow-ups, tickets, who promised what. Vaani keeps track of what slips through the cracks
            and tells you at the right moment. Nothing goes out without your OK.
          </MotionPreset>
        </div>

        <div className='grid grid-cols-1 gap-x-8 gap-y-14 md:grid-cols-2 xl:gap-x-12'>
          {groups.map((group, g) => (
            <div key={group.title} className='flex flex-col gap-5'>
              <MotionPreset
                className='flex items-baseline justify-between gap-4 border-b pb-3'
                fade
                blur
                slide={{ direction: 'down', offset: 30 }}
                delay={0.1}
                transition={{ duration: 0.6 }}
              >
                <h3 className='text-xl font-medium'>{group.title}</h3>
                <span className='text-muted-foreground hidden text-right text-sm sm:block'>{group.note}</span>
              </MotionPreset>
              <ul className='flex flex-col gap-3'>
                {group.features.map((f, i) => (
                  <MotionPreset
                    key={f.title}
                    component='li'
                    className='group bg-card hover:border-foreground/20 flex gap-4 rounded-2xl border p-4 transition-colors duration-300 sm:p-5'
                    fade
                    blur
                    slide={{ direction: 'down', offset: 30 }}
                    delay={0.15 + i * 0.08 + (g % 2) * 0.05}
                    transition={{ duration: 0.6 }}
                  >
                    <span className='bg-muted text-foreground flex size-10 shrink-0 items-center justify-center rounded-xl'>
                      <f.icon className='size-5' aria-hidden='true' />
                    </span>
                    <div className='min-w-0 space-y-2.5'>
                      <h4 className='text-base font-medium'>{f.title}</h4>
                      <p className='bg-muted w-fit max-w-full rounded-2xl rounded-bl-sm px-3 py-1.5 text-sm'>
                        <span className='sr-only'>For example: </span>“{f.say}”
                      </p>
                      <p className='text-muted-foreground text-sm'>{f.does}</p>
                    </div>
                  </MotionPreset>
                ))}
              </ul>
            </div>
          ))}
        </div>

        <MotionPreset
          className='flex flex-col gap-5 border-t pt-8 sm:flex-row sm:items-center sm:justify-between'
          fade
          blur
          slide={{ direction: 'down', offset: 30 }}
          transition={{ duration: 0.6 }}
        >
          <p className='text-muted-foreground max-w-2xl text-sm text-pretty'>
            In English, Hinglish and Hindi, by voice or text, on the web and the iPhone. Worked out by code wherever it
            can be, so it stays fast and free.
          </p>
          <MatterButton asChild>
            <Link href='/chat'>
              Try it now <ArrowUpRightIcon />
            </Link>
          </MatterButton>
        </MotionPreset>
      </div>
    </section>
  )
}

export default EverydaySection
