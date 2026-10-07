"use client";

import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";

interface Settings {
  off: string[];
  quiet: { from: string; to: string } | null;
  digest: boolean;
  kinds: { id: string; label: string }[];
}

function Switch({
  on,
  label,
  onChange,
}: {
  on: boolean;
  label: string;
  onChange: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={onChange}
      className="inline-flex min-h-11 min-w-14 shrink-0 cursor-pointer items-center justify-center rounded-full focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
    >
      <span
        className={cn(
          "relative h-6 w-11 rounded-full transition-colors",
          on ? "bg-brand" : "bg-muted-foreground/30",
        )}
      >
        <span
          className={cn(
            "absolute top-0.5 left-0.5 size-5 rounded-full bg-white shadow transition-transform motion-reduce:transition-none",
            on && "translate-x-5",
          )}
        />
      </span>
    </button>
  );
}

/** Which updates notify you (all are still listed under the bell), quiet hours, and bundling into the evening wrap-up. */
export function NotificationSettings() {
  const [s, setS] = useState<Settings | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    void fetch("/api/notify")
      .then((r) => (r.ok ? (r.json() as Promise<Settings>) : null))
      .catch(() => null)
      .then((d) => d && setS(d));
  }, []);
  async function save(next: Settings) {
    const before = s;
    setS(next);
    setError(false);
    const res = await fetch("/api/notify", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        off: next.off,
        quiet: next.quiet,
        digest: next.digest,
      }),
    }).catch(() => null);
    if (!res?.ok) {
      setS(before);
      setError(true);
    }
  }
  if (!s)
    return (
      <div
        className="h-24 animate-pulse rounded-2xl bg-muted/60 motion-reduce:animate-none"
        aria-label="Loading"
      />
    );
  const input =
    "h-11 rounded-xl border border-border/70 bg-background px-2 text-sm disabled:opacity-50";
  return (
    <div className="space-y-4 text-sm">
      <div className="space-y-1">
        <div className="flex items-center justify-between gap-3">
          <span>
            <span className="block font-medium">Quiet hours</span>
            <span className="block text-xs text-muted-foreground">
              Held until they end (reminders and trips still come).
            </span>
          </span>
          <Switch
            on={Boolean(s.quiet)}
            label="Quiet hours"
            onChange={() =>
              void save({
                ...s,
                quiet: s.quiet ? null : { from: "22:00", to: "07:00" },
              })
            }
          />
        </div>
        {s.quiet && (
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <label className="flex items-center gap-1">
              From{" "}
              <input
                type="time"
                value={s.quiet.from}
                onChange={(e) =>
                  e.target.value &&
                  void save({
                    ...s,
                    quiet: { ...s.quiet!, from: e.target.value },
                  })
                }
                className={input}
              />
            </label>
            <label className="flex items-center gap-1">
              to{" "}
              <input
                type="time"
                value={s.quiet.to}
                onChange={(e) =>
                  e.target.value &&
                  void save({
                    ...s,
                    quiet: { ...s.quiet!, to: e.target.value },
                  })
                }
                className={input}
              />
            </label>
          </div>
        )}
      </div>
      <div className="flex items-center justify-between gap-3">
        <span>
          <span className="block font-medium">
            Bundle into the evening wrap-up
          </span>
          <span className="block text-xs text-muted-foreground">
            Fewer pings: replies, birthdays and the like wait for the wrap-up.
          </span>
        </span>
        <Switch
          on={s.digest}
          label="Bundle into the evening wrap-up"
          onChange={() => void save({ ...s, digest: !s.digest })}
        />
      </div>
      <div className="border-t border-border/60 pt-3">
        <fieldset className="space-y-0.5">
          <legend className="pb-1 text-xs font-semibold text-muted-foreground">
            Notify me about
          </legend>
          {s.kinds.map((k) => (
            <div key={k.id} className="flex items-center justify-between gap-3">
              <span>{k.label}</span>
              <Switch
                on={!s.off.includes(k.id)}
                label={k.label}
                onChange={() =>
                  void save({
                    ...s,
                    off: s.off.includes(k.id)
                      ? s.off.filter((x) => x !== k.id)
                      : [...s.off, k.id],
                  })
                }
              />
            </div>
          ))}
        </fieldset>
      </div>
      {error && (
        <p role="alert" className="text-xs text-destructive">
          Couldn&apos;t save that. Try again.
        </p>
      )}
    </div>
  );
}
