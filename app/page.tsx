import Link from "next/link"
import { ArrowRight, AudioLines, BellRing, Check, Database, FlaskConical, Gauge, Languages, Layers, ShieldCheck, Workflow, X } from "lucide-react"
import { buttonVariants } from "@/components/ui/button-variants"
import { ThemeToggle } from "@/components/ui/theme-toggle"
import { cn } from "@/lib/utils"

const GITHUB_URL = "https://github.com/arpit15006/Vaani-AI"

const PILLARS = [
  {
    icon: AudioLines,
    title: "Hands-free voice",
    body: "Silero VAD runs in the browser to hear when you start and stop talking, Whisper transcribes, and replies are spoken sentence by sentence as they stream. Talk over Vaani to interrupt, or say \"haan kar do\" to approve. Optional HD voice runs Kokoro, a neural TTS model, in your browser.",
  },
  {
    icon: Workflow,
    title: "One agent loop, streamed",
    body: "A single tool-calling loop replaces a chain of prompts. Typically one or two model calls per message, with tokens and tool calls streamed as they happen.",
  },
  {
    icon: ShieldCheck,
    title: "Signed approvals",
    body: "Reading is automatic. Sending or changing anything pauses for you, and each approval is HMAC-signed to the exact action. Background jobs and connected apps can only propose changes; they wait in your Agent tab.",
  },
  {
    icon: Database,
    title: "MongoDB-backed sessions",
    body: "Every visitor gets a private sandboxed workspace and chat history in MongoDB, expired automatically with TTL indexes. Rate limits are atomic and shared across instances.",
  },
  {
    icon: Layers,
    title: "Free-tier fallback chain",
    body: "A zero-token router sends simple look-ups to a small model and offers only the tools a request needs. A 429 hops straight to the next model (gpt-oss-120b, 20b, Qwen, Gemini) instead of making you wait.",
  },
  {
    icon: FlaskConical,
    title: "Tested against attacks",
    body: "The demo inbox contains a prompt-injection email. Tests with a scripted model prove it can't send mail without approval, and CI runs them on every push.",
  },
  {
    icon: BellRing,
    title: "Works while you're away",
    body: "It works while you're away: inbox triage with drafted replies, meeting prep briefs, routines like \"every Friday, summarise my week\", reminders and an 8 am briefing, pushed to your phone. It's also an MCP server for Cursor and VS Code.",
  },
  {
    icon: Languages,
    title: "Six languages",
    body: "English, Hindi/Hinglish, Tamil, Telugu, Bengali and Marathi. Whisper gets a language hint, replies come back in the native script with a matching voice, and spoken approvals understand \"aam\", \"avunu\" and \"ho\".",
  },
  {
    icon: Gauge,
    title: "Measured, not claimed",
    body: "25 eval scenarios and a 13-attack red team run nightly, scored in code, not by another LLM. Every reply has a \"Why?\" trace of model calls, tools, timings and fallback hops, and /metrics shows the live numbers.",
  },
]

function GithubIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden className={className}>
      <path d="M12 .5a11.5 11.5 0 0 0-3.64 22.41c.58.1.79-.25.79-.56v-2c-3.2.7-3.88-1.37-3.88-1.37-.52-1.33-1.28-1.69-1.28-1.69-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.7 1.26 3.36.96.1-.75.4-1.26.73-1.55-2.55-.29-5.24-1.28-5.24-5.68 0-1.26.45-2.28 1.19-3.09-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.17 1.18a11 11 0 0 1 5.77 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.81 1.19 1.83 1.19 3.09 0 4.41-2.69 5.39-5.26 5.67.41.36.78 1.06.78 2.14v3.17c0 .31.21.67.8.56A11.5 11.5 0 0 0 12 .5Z" />
    </svg>
  )
}

