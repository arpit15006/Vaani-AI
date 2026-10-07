"use client";

import { useCallback, useEffect, useState } from "react";
import { Popover as P } from "radix-ui";
import {
  Bell,
  BellOff,
  BellRing,
  Bus,
  CalendarCheck,
  Gift,
  Handshake,
  HeartHandshake,
  MessageCircleQuestion,
  MessagesSquare,
  Mic,
  Moon,
  Package,
  Reply,
  Settings2,
  ShieldCheck,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { ReminderState } from "./use-reminders";

export interface Update {
  id: string;
  kind: string;
  title: string;
  body: string;
  url: string | null;
  at: string;
  silent?: boolean;
}

const ICONS: Record<string, LucideIcon> = {
  reply: Reply,
  reach_out: MessagesSquare,
  promise: Handshake,
  checkin: MessageCircleQuestion,
  birthday: Gift,
  wrapup: Moon,
  travel: Bus,
  focus: ShieldCheck,
  money: Wallet,
  reminder: Bell,
  delivery: Package,
  plan: CalendarCheck,
  keep_in_touch: HeartHandshake,
  recording: Mic,
};

const SEEN_KEY = "vaani_updates_seen";

/** "just now", "5 min ago", "3 h ago", "yesterday", "2 days ago". */
export function ago(iso: string, now = Date.now()): string {
  const min = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  return d === 1 ? "yesterday" : `${d} days ago`;
}

/** How many came after the last look (all of them, the first time). */
export function unreadCount(updates: Update[], seen: string | null): number {
  return updates.filter((u) => !seen || u.at > seen).length;
}

/**
 * The bell: what Vaani told you lately (the same list as Updates on the iPhone), with how many are new,
 * this browser's notifications on or off, and a way to the notification settings.
 */
export function UpdatesBell({
  push,
  onTogglePush,
  onSettings,
}: {
  push: ReminderState;
  onTogglePush: () => void;
  onSettings: () => void;
}) {
  const [updates, setUpdates] = useState<Update[] | null>(null);
  const [seen, setSeen] = useState<string | null>(null);
  const [open, setOpen] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch("/api/notices").catch(() => null);
    if (res?.ok)
      setUpdates(((await res.json()) as { notices: Update[] }).notices);
  }, []);
  useEffect(() => {
    try {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- restoring when the list was last looked at
      setSeen(localStorage.getItem(SEEN_KEY));
    } catch {}
    void load();
    // Every two minutes while the page is in view, and on coming back to it.
    const id = setInterval(
      () => document.visibilityState === "visible" && void load(),
      120_000,
    );
    const onVisible = () =>
      document.visibilityState === "visible" && void load();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [load]);

  const unread = updates ? unreadCount(updates, seen) : 0;
  const onOpenChange = (o: boolean) => {
    setOpen(o);
    if (o) void load();
    // Read once it's been opened: the newest one marks the rest.
    if (!o && updates?.[0]) {
      setSeen(updates[0].at);
      try {
        localStorage.setItem(SEEN_KEY, updates[0].at);
      } catch {}
    }
  };
  const pushShown = !["checking", "unsupported", "unavailable"].includes(push);

  return (
    <P.Root open={open} onOpenChange={onOpenChange}>
      <P.Trigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="relative rounded-full"
          aria-label={unread ? `Updates, ${unread} new` : "Updates"}
          title="Updates"
        >
          {push === "on" ? (
            <BellRing className="text-brand" />
          ) : push === "denied" ? (
            <BellOff />
          ) : (
            <Bell />
          )}
          {unread > 0 && (
            <span
              aria-hidden
              className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-brand px-1 text-[10px] font-semibold text-brand-foreground tabular-nums ring-2 ring-background"
            >
              {unread > 9 ? "9+" : unread}
            </span>
          )}
        </Button>
      </P.Trigger>
      <P.Portal>
        <P.Content
          align="end"
          sideOffset={8}
          collisionPadding={12}
          className="z-50 flex max-h-[min(32rem,var(--radix-popover-content-available-height))] w-[min(22rem,calc(100vw-1.5rem))] flex-col overflow-hidden rounded-2xl border border-border/70 bg-popover text-popover-foreground shadow-xl outline-none data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 motion-reduce:animate-none"
        >
          <div className="flex items-center justify-between gap-2 border-b border-border/60 px-4 py-3">
            <h2 className="text-sm font-semibold">Updates</h2>
            {pushShown && (
              <button
                type="button"
                onClick={onTogglePush}
                disabled={push === "busy"}
                aria-pressed={push === "on"}
                className={cn(
                  "min-h-9 cursor-pointer rounded-full border px-3 text-xs font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none disabled:opacity-50",
                  push === "on"
                    ? "border-brand/40 bg-brand/10 text-brand"
                    : "border-border/70 text-muted-foreground hover:text-foreground",
                )}
              >
                {push === "on"
                  ? "On this browser"
                  : push === "denied"
                    ? "Blocked here"
                    : "Notify this browser"}
              </button>
            )}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto" aria-live="polite">
            {updates === null ? (
              <div className="space-y-3 p-4" aria-label="Loading">
                {[0, 1, 2].map((i) => (
                  <div key={i} className="flex gap-3">
                    <div className="size-8 animate-pulse rounded-full bg-muted motion-reduce:animate-none" />
                    <div className="flex-1 space-y-1.5">
                      <div className="h-3 w-3/4 animate-pulse rounded bg-muted motion-reduce:animate-none" />
                      <div className="h-3 w-1/2 animate-pulse rounded bg-muted motion-reduce:animate-none" />
                    </div>
                  </div>
                ))}
              </div>
            ) : updates.length === 0 ? (
              <p className="px-4 py-8 text-center text-sm text-muted-foreground">
                Nothing yet. Replies, birthdays, bills and the like show up
                here.
              </p>
            ) : (
              <ul className="divide-y divide-border/50">
                {updates.map((u) => {
                  const Icon = ICONS[u.kind] ?? Bell;
                  const isNew = !seen || u.at > seen;
                  const external = u.url?.startsWith("http");
                  const inner = (
                    <>
                      <span
                        className={cn(
                          "mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full",
                          isNew
                            ? "bg-brand/15 text-brand"
                            : "bg-muted text-muted-foreground",
                        )}
                      >
                        <Icon className="size-4" aria-hidden />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-baseline justify-between gap-2">
                          <span
                            className={cn(
                              "truncate text-sm",
                              isNew ? "font-semibold" : "font-medium",
                            )}
                          >
                            {u.title}
                          </span>
                          <time
                            dateTime={u.at}
                            className="shrink-0 text-[11px] text-muted-foreground"
                          >
                            {ago(u.at)}
                          </time>
                        </span>
                        <span className="line-clamp-2 text-xs text-muted-foreground">
                          {u.body}
                        </span>
                        {isNew && <span className="sr-only">New.</span>}
                      </span>
                    </>
                  );
                  return (
                    <li key={u.id}>
                      {u.url ? (
                        <a
                          href={u.url}
                          {...(external && {
                            target: "_blank",
                            rel: "noopener noreferrer",
                          })}
                          className="flex gap-3 px-4 py-3 transition-colors hover:bg-muted/60 focus-visible:bg-muted/60 focus-visible:outline-none"
                        >
                          {inner}
                        </a>
                      ) : (
                        <div className="flex gap-3 px-4 py-3">{inner}</div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
          <button
            type="button"
            onClick={() => {
              onOpenChange(false);
              onSettings();
            }}
            className="flex min-h-11 cursor-pointer items-center justify-center gap-1.5 border-t border-border/60 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:bg-muted/60 focus-visible:outline-none"
          >
            <Settings2 className="size-3.5" aria-hidden /> Notification settings
          </button>
        </P.Content>
      </P.Portal>
    </P.Root>
  );
}
