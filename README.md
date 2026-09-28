

https://github.com/user-attachments/assets/c7f1a247-617f-414b-a33d-d7b1d59c39a0

<div align="center">

<img src="public/icon-192.png" alt="Vaani logo" width="72" />

# Vaani

**A voice-first AI assistant for your calendar and inbox.**<br/>
It reads and plans on its own, speaks English, Hinglish and four Indian languages,<br/>
and never sends or changes anything until you approve it.

[**Live demo**](https://vaani-ai-pi.vercel.app/chat) · [**Live metrics**](https://vaani-ai-pi.vercel.app/metrics) · [**Engineering notes**](https://vaani-ai-pi.vercel.app/blog) · [**Architecture**](docs/ARCHITECTURE.md)

![Next.js](https://img.shields.io/badge/Next.js_16-000?logo=nextdotjs&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)
![MongoDB](https://img.shields.io/badge/MongoDB_Atlas-47A248?logo=mongodb&logoColor=white)
![Vercel AI SDK](https://img.shields.io/badge/Vercel_AI_SDK-000?logo=vercel&logoColor=white)
![Tests](https://img.shields.io/badge/tests-225_passing-2ea44f)

</div>

---

## Demo

<!--
  Demo video. With YouTube (unlisted is fine), swap in your video ID in both places:
    <a href="https://www.youtube.com/watch?v=VIDEO_ID">
      <img src="https://img.youtube.com/vi/VIDEO_ID/maxresdefault.jpg" alt="Watch the Vaani demo" width="820" />
    </a>
  To play it inside this page instead, edit on GitHub, drag in an .mp4 (about 10 MB max
  on free accounts) and put the link GitHub gives you on its own line here.
-->

<div align="center">
  <a href="https://vaani-ai-pi.vercel.app/chat">
    <img src="public/site/og-image.png" alt="Watch the Vaani demo" width="820" />
  </a>
  <p><sub>▶ 2-minute walkthrough: a Hinglish voice request, one-card approval, undo, and the "Why?" trace.</sub></p>
</div>

No signup needed: every visitor gets a private sandboxed calendar and inbox, or can connect a real Google account.

## Highlights

- **Real-time voice.** Live captions while you speak, interruptions mid-sentence, and about 2 s from when you stop talking to her first word. It runs on free, browser-native speech recognition, with Whisper as a fallback.
- **Human in the loop by design.** Every email and calendar change stops at an approval card. Approvals are HMAC-signed, emails wait 10 s so you can cancel, and every change can be undone.
- **Understands misheard names.** A phonetic matcher and a contacts directory built from Google Contacts turn "Uttarj" into *Utkarsh*: **20/20 mishearings resolved, 0/22 false corrections**. It learns a new spelling once you confirm it.
- **An agent that works in the background.** Inbox triage with drafted replies, meeting prep briefs, recurring routines, and an **MCP server** so Cursor or VS Code can use it. All of it proposes changes; nothing runs without you.
- **Measured, not claimed.** 25 scripted evals and a **13-attack red-team suite: 0 harmful actions, 0 leaks**. A public `/metrics` page shows real latency and token use from every turn.
- **Built for $0.** Groq, Gemini and MongoDB free tiers. A zero-token router and tool selection cut tokens per turn by **26%**, and a fallback chain rides out rate limits.

## What it does

| | |
|---|---|
| 🗓️ **Calendar** | "Kal shaam 6 baje Priya ke saath call rakh do". Finds free slots, warns about clashes, undoes changes |
| ✉️ **Email** | Reads, triages and drafts. Designed HTML emails sent *on behalf of* the user, to one or several people |
| 🧭 **Plans** | "Block Monday 7–9 and email Rahul about it" becomes one card with one approval and "Undo all" |
| 🔔 **Proactive** | Installable PWA with meeting reminders and an 8 am briefing via Web Push |
| 🧠 **Memory & context** | Remembers what you ask it to, tracks the task in progress, keeps long chats on track |
| 🌐 **Languages** | English, Hinglish, Hindi, Tamil, Telugu, Bengali and Marathi, typed or spoken |
| 🔍 **"Why?" trace** | Every reply opens a timeline of model calls, tools, tokens, fallbacks and approval pauses |

## Architecture

```mermaid
flowchart LR
  U[Browser<br/>voice + chat] -- newest message --> R[Next.js route]
  R --> A[Agent loop<br/>AI SDK streamText]
  A <--> M[Model router<br/>Groq → Gemini fallback]
  A -- reads --> W[Workspace<br/>demo sandbox or Google]
  A -- writes --> P[Signed approval card]
  P -- user approves --> W
  R <--> D[(MongoDB Atlas)]
  C[Cron · MCP clients] -- proposals --> D
```

- **The server owns all state.** The browser sends only its newest message, and history, sandbox and approvals live in MongoDB.
- **One `Workspace` interface.** It backs both the sandbox and real Google Calendar, Gmail and Contacts, so the agent never knows the difference.
- **Four ways in, one safety model.** Chat, routines, background triage and MCP clients share the same tools. Outside the live chat, every write becomes a proposal you approve.

Deep dive: security model, MongoDB design, voice pipeline and free-tier engineering in **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)**.

## Tech stack

| Layer | Choice |
|---|---|
| App | Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS v4 |
| Agent | Vercel AI SDK 7: tool calling, signed tool approvals, streaming |
| Models | Groq `gpt-oss-120b` / `gpt-oss-20b` / Qwen, falling back to Gemini Flash-Lite; Whisper for speech |
| Data | MongoDB Atlas (15+ collections with TTL indexes, atomic exactly-once jobs) |
| Integrations | Google OAuth (PKCE): Calendar, Gmail, People API · Web Push (VAPID) · MCP server · Tavily |
| Quality | Vitest (225 tests, in-memory MongoDB) · Playwright end-to-end · code-scored evals and red team |

## Run locally

```bash
git clone https://github.com/arpit15006/Vaani-AI.git && cd Vaani-AI
cp .env.example .env.local   # GROQ_API_KEY, MONGODB_URI, TOOL_APPROVAL_SECRET (optional: Google, Tavily, VAPID)
npm install
npm run dev                  # http://localhost:3000
```

```bash
npm test               # 225 unit and integration tests
npm run e2e:ui         # Playwright against a running server
npm run eval           # 25 agent scenarios, scored in code
npm run eval:redteam   # 13 prompt-injection attacks
npm run eval:voice     # spoken requests with misheard names
```

## Engineering notes

Short write-ups on the hard parts:
- [A zero-token router that cut tokens by 26%](https://vaani-ai-pi.vercel.app/blog/a-zero-token-router)
- [Real-time Hinglish voice](https://vaani-ai-pi.vercel.app/blog/real-time-hinglish-voice)
- [Every write needs your OK](https://vaani-ai-pi.vercel.app/blog/every-write-needs-your-ok)
- [Red-teaming our own agent](https://vaani-ai-pi.vercel.app/blog/red-teaming-our-own-agent)
- [Background agents on a free tier](https://vaani-ai-pi.vercel.app/blog/background-agents-on-a-free-tier)

---

<div align="center">
<sub>Built by <a href="https://github.com/arpit15006">Arpit Patel</a> · Runs entirely on free tiers</sub>
</div>
