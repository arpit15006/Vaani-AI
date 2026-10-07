import { cn } from "@/lib/utils"

/** A placeholder in the shape of what's coming (rows of text), in place of "Loading…"; still says "Loading" to screen readers. */
export function Skeleton({ rows = 2, className }: { rows?: number; className?: string }) {
  return (
    <div role="status" className={cn("space-y-2.5 py-1", className)}>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-3">
          <div className="size-7 shrink-0 animate-pulse rounded-full bg-muted motion-reduce:animate-none" />
          <div className="flex-1 space-y-1.5">
            <div className={cn("h-2.5 animate-pulse rounded bg-muted motion-reduce:animate-none", i % 2 ? "w-2/3" : "w-4/5")} />
            <div className="h-2.5 w-1/3 animate-pulse rounded bg-muted/70 motion-reduce:animate-none" />
          </div>
        </div>
      ))}
      <span className="sr-only">Loading</span>
    </div>
  )
}