export default function LandingPage() {
  return (
    <div className="min-h-dvh bg-background">
      <header className="mx-auto flex max-w-5xl items-center justify-between px-5 py-4">
        <Link href="/" className="flex items-center gap-2">
          <span className="flex size-7 items-center justify-center rounded-lg bg-primary text-sm font-bold text-primary-foreground">V</span>
          <span className="font-semibold">Vaani</span>
        </Link>
        <nav className="flex items-center gap-1">
          <Link href="/metrics" className={buttonVariants({ variant: "ghost", size: "sm" })}>
            Live metrics
          </Link>
          <a href={GITHUB_URL} className={buttonVariants({ variant: "ghost", size: "sm" })}>
            <GithubIcon className="size-4" /> Source
          </a>
          <ThemeToggle />
        </nav>
      </header>

      <main className="mx-auto max-w-5xl px-5">
        <section className="grid items-center gap-12 py-16 md:grid-cols-[1.1fr_1fr] md:py-24">
          <div className="space-y-6">
            <h1 className="text-4xl font-semibold tracking-tight text-balance md:text-5xl">
              Your calendar and inbox, handled. In English, Hinglish and more.
            </h1>
            <p className="text-lg text-muted-foreground text-pretty">
              Talk or type. Vaani checks your schedule, reads your mail and drafts replies on its own, and never sends or changes
              anything until you approve it.
            </p>
            <div className="flex flex-wrap gap-3">
              <Link href="/chat" className={cn(buttonVariants({ size: "lg" }), "h-11 px-5 text-base")}>
                Try the live demo <ArrowRight />
              </Link>
              <a href={GITHUB_URL} className={cn(buttonVariants({ variant: "outline", size: "lg" }), "h-11 px-5 text-base")}>
                <GithubIcon className="size-4" /> Read the code
              </a>
            </div>
            <p className="text-sm text-muted-foreground">No signup. The demo runs on a private sandboxed calendar and inbox. Tap the mic to talk.</p>
          </div>

          <div className="rounded-2xl border bg-card p-4 shadow-sm space-y-3" aria-label="Example conversation">
            <div className="ml-auto w-fit max-w-[85%] rounded-2xl bg-primary px-4 py-2.5 text-sm text-primary-foreground">
              Kal shaam 6 baje Priya ke saath 30 min call rakh do
            </div>
            <div className="w-fit rounded-lg border bg-muted/40 px-3 py-1.5 text-xs">
              <span className="font-medium">Checked calendar</span> <span className="text-emerald-600 dark:text-emerald-400">done</span>
            </div>
            <div className="rounded-xl border border-amber-500/40 bg-amber-500/5 p-3 space-y-2">
              <div className="flex items-center gap-2 text-sm font-medium">
                <ShieldCheck className="size-4 text-amber-600 dark:text-amber-400" /> Vaani wants to: create event
              </div>
              <div className="grid grid-cols-[4.5rem_1fr] gap-1 text-sm">
                <span className="text-muted-foreground">Title</span> <span>Call with Priya</span>
                <span className="text-muted-foreground">When</span> <span>Tomorrow, 18:00 · 30 min</span>
              </div>
              <div className="flex gap-2">
                <span className={buttonVariants({ size: "sm" })}>
                  <Check /> Approve
                </span>
                <span className={buttonVariants({ size: "sm", variant: "outline" })}>
                  <X /> Reject
                </span>
              </div>
            </div>
            <div className="w-fit max-w-[85%] rounded-2xl bg-muted px-4 py-2.5 text-sm">
              Kal 6 baje free ho, Priya ke saath call ready hai. Approve kar do, main add kar deti hoon.
            </div>
          </div>
        </section>

        <section className="border-t py-16">
          <h2 className="text-2xl font-semibold tracking-tight">How it&apos;s built</h2>
          <p className="mt-2 max-w-2xl text-muted-foreground">
            Next.js, the Vercel AI SDK, MongoDB Atlas, Groq and in-browser speech detection, all on free tiers.
          </p>
          <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {PILLARS.map((p) => (
              <div key={p.title} className="rounded-xl border p-5 space-y-2">
                <p.icon className="size-5 text-muted-foreground" />
                <h3 className="font-medium">{p.title}</h3>
                <p className="text-sm text-muted-foreground leading-relaxed">{p.body}</p>
              </div>
            ))}
          </div>
        </section>
      </main>

      <footer className="mx-auto flex max-w-5xl items-center justify-between border-t px-5 py-6 text-sm text-muted-foreground">
        <span>Built by Arpit Patel</span>
        <a href={GITHUB_URL} className="hover:text-foreground">
          GitHub
        </a>
      </footer>
    </div>
  )
}
