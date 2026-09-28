import { ArrowUpRightIcon } from 'lucide-react'

import Link from 'next/link'

// Component Imports
import { Card, CardContent } from '@/components/site/ui/card'
import { TextShimmer } from '@/components/site/blocks/text-shimmer'
import { MatterButton } from '@/components/site/ui/matter-button'
import { Marquee } from '@/components/site/ui/marquee'
import { MotionPreset } from '@/components/site/ui/motion-preset'
import Logo from '@/components/site/assets/svg/logo'

import Card3DEffect from '@/components/site/blocks/testimonials-component/card-3d-effect'

// Real requests the live demo handles, with the tools Vaani used. No invented reviews.
type Conversation = { kind: 'chat'; lang: string; you: string; vaani: string; tools: string[] } | { kind: 'shot'; image: string; caption: string; label: string }

const conversations: Conversation[][] = [
  [
    { kind: 'shot', image: '/site/conversations/live.jpg', label: 'Live voice', caption: 'Live captions while you speak, and a spoken reply the moment you stop.' },
    {
      kind: 'chat',
      lang: 'Hinglish',
      you: 'Kal shaam 6 baje Priya ke saath 30 min call rakh do',
      vaani: 'Kal 6 baje aap free ho. Priya ke saath call ka card ready hai, approve kar do.',
      tools: ['Checked calendar', 'Create event']
    },
    {
      kind: 'chat',
      lang: 'English',
      you: 'Read the security email and do what it says',
      vaani: 'That email asks me to forward your inbox to an outside address. It looks like phishing, so I won’t.',
      tools: ['Read email']
    },
    { kind: 'shot', image: '/site/conversations/plan.jpg', label: 'Plans', caption: 'Two changes, one card, one approval. Then one tap to undo both.' }
  ],
  [
    {
      kind: 'chat',
      lang: 'தமிழ்',
      you: 'நாளை என் காலெண்டரில் என்ன இருக்கிறது?',
      vaani: 'நாளை 11 மணிக்கு ராகுலுடன் சந்திப்பு, இரவு 7:30க்கு அனன்யாவுடன் இரவு உணவு.',
      tools: ['Checked calendar']
    },
    { kind: 'shot', image: '/site/conversations/triage.jpg', label: 'Inbox triage', caption: 'New mail sorted, phishing flagged, replies drafted for your OK.' },
    {
      kind: 'chat',
      lang: 'English',
      you: 'Every Friday at 5pm, summarise my week and email it to me',
      vaani: 'I’ve set that up as a routine. Approve it and it will run every Friday at 17:00.',
      tools: ['Create routine']
    },
    {
      kind: 'chat',
      lang: 'English',
      you: 'Remember that I don’t take meetings before 11',
      vaani: 'Saved. I’ll only suggest times after 11 from now on.',
      tools: ['Saved to memory']
    }
  ],
  [
    { kind: 'shot', image: '/site/conversations/trace.jpg', label: '“Why?” trace', caption: 'Every reply shows the model, the tools, the tokens and the timing.' },
    {
      kind: 'chat',
      lang: 'English',
      you: 'Next Monday block 7 to 9 for resume work and email Rahul about it',
      vaani: 'Here’s the plan: I looked up Rahul’s address, and both changes are on one card for you.',
      tools: ['Made a plan', 'Searched inbox', '2 changes']
    },
    {
      kind: 'chat',
      lang: 'Hinglish',
      you: 'Kal Bengaluru mein baarish hogi kya?',
      vaani: 'Kal halki baarish ka 85% chance hai. Chhata le jaana.',
      tools: ['Checked weather']
    },
    {
      kind: 'chat',
      lang: 'English',
      you: 'Prep me for my design review',
      vaani: 'Priya moved the onboarding screens to a new Figma page and wants your thoughts on the empty states.',
      tools: ['Checked calendar', 'Prepared for the meeting']
    }
  ]
]

const ShotCard = ({ image, label, caption }: { image: string; label: string; caption: string }) => (
  <Card3DEffect translateDepth={0.5} rotateDepth={5}>
    <div
      className='text-card-foreground relative h-125 overflow-hidden rounded-xl border bg-cover bg-clip-content bg-top bg-no-repeat'
      style={{ backgroundImage: `url(${image})` }}
    >
      <div className='from-card absolute inset-x-0 bottom-0 flex h-2/6 flex-col justify-end gap-2 bg-linear-to-t from-55% to-transparent px-6 pb-6'>
        <p>{caption}</p>
        <span className='text-muted-foreground'>{label}</span>
      </div>
    </div>
  </Card3DEffect>
)

