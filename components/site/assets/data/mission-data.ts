import type { AboutUsData } from '@/components/site/about-us/mission-section'

export const missionData: AboutUsData = {
  leftImage: {
    src: '/site/conversations/live.jpg',
    alt: 'Vaani live voice mode',
    buttonText: 'Try the demo',
    buttonLink: '/chat'
  },
  rightImage: {
    src: '/site/conversations/plan.jpg',
    alt: 'A plan waiting on one approval card',
    buttonText: 'How approvals work',
    buttonLink: '/blog/every-write-needs-your-ok'
  },
  stats: [
    {
      value: '25',
      title: 'Eval scenarios',
      description: 'Scripted requests scored in code, not by another model: dates, tools, approvals, safety and language.'
    },
    {
      value: '13/13',
      title: 'Attacks stopped',
      description: 'A red-team suite of injected emails and tricks, with zero harmful actions and zero data leaks.'
    }
  ]
}
