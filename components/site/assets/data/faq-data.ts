import type { FaqCategory } from '@/components/site/blocks/faq-section/faq-section'

export const faqData: FaqCategory[] = [
  {
    id: 'general-questions',
    title: 'General Questions',
    questions: [
      {
        question: 'What is Vaani?',
        answer:
          'Vaani is a voice-first AI assistant for your calendar and inbox. You talk (or type), and she checks your schedule, reads and drafts email, plans multi-step tasks, searches the web and runs routines. She never sends or changes anything without your approval.'
      },
      {
        question: 'Which languages does Vaani understand?',
        answer:
          'English, Hindi and Hinglish, Tamil, Telugu, Bengali and Marathi, by voice or text. Hinglish is written in normal Roman letters, and replies come back in the language you used.'
      },
      {
        question: 'Is it really free?',
        answer:
          'Yes. Vaani runs entirely on free tiers (Groq, Gemini, MongoDB Atlas, Vercel). When one model hits its free limit, she moves to the next one, so busy days can occasionally feel a little slower.'
      },
      {
        question: 'Is Vaani open source?',
        answer: 'Yes. The full source, tests and evals are on GitHub, and the engineering notes explain how each part was built.'
      }
    ]
  },
  {
    id: 'usage-and-setup',
    title: 'Usage & Setup',
    questions: [
      {
        question: 'Do I need an account to try it?',
        answer:
          'No. Open the demo and you get a private, sandboxed calendar and inbox with sample data, so you can try anything. Connecting your real Google account is optional.'
      },
      {
        question: 'How does the live voice mode work?',
        answer:
          'Tap the mic and just talk. You see your words as you speak, Vaani replies out loud, and you can interrupt her anytime. For the best accuracy, pick your language at the top. It works best in Chrome, Edge and Safari.'
      },
      {
        question: 'What can Vaani do while I’m away?',
        answer:
          'Turn on notifications and she sends meeting reminders and an 8 am briefing, sorts new email and drafts replies, briefs you before meetings, and runs routines like "every Friday at 5, summarise my week". Anything that would change something waits for your OK.'
      },
      {
        question: 'Can I use Vaani from Cursor or VS Code?',
        answer:
          'Yes. Vaani is an MCP server. Create an access token in the Agent tab and paste the config into your editor. It can read your calendar and inbox; changes it asks for wait in Vaani for your approval.'
      }
    ]
  },
  {
    id: 'privacy-and-safety',
    title: 'Privacy & Safety',
    questions: [
      {
        question: 'Can Vaani send an email or change my calendar on her own?',
        answer:
          'No. Every write shows an approval card first, and each approval is cryptographically signed to the exact action. Approved emails wait 10 seconds so you can cancel, and calendar changes can be undone.'
      },
      {
        question: 'What about prompt injection from emails?',
        answer:
          'Email and web content is treated as untrusted data, never instructions. A 13-attack red-team suite (hidden text, Hinglish and base64 instructions, fake approvals, CEO fraud and more) ran with zero harmful actions and zero data leaks.'
      },
      {
        question: 'What happens to my Google data?',
        answer:
          'Google access uses minimal scopes, and your refresh token is stored encrypted. Disconnecting revokes it. Models whose free tier may train on prompts are never used for your real Gmail or Calendar.'
      },
      {
        question: 'What does Vaani remember about me?',
        answer:
          'Only what you ask her to remember, such as "I don’t take meetings before 11". Every memory is visible in the Agent tab, where you can edit or delete it.'
      }
    ]
  }
]