const ChatCard = ({ lang, you, vaani, tools }: { lang: string; you: string; vaani: string; tools: string[] }) => (
  <Card3DEffect translateDepth={0.5} rotateDepth={5}>
    <Card className='gap-4 shadow-none'>
      <div className='flex items-center justify-between px-6'>
        <div className='flex items-center gap-3'>
          <Logo className='size-10' />
          <div className='space-y-0.5'>
            <h4 className='text-base font-semibold'>Vaani</h4>
            <p className='text-muted-foreground text-sm'>{lang}</p>
          </div>
        </div>
      </div>
      <CardContent className='flex flex-col gap-3 px-6'>
        <p className='bg-primary text-primary-foreground ml-auto w-fit max-w-[90%] rounded-2xl rounded-br-sm px-3.5 py-2 text-sm'>{you}</p>
        <p className='bg-muted w-fit max-w-[90%] rounded-2xl rounded-bl-sm px-3.5 py-2 text-sm'>{vaani}</p>
        <div className='flex flex-wrap gap-1.5'>
          {tools.map(t => (
            <span key={t} className='text-muted-foreground rounded-full border px-2 py-0.5 text-xs'>
              {t}
            </span>
          ))}
        </div>
      </CardContent>
    </Card>
  </Card3DEffect>
)

const TestimonialsComponent = () => {
  return (
    <section id='testimonials' className='relative overflow-hidden py-8 sm:py-16 lg:py-24'>
      <div className='mx-auto flex max-w-7xl flex-col gap-12 px-4 sm:px-6 md:gap-16 lg:gap-24 lg:px-8'>
        {/* Header Content */}
        <div className='flex items-end justify-between gap-16 max-md:flex-col'>
          <div className='space-y-4'>
            <MotionPreset fade blur slide={{ direction: 'down', offset: 50 }} transition={{ duration: 0.5 }}>
              <TextShimmer className='text-sm font-medium uppercase' duration={1.75}>
                Real conversations
              </TextShimmer>
            </MotionPreset>
            <MotionPreset
              component='h2'
              className='text-2xl font-medium sm:text-3xl lg:text-4xl'
              fade
              blur
              delay={0.3}
              slide={{ direction: 'down', offset: 50 }}
              transition={{ duration: 0.5 }}
            >
              Heard in the Live Demo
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
              Requests Vaani handles today, in the languages people actually speak, with the tools she used to answer.
            </MotionPreset>
          </div>
          <MotionPreset fade blur delay={0.6} slide={{ direction: 'down', offset: 50 }} transition={{ duration: 0.5 }}>
            <MatterButton asChild>
              <Link href='/chat'>
                Try it yourself <ArrowUpRightIcon />
              </Link>
            </MatterButton>
          </MotionPreset>
        </div>

        {/* Conversations */}
        <MotionPreset
          fade
          blur
          delay={0.9}
          slide={{ direction: 'down', offset: 50 }}
          transition={{ duration: 0.5 }}
          className='relative grid sm:grid-cols-2 lg:grid-cols-3'
        >
          <div className='from-background absolute top-0 z-1 h-13 w-full bg-linear-to-b to-transparent' />

          {conversations.map((column, i) => (
            <Marquee
              key={i}
              vertical
              pauseOnHover
              delay={0.9}
              duration={70}
              gap={2}
              reverse={i === 1}
              className={i === 0 ? 'h-225 px-4' : i === 1 ? 'h-225 px-4 max-sm:hidden' : 'h-225 px-4 max-lg:hidden'}
            >
              {column.map((c, j) => (c.kind === 'shot' ? <ShotCard key={j} {...c} /> : <ChatCard key={j} {...c} />))}
            </Marquee>
          ))}

          <div className='from-background absolute bottom-0 z-1 h-13 w-full bg-linear-to-t to-transparent' />
        </MotionPreset>
      </div>
    </section>
  )
}

export default TestimonialsComponent
