import { type Stat } from '@/components/site/about-us/timeline-section/timeline-section'

// Real milestones, from the repository history.
export const statistics: Stat[] = [
  { value: 6, description: 'Languages Vaani listens and replies in, including Hinglish' },
  { value: 18, description: 'Tools the agent can use across calendar, email, web and routines' },
  { value: 177, description: 'Unit tests, plus Playwright end-to-end and live voice suites' }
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
  }
]
