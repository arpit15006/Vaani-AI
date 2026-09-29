"use client"

import { useEffect, useState } from "react"
import { ArrowRight, Lock, X } from "lucide-react"
import { cn } from "@/lib/utils"

// The OAuth flow is a full-page redirect to Google, so these are plain links.
const CONNECT_URL = "/api/google/connect"
const DISMISS_KEY = "vaani_google_card"

/** Google's "G", as its sign-in branding asks. */
export function GoogleG({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 48 48" aria-hidden className={cn("size-4 shrink-0", className)}>
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  )
}

/** A compact "Connect Google" pill for the header: on phones the workspace panel isn't on screen. */
export function GoogleConnectPill({ className }: { className?: string }) {
  return (
    <a
      href={CONNECT_URL}
      title="Use your own Google Calendar, Gmail and Contacts"
      aria-label="Connect your Google account"
      className={cn(
        "google-ring inline-flex h-9 shrink-0 items-center rounded-full transition-transform duration-200 hover:scale-[1.02] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand",
        className,
      )}
    >
      <span className="flex h-full items-center gap-2 rounded-full bg-background px-2.5 text-xs font-medium sm:px-3">
        <GoogleG />
        <span className="hidden sm:inline">Connect Google</span>
      </span>
    </a>
  )
}

/**
 * The invitation to switch from the sandbox to the user's own account, at the
 * top of the workspace panel. Dismissible; then it shrinks to a one-line link
 * so the option never disappears.
 */
export function GoogleConnectCard() {
  const [dismissed, setDismissed] = useState(false)
  useEffect(() => {
    try {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- reading a per-browser preference after mount
      setDismissed(localStorage.getItem(DISMISS_KEY) === "hidden")
    } catch {}
  }, [])
  const setHidden = (hidden: boolean) => {
    setDismissed(hidden)
    try {
      if (hidden) localStorage.setItem(DISMISS_KEY, "hidden")
      else localStorage.removeItem(DISMISS_KEY)
    } catch {}
  }

  if (dismissed) {
    return (
      <a
        href={CONNECT_URL}
        className="flex min-h-9 items-center justify-center gap-2 rounded-full border border-border/70 bg-background/60 px-3 text-xs font-medium transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-brand"
      >
        <GoogleG /> Use my Google account instead
      </a>
    )
  }

  return (
    <div className="google-ring animate-rise rounded-[1.25rem]">
      <section aria-labelledby="google-connect-title" className="relative space-y-3 rounded-[calc(1.25rem-1px)] bg-background p-4">
        <button
          type="button"
          onClick={() => setHidden(true)}
          className="absolute top-2 right-2 grid size-8 cursor-pointer place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-brand"
          aria-label="Hide this for now"
          title="Hide"
        >
          <X className="size-3.5" />
        </button>
        <div className="flex items-start gap-3 pr-6">
          <span className="grid size-10 shrink-0 place-items-center rounded-2xl border border-border/60 bg-muted/40">
            <GoogleG className="size-5" />
          </span>
          <div className="space-y-1">
            <p id="google-connect-title" className="text-sm leading-snug font-semibold">
              Try Vaani on your own Google account
            </p>
            <p className="text-xs leading-relaxed text-muted-foreground">You&apos;re in a sandbox. Connect to use your real Calendar, Gmail and Contacts.</p>
          </div>
        </div>
        <a
          href={CONNECT_URL}
          className="group flex h-10 w-full items-center justify-center gap-2 rounded-full bg-foreground text-sm font-medium text-background transition-[transform,opacity] duration-200 hover:opacity-90 active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
        >
          <span className="grid size-6 place-items-center rounded-full bg-white">
            <GoogleG className="size-3.5" />
          </span>
          Continue with Google
          <ArrowRight className="size-4 transition-transform duration-200 group-hover:translate-x-0.5" />
        </a>
        <p className="flex items-center justify-center gap-1.5 text-[11px] text-muted-foreground">
          <Lock className="size-3" /> Every change waits for your OK · Disconnect anytime
        </p>
      </section>
    </div>
  )
}
