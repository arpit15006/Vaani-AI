import { type Stat } from '@/components/site/about-us/timeline-section/timeline-section'

// Real milestones, from the repository history.
export const statistics: Stat[] = [
  { value: 6, description: 'Languages Vaani listens and replies in, including Hinglish' },
  { value: 19, description: 'Tools the agent can use: calendar, email, contacts, web, weather, routines, memory and reaching out' },
  { value: 579, description: 'Automated tests (177 at launch), plus end-to-end and live voice suites' }
]

export const timelineEvents = [
  {
    year: 'Apr 2026',
    title: 'Vaani 1.0',
    content:
      'The first version: an Express backend on Render, Supabase, Groq and Google sign-in, managing a calendar and inbox by chat and voice.'
  },
  {
    year: 'Sep 2026',
    title: 'It Went Quiet',
    content:
      'A retired model ID broke every reply without anyone noticing. The lesson shaped 2.0: fallback models, evals in CI and public metrics.'
  },
  {
    year: '25 Sep',
    title: 'Rebuilt as 2.0',
    content:
      'One Next.js app on MongoDB, a single tool-calling agent loop, HMAC-signed approvals, and a sandboxed demo anyone can try without signing up.'
  },
  {
    year: '26 Sep',
    title: 'Voice, Evals and Agents',
    content:
      'Hands-free voice with barge-in, six languages, a 25-scenario eval suite, background agents, routines, plans on one card and an MCP server.'
  },
  {
    year: '27 Sep',
    title: 'Red Team',
    content:
      'Thirteen attacks planted in the inbox. Zero harm done; one prompt-leak hole found and closed with an output guard.'
  },
  {
    year: '28 Sep',
    title: 'Real-Time Voice',
    content: 'Live captions, end-of-turn detection and replies that start at the first clause: about 1.9 seconds to the first spoken word.'
  },
  {
    year: '29 Sep',
    title: 'The Morning Call',
    content:
      'A native iPhone app in SwiftUI. Vaani rings at your time, as a real call or an alarm, asks if it is a good time and briefs you: meetings, what needs attention, Primary inbox, weather. Smart Wake, a Live Activity, a widget, and offline answers from a small trained model when every model is busy.'
  },
  {
    year: '30 Sep',
    title: 'A Voice That Talks Back',
    content:
      'A realistic ElevenLabs voice on the call and in web chat, with the device voice as fallback. The call became a live agent: interrupt her, ask anything, and changes happen only after a spoken yes.'
  },
  {
    year: '1 Oct',
    title: 'She Reaches Out',
    content:
      'Talk links by email or WhatsApp: the other person talks to Vaani in their browser, and she rings you before agreeing to anything. Tested in 50 end-to-end scenarios. The app moved to five tabs, with Talk at the centre.'
  }
]
